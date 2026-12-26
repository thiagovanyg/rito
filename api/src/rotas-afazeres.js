// Prazos e tarefas juntos (E14c, passo 4): a lista da tela Prazos, da Home e dos números do menu.
//   GET /api/afazeres          → { hoje, itens }   (?processo=ID ou ?cliente=ID: só os dele, sem o filtro de equipe)
//   GET /api/afazeres/numeros  → os números da Home (src/numeros-do-dia.js)
//
// Vêm TODOS os abertos, sem limite (nenhum atrasado nem de hoje fica de fora), e os concluídos dos últimos 30 dias.
// "prazo" é só o fatal: os prazos cadastrados e os cartões com prazo fatal. Um cartão e o prazo criado da mesma
// publicação são um item só (src/prazo-ligado.js). Publicação sem conferência aparece para definir o prazo.
//
// Cartão de quadro que a pessoa não vê: se é de um processo a que ela tem acesso, o prazo confirmado aparece como prazo
// do processo, sem o nome do cartão nem do quadro, e abre o processo.
import { linhas } from './db.js';
import { ehAdvogado, ehJuridico } from './auth.js';
import { comCargo, pode } from './cargos.js';
import { podeVerFluxo } from './fluxos.js';
import { podeConferirPrazo, selecionarCards, sqlFimDoCaminho } from './prazo-cartao.js';
import { equipeDoPedido } from './rotas-equipes.js';
import { soTarefasVisiveis } from './rotas-escritorio.js';
import { lerAjustes } from './ajustes.js';
import { numerosDoDia } from './numeros-do-dia.js';
import { inteiro } from './http.js';
import { hoje as hojeLocal } from './datas.js';

export const DIAS_FEITOS = 30;

const pessoa = (id, nome) => (id ? { id, nome } : null);

async function prazos({ equipe, historico }) {
  const vals = [historico ? null : DIAS_FEITOS]; // nulo = todos, inclusive os perdidos (só para as contas dos painéis)
  let daEquipe = '';
  if (equipe) { vals.push(equipe); daEquipe = `AND EXISTS (SELECT 1 FROM processos pe WHERE pe.id = z.processo_id AND pe.setor_id = $2)`; }
  return linhas(`SELECT z.id, z.descricao, z.vencimento, z.situacao, z.cumprido_em, z.cumprido_por, z.intimacao_id, z.cumprido_pelo_cartao, z.processo_id,
      p.numero_cnj, z.cliente_id, c.nome AS cliente_nome, z.responsavel_id, r.nome AS responsavel_nome
    FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id LEFT JOIN clientes c ON c.id = z.cliente_id
    LEFT JOIN usuarios r ON r.id = z.responsavel_id
    WHERE ($1::int IS NULL OR z.situacao = 'aberto' OR (z.situacao = 'cumprido' AND z.cumprido_em >= now() - make_interval(days => $1::int))) ${daEquipe}
    ORDER BY z.vencimento, z.id`, vals);
}

async function cartoes(u, { equipe, veQuadros, veProcessos }) {
  const quadros = veQuadros ? (await linhas('SELECT id, config FROM fluxos')).filter((f) => podeVerFluxo(u, f.config)).map((f) => f.id) : [];
  const fimDoQuadro = new Set((await linhas(`SELECT DISTINCT fa.fluxo_id FROM fluxo_fases fa WHERE fa.ativo AND ${sqlFimDoCaminho('fa')}`)).map((x) => x.fluxo_id));
  const vals = [quadros];
  let daEquipe = '';
  if (equipe) {
    vals.push(equipe);
    daEquipe = `AND (x.processo_id IS NULL OR EXISTS (SELECT 1 FROM processos pe WHERE pe.id = x.processo_id AND pe.setor_id = $2))`;
  }
  const lista = await linhas(`SELECT x.id, x.titulo, x.fluxo_id, x.fluxo_nome, x.fase_nome, x.entrou_na_fase_em, x.responsavel_id, x.responsavel_nome,
      x.cliente_id, x.cliente_nome, x.processo_id, p.numero_cnj, x.publicacoes, x.prazo_fatal, x.prazo_a_conferir,
      (SELECT e.usuario_id FROM card_eventos e WHERE e.card_id = x.id AND e.tipo = 'moveu' ORDER BY e.id DESC LIMIT 1) AS movido_por,
      ${sqlFimDoCaminho('fa')} AS fim,
      (coalesce(x.fluxo_config->'fases_perda', '[]'::jsonb) @> to_jsonb(x.fase_id)) AS perdido
    FROM (${selecionarCards(u)} WHERE NOT c.arquivado AND (c.fluxo_id = ANY($1::int[])${veProcessos ? ' OR c.processo_id IS NOT NULL' : ''})) x
    JOIN fluxo_fases fa ON fa.id = x.fase_id
    LEFT JOIN processos p ON p.id = x.processo_id
    WHERE (x.prazo_fatal IS NOT NULL OR x.prazo_a_conferir OR EXISTS (SELECT 1 FROM prazos z WHERE z.cumprido_pelo_cartao = x.id)) ${daEquipe}
    ORDER BY x.prazo_fatal NULLS LAST, x.id`, vals);
  return lista.map((c) => ({ ...c, tem_fim: fimDoQuadro.has(c.fluxo_id), restrito: !quadros.includes(c.fluxo_id) }));
}

