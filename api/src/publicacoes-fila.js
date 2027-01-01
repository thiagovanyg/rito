// A fila da tela Publicações: o que falta resolver (de qualquer data) e o que já foi resolvido, com cliente, prazo
// sugerido e texto limpo. E a limpeza da fila antiga, só do responsável pelo escritório.
// O vencimento é o mesmo de "Calcular prazo" e do "Criar prazo" (src/prazo-calculo.js).
import { linha, linhas, query, transacao } from './db.js';
import { lerNumeroCnj } from './cnj.js';
import { sugerirPrazo } from './movimentos.js';
import { textoParaLer } from './publicacoes-regras.js';
import { calcularPrazo } from './prazo-calculo.js';
import { dataPublicacao } from './intimacoes.js';
import { lerAjustes } from './ajustes.js';
import { lerConfig } from './controladoria.js';
import { lerIa } from './ia.js';
import { hoje as hojeLocal, somarDias, diasEntre } from './datas.js';

export const MAXIMO_NA_FILA = 500;
export const DIAS_URGENTE = 3;
export const DIAS_SEM_SUGESTAO = 30; // na limpeza, as sem sugestão recentes ficam

// Prazo sugerido para uma intimação: pelo tipo do documento (Decisão, Sentença, Despacho...) e, se não der, pelo tipo
// da comunicação (Intimação, Citação). Juizado especial: pelo nome do órgão.
export function sugerirPrazoIntimacao(i) {
  const cnj = lerNumeroCnj(i.numero_limpo);
  const ctx = { segmento: cnj.segmento, grau: /juizado/i.test(i.nome_orgao || '') ? 'JE' : null };
  return sugerirPrazo({ nome: i.tipo_documento || '' }, ctx)
    || sugerirPrazo({ nome: i.tipo_comunicacao || '' }, ctx)
    || { certeza: 'generica', dias: cnj.segmento === 5 ? 8 : 15, dias_uteis: true, descricao: `Manifestação (${i.tipo_documento || i.tipo_comunicacao || 'intimação'})`, base: 'Prazo comum; confira o ato' };
}

/** A sugestão que vale: a da IA, quando ela disse os dias; senão, a da regra. */
export function sugestaoDa(i) {
  const regra = sugerirPrazoIntimacao(i);
  const ia = i.ia_sugestao && !i.ia_sugestao.erro && i.ia_sugestao.dias ? i.ia_sugestao : null;
  if (!ia) return regra;
  return { ...regra, certeza: 'regra', ia: true, dias: ia.dias, dias_uteis: ia.dias_uteis !== false, descricao: ia.titulo || 'Manifestação',
    base: 'Sugerido pela IA, ainda não conferido: confira o ato' };
}

/** O tribunal da conta do prazo: o do processo cadastrado; sem ele, a sigla que veio na publicação (TJES → tjes). */
export const tribunalDa = (processoTribunal, sigla) => processoTribunal || String(sigla || '').toLowerCase() || null;

const COLUNAS = `i.id, i.numero_limpo, i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe,
  i.data_disponibilizacao, i.data_publicacao, i.processo_id, i.oab_id, i.cancelada, i.fontes, i.possivel_repetida_de, i.juntada_por,
  i.principal_id, i.data_a_conferir, i.lida_em, i.lida_por, i.link, i.destinatarios, i.ia_sugestao, i.ia_conferida_em, i.ia_conferida_por,
  i.certidao IS NOT NULL AS tem_certidao, p.tribunal AS processo_tribunal, p.responsavel_id AS processo_responsavel,
  i.card_id, coalesce(i.texto, '') <> '' AS tem_texto`;
const DE = 'FROM intimacoes i LEFT JOIN processos p ON p.id = i.processo_id';
const PENDENTE = 'i.lida_em IS NULL AND i.principal_id IS NULL AND NOT i.cancelada';

const porChave = (lista, chave) => {
  const m = new Map();
  for (const x of lista) { if (!m.has(x[chave])) m.set(x[chave], []); m.get(x[chave]).push(x); }
  return m;
};

