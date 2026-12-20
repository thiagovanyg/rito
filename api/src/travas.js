// Travas de fase (E08): o que um cartão precisa ter para ENTRAR numa fase. Conferido no ponto único por onde todo
// cartão muda de fase ou nasce (gravar/inserirCard de src/rotas-fluxos.js), então vale para pessoa, automação,
// vencimento, importação e webhook.
//   peca          → peça ligada ao cartão
//   peca_aprovada → peça aprovada por advogado, sem mudança depois da aprovação
//   protocolo     → protocolo pelo Rito (clique do advogado) ou registrado como "por fora"
import { linha } from './db.js';
import { falha } from './http.js';

// a mesma definição de "aprovada" em todo lugar: se o texto mudar, a versão anda e a aprovação deixa de valer
export const APROVADA = "p.situacao IN ('pronta', 'protocolada') AND p.aprovada_em IS NOT NULL AND p.aprovada_versao = p.versao";

export const pecaAprovadaDoCard = (cardId) => linha(`SELECT p.id, p.titulo FROM pecas p WHERE p.card_id = $1 AND ${APROVADA}
  ORDER BY p.aprovada_em DESC LIMIT 1`, [cardId]);

const FALTA = {
  peca: 'ligue uma peça ao cartão (botão "Criar peça")',
  peca_aprovada: 'um advogado precisa aprovar a versão final da peça',
  protocolo: 'o advogado precisa protocolar, ou registrar o protocolo feito por fora',
};

export async function exigirTrava(cardId, faseId) {
  const fase = await linha('SELECT nome, exige FROM fluxo_fases WHERE id = $1', [faseId]);
  if (!fase?.exige) return;
  let ok = false;
  if (cardId) {
    if (fase.exige === 'peca') ok = !!(await linha("SELECT 1 FROM pecas p WHERE p.card_id = $1 AND p.situacao <> 'arquivada' LIMIT 1", [cardId]));
    else if (fase.exige === 'peca_aprovada') ok = !!(await pecaAprovadaDoCard(cardId));
    else ok = !!(await linha('SELECT 1 FROM card_protocolos WHERE card_id = $1 LIMIT 1', [cardId]));
  }
  if (!ok) falha(409, `Para entrar em "${fase.nome}", ${FALTA[fase.exige]}.`);
}

/** Levar o cartão a uma fase de peça aprovada ou de protocolo não é ato de estagiário nem de secretaria. */
export function exigirQuemPodeFinalizar(fase, u) {
  if ((fase.exige === 'peca_aprovada' || fase.exige === 'protocolo') && (u.papel === 'estagiario' || u.papel === 'secretaria')) {
    falha(403, `Só advogado ou assistente jurídico leva o cartão para "${fase.nome}".`);
  }
}
