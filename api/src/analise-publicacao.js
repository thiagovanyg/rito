// Análise da IA de uma publicação: um lugar só para guardar o que a IA respondeu, venha da leitura da Controladoria
// ou de um agente futuro. A resposta é tratada como texto de fora: só entram os campos conhecidos, cortados no
// tamanho; as datas são contas do Rito (as que vierem são descartadas) e a base legal é conferida no acervo.
import { linha, linhas, query } from './db.js';
import { revelar } from './sigilo.js';
import { republicacaoDa } from './rotas-intimacoes.js';
import { anosDoPrazo, calendarioDoTribunal } from './calendarios.js';
import { calcularVencimento, dataValida } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { consultarLegislacaoSeHouver } from './legislacao.js';
import { aoMudarCard } from './fluxos.js';
import { catalogo, gravar } from './rotas-fluxos.js';
import { valoresDoCartao } from './controladoria.js';

export const DESTINATARIOS = ['nosso', 'ambas', 'contraria', 'incerto'];
const MAX_ACOES = 8;
const MAX_ATENCAO = 6;
const br = (d) => d.split('-').reverse().join('/');

const texto = (v, max, mapa) => {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  return (mapa ? revelar(t, mapa) : t).slice(0, max);
};
const diasDe = (v) => {
  const n = typeof v === 'string' && /^\s*\d{1,3}\s*$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n > 0 && n <= 180 ? n : null;
};