// o mesmo critério de republicacaoDa (rotas-intimacoes.js), para todas de uma vez
async function republicacoes(itens) {
  if (!itens.length) return new Map();
  const copias = porChave(await linhas(`SELECT id, principal_id, data_disponibilizacao, data_publicacao FROM intimacoes
    WHERE principal_id = ANY($1::int[]) AND NOT cancelada`, [itens.map((i) => i.id)]), 'principal_id');
  return new Map(itens.map((i) => {
    const mais = [...(copias.get(i.id) || []), ...(i.cancelada ? [] : [i])]
      .sort((a, b) => String(a.data_disponibilizacao).localeCompare(String(b.data_disponibilizacao)) || a.id - b.id)[0];
    const republicada = !!mais && String(mais.data_disponibilizacao) < String(i.data_disponibilizacao);
    return [i.id, { republicada, primeira_disponibilizacao: republicada ? mais.data_disponibilizacao : i.data_disponibilizacao,
      primeira_publicacao: republicada ? mais.data_publicacao : i.data_publicacao }];
  }));
}

const prazosDe = async (ids) => porChave(ids.length ? await linhas(`SELECT z.id, z.intimacao_id, z.descricao, z.vencimento, z.situacao,
    z.dias, z.dias_uteis, z.responsavel_id, r.nome AS responsavel_nome, z.criado_por
  FROM prazos z LEFT JOIN usuarios r ON r.id = z.responsavel_id WHERE z.intimacao_id = ANY($1::int[]) ORDER BY z.vencimento, z.id`, [ids]) : [], 'intimacao_id');

/** Prazo sugerido de cada publicação, com o vencimento (a conta de sempre). */
async function sugestoes(itens) {
  const reps = await republicacoes(itens);
  const { feriados } = await lerAjustes();
  const saida = new Map();
  for (const i of itens) {
    const s = sugestaoDa(i), rep = reps.get(i.id), tribunal = tribunalDa(i.processo_tribunal, i.sigla_tribunal);
    const inicio = rep.primeira_publicacao;
    const vencimento = inicio ? (await calcularPrazo({ inicio, dias: s.dias, diasUteis: s.dias_uteis, tribunal, feriados })).vencimento : null;
    saida.set(i.id, { rep, sugerido: { dias: s.dias, dias_uteis: s.dias_uteis, descricao: s.descricao, base: s.base, certeza: s.certeza,
      ...(s.ia ? { ia: true } : {}), inicio, vencimento, tribunal } });
  }
  return saida;
}

/** O dia de disponibilização que faz a publicação cair em `publicacao`; null se esse dia não tem expediente. */
export function disponibilizacaoDe(publicacao, feriados = []) {
  for (let n = 1; n <= 45; n++) {
    const d = somarDias(publicacao, -n);
    const p = dataPublicacao(d, feriados);
    if (p === publicacao) return d;
    if (p < publicacao) return null;
  }
  return null;
}

// "Data a conferir": o que vence em cada leitura da data, já com o que vai valer DEPOIS de confirmar. Na leitura
// que corrige a data, a análise da IA é apagada (vale a regra) e a republicação continua contando da 1ª publicação.
async function leiturasDaData(i, sugerido) {
  const { feriados } = await lerAjustes();
  const informada = String(i.data_disponibilizacao).slice(0, 10);
  const disp = disponibilizacaoDe(informada, feriados);
  const regra = sugestaoDa({ ...i, ia_sugestao: null });
  const copia = await linha(`SELECT data_disponibilizacao, data_publicacao FROM intimacoes
    WHERE principal_id = $1 AND NOT cancelada ORDER BY data_disponibilizacao, id LIMIT 1`, [i.id]);
  const primeira = disp && copia && String(copia.data_disponibilizacao).slice(0, 10) < disp ? String(copia.data_publicacao).slice(0, 10) : null;
  const inicio = primeira || informada;
  const vence = regra.certeza === 'generica' || !disp ? null
    : (await calcularPrazo({ inicio, dias: regra.dias, diasUteis: regra.dias_uteis, tribunal: sugerido.tribunal, feriados })).vencimento;
  return {
    disponibilizacao: i.data_publicacao ? { publicacao: i.data_publicacao, vencimento: sugerido.certeza === 'generica' ? null : sugerido.vencimento } : null,
    publicacao: disp ? { publicacao: informada, vencimento: vence, refaz_ia: !!(i.ia_sugestao && !i.ia_sugestao.erro) } : null,
    corrigida: { dias: regra.dias, dias_uteis: regra.dias_uteis, generica: regra.certeza === 'generica', primeira_publicacao: primeira },
  };
}

