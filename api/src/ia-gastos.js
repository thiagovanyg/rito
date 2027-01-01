// O dinheiro gasto com IA no dia e o limite do escritório (WhatsApp, etapa 9; migração 843). Somam aqui a análise de conversa e
//     a petição feita a partir do relato (844); os outros agentes ainda não.
//   • a linha é gravada ANTES de cada chamada, com o valor estimado, e trocada pelo real no fim: se o Rito cair ou a chamada estourar o
//     tempo, o que pode ter sido cobrado continua contando;
//   • preço desconhecido = custo nulo ("não calculado"), nunca zero;
//   • o dia é o do fuso do escritório (a conexão já vem com ele: src/db.js). Nada aqui guarda conteúdo.
import { comoRotina, linha, query } from './db.js';
import { falha } from './http.js';
import { registrarAuditoria } from './auditoria.js';

export const TETO_PADRAO_USD = 5;
const TRAVA = 843;

/** { teto_usd, gasto_usd, reservado_usd, resta_usd, sem_preco }: o gasto de hoje, mais o que os pedidos em andamento ainda podem gastar. */
export async function limiteDoDia() {
  // como rotina: a análise de uma conversa pessoal também conta, sem que ninguém fique sabendo dela
  const r = await comoRotina(() => linha(`SELECT
    coalesce((SELECT teto_dia_usd FROM ia_limites), $1)::float8 AS teto,
    (SELECT coalesce(sum(custo_usd), 0) FROM ia_gastos WHERE criado_em >= date_trunc('day', now()))::float8 AS gasto,
    (SELECT count(*) FROM ia_gastos WHERE criado_em >= date_trunc('day', now()) AND custo_usd IS NULL)::int AS sem_preco,
    ((SELECT coalesce(sum(greatest(0, a.custo_estimado - coalesce((SELECT sum(g.custo_usd) FROM ia_gastos g WHERE g.analise_id = a.id), 0))), 0)
      FROM relato_analises a WHERE a.situacao IN ('fila', 'rodando'))
    + (SELECT coalesce(sum(greatest(0, p.custo_estimado - coalesce((SELECT sum(g.custo_usd) FROM ia_gastos g WHERE g.peticao_id = p.id), 0))), 0)
      FROM relato_peticoes p WHERE p.situacao IN ('fila', 'rodando')))::float8 AS reservado`, [TETO_PADRAO_USD]));
  return { teto_usd: r.teto, gasto_usd: r.gasto, reservado_usd: r.reservado, resta_usd: Math.max(0, r.teto - r.gasto - r.reservado), sem_preco: r.sem_preco };
}

/** Cabe no limite? estimado nulo = preço desconhecido: só passa enquanto o limite não foi atingido. IA do próprio servidor é de graça. */
export const cabeNoLimite = (l, estimado) => estimado === 0 || (estimado === null ? l.resta_usd > 0 : estimado <= l.resta_usd + 1e-9);

/** Dentro de uma transação, antes de gravar o pedido: dois pedidos ao mesmo tempo não furam o limite juntos. */
export async function exigirLimite(contaId, estimado, oQue = 'esta análise') {
  await query('SELECT pg_advisory_xact_lock($1, $2)', [TRAVA, contaId]);
  const l = await limiteDoDia();
  if (!cabeNoLimite(l, estimado)) falha(409, `O limite de gasto com IA de hoje não comporta ${oQue}. Espere até amanhã ou peça ao dono do escritório para aumentar o limite.`, { limite: l });
}

export async function salvarLimite(u, valor, req) {
  const teto = Number(String(valor ?? '').replace(',', '.'));
  if (valor === null || valor === '' || !Number.isFinite(teto) || teto < 0 || teto > 1000) falha(400, 'O limite por dia é um valor em dólares, de 0 a 1.000.');
  const antes = (await limiteDoDia()).teto_usd;
  await query(`INSERT INTO ia_limites (teto_dia_usd, atualizado_por) VALUES ($1, $2)
    ON CONFLICT (conta_id) DO UPDATE SET teto_dia_usd = $1, atualizado_por = $2, atualizado_em = now()`, [teto.toFixed(2), u.id]);
  await registrarAuditoria({ usuario: u, acao: 'agente.limite_do_dia', entidade: 'ia_limites', antes: { teto_dia_usd: antes }, depois: { teto_dia_usd: Number(teto.toFixed(2)) }, req, obrigatoria: true });
  return limiteDoDia();
}

// ---------- cada chamada ----------
export const abrirGasto = async ({ uso, analiseId = null, peticaoId = null, provedor, modelo, previsto }) => (await linha(
  'INSERT INTO ia_gastos (uso, analise_id, peticao_id, provedor, modelo, custo_usd) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [uso, analiseId, peticaoId, provedor, modelo, previsto])).id;
/** O provedor respondeu: vale o real. Sem o uso na resposta (custo nulo), a estimativa fica. */
export const fecharGasto = (id, { custo, tokens }) => query(`UPDATE ia_gastos SET custo_usd = coalesce($2, custo_usd), previsto = ($2::numeric IS NULL), tokens_entrada = $3, tokens_saida = $4 WHERE id = $1`,
  [id, custo, tokens?.entrada ?? null, tokens?.saida ?? null]);
/** O provedor recusou o pedido (ou ele nem chegou lá): não houve cobrança. */
export const desfazerGasto = (id) => query('DELETE FROM ia_gastos WHERE id = $1', [id]);

/** { custo_usd, chamadas, previsto } de um pedido. custo nulo = não calculado. */
async function gastoDe(coluna, id) {
  const r = await linha(`SELECT count(*)::int AS chamadas, count(*) FILTER (WHERE custo_usd IS NULL)::int AS sem_preco, sum(custo_usd)::float8 AS custo, bool_or(previsto) AS previsto
    FROM ia_gastos WHERE ${coluna} = $1`, [id]);
  return { chamadas: r.chamadas, custo_usd: r.sem_preco ? null : r.custo ?? 0, previsto: !!r.previsto };
}
export const gastoDaAnalise = (id) => gastoDe('analise_id', id);
export const gastoDaPeticao = (id) => gastoDe('peticao_id', id);
