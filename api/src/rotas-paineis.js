// Painéis (E12): comercial (funil dos quadros do setor comercial), de uso (cartões, automações, equipe) e o "Meu painel"
// (quais blocos aparecem e em que ordem, por pessoa). SÓ LEITURA, exceto as preferências da própria pessoa.
// O painel jurídico é a Jurimetria da E07c (jurimetria-juridica.js); aqui não se repete.
// Comercial e uso: só dono/advogado/assistente jurídico (a atividade por pessoa da equipe, só o dono), e só dos quadros que a pessoa pode ver (podeVerFluxo). Os cartões
// de processo restrito já ficam fora pela RLS. As quantidades usam a chave `n` (o filtro de cargo apaga `total*`);
// os valores em R$ usam `valor` (em centavos) e saem nulos para quem não vê valores.
import { linha, linhas, query, fusoAtual } from './db.js';
import { booleano, falha, inteiro, opcao } from './http.js';
import { exigirAdvogado, exigirDono, exigirJuridico } from './auth.js';
import { DIAS_FEITOS, listarAfazeres } from './rotas-afazeres.js';
import { podeVerFluxo, calcularSemValores } from './fluxos.js';
import { permissoesDe } from './rotas-cobranca.js';
import { chaveDaOrigem, contratosFechados, importarHistorico, ligarHistorico, montarContratos, planilha, podeExportar } from './contratos-protocolos.js';
import { registrarAuditoria } from './auditoria.js';

// os blocos que a pessoa pode ligar, desligar e reordenar no "Meu painel" (a tela decide o que cada um mostra)
export const BLOCOS = ['atencao', 'funil', 'conversao', 'ganhos_por_mes', 'motivos_perda', 'origem_leads', 'cartoes_por_quadro',
  'automacoes', 'equipe'];
export const BLOCOS_PADRAO = BLOCOS.map((id) => ({ id, visivel: true }));

// ---------- cálculos puros ----------

/** ganhos sobre (ganhos + perdas), em % com uma casa; null quando ainda não há resultado */
export function conversao(ganhos, perdas) {
  const base = ganhos + perdas;
  return base ? Math.round((ganhos / base) * 1000) / 10 : null;
}

/**
 * Tempo em cada fase. `eventos`: [{ card_id, tipo, criado_em, de_fase_id, para_fase_id, fase_id }] em ordem do tempo.
 * Só conta passagens que já terminaram (o cartão saiu da fase). Devolve Map fase_id -> { n, dias } (dias = média).
 */
export function tempoPorFase(eventos) {
  const atual = new Map(); // card_id -> { fase, desde }
  const soma = new Map();
  for (const e of eventos) {
    const t = new Date(e.criado_em).getTime();
    if (e.tipo === 'criado') { if (e.fase_id) atual.set(e.card_id, { fase: e.fase_id, desde: t }); continue; }
    const a = atual.get(e.card_id);
    if (a && a.fase === e.de_fase_id && t >= a.desde) {
      const s = soma.get(a.fase) || { n: 0, ms: 0 };
      s.n += 1; s.ms += t - a.desde; soma.set(a.fase, s);
    }
    if (e.para_fase_id) atual.set(e.card_id, { fase: e.para_fase_id, desde: t });
  }
  return new Map([...soma].map(([fase, s]) => [fase, { n: s.n, dias: Math.round((s.ms / s.n / 86400000) * 10) / 10 }]));
}

/** 'AAAA-MM' dos últimos n meses até o atual, em ordem */
export function ultimosMeses(mesAtual, n) {
  const [a, m] = mesAtual.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(a, m - 1 - (n - 1 - i), 1)).toISOString().slice(0, 7));
}

const mesDeHoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: fusoAtual(), year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);

async function quadrosVisiveis(u, setor = null) {
  return (await linhas('SELECT id, nome, setor, config FROM fluxos WHERE ativo ORDER BY posicao, id'))
    .filter((f) => (!setor || f.setor === setor) && podeVerFluxo(u, f.config));
}

// ---------- comercial ----------