/** A data que ordena a linha: a do prazo criado ou a sugerida. Palpite genérico não é data. */
const diaDa = (prazos, sugerido) => prazos?.[0]?.vencimento ?? (sugerido?.certeza === 'generica' ? null : sugerido?.vencimento ?? null);

function ordemPendente(hoje) {
  const peso = (x) => (!x.dia ? '1' : diasEntre(hoje, x.dia) <= DIAS_URGENTE ? `0${x.dia}` : `2${x.dia}`);
  return (a, b) => peso(a).localeCompare(peso(b)) || String(a.i.data_disponibilizacao).localeCompare(String(b.i.data_disponibilizacao)) || a.i.id - b.i.id;
}

/**
 * Quando há mais do que cabe na tela: primeiro o que vence de hoje em diante, depois o sem data (do mais novo) e só
 * então o vencido (do mais recente). Assim uma fila velha acumulada nunca esconde o que ainda vai vencer.
 */
function cortar(lista, hoje) {
  if (lista.length <= MAXIMO_NA_FILA) return [...lista];
  const grupo = (x) => (!x.dia ? 1 : x.dia >= hoje ? 0 : 2);
  return [...lista].sort((a, b) => grupo(a) - grupo(b)
    || (grupo(a) === 0 ? a.dia.localeCompare(b.dia) : grupo(a) === 2 ? b.dia.localeCompare(a.dia) : String(b.i.data_disponibilizacao).localeCompare(String(a.i.data_disponibilizacao)))
    || b.i.id - a.i.id).slice(0, MAXIMO_NA_FILA);
}

const liso = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const diaBr = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const DATA_DIGITADA = /^(\d{1,2})\/(\d{1,2})(\/\d{4})?$/;

/** A busca da tela, feita aqui quando a lista não cabe inteira (o mesmo critério de `acha`, no painel). */
async function casam(lista, buscas) {
  const termos = buscas.map((b) => liso(b).trim()).filter(Boolean);
  if (!termos.length || !lista.length) return lista;
  const extra = new Map((await linhas(`SELECT i.id, left(coalesce(i.texto, ''), 6000) AS texto, o.numero || '/' || o.uf AS oab,
      (SELECT string_agg(c.nome, ' ') FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = i.processo_id) AS clientes,
      (SELECT string_agg(pp.nome, ' ') FROM processo_partes pp WHERE pp.processo_id = i.processo_id) AS partes
    FROM intimacoes i LEFT JOIN oabs_monitoradas o ON o.id = i.oab_id WHERE i.id = ANY($1::int[])`, [lista.map((x) => x.i.id)])).map((e) => [e.id, e]));
  return lista.filter((x) => {
    const i = x.i, e = extra.get(i.id) || {};
    const numeros = [i.numero_cnj || i.numero_limpo, e.oab || ''];
    const tudo = liso([e.clientes, e.partes, ...(i.destinatarios || []).map((d) => d?.nome),
      textoParaLer(e.texto || '').replace(/\s+/g, ' ').slice(0, 1500), i.nome_orgao, i.nome_classe, i.tipo_documento, i.tipo_comunicacao,
      i.sigla_tribunal, ...numeros, diaBr(i.data_disponibilizacao), diaBr(i.data_publicacao), diaBr(x.dia),
      ...(x.prazos || []).map((z) => `${z.descricao} ${z.responsavel_nome ?? ''}`)].filter(Boolean).join(' '));
    return termos.every((q) => {
      const data = q.match(DATA_DIGITADA);
      if (data) return tudo.includes(`${data[1].padStart(2, '0')}/${data[2].padStart(2, '0')}${data[3] ?? ''}`);
      const numero = q.replace(/\D/g, '');
      if (numero.length >= 4 && /^[\d.\-/\s]+$/.test(q)) return numeros.some((n) => String(n).replace(/\D/g, '').includes(numero));
      return q.split(/\s+/).every((w) => tudo.includes(w));
    });
  });
}

