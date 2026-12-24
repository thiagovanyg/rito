// Mover e arquivar cartão com "Desfazer": usado pelo quadro, pela janela de mover e pelo cartão aberto.
import { adiados } from './adiados.ts';
import { fluxosApi, type Card, type DadosMover } from './api-fluxos.ts';

/**
 * Deixa a mudança de fase esperando o "Desfazer" e, ao mesmo tempo, pede ao servidor para conferir se ela pode
 * ser feita. Se não puder (falta campo, passagem não permitida...), tira da espera e devolve o erro na hora.
 */
export async function moverComDesfazer(card: Card, para: { id: number; nome: string }, corpo: Omit<DadosMover, 'fase_id' | 'simular'> = {}) {
  await adiados.gravarDoCartao(card.id);
  const dados = { ...corpo, fase_id: para.id };
  const espera = adiados.adiar({
    texto: `Movido para “${para.nome}”: ${card.titulo}`,
    mudancas: [{ card, para: para.id }],
    gravar: () => fluxosApi.mover(card.id, dados, { aoSair: true }),
  });
  try {
    await fluxosApi.mover(card.id, { ...dados, simular: true });
  } catch (e) {
    adiados.desfazer(espera);
    throw e;
  }
}

export async function arquivarComDesfazer(card: Card) {
  await adiados.gravarDoCartao(card.id);
  adiados.adiar({
    texto: `Arquivado: ${card.titulo}`,
    mudancas: [{ card, arquivar: true }],
    gravar: () => fluxosApi.arquivar(card.id, true, { aoSair: true }),
  });
}
