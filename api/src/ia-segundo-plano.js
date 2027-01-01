// O que a análise da conversa (relato-analise.js) e a petição a partir do relato (relato-peticao.js) têm em comum (WhatsApp, etapa 9):
//   • uma fila só: um pedido por vez no servidor, sem segurar conexão do banco enquanto a IA responde;
//   • cada chamada entra em ia_gastos ANTES de sair, e nada se repete sozinho: cada tentativa custa dinheiro;
//   • dá para cancelar no meio: a chamada em curso é cortada.
import { comConta, foraDoContexto } from './db.js';
import { PROVEDORES_AGENTE, chamarModelo } from './ia-provedores.js';
import { custoDoUso, tokensDoUso } from './ia-modelos.js';
import { abrirGasto, desfazerGasto, fecharGasto } from './ia-gastos.js';

/** Parada com motivo para a tela, em português simples e sem conteúdo. */
export class Parou extends Error { constructor(motivo, situacao = 'falhou') { super(motivo); this.situacao = situacao; } }

let fila = Promise.resolve();
const emAndamento = new Set();
const controles = new Map(); // "relato:12" → AbortController
export const aguardarFila = async () => { while (emAndamento.size) await Promise.allSettled([...emAndamento]); };

/** Põe na fila. tarefa(sinal) roda fora do pedido da pessoa e trata os próprios erros. */
export function agendar(chave, tarefa) {
  const controle = new AbortController();
  controles.set(chave, controle);
  const p = foraDoContexto(() => (fila = fila.then(() => tarefa(controle.signal)).catch((e) => console.error(`IA em segundo plano (${chave}):`, e.message))));
  emAndamento.add(p);
  p.finally(() => { emAndamento.delete(p); controles.delete(chave); });
}
export const cortar = (chave) => controles.get(chave)?.abort(new Parou('Cancelada.', 'cancelada'));

// com resposta aos poucos a chamada longa não cai por silêncio; sem ela, o limite é o do Node (5 min sem resposta)
const tempoMs = (provedor) => (['claude', 'openai'].includes(provedor) ? Number(process.env.IA_ANALISE_TEMPO_MS) || 600000 : 290000);

/** Uma chamada à IA, com o gasto registrado. Devolve a resposta do provedor, ou lança Parou (com `recusa`, também quando a IA se recusa). */
export async function chamarCobrando({ contaId, provedor, modelo, cfg, sinal, gasto, estimado, recusa = null }, pedido) {
  const naConta = (fn) => comConta(contaId, fn);
  const id = await naConta(() => abrirGasto({ ...gasto, provedor, modelo, previsto: estimado }));
  let r;
  try { r = await chamarModelo({ ...cfg, tempoMs: tempoMs(provedor) }, { ...pedido, modelo, fluxo: true, sinal }); } catch (e) {
    if (e.http || e.semEnvio) await naConta(() => desfazerGasto(id)); // o provedor não aceitou: não cobra
    if (sinal.aborted) throw new Parou('Cancelada.', 'cancelada');
    if (e.http >= 500) throw new Parou(`${PROVEDORES_AGENTE[provedor].nome} está fora do ar ou com excesso de pedidos agora. Espere alguns minutos e peça de novo.`);
    throw new Parou(String(e.message || 'A IA não respondeu.').slice(0, 200));
  }
  await naConta(() => fecharGasto(id, { custo: custoDoUso(provedor, modelo, r.uso), tokens: tokensDoUso(provedor, r.uso) }));
  if (r.recusou && recusa) throw new Parou(`${PROVEDORES_AGENTE[provedor].nome} ${recusa}`, 'recusada');
  return r;
}