/** Cliente, parte contrária e prazos das publicações que vão para a tela, sem uma consulta por linha. */
async function completar(escolhidas) {
  if (!escolhidas.length) return [];
  const ids = escolhidas.map((x) => x.i.id);
  const processos = [...new Set(escolhidas.map((x) => x.i.processo_id).filter(Boolean))];
  const textos = new Map((await linhas(`SELECT id, left(coalesce(texto, ''), 60000) AS texto FROM intimacoes WHERE id = ANY($1::int[])`, [ids]))
    .map((t) => [t.id, textoParaLer(t.texto)]));
  const clientes = porChave(processos.length ? await linhas(`SELECT pc.processo_id, c.id, c.nome, pc.polo FROM processo_clientes pc
    JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = ANY($1::int[]) ORDER BY c.nome`, [processos]) : [], 'processo_id');
  const partes = porChave(processos.length ? await linhas(`SELECT processo_id, polo, nome FROM processo_partes
    WHERE processo_id = ANY($1::int[]) ORDER BY id`, [processos]) : [], 'processo_id');
  const oabs = new Map((await linhas('SELECT id, numero, uf FROM oabs_monitoradas')).map((o) => [o.id, `${o.numero}/${o.uf}`]));
  const pessoas = [...new Set(escolhidas.flatMap((x) => [x.i.lida_por, x.i.ia_conferida_por]).filter(Boolean))];
  const nomes = new Map(pessoas.length ? (await linhas('SELECT id, nome FROM usuarios WHERE id = ANY($1::int[])', [pessoas])).map((p) => [p.id, p.nome]) : []);
  const config = await lerConfig();
  const iaLigada = !!(config?.fluxo_id && config.usar_ia) && (await lerIa()).provedor !== 'nenhum';
  const { feriados } = await lerAjustes();

  const leituras = new Map();
  const analises = new Map();
  for (const x of escolhidas) analises.set(x.i.id, await comDatas(analiseDa(x.i, iaLigada, nomes), x.rep?.primeira_publicacao, x.sugerido?.tribunal, feriados));
  for (const x of escolhidas) if (x.i.data_a_conferir) leituras.set(x.i.id, await leiturasDaData(x.i, x.sugerido));

  return escolhidas.map(({ i, prazos, rep, sugerido }) => {
    const texto = textos.get(i.id) || '';
    const linhaDoTexto = texto.replace(/\s+/g, ' ');
    const cli = (clientes.get(i.processo_id) || []).map((c) => ({ id: c.id, nome: c.nome, polo: c.polo }));
    const dest = (i.destinatarios || []).filter((d) => d?.nome);
    const polo = (p) => (String(p || '').toUpperCase().startsWith('A') ? 'ativo' : 'passivo');
    const outro = cli[0]?.polo === 'passivo' ? 'ativo' : cli[0]?.polo === 'ativo' ? 'passivo' : null;
    const contra = outro
      ? (partes.get(i.processo_id) || []).filter((p) => p.polo === (outro === 'ativo' ? 'AT' : 'PA')).map((p) => p.nome)
      : [];
    if (outro && !contra.length) contra.push(...dest.filter((d) => polo(d.polo) === outro).map((d) => d.nome));
    const situacao = i.data_a_conferir ? 'data' : i.possivel_repetida_de && !i.juntada_por ? 'repetida' : !i.processo_id ? 'processo' : null;
    return {
      id: i.id, numero_cnj: i.numero_cnj || i.numero_limpo, sigla_tribunal: i.sigla_tribunal, tribunal: sugerido?.tribunal ?? null,
      tipo_comunicacao: i.tipo_comunicacao, tipo_documento: i.tipo_documento, nome_orgao: i.nome_orgao, nome_classe: i.nome_classe,
      data_disponibilizacao: i.data_disponibilizacao, data_publicacao: i.data_publicacao, processo_id: i.processo_id,
      processo_responsavel: i.processo_responsavel, oab_id: i.oab_id, oab: oabs.get(i.oab_id) || null, cancelada: i.cancelada,
      fontes: i.fontes, possivel_repetida_de: i.possivel_repetida_de, juntada_por: i.juntada_por, principal_id: i.principal_id,
      data_a_conferir: i.data_a_conferir, leituras: leituras.get(i.id) || null, link: i.link, tem_certidao: i.tem_certidao,
      lida_em: i.lida_em, lida_por: i.lida_por, lida_por_nome: nomes.get(i.lida_por) || null, situacao,
      resumo: linhaDoTexto.slice(0, 300), busca: linhaDoTexto.slice(0, 1500),
      clientes: cli, contraria: [...new Set(contra)].join(', ') || null,
      partes: [...dest].sort((a, b) => polo(a.polo).localeCompare(polo(b.polo))).map((d) => d.nome),
      prazos: prazos || [], prazo_sugerido: sugerido,
      republicada: rep?.republicada ? { primeira_disponibilizacao: rep.primeira_disponibilizacao, primeira_publicacao: rep.primeira_publicacao } : null,
      ia: analises.get(i.id),
    };
  });
}

