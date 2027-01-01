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

// "Data a conferir": o que vence em cada uma das duas leituras da data que a fonte mandou
async function leiturasDaData(i, sugerido) {
  const { feriados } = await lerAjustes();
  const vence = async (inicio) => (await calcularPrazo({ inicio, dias: sugerido.dias, diasUteis: sugerido.dias_uteis, tribunal: sugerido.tribunal, feriados })).vencimento;
  const informada = String(i.data_disponibilizacao).slice(0, 10);
  return {
    disponibilizacao: i.data_publicacao ? { publicacao: i.data_publicacao, vencimento: await vence(i.data_publicacao) } : null,
    publicacao: disponibilizacaoDe(informada, feriados) ? { publicacao: informada, vencimento: await vence(informada) } : null,
  };
}

/** A data que ordena a linha: a do prazo criado ou a sugerida. Palpite genérico não é data. */
const diaDa = (prazos, sugerido) => prazos?.[0]?.vencimento ?? (sugerido?.certeza === 'generica' ? null : sugerido?.vencimento ?? null);

function ordemPendente(hoje) {
  const peso = (x) => (!x.dia ? '1' : diasEntre(hoje, x.dia) <= DIAS_URGENTE ? `0${x.dia}` : `2${x.dia}`);
  return (a, b) => peso(a).localeCompare(peso(b)) || String(a.i.data_disponibilizacao).localeCompare(String(b.i.data_disponibilizacao)) || a.i.id - b.i.id;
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

  const leituras = new Map();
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
      ia: analiseDa(i, iaLigada, nomes),
    };
  });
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
export async function lerFila({ situacao = 'pendentes', desde = null, ate = null, id = null } = {}) {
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
    // corta só depois de ordenar: o que vence primeiro nunca fica de fora
    const escolhidas = todas.map((i) => ({ i, prazos: prazos.get(i.id), ...sug.get(i.id) }))
      .map((x) => ({ ...x, dia: diaDa(x.prazos, x.sugerido) }))
      .sort(ordemPendente(hoje)).slice(0, MAXIMO_NA_FILA);
    return { hoje, situacao, total: todas.length, itens: await completar(escolhidas) };
  }
  // resolvidas: lidas ou com prazo, canceladas também; as cópias que o sistema juntou sozinho ficam de fora
  const f = [`(i.lida_em IS NOT NULL OR EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id))`,
    '(i.principal_id IS NULL OR i.juntada_por IS NOT NULL)', ...periodo({ desde, ate }, vals)];
  const linhasResolvidas = await linhas(`SELECT ${COLUNAS}, count(*) OVER()::int AS total_geral,
      coalesce(i.lida_em, (SELECT max(z.criado_em) FROM prazos z WHERE z.intimacao_id = i.id)) AS resolvida_ts
    ${DE} WHERE ${f.join(' AND ')} ORDER BY resolvida_ts DESC, i.id DESC LIMIT ${MAXIMO_NA_FILA}`, vals);
  const prazos = await prazosDe(linhasResolvidas.map((i) => i.id));
  const sug = await sugestoes(linhasResolvidas);
  const escolhidas = linhasResolvidas.map((i) => {
    const x = { i, prazos: prazos.get(i.id), ...sug.get(i.id) };
    return { ...x, dia: diaDa(x.prazos, x.sugerido), resolvida: hojeLocal(new Date(i.resolvida_ts)) };
  }).sort((a, b) => b.resolvida.localeCompare(a.resolvida) || String(a.dia || '9').localeCompare(String(b.dia || '9')) || b.i.id - a.i.id);
  const itens = await completar(escolhidas);
  return { hoje, situacao, total: linhasResolvidas[0]?.total_geral || 0, itens: itens.map((x, n) => ({ ...x, resolvida_em: escolhidas[n].resolvida })) };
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
