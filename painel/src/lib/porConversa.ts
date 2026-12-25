// O que ainda não foi enviado (texto, anexo, mensagem ou nota) é de cada conversa: trocar de conversa não leva
// junto, senão iria para a pessoa errada.
import { useCallback, useState } from 'react';

export type Troca<T> = T | ((atual: T) => T);

/** número da conversa (WhatsApp) ou nome da sala (chat interno) */
export type Chave = number | string;

export const daConversa = <T>(mapa: Record<Chave, T>, id: Chave, inicial: T): T => (id in mapa ? mapa[id] : inicial);

export const trocarDe = <T>(mapa: Record<Chave, T>, id: Chave, troca: Troca<T>, inicial: T): Record<Chave, T> => ({
  ...mapa,
  [id]: typeof troca === 'function' ? (troca as (atual: T) => T)(daConversa(mapa, id, inicial)) : troca,
});

/**
 * Como o useState, um valor por conversa. A função de trocar fica presa à conversa em que foi criada: um envio que
 * termina depois de a pessoa mudar de conversa limpa a conversa certa. `inicial` tem de ser um valor simples.
 */
export function usePorConversa<T>(id: Chave | null, inicial: T): [T, (v: Troca<T>) => void] {
  const [mapa, setMapa] = useState<Record<Chave, T>>({});
  const chave = id ?? 0;
  const trocar = useCallback((v: Troca<T>) => setMapa((m) => trocarDe(m, chave, v, inicial)), [chave]);
  return [daConversa(mapa, chave, inicial), trocar];
}