// o vencimento de cada ação é refeito na hora: uma republicação que chegou depois muda a contagem
async function comDatas(ia, inicio, tribunal, feriados) {
  if (ia.estado !== 'pronta' || !inicio) return ia;
  const acoes = [];
  for (const a of ia.acoes) {
    acoes.push(a.dias ? { ...a, vencimento: (await calcularPrazo({ inicio, dias: a.dias, diasUteis: a.dias_uteis, tribunal, feriados })).vencimento } : a);
  }
  return { ...ia, acoes };
}

/**
 * O que a tela mostra em "Análise da IA": desligada, aguardando, pronta, falhou; ou "sem", quando a IA está ligada
 * mas esta publicação não entra na leitura (sem cartão na Controladoria, cópia juntada, cancelada ou sem texto).
 */
export function analiseDa(i, ligada, nomes) {
  const a = i.ia_sugestao;
  if (a && !a.erro) {
    return { estado: 'pronta', titulo: a.titulo || null, resumo: a.resumo || null, destinatario: a.destinatario || null, analise: a.analise || null,
      acoes: a.acoes || [], atencao: a.atencao || [], conferida_em: i.ia_conferida_em, conferida_por: nomes.get(i.ia_conferida_por) || null };
  }
  const estado = a?.erro ? 'falhou' : !ligada ? 'desligada' : i.card_id && !i.principal_id && !i.cancelada && i.tem_texto ? 'aguardando' : 'sem';
  return { estado };
}

function periodo(filtros, vals) {
  const f = [];
  if (filtros.desde) { vals.push(filtros.desde); f.push(`i.data_disponibilizacao >= $${vals.length}`); }
  if (filtros.ate) { vals.push(filtros.ate); f.push(`i.data_disponibilizacao <= $${vals.length}`); }
  return f;
}

