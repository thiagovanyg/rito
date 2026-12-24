// O cartão de uma publicação e o prazo criado a partir da mesma publicação são UM item (E14c, passo 4): uma data só, e
// cumprido num lugar aparece cumprido no outro. Havendo mais de um prazo aberto da mesma publicação, o do cartão é o que
// vence primeiro; os outros continuam como prazos separados, para nenhum sumir.
import { query, linha } from './db.js';
import { fimDoCaminho, podeConferirPrazo, selecionarCards } from './prazo-cartao.js';

const lerCartao = (cardId) => linha(`${selecionarCards({ papel: 'dono' })} WHERE c.id = $1`, [cardId]);

/** O prazo cadastrado que anda junto com o cartão (o aberto que vence primeiro). */
const prazoDoCartao = (publicacoes) => (publicacoes?.length
  ? linha(`SELECT * FROM prazos WHERE situacao = 'aberto' AND intimacao_id = ANY($1::int[]) ORDER BY vencimento, id LIMIT 1 FOR UPDATE`, [publicacoes])
  : null);

/** Conferir o prazo da publicação é acompanhar: ela passa a lida. */
export async function marcarPublicacoesLidas(card, u) {
  if (!card.publicacoes?.length) return;
  await query('UPDATE intimacoes SET lida_em = now(), lida_por = $1 WHERE lida_em IS NULL AND id = ANY($2::int[])', [u.id, card.publicacoes]);
}

/**
 * A data do cartão mudou pela mão de quem pode mexer em prazo: o prazo ligado muda junto, com registro. Quem não pode
 * não mexe no prazo cadastrado, que continua aparecendo com a data dele.
 */
export async function levarDataAoPrazo(cardId, antes, u) {
  if (!podeConferirPrazo(u)) return;
  const card = await lerCartao(cardId);
  if (!card?.prazo || card.prazo === antes) return;
  const z = await prazoDoCartao(card.publicacoes);
  if (!z || z.vencimento === card.prazo) return;
  await query(`INSERT INTO prazos_historico (prazo_id, vencimento_antes, vencimento_depois, motivo, usuario_id) VALUES ($1, $2, $3, $4, $5)`,
    [z.id, z.vencimento, card.prazo, 'Data ajustada no cartão', u.id]);
  await query('UPDATE prazos SET vencimento = $2, antes_de_reabrir = NULL WHERE id = $1', [z.id, card.prazo]);
}

/**
 * O prazo vai mudar de data (adiar) ou ser cumprido na tela de prazos: a data vai para o cartão aberto que anda com ele.
 * Sem cartão visível, nada muda no cartão, que segue mostrando a data dele.
 */
export async function levarDataAoCartao(z, data, u) {
  if (!z.intimacao_id) return;
  const ids = await linha(`SELECT coalesce((SELECT card_id FROM intimacoes WHERE id = $1),
    (SELECT card_id FROM card_eventos WHERE tipo = 'criado' AND dados->>'intimacao_id' = $1::text ORDER BY id LIMIT 1)) AS card`, [z.intimacao_id]);
  if (!ids?.card) return;
  const card = await lerCartao(ids.card);
  if (!card || card.arquivado || !card.prazo || card.prazo === data) return;
  if (card.fase_fechada && await fimDoCaminho(card.fase_id)) return;
  if ((await prazoDoCartao(card.publicacoes))?.id !== z.id) return;
  const { gravar } = await import('./rotas-fluxos.js'); // importado na hora: rotas-fluxos também usa este módulo
  await gravar(card.id, { prazo: data });
  await query(`INSERT INTO card_eventos (card_id, tipo, de, para, dados, usuario_id) VALUES ($1, 'campo', $2, $3, $4, $5)`,
    [card.id, card.prazo, data, JSON.stringify({ campo: 'prazo', conferido: true, data }), u.id]);
}

/** O cartão chegou ao fim do caminho pela mão de uma pessoa: o prazo ligado é cumprido junto. */
export async function cumprirPrazoDoCartao(cardId, faseId, u) {
  if (!podeConferirPrazo(u) || !(await fimDoCaminho(faseId))) return;
  const card = await lerCartao(cardId);
  const z = await prazoDoCartao(card?.publicacoes);
  if (!z) return;
  await query(`UPDATE prazos SET situacao = 'cumprido', cumprido_em = now(), cumprido_por = $2, cumprido_pelo_cartao = $3 WHERE id = $1`, [z.id, u.id, cardId]);
}

/** O cartão saiu do fim do caminho (ou foi desfeito): o prazo que ele cumpriu volta a ficar aberto. */
export async function reabrirPrazosDoCartao(cardId) {
  await query(`UPDATE prazos SET situacao = 'aberto', cumprido_em = NULL, cumprido_por = NULL, cumprido_pelo_cartao = NULL
    WHERE cumprido_pelo_cartao = $1 AND situacao = 'cumprido'`, [cardId]);
}
