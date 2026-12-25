// O que está aberto fica no endereço (?processo=1#processos): recarregar mantém, e o "voltar" do navegador fecha o item
// e devolve à tela de antes, com os filtros dela. `#tela` diz a tela; os parâmetros abaixo, o item.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** parâmetros de item: saem do endereço quando a pessoa troca de tela pelo menu (?quadro é do menu e fica) */
export const ITENS = ['processo', 'peca', 'cliente', 'cartao', 'prazo', 'publicacao', 'compromisso', 'tarefa', 'documento', 'conversa', 'aba', 'sub', 'parte', 'ver'] as const;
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

/**
 * O endereço de um item. Com `tela`, a pessoa está indo para lá: o que estava aberto (a janela do prazo ou do cartão, o
 * item da outra tela) sai junto, senão ficaria por cima. Na mesma tela, a aba escolhida fica.
 */
export function paraItem(href: string, nome: Item, valor: number | string, tela?: string): string {
  if (!tela) return comItem(href, nome, valor);
  const url = new URL(semItens(href, tela));
  const antes = new URL(href);
  if (antes.hash === `#${tela}`) for (const n of ['aba', 'sub'] as const) { const v = antes.searchParams.get(n); if (v) url.searchParams.set(n, v); }
  return comItem(url.href, nome, valor, tela);
}

export const doEndereco = (nome: Item) => new URLSearchParams(window.location.search).get(nome);
export const numeroDoEndereco = (nome: Item) => Number(doEndereco(nome)) || null;

// ---------- texto não salvo: sair pergunta antes ----------
type Perde = (novoHref: string, voltando: boolean) => boolean;
interface Guarda { perde: Perde; perguntar: () => Promise<boolean> }
const guardas: Guarda[] = [];
/** onde a pessoa está: o "voltar" do navegador muda o endereço antes de avisar, e é preciso saber desfazer */
let atual = { href: '', estado: null as unknown };
/** quem muda o endereço por conta própria (fora deste arquivo) chama depois de mudar */
export const anotarEndereco = () => { atual = { href: window.location.href, estado: window.history.state }; };
let semPergunta = false; // o próximo "voltar" já foi confirmado (ou é o fechar da própria janela)
let perguntando = false;

const quemPerde = (href: string, voltando: boolean) => [...guardas].reverse().find((g) => g.perde(href, voltando));
/** Faz `seguir` se não houver texto não salvo no caminho, ou depois que a pessoa aceitar perder. */
export function sePuder(href: string, seguir: () => void, voltando = false) {
  const g = quemPerde(href, voltando);
  if (!g) return seguir();
  if (perguntando) return;
  perguntando = true;
  void g.perguntar().then((ok) => { if (ok) seguir(); }).finally(() => { perguntando = false; });
}

function aoVoltar(e: Event) {
  const jaConfirmado = semPergunta;
  semPergunta = false;
  if (jaConfirmado || !atual.href || !quemPerde(window.location.href, true)) { anotarEndereco(); return; }
  // volta o endereço para onde estava e só então pergunta; as telas nem ficam sabendo
  e.stopImmediatePropagation();
  const destino = window.location.href;
  window.history.pushState(atual.estado, '', atual.href);
  sePuder(destino, () => { semPergunta = true; window.history.back(); }, true);
}
// primeiro da fila: este arquivo carrega antes de qualquer tela
if (typeof document !== 'undefined') { anotarEndereco(); window.addEventListener('popstate', aoVoltar, true); }

/**
 * `perde` diz se há texto não salvo que sumiria ao ir para o endereço novo (`voltando`: pelo "voltar" do navegador);
 * `perguntar`, se a pessoa aceita perder.
 */
export function useTextoNaoSalvo(perde: Perde, perguntar: () => Promise<boolean>) {
  const agora = useRef({ perde, perguntar });
  agora.current = { perde, perguntar };
  useEffect(() => {
    const g: Guarda = { perde: (href, voltando) => agora.current.perde(href, voltando), perguntar: () => agora.current.perguntar() };
    guardas.push(g);
    return () => { guardas.splice(guardas.indexOf(g), 1); };
  }, []);
}

function escrever(href: string, estado: unknown, substituir = false) {
  if (href === window.location.href) return;
  window.history[substituir ? 'replaceState' : 'pushState'](estado, '', href);
  anotarEndereco();
  window.dispatchEvent(new Event(EVENTO_ENDERECO));
}

/** Abre um item: um passo novo no histórico. Com `tela`, muda também de tela. */
export function abrirItem(nome: Item, valor: number | string, tela?: string) {
  const href = paraItem(window.location.href, nome, valor, tela);
  const abrir = () => {
    // com uma janela por cima, fechar o item não pode "voltar" para ela
    const saiuDaTela = !!tela && (window.location.hash !== `#${tela}` || !!(doEndereco('prazo') || doEndereco('cartao')));
    escrever(href, { item: nome, saiuDaTela });
    if (tela) window.dispatchEvent(new CustomEvent(EVENTO_TELA, { detail: tela }));
  };
  if (tela) sePuder(href, abrir); else abrir();
}

/**
 * Fecha o item. Se foi aberto por cima desta mesma tela, é o mesmo que "voltar" (a lista volta como estava); se veio de
 * outra tela ou o endereço foi digitado, só tira o item e fica na tela atual.
 */
export function fecharItem(nome: Item) {
  const estado = window.history.state as { item?: string; saiuDaTela?: boolean } | null;
  if (estado?.item === nome && !estado.saiuDaTela) { semPergunta = true; window.history.back(); }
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

/**
 * O recorte pedido por outra tela (?ver=atrasados#prazos): quem clica num número dos Dashboards chega à lista já filtrada.
 * Fica no endereço para recarregar manter e o "voltar" desfazer. Devolve também como tirar.
 */
export function useVer(): [string | null, () => void] {
  return [useEndereco(() => doEndereco('ver')), () => trocarNoEndereco('ver', null)];
}

/** o número do item aberto, ou null */
export const useItem = (nome: Item) => useEndereco(() => numeroDoEndereco(nome));
/** o item aberto quando ele não é um número (a sala do chat interno) */
export const useTextoDoItem = (nome: Item) => useEndereco(() => doEndereco(nome));
/**
 * A aba escolhida, ou o padrão. `aba` é a da tela; `sub`, a de dentro de uma aba; `parte`, a do item aberto (processo,
 * cartão, peça).
 */
export function useAba<T extends string>(opcoes: readonly T[], padrao: T, chave: 'aba' | 'sub' | 'parte' = 'aba'): [T, (v: T) => void] {
  const valor = useEndereco(() => doEndereco(chave));
  return [opcoes.includes(valor as T) ? valor as T : padrao, (v: T) => trocarNoEndereco(chave, v === padrao ? null : v)];
}