export async function montarComercial(u, { fluxoId = null, meses = 6 } = {}) {
  const semValores = u.__semValores ?? calcularSemValores(u, await permissoesDe(u));
  const quadros = await quadrosVisiveis(u, 'comercial');
  const lista = quadros.map((f) => ({ id: f.id, nome: f.nome }));
  const fluxo = fluxoId ? quadros.find((f) => f.id === fluxoId) : quadros[0];
  if (fluxoId && !fluxo) falha(404, 'Quadro não encontrado.');
  if (!fluxo) return { quadros: lista, quadro: null };

  const cfg = fluxo.config || {};
  const ganho = new Set(cfg.fases_ganho || []);
  const perda = new Set(cfg.fases_perda || []);
  const campoValor = cfg.campo_valor
    ? await linha('SELECT chave, tipo FROM fluxo_campos WHERE chave = $1 AND tipo IN (\'moeda\', \'numero\')', [cfg.campo_valor]) : null;
  // soma do campo de valor; sem campo, não há parâmetro a mais na consulta (o banco recusa parâmetro sem uso)
  const somaDe = (n) => (campoValor
    ? `coalesce(sum(CASE WHEN jsonb_typeof(c.valores->$${n}::text) = 'number' THEN (c.valores->>$${n}::text)::numeric END), 0)::float8`
    : '0::float8');
  const extra = campoValor ? [campoValor.chave] : [];
  const valorOuNulo = (v) => (campoValor && !(campoValor.tipo === 'moeda' && semValores) ? Number(v) : null);

  const fases = await linhas('SELECT id, nome, cor, conclusao FROM fluxo_fases WHERE fluxo_id = $1 AND ativo ORDER BY posicao, id', [fluxo.id]);
  const porFase = new Map((await linhas(`SELECT c.fase_id, count(*)::int AS n, ${somaDe(2)} AS valor FROM cards c
    WHERE c.fluxo_id = $1 AND NOT c.arquivado GROUP BY c.fase_id`, [fluxo.id, ...extra])).map((x) => [x.fase_id, x]));
  // contrato fechado segue para outro quadro (ou é arquivado lá): conta pelo histórico, não por quem ainda está na fase
  const fechados = (await contratosFechados([fluxo])).filter((c) => !c.arquivado || c.fluxo_id !== fluxo.id);
  const valorDe = (c) => { const v = campoValor && c.valores[campoValor.chave]; return typeof v === 'number' ? v : 0; };
  const somar = (lista) => ({ n: lista.length, valor: lista.reduce((s, c) => s + valorDe(c), 0) });
  for (const id of ganho) porFase.set(id, somar(fechados.filter((c) => c.fase_id === id)));
  const idsFases = fases.map((f) => f.id);
  const tempos = tempoPorFase((await linhas(`SELECT e.card_id, e.tipo, e.criado_em, (e.dados->>'de_fase_id')::int AS de_fase_id,
      (e.dados->>'para_fase_id')::int AS para_fase_id, (e.dados->>'fase_id')::int AS fase_id
    FROM card_eventos e JOIN cards c ON c.id = e.card_id
    WHERE e.tipo IN ('criado', 'moveu') AND (CASE e.tipo WHEN 'criado' THEN e.dados->>'fase_id' ELSE e.dados->>'para_fase_id' END)::int = ANY($1::int[])
    ORDER BY e.card_id, e.id`, [idsFases])));
  const funil = fases.map((f) => ({
    fase_id: f.id, nome: f.nome, cor: f.cor, tipo: ganho.has(f.id) ? 'ganho' : perda.has(f.id) ? 'perda' : 'andamento',
    n: porFase.get(f.id)?.n ?? 0, valor: valorOuNulo(porFase.get(f.id)?.valor ?? 0),
    dias_medios: tempos.get(f.id)?.dias ?? null, passagens: tempos.get(f.id)?.n ?? 0,
  }));

  const soma = (tipo) => funil.filter((f) => f.tipo === tipo).reduce((s, f) => s + f.n, 0);
  const ganhos = soma('ganho'), perdas = soma('perda');
  const emAndamento = soma('andamento');

  const motivos = await linhas(`SELECT c.motivo_perda AS nome, count(*)::int AS n FROM cards c
    WHERE c.fluxo_id = $1 AND NOT c.arquivado AND c.fase_id = ANY($2::int[]) AND c.motivo_perda IS NOT NULL
    GROUP BY c.motivo_perda ORDER BY n DESC, nome LIMIT 15`, [fluxo.id, [...perda]]);

  // origem dos leads: o campo de origem configurado no CRM (ou um campo chamado "origem")
  const chaveOrigem = await chaveDaOrigem();
  const origem = chaveOrigem ? await linhas(`SELECT coalesce(nullif(trim(c.valores->>$2), ''), 'Sem origem') AS nome, count(*)::int AS n
    FROM cards c WHERE (c.fluxo_id = $1 AND NOT c.arquivado) OR c.id = ANY($3::int[]) GROUP BY 1 ORDER BY n DESC, nome LIMIT 15`, [fluxo.id, chaveOrigem, fechados.map((c) => c.card_id)]) : [];

  const nMeses = Math.min(Math.max(meses, 1), 24);
  const lista12 = ultimosMeses(mesDeHoje(), nMeses);
  const ganhosMes = new Map(lista12.map((mes) => [mes, somar(fechados.filter((c) => c.data.startsWith(mes)))]));

  return {
    quadros: lista, quadro: { id: fluxo.id, nome: fluxo.nome, campo_valor: campoValor ? campoValor.chave : null,
      valor_em_reais: campoValor?.tipo === 'moeda', valores_ocultos: !!(campoValor && campoValor.tipo === 'moeda' && semValores) },
    resumo: { em_andamento: emAndamento, ganhos, perdas, conversao: conversao(ganhos, perdas) },
    funil, motivos_perda: motivos, origem_leads: origem,
    ganhos_por_mes: lista12.map((mes) => ({ mes, n: ganhosMes.get(mes)?.n ?? 0, valor: valorOuNulo(ganhosMes.get(mes)?.valor ?? 0) })),
  };
}

