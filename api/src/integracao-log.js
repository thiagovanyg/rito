// Registro das integrações (E13): o que cada serviço de fora (Google Drive, Google Agenda, ZapSign...) fez e, quando
// falhou, ONDE falhou e COMO resolver, em português simples. Alimenta a tela Integrações.
//
// Regras:
//  • nunca entra chave, token, segredo nem conteúdo de documento: o `detalhe` passa por um filtro que corta qualquer
//    campo com cara de segredo e limita o tamanho do que sobra;
//  • gravar o registro NUNCA derruba a operação que está sendo registrada (erro aqui só vai para o console);
//  • guarda no máximo 500 registros por integração por escritório (os mais velhos saem).
import { comConta, linhas, query } from './db.js';

export const INTEGRACOES = {
  google: 'Google (conexão)',
  google_drive: 'Google Drive',
  google_agenda: 'Google Agenda',
  zapsign: 'ZapSign',
  whatsapp: 'WhatsApp',
  ia: 'Inteligência artificial',
};
const MAX_POR_INTEGRACAO = 500;
const SEGREDO = /(token|secret|segredo|senha|password|chave|key|authorization|cookie|code|bearer)/i;

/** Só números, textos curtos e booleanos; campo com nome de segredo é descartado. */
export function limparDetalhe(d) {
  const saida = {};
  if (!d || typeof d !== 'object') return saida;
  for (const [k, v] of Object.entries(d).slice(0, 12)) {
    if (SEGREDO.test(k)) continue;
    if (typeof v === 'number' || typeof v === 'boolean') saida[k] = v;
    else if (typeof v === 'string') saida[k] = v.slice(0, 160);
  }
  return saida;
}

const aparar = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Anota um fato. Dentro de uma requisição ou de um trabalho de fundo com a conta ativa.
 * { integracao, nivel: 'info'|'aviso'|'erro', etapa, mensagem, dica?, detalhe?, usuarioId? }
 */
export async function registrarLog({ integracao, nivel = 'info', etapa, mensagem, dica = null, detalhe = {}, usuarioId = null }) {
  try {
    if (!Object.hasOwn(INTEGRACOES, integracao)) return;
    await query(`INSERT INTO integracao_logs (integracao, nivel, etapa, mensagem, dica, detalhe, usuario_id) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [integracao, ['info', 'aviso', 'erro'].includes(nivel) ? nivel : 'info', aparar(etapa, 120), aparar(mensagem, 400), dica ? aparar(dica, 400) : null,
        JSON.stringify(limparDetalhe(detalhe)), usuarioId]);
    await query(`DELETE FROM integracao_logs WHERE integracao = $1 AND id < COALESCE(
      (SELECT MIN(id) FROM (SELECT id FROM integracao_logs WHERE integracao = $1 ORDER BY id DESC LIMIT $2) x), 0)`, [integracao, MAX_POR_INTEGRACAO]);
  } catch (e) {
    console.error('Registro de integração:', e.message);
  }
}

/** Para trabalhos de fundo, que não estão dentro de uma requisição. */
export const registrarLogDaConta = (contaId, dados) => comConta(contaId, () => registrarLog(dados)).catch(() => {});

export async function listarLogs({ integracao = null, nivel = null, limite = 100 } = {}) {
  const onde = []; const vals = [];
  if (integracao) { vals.push(integracao); onde.push(`l.integracao = $${vals.length}`); }
  if (nivel) { vals.push(nivel); onde.push(`l.nivel = $${vals.length}`); }
  vals.push(Math.min(Math.max(Number(limite) || 100, 1), 300));
  return linhas(`SELECT l.id, l.integracao, l.nivel, l.etapa, l.mensagem, l.dica, l.detalhe, l.criado_em, u.nome AS usuario_nome
    FROM integracao_logs l LEFT JOIN usuarios u ON u.conta_id = l.conta_id AND u.id = l.usuario_id
    ${onde.length ? `WHERE ${onde.join(' AND ')}` : ''} ORDER BY l.id DESC LIMIT $${vals.length}`, vals);
}

/** Último fato e quantos erros nas últimas 24 h, por integração (para os cartões da tela). */
export async function resumoPorIntegracao() {
  const r = await linhas(`SELECT integracao,
      COUNT(*) FILTER (WHERE nivel = 'erro' AND criado_em > now() - interval '24 hours')::int AS erros_24h,
      MAX(criado_em) AS ultimo_em,
      (ARRAY_AGG(nivel ORDER BY id DESC))[1] AS ultimo_nivel
    FROM integracao_logs GROUP BY integracao`);
  return Object.fromEntries(r.map((x) => [x.integracao, x]));
}
