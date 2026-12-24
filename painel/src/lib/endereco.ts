// O que está aberto fica no endereço (?processo=1#processos): recarregar mantém, e o "voltar" do navegador fecha o item
// e devolve à tela de antes, com os filtros dela. `#tela` diz a tela; os parâmetros abaixo, o item.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** parâmetros de item: saem do endereço quando a pessoa troca de tela pelo menu (?quadro é do menu e fica) */
export const ITENS = ['processo', 'peca', 'cliente', 'cartao', 'prazo', 'publicacao', 'compromisso', 'tarefa', 'documento', 'aba', 'sub', 'parte'] as const;
export type Item = typeof ITENS[number];

export const EVENTO_ENDERECO = 'rito:endereco';
/** só troca a tela desenhada (o endereço já foi escrito por abrirItem) */
export const EVENTO_TELA = 'rito:tela';

export function comItem(href: string, nome: Item, valor: number | string | null, tela?: string): string {
  const url = new URL(href);
  if (valor === null) url.searchParams.delete(nome); else url.searchParams.set(nome, String(valor));
  // as abas de dentro não passam de uma aba (ou de um item) para outra
  if (nome === 'aba') url.searchParams.delete('sub');
  if (nome === 'processo' || nome === 'cartao' || nome === 'peca') url.searchParams.delete('parte');
  if (tela) url.hash = `#${tela}`;
  return url.href;
}

export function semItens(href: string, tela: string): string {
  const url = new URL(href);
  for (const nome of ITENS) url.searchParams.delete(nome);
  url.hash = `#${tela}`;
  return url.href;
}

export const doEndereco = (nome: Item) => new URLSearchParams(window.location.search).get(nome);
export const numeroDoEndereco = (nome: Item) => Number(doEndereco(nome)) || null;

function escrever(href: string, estado: unknown, substituir = false) {
  if (href === window.location.href) return;
  window.history[substituir ? 'replaceState' : 'pushState'](estado, '', href);
  window.dispatchEvent(new Event(EVENTO_ENDERECO));
}

/** Abre um item: um passo novo no histórico. Com `tela`, muda também de tela. */
export function abrirItem(nome: Item, valor: number | string, tela?: string) {
  const saiuDaTela = !!tela && window.location.hash !== `#${tela}`;
  escrever(comItem(window.location.href, nome, valor, tela), { item: nome, saiuDaTela });
  if (tela) window.dispatchEvent(new CustomEvent(EVENTO_TELA, { detail: tela }));
}

/**
 * Fecha o item. Se foi aberto por cima desta mesma tela, é o mesmo que "voltar" (a lista volta como estava); se veio de
 * outra tela ou o endereço foi digitado, só tira o item e fica na tela atual.
 */
export function fecharItem(nome: Item) {
  const estado = window.history.state as { item?: string; saiuDaTela?: boolean } | null;
  if (estado?.item === nome && !estado.saiuDaTela) window.history.back();
  else escrever(comItem(window.location.href, nome, null), null, true);
}

/** ajuste que não merece passo no histórico (a aba de uma tela) */
export const trocarNoEndereco = (nome: Item, valor: string | null) => escrever(comItem(window.location.href, nome, valor), window.history.state, true);

/** troca de tela pelo menu: sem os itens da tela anterior */
export const irParaTela = (tela: string) => escrever(semItens(window.location.href, tela), null);

function useEndereco<T>(ler: () => T): T {
  const [valor, setValor] = useState(ler);
  useEffect(() => {
    const atualizar = () => setValor(ler());
    atualizar();
    window.addEventListener('popstate', atualizar);
    window.addEventListener(EVENTO_ENDERECO, atualizar);
    return () => { window.removeEventListener('popstate', atualizar); window.removeEventListener(EVENTO_ENDERECO, atualizar); };
  }, []);
  return valor;
}

/**
 * A lista continua montada (escondida) enquanto um item dela está aberto: filtros, página e rolagem voltam como estavam.
 * Devolve a função que guarda a rolagem, para chamar antes de abrir.
 */
export function useLugarDaLista(aberto: boolean, aoVoltar: () => void) {
  const rolagem = useRef(0);
  const antes = useRef(aberto);
  useLayoutEffect(() => {
    if (aberto && !antes.current) window.scrollTo(0, 0);
    if (!aberto && antes.current) { window.scrollTo(0, rolagem.current); aoVoltar(); }
    antes.current = aberto;
  }, [aberto]);
  return () => { rolagem.current = window.scrollY; };
}

/** o número do item aberto, ou null */
export const useItem = (nome: Item) => useEndereco(() => numeroDoEndereco(nome));
/**
 * A aba escolhida, ou o padrão. `aba` é a da tela; `sub`, a de dentro de uma aba; `parte`, a do item aberto (processo,
 * cartão, peça).
 */
export function useAba<T extends string>(opcoes: readonly T[], padrao: T, chave: 'aba' | 'sub' | 'parte' = 'aba'): [T, (v: T) => void] {
  const valor = useEndereco(() => doEndereco(chave));
  return [opcoes.includes(valor as T) ? valor as T : padrao, (v: T) => trocarNoEndereco(chave, v === padrao ? null : v)];
}