// ---------- uso ----------

export async function montarUso(u, { dias = 30 } = {}) {
  const quadros = await quadrosVisiveis(u);
  const ids = quadros.map((f) => f.id);
  const nDias = Math.min(Math.max(dias, 1), 365);
  const desde = `now() - ($2::int * interval '1 day')`;
  const porQuadro = await linhas(`SELECT f.id AS fluxo_id, f.nome,
      count(*) FILTER (WHERE e.tipo = 'criado')::int AS criados, count(*) FILTER (WHERE e.tipo = 'moveu')::int AS movidos
    FROM fluxos f LEFT JOIN cards c ON c.fluxo_id = f.id
    LEFT JOIN card_eventos e ON e.card_id = c.id AND e.tipo IN ('criado', 'moveu') AND e.criado_em >= ${desde}
    WHERE f.id = ANY($1::int[]) GROUP BY f.id, f.nome, f.posicao ORDER BY f.posicao, f.id`, [ids, nDias]);

  // automações dos quadros que a pessoa vê (a automação "de todos os quadros" fica de fora: não sabemos de qual é)
  const autos = await linhas(`SELECT a.id, a.nome, count(x.id)::int AS n,
      count(*) FILTER (WHERE x.situacao = 'ok')::int AS ok, count(*) FILTER (WHERE x.situacao = 'erro')::int AS erros
    FROM automacoes a JOIN automacao_execucoes x ON x.automacao_id = a.id AND x.criado_em >= ${desde}
    WHERE a.fluxo_id = ANY($1::int[]) GROUP BY a.id, a.nome ORDER BY n DESC, a.nome LIMIT 15`, [ids, nDias]);
  const totalAutos = autos.reduce((s, a) => ({ n: s.n + a.n, ok: s.ok + a.ok, erros: s.erros + a.erros }), { n: 0, ok: 0, erros: 0 });

  // quem fez o quê, pessoa por pessoa: só o dono vê (os demais recebem null, e a tela esconde o bloco)
  const equipe = u.papel !== 'dono' ? null : await linhas(`SELECT us.id AS usuario_id, coalesce(us.nome, 'Automação') AS nome,
      count(*) FILTER (WHERE e.tipo = 'criado')::int AS criados, count(*) FILTER (WHERE e.tipo = 'moveu')::int AS movidos,
      count(*) FILTER (WHERE e.tipo NOT IN ('criado', 'moveu'))::int AS outros, count(*)::int AS n
    FROM card_eventos e JOIN cards c ON c.id = e.card_id LEFT JOIN usuarios us ON us.id = e.usuario_id
    WHERE c.fluxo_id = ANY($1::int[]) AND e.criado_em >= ${desde}
    GROUP BY us.id, us.nome ORDER BY n DESC, nome LIMIT 20`, [ids, nDias]);

  return { dias: nDias, por_quadro: porQuadro, automacoes: { ...totalAutos, por_automacao: autos }, equipe };
}

// ---------- preferências ----------

export function normalizarBlocos(entrada) {
  if (!Array.isArray(entrada)) falha(400, 'Envie a lista de blocos.');
  const vistos = new Set();
  const lista = [];
  for (const b of entrada) {
    if (!b || !BLOCOS.includes(b.id)) falha(400, 'Bloco desconhecido.');
    if (vistos.has(b.id)) continue;
    vistos.add(b.id);
    lista.push({ id: b.id, visivel: booleano(b.visivel, true) });
  }
  // blocos que a pessoa não mencionou entram no fim, desligados (assim uma tela nova nunca some sem aviso)
  for (const id of BLOCOS) if (!vistos.has(id)) lista.push({ id, visivel: false });
  return lista;
}

async function preferencias(u) {
  const p = await linha('SELECT blocos FROM painel_preferencias WHERE usuario_id = $1', [u.id]);
  return p?.blocos?.length ? normalizarBlocos(p.blocos) : BLOCOS_PADRAO;
}