/** `situacao`: 'pendentes' ou 'resolvidas'; `desde`/`ate` filtram pela data de disponibilização. */
export async function lerFila({ situacao = 'pendentes', desde = null, ate = null, id = null, busca = [] } = {}) {
  const hoje = hojeLocal();
  // uma publicação só (o endereço ?publicacao=ID), esteja onde estiver
  if (id) {
    const i = await linha(`SELECT ${COLUNAS}, coalesce(i.lida_em, (SELECT max(z.criado_em) FROM prazos z WHERE z.intimacao_id = i.id)) AS resolvida_ts
      ${DE} WHERE i.id = $1`, [id]);
    if (!i) return { hoje, situacao, total: 0, itens: [] };
    const x = { i, prazos: (await prazosDe([i.id])).get(i.id), ...(await sugestoes([i])).get(i.id) };
    const [item] = await completar([x]);
    return { hoje, situacao, total: 1, itens: [{ ...item, resolvida_em: i.resolvida_ts ? hojeLocal(new Date(i.resolvida_ts)) : null }] };
  }
  const vals = [];
  if (situacao === 'pendentes') {
    const f = [PENDENTE, ...periodo({ desde, ate }, vals)];
    const todas = await linhas(`SELECT ${COLUNAS} ${DE} WHERE ${f.join(' AND ')}`, vals);
    const prazos = await prazosDe(todas.map((i) => i.id));
    const sug = await sugestoes(todas);
    const comDia = todas.map((i) => ({ i, prazos: prazos.get(i.id), ...sug.get(i.id) }))
      .map((x) => ({ ...x, dia: diaDa(x.prazos, x.sugerido) }));
    const achadas = await casam(comDia, busca);
    const escolhidas = cortar(achadas, hoje).sort(ordemPendente(hoje));
    return { hoje, situacao, total: achadas.length, itens: await completar(escolhidas) };
  }
  // resolvidas: lidas ou com prazo, canceladas também; as cópias que o sistema juntou sozinho ficam de fora
  const f = [`(i.lida_em IS NOT NULL OR EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id))`,
    '(i.principal_id IS NULL OR i.juntada_por IS NOT NULL)', ...periodo({ desde, ate }, vals)];
  const linhasResolvidas = await linhas(`SELECT ${COLUNAS}, count(*) OVER()::int AS total_geral,
      coalesce(i.lida_em, (SELECT max(z.criado_em) FROM prazos z WHERE z.intimacao_id = i.id)) AS resolvida_ts
    ${DE} WHERE ${f.join(' AND ')} ORDER BY resolvida_ts DESC, i.id DESC${busca.length ? '' : ` LIMIT ${MAXIMO_NA_FILA}`}`, vals);
  const prazos = await prazosDe(linhasResolvidas.map((i) => i.id));
  const sug = await sugestoes(linhasResolvidas);
  const todasResolvidas = linhasResolvidas.map((i) => {
    const x = { i, prazos: prazos.get(i.id), ...sug.get(i.id) };
    return { ...x, dia: diaDa(x.prazos, x.sugerido), resolvida: hojeLocal(new Date(i.resolvida_ts)) };
  }).sort((a, b) => b.resolvida.localeCompare(a.resolvida) || String(a.dia || '9').localeCompare(String(b.dia || '9')) || b.i.id - a.i.id);
  const achadas = await casam(todasResolvidas, busca);
  const escolhidas = achadas.slice(0, MAXIMO_NA_FILA);
  const itens = await completar(escolhidas);
  return { hoje, situacao, total: busca.length ? achadas.length : linhasResolvidas[0]?.total_geral || 0, itens: itens.map((x, n) => ({ ...x, resolvida_em: escolhidas[n].resolvida })) };
}

// ---------- limpeza da fila antiga (só o responsável) ----------
/** Quais pendentes, disponibilizadas antes de `antes`, podem ser marcadas como lidas, e o que fica. */
export async function separarFilaAntiga(antes) {
  const hoje = hojeLocal();
  const todas = await linhas(`SELECT ${COLUNAS} ${DE} WHERE ${PENDENTE} AND i.data_disponibilizacao < $1`, [antes]);
  const prazos = await prazosDe(todas.map((i) => i.id));
  const sug = await sugestoes(todas);
  const mantidas = { data_a_conferir: 0, repetida: 0, vence_de_hoje_em_diante: 0, sem_sugestao_recente: 0 };
  const ids = [];
  for (const i of todas) {
    const s = sug.get(i.id).sugerido;
    const dia = diaDa(prazos.get(i.id), s);
    if (i.data_a_conferir) mantidas.data_a_conferir++;
    else if (i.possivel_repetida_de && !i.juntada_por) mantidas.repetida++;
    else if (dia && dia >= hoje) mantidas.vence_de_hoje_em_diante++;
    else if (!dia && i.data_disponibilizacao >= somarDias(hoje, -DIAS_SEM_SUGESTAO)) mantidas.sem_sugestao_recente++;
    else ids.push(i.id);
  }
  return { antes, total: ids.length, mantidas, ids };
}

/** Marca como lidas, recalculando na hora: a prévia que a tela mostrou não manda. */
export async function limparFilaAntiga(antes, usuarioId) {
  return transacao(async () => {
    const r = await separarFilaAntiga(antes);
    const n = r.ids.length ? (await query('UPDATE intimacoes SET lida_em = now(), lida_por = $1 WHERE lida_em IS NULL AND id = ANY($2::int[])', [usuarioId, r.ids])).rowCount : 0;
    return { antes, marcadas: n, mantidas: r.mantidas };
  });
}

/** A publicação juntada ou resolvida tem prazo? */
export const temPrazo = async (id) => !!(await linha('SELECT 1 FROM prazos WHERE intimacao_id = $1 LIMIT 1', [id]));