async function tarefas(u) {
  const vals = [DIAS_FEITOS];
  const visiveis = await soTarefasVisiveis(u, vals);
  return linhas(`SELECT t.id, t.titulo, t.vencimento, t.situacao, t.concluida_em, t.card_id, k.titulo AS card_titulo, f.nome AS fluxo_nome,
      t.processo_id, p.numero_cnj, t.cliente_id, c.nome AS cliente_nome, t.responsavel_id, r.nome AS responsavel_nome
    FROM tarefas t LEFT JOIN usuarios r ON r.id = t.responsavel_id LEFT JOIN clientes c ON c.id = t.cliente_id
    LEFT JOIN processos p ON p.id = t.processo_id LEFT JOIN cards k ON k.id = t.card_id LEFT JOIN fluxos f ON f.id = k.fluxo_id
    WHERE (t.situacao = 'aberta' OR (t.situacao = 'concluida' AND t.concluida_em >= now() - make_interval(days => $1))) AND ${visiveis}
    ORDER BY t.vencimento NULLS LAST, t.id`, vals);
}

const base = (x) => ({
  responsavel: pessoa(x.responsavel_id, x.responsavel_nome),
  cliente: pessoa(x.cliente_id, x.cliente_nome),
  processo: x.processo_id ? { id: x.processo_id, numero_cnj: x.numero_cnj } : null,
});

/** processos e clientes que um item toca (o cartão e o prazo ligado a ele podem guardar um só cada) */
const toca = (...origens) => ({
  processos: origens.flatMap((x) => (x?.processo_id ? [x.processo_id] : [])),
  clientes: origens.flatMap((x) => (x?.cliente_id ? [x.cliente_id] : [])),
});

/** Junta prazos, cartões e tarefas num formato só, sem contar duas vezes o que é a mesma coisa. */
export async function listarAfazeres(u, filtro = {}) {
  const { hoje, itens } = await juntar(u, filtro);
  return { hoje, itens: itens.map(({ toca: _, origem: _o, ...i }) => i) };
}