export async function rotasPaineis(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/paineis/')) return null;
  if (caminho === '/api/paineis/preferencias') {
    if (req.method === 'GET') return [200, { blocos: await preferencias(u), todos: BLOCOS }];
    if (req.method === 'PUT') {
      const blocos = normalizarBlocos(corpo?.blocos);
      await query(`INSERT INTO painel_preferencias (usuario_id, blocos) VALUES ($1, $2::jsonb)
        ON CONFLICT (conta_id, usuario_id) DO UPDATE SET blocos = EXCLUDED.blocos, atualizado_em = now()`, [u.id, JSON.stringify(blocos)]);
      return [200, { blocos }];
    }
    return null;
  }
  // contratos e protocolos de antes do Rito: só o responsável, com login; a prévia (simular) é o padrão
  if (caminho === '/api/paineis/contratos/historico') {
    exigirDono(u);
    if (u.via_token) falha(403, 'Faça isso com login, não com token.');
    if (req.method === 'POST') {
      const r = await importarHistorico(corpo || {});
      if (!r.simulado) await registrarAuditoria({ usuario: u, acao: 'painel.importar_historico', entidade: 'painel', req, depois: { origem: corpo.origem, novos: r.novos } });
      return [r.simulado ? 200 : 201, r];
    }
    if (req.method === 'DELETE') { // desfaz uma importação inteira
      const origem = params.get('origem') || falha(400, 'Diga qual importação desfazer.');
      const { rowCount } = await query('DELETE FROM contratos_historico WHERE origem = $1', [origem]);
      await registrarAuditoria({ usuario: u, acao: 'painel.apagar_historico', entidade: 'painel', req, depois: { origem, linhas: rowCount } });
      return [200, { apagados: rowCount }];
    }
    return null;
  }
  // o caso do histórico que ganhou cartão: o protocolo registrado no cartão passa a valer para a linha
  if (caminho === '/api/paineis/contratos/historico/ligar') {
    exigirDono(u);
    if (u.via_token) falha(403, 'Faça isso com login, não com token.');
    if (req.method !== 'POST') return null;
    const r = await ligarHistorico(corpo || {});
    if (!r.simulado) await registrarAuditoria({ usuario: u, acao: 'painel.ligar_historico', entidade: 'painel', req, depois: { origem: corpo.origem, linhas: r.mudaram } });
    return [200, r];
  }
  if (req.method !== 'GET') return null;
  // os prazos fatais que a própria pessoa cumpriu: a mesma lista (e o mesmo período) da tela Prazos, para os números baterem
  if (caminho === '/api/paineis/meus-prazos') {
    if (req.method !== 'GET') return null;
    exigirJuridico(u);
    const { itens } = await listarAfazeres(u, { semTarefas: true });
    return [200, { dias: DIAS_FEITOS, cumpridos: itens.filter((i) => i.feito && i.feito_por === u.id).length }];
  }
  if (caminho === '/api/paineis/comercial') {
    exigirAdvogado(u);
    u.__semValores = calcularSemValores(u, await permissoesDe(u));
    return [200, await montarComercial(u, { fluxoId: inteiro(params.get('quadro'), { campo: 'quadro' }),
      meses: inteiro(params.get('meses'), { campo: 'meses', max: 24 }) ?? 6 })];
  }
  if (caminho === '/api/paineis/contratos' || caminho === '/api/paineis/contratos/planilha') {
    exigirAdvogado(u);
    const r = await montarContratos(await quadrosVisiveis(u, 'comercial'), {
      ano: inteiro(params.get('ano'), { campo: 'o ano', min: 2000, max: 2100 }), mes: inteiro(params.get('mes'), { campo: 'o mês', min: 1, max: 12 }) });
    if (!caminho.endsWith('/planilha')) return [200, { ...r, pode_exportar: podeExportar(u) }];
    if (!podeExportar(u)) falha(403, 'Seu cargo não permite exportar dados de clientes.');
    const qual = opcao(params.get('lista'), ['contratos', 'protocolos'], { campo: 'a lista', padrao: 'contratos' });
    await registrarAuditoria({ usuario: u, acao: 'painel.exportar', entidade: 'painel', req, depois: { lista: qual, ano: r.ano, mes: r.mes, linhas: r[qual].length } });
    return [200, { [Symbol.for('rito.arquivo')]: true, nome: `${qual}-${r.ano}${r.mes ? `-${String(r.mes).padStart(2, '0')}` : ''}.csv`, tipo: 'text/csv; charset=utf-8', dados: planilha(qual, r[qual]) }];
  }
  if (caminho === '/api/paineis/uso') {
    exigirAdvogado(u);
    return [200, await montarUso(u, { dias: inteiro(params.get('dias'), { campo: 'dias', max: 365 }) ?? 30 })];
  }
  return null;
}