/** Do texto (ou objeto) que a IA devolveu, só o que o Rito aceita. Sem resumo, não há análise: null. */
export function lerResposta(gerado, mapa) {
  let j = gerado;
  try { if (typeof j === 'string') j = JSON.parse(j.match(/\{[\s\S]*\}/)[0]); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  const t = (v, max) => texto(v, max, mapa);
  if (!t(j.resumo, 600)) return null;
  const acoes = (Array.isArray(j.acoes) ? j.acoes : [])
    .map((a) => ({ o_que: t(a?.o_que, 160), dias: diasDe(a?.dias), dias_uteis: a?.dias_uteis !== false, base: t(a?.base, 160) }))
    .filter((a) => a.o_que).slice(0, MAX_ACOES);
  const dias = diasDe(j.dias);
  const r = { titulo: t(j.titulo, 100), resumo: t(j.resumo, 600), tipo_ato: t(j.tipo_ato, 80), tem_prazo: !!j.tem_prazo || !!dias || acoes.some((a) => a.dias),
    dias, dias_uteis: j.dias_uteis !== false, fase: t(j.fase, 40) };
  const d = j.destinatario;
  if (d && typeof d === 'object') r.destinatario = { para: DESTINATARIOS.includes(d.para) ? d.para : 'incerto', quem: t(d.quem, 200), porque: t(d.porque, 300) };
  if (t(j.analise, 3000)) r.analise = t(j.analise, 3000);
  if (acoes.length) r.acoes = acoes;
  const atencao = (Array.isArray(j.atencao) ? j.atencao : []).map((x) => t(x, 300)).filter(Boolean).slice(0, MAX_ATENCAO);
  if (atencao.length) r.atencao = atencao;
  return r;
}

// "Prazo fixado no despacho" não cita lei: não há o que conferir (nem selo)
const CITA_LEI = /\b(art\.?|artigo|lei|decreto|s[úu]mula|c[óo]digo|CPC|CPP|CLT|CF|CC|CDC|CTN)\b|§/i;
async function verificar(base) {
  if (!base || !CITA_LEI.test(base)) return null;
  const r = await consultarLegislacaoSeHouver('conferir', { blocos: [{ texto: base }] });
  return !!r?.citacoes?.length && r.citacoes.every((c) => c.nivel === 'ok'); // sem acervo: "Não verificado"
}

/**
 * Guarda a análise de uma publicação. `resposta`: o que a IA devolveu (texto ou objeto); vazia ou ilegível conta como
 * falha, sem apagar uma análise boa que já exista. `mapa`: os marcadores de sigilo usados na ida (src/sigilo.js).
 * Chamar dentro da conta do escritório (comConta). Devolve se guardou.
 */
export async function guardarAnalise(id, resposta, { mapa } = {}) {
  const r = lerResposta(resposta, mapa);
  if (!r) {
    await query(`UPDATE intimacoes SET ia_sugestao = jsonb_build_object('erro', true, 'tentativas', coalesce((ia_sugestao ->> 'tentativas')::int, 0) + 1)
      WHERE id = $1 AND (ia_sugestao IS NULL OR ia_sugestao ? 'erro')`, [id]);
    return false;
  }
  const i = await linha(`SELECT i.*, i.data_disponibilizacao::text AS data_disponibilizacao, i.data_publicacao::text AS data_publicacao,
    p.tribunal AS tribunal_processo FROM intimacoes i LEFT JOIN processos p ON p.id = i.processo_id WHERE i.id = $1`, [id]);
  if (!i) return false;

  // o vencimento é conta do Rito (calendário forense), não da IA; republicada conta da 1ª publicação
  const inicio = (await republicacaoDa(i)).primeira_publicacao;
  const tribunal = i.tribunal_processo || String(i.sigla_tribunal || '').toLowerCase() || null;
  const { feriados } = await lerAjustes();
  const vence = async (dias, uteis) => {
    if (!dias || !dataValida(String(inicio))) return null;
    const calendario = tribunal ? await calendarioDoTribunal(tribunal, anosDoPrazo(inicio, dias)) : null;
    return calcularVencimento(inicio, dias, { diasUteis: uteis, feriados, calendario });
  };
  for (const a of r.acoes || []) {
    a.vencimento = await vence(a.dias, a.dias_uteis);
    a.verificado = await verificar(a.base);
  }
  // o prazo principal é o da ação que vence primeiro
  const primeira = (r.acoes || []).filter((a) => a.vencimento).sort((a, b) => a.vencimento.localeCompare(b.vencimento))[0];
  // se a IA disser um prazo principal que vence antes de todas as ações, ele vale: nunca o mais tarde
  const dito = await vence(r.dias, r.dias_uteis);
  const usaAcao = primeira && (!dito || primeira.vencimento <= dito);
  if (usaAcao) Object.assign(r, { dias: primeira.dias, dias_uteis: primeira.dias_uteis, titulo: r.titulo || primeira.o_que });
  const vencimento = usaAcao ? primeira.vencimento : dito;

  await query('UPDATE intimacoes SET ia_sugestao = $2, ia_conferida_em = NULL, ia_conferida_por = NULL WHERE id = $1',
    [id, JSON.stringify({ ...r, vencimento, inicio })]);
  await preencherCartao(i, r, vencimento);
  return true;
}

/** O cartão da Controladoria recebe o resumo e a sugestão; o que uma pessoa já preencheu não é trocado. */
async function preencherCartao(i, r, vencimento) {
  const card = i.card_id && await linha('SELECT id, fluxo_id, valores FROM cards WHERE id = $1 AND NOT arquivado', [i.card_id]);
  if (!card) return;
  const aviso = i.data_a_conferir ? '\nATENÇÃO: a data desta publicação ainda não foi conferida.' : '';
  const prazo = r.tem_prazo ? (vencimento ? `Prazo sugerido: ${r.dias} dias ${r.dias_uteis ? 'úteis' : 'corridos'}, até ${br(vencimento)}.` : 'Há prazo, mas não deu para sugerir a data: confira.') : 'Não identificou prazo: confira.';
  const novos = valoresDoCartao(await catalogo(), {
    data_prazo_ia: vencimento, titulo_resumo_ato: r.titulo, resumo_do_texto: `[Sugerido pela IA] ${r.resumo}`,
    analise_ia: `[Sugerido pela IA, ainda não conferido]\nAto: ${r.tipo_ato || '—'}\n${prazo}\nFase sugerida: ${r.fase || '—'}${aviso}`,
  });
  for (const k of Object.keys(novos)) if (card.valores[k] !== undefined) delete novos[k];
  await gravar(card.id, { valores: { ...card.valores, ...novos } });
  await aoMudarCard(Object.keys(novos).map((chave) => ({ tipo: 'campo', card_id: card.id, fluxo_id: card.fluxo_id, dados: { chave } })))
    .catch((e) => console.error('Controladoria (automação):', e.message));
}