async function juntar(u, { equipe = null, semTarefas = false, processo = null, cliente = null, historico = false } = {}) {
  const ve = (modulo, acao = 'ver') => !comCargo(u) || pode(u.cargo.permissoes, modulo, acao);
  const juridico = ehJuridico(u);
  const { fuso } = await lerAjustes();
  // nas contas dos painéis os cadastrados entram como sempre entraram; os de cartão, conforme o que a pessoa pode ver
  const zs = juridico && (historico || ve('processos')) ? await prazos({ equipe, historico }) : [];
  const cs = juridico && (ve('fluxos') || ve('processos')) ? await cartoes(u, { equipe, veQuadros: ve('fluxos'), veProcessos: ve('processos') }) : [];
  const ts = ve('agenda') && !semTarefas ? await tarefas(u) : [];
  const corte = historico ? -Infinity : Date.now() - DIAS_FEITOS * 86400000;
  const usados = new Set();
  const itens = [];
  const maisCedo = new Map(); // prazo cadastrado → data anterior a ele, que está só num cartão que a pessoa não vê
  const doCartaoRestrito = new Map(); // prazo cadastrado → cartão que a pessoa não vê (para o filtro por processo ou cliente)

  const podePrazo = ehAdvogado(u) && ve('processos', 'editar');
  for (const c of cs) {
    if (c.perdido) continue;
    let data = c.prazo_fatal;
    const ligados = zs.filter((z) => !usados.has(z.id) && c.publicacoes?.includes(z.intimacao_id));
    const aberto = ligados.find((z) => z.situacao === 'aberto');
    if (c.restrito) {
      if (c.fim || !data || c.prazo_a_conferir) continue;
      if (aberto) { doCartaoRestrito.set(aberto.id, c); if (data < aberto.vencimento) maisCedo.set(aberto.id, data); continue; }
      itens.push({
        chave: `card:${c.id}`, tipo: 'prazo', titulo: 'Prazo fatal do processo', data, a_conferir: false, feito: false, feito_em: null,
        card_id: null, prazo_id: null, tarefa_id: null, quadro: null, fase: null, cumprir: null, ...base(c), toca: toca(c),
        origem: { cadastrado: null, publicacoes: c.publicacoes || [] },
      });
      continue;
    }
    if (c.fim) {
      // no fim do caminho o cartão é "feito"; um prazo ainda aberto da publicação continua aparecendo sozinho
      if (aberto || new Date(c.entrou_na_fase_em).getTime() < corte) continue;
      const cumprido = ligados.find((z) => z.cumprido_pelo_cartao === c.id);
      if (cumprido) usados.add(cumprido.id);
      // o prazo cumprido pelo cartão leva a data dele: o cartão continua sendo a única linha
      data ||= cumprido?.vencimento ?? null;
      if (!data) continue;
    } else if (aberto) usados.add(aberto.id);
    if (!data && !c.prazo_a_conferir) continue;
    const zid = c.fim ? null : aberto?.id;
    const cadastrado = zid || ligados.find((z) => z.cumprido_pelo_cartao === c.id)?.id || null;
    const cumpridoPor = c.fim ? ligados.find((z) => z.cumprido_pelo_cartao === c.id)?.cumprido_por ?? c.movido_por : null;
    // cartão sem processo ou cliente próprio leva o do prazo ligado: senão o prazo sumiria do processo e da ficha
    const dono = ligados.find((z) => z.processo_id) || null;
    const doCliente = ligados.find((z) => z.cliente_id) || null;
    itens.push({
      chave: `card:${c.id}`, tipo: 'cartao', titulo: c.titulo, data, a_conferir: c.prazo_a_conferir,
      feito: c.fim, feito_em: c.fim ? c.entrou_na_fase_em : null, ...(cumpridoPor ? { feito_por: cumpridoPor } : {}), card_id: c.id, prazo_id: zid || null, tarefa_id: null,
      quadro: c.fluxo_nome, fase: c.fase_nome,
      cumprir: !c.fim && !c.prazo_a_conferir && c.tem_fim && podeConferirPrazo(u) && ve('fluxos', 'editar') ? 'cartao' : null,
      ...base({
        ...c,
        responsavel_id: c.responsavel_id ?? aberto?.responsavel_id, responsavel_nome: c.responsavel_nome ?? aberto?.responsavel_nome,
        processo_id: c.processo_id ?? dono?.processo_id, numero_cnj: c.processo_id ? c.numero_cnj : dono?.numero_cnj,
        cliente_id: c.cliente_id ?? doCliente?.cliente_id, cliente_nome: c.cliente_id ? c.cliente_nome : doCliente?.cliente_nome,
      }),
      toca: toca(c, ...ligados), origem: { cadastrado, publicacoes: c.publicacoes || [] },
    });
  }
  for (const z of zs) {
    if (usados.has(z.id)) continue;
    const feito = z.situacao === 'cumprido';
    itens.push({
      chave: `prazo:${z.id}`, tipo: 'prazo', titulo: z.descricao, data: (!feito && maisCedo.get(z.id)) || z.vencimento, a_conferir: false,
      feito, feito_em: feito ? z.cumprido_em : null, ...(feito && z.cumprido_por ? { feito_por: z.cumprido_por } : {}), card_id: null, prazo_id: z.id, tarefa_id: null, quadro: null, fase: null,
      ...(!feito && maisCedo.has(z.id) ? { antecipado: true } : {}),
      cumprir: !feito && podePrazo ? 'prazo' : null, ...base(z), toca: toca(z, doCartaoRestrito.get(z.id)),
      ...(z.situacao === 'perdido' ? { perdido: true } : {}), origem: { cadastrado: z.id, publicacoes: z.intimacao_id ? [z.intimacao_id] : [] },
    });
  }
  for (const t of ts) {
    const feito = t.situacao === 'concluida';
    itens.push({
      chave: `tarefa:${t.id}`, tipo: 'tarefa', titulo: t.titulo, data: t.vencimento, a_conferir: false,
      feito, feito_em: feito ? t.concluida_em : null, card_id: t.card_id, prazo_id: null, tarefa_id: t.id,
      quadro: t.fluxo_nome, fase: null, cartao: t.card_titulo,
      cumprir: !feito && ve('agenda', 'editar') ? 'tarefa' : null, ...base(t), toca: toca(t),
    });
  }
  let filtrados = itens;
  if (processo) filtrados = filtrados.filter((i) => i.toca.processos.includes(processo));
  if (cliente) {
    const dele = new Set((await linhas('SELECT processo_id FROM processo_clientes WHERE cliente_id = $1', [cliente])).map((x) => x.processo_id));
    filtrados = filtrados.filter((i) => i.toca.clientes.includes(cliente) || i.toca.processos.some((p) => dele.has(p)));
  }
  return { hoje: hojeLocal(new Date(), fuso), itens: filtrados };
}

/**
 * Os prazos fatais de todo o período, para os números dos Relatórios, dos Painéis e da Jurimetria: a MESMA lista da tela
 * Prazos (cadastrados + os que estão só num cartão, sem contar duas vezes), para o número bater com a lista que ele abre.
 * situacao: aberto | cumprido | perdido · data: o vencimento (nula = falta definir) · dia: em que dia foi cumprido.
 */
export async function prazosDosPaineis(u, { equipe = null } = {}) {
  const { fuso } = await lerAjustes();
  const { hoje, itens } = await juntar(u, { equipe, semTarefas: true, historico: true });
  return { hoje, prazos: itens.map((i) => ({
    situacao: i.perdido ? 'perdido' : i.feito ? 'cumprido' : 'aberto', data: i.data || null, a_conferir: !!i.a_conferir,
    dia: i.feito ? (i.feito_em ? hojeLocal(new Date(i.feito_em), fuso) : i.data) : null,
    responsavel: i.responsavel, ...i.origem,
  })) };
}

/** Os prazos fatais do processo que estão só num cartão (não repetem um prazo cadastrado), para a análise do processo. */
export async function prazosSoNoCartao(u, processo) {
  const { itens } = await juntar(u, { processo, semTarefas: true });
  return itens.filter((i) => i.tipo !== 'tarefa' && !i.prazo_id && !i.feito)
    .map((i) => ({ descricao: i.a_conferir ? `${i.titulo} (conferir o prazo)` : i.titulo, vencimento: i.data }));
}

/**
 * Prazos fatais em aberto por processo e por cliente, para as colunas das listas de Processos e de Clientes: os cadastrados
 * e os que estão só num cartão, sem contar duas vezes. Os cadastrados contam como sempre contaram (quem é do jurídico);
 * os de cartão, conforme o que a pessoa pode ver. Sem data (falta definir) entra em "abertos", nunca em "atrasados".
 */
export async function contarPrazosAbertos(u) {
  const { hoje, itens } = await juntar(u, { semTarefas: true });
  const cadastrados = await linhas(`SELECT id, processo_id, cliente_id, vencimento FROM prazos WHERE situacao = 'aberto'`);
  const vinculos = await linhas('SELECT processo_id, cliente_id FROM processo_clientes');
  const clientesDe = new Map();
  for (const v of vinculos) clientesDe.set(v.processo_id, [...(clientesDe.get(v.processo_id) || []), v.cliente_id]);

  const porProcesso = new Map(); // processo → Map(chave do prazo → data mais cedo)
  const porCliente = new Map();
  const somar = (mapa, id, chave, data) => {
    const seus = mapa.get(id) || new Map();
    const antes = seus.get(chave);
    seus.set(chave, antes && (!data || antes < data) ? antes : data);
    mapa.set(id, seus);
  };
  const contar = (processos, clientes, chave, data) => {
    for (const p of new Set(processos)) somar(porProcesso, p, chave, data);
    for (const c of new Set([...clientes, ...processos.flatMap((p) => clientesDe.get(p) || [])])) somar(porCliente, c, chave, data);
  };
  for (const z of cadastrados) contar(z.processo_id ? [z.processo_id] : [], z.cliente_id ? [z.cliente_id] : [], `prazo:${z.id}`, z.vencimento);
  for (const i of itens) {
    if (i.feito) continue;
    contar(i.toca.processos, i.toca.clientes, i.prazo_id ? `prazo:${i.prazo_id}` : i.chave, i.data);
  }
  const numeros = (mapa) => new Map([...mapa].map(([id, seus]) => [id, {
    abertos: seus.size, atrasados: [...seus.values()].filter((d) => d && d < hoje).length,
  }]));
  return { porProcesso: numeros(porProcesso), porCliente: numeros(porCliente) };
}

export async function rotasAfazeres(req, caminho, corpo, u, params) {
  if (req.method === 'GET' && caminho === '/api/afazeres/numeros') return [200, await numerosDoDia(u, { equipe: equipeDoPedido(req) })];
  if (caminho !== '/api/afazeres' || req.method !== 'GET') return null;
  const processo = inteiro(params?.get('processo'), { campo: 'processo' });
  const cliente = inteiro(params?.get('cliente'), { campo: 'cliente' });
  // o filtro de equipe não vale no processo nem na ficha: ali nenhum prazo daquele item pode ficar de fora
  return [200, await listarAfazeres(u, processo || cliente ? { processo, cliente } : { equipe: equipeDoPedido(req) })];
}
