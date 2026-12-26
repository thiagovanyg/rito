// Troca de tela "Suave" (regra 13 da E14c): a tela velha some em 0,09 s; a nova entra em 0,27 s, subindo 8 px,
// um painel depois do outro (17 ms). Nada espera: a tela nova já está montada e respondendo, e a velha é só uma cópia
// sem ação, por cima, apagando. Anima apenas quando a `chave` muda (tela ou aba): dado que se atualiza não anima.
import { Component, createRef, type ReactNode } from 'react';

const SAI = 90;
const ENTRA = 270;
const PASSO = 17;
const ULTIMO = 8; // do nono painel em diante entram juntos, para tudo parar em 0,5 s
const DURACAO = SAI + ENTRA + ULTIMO * PASSO;
const CURVA = 'cubic-bezier(.22,1,.36,1)';
/** o que entra como um bloco só */
const PAINEL = '.k-grupo, .k-cartao, .k-kpi, .sl-card, .k-topo, .fx-coluna, .k-coluna-prazo';
/** presos na janela do aparelho: mexer num "pai" deles os tiraria do lugar */
const PRESO = '.fixed, .k-modal-fundo, .k-paleta-fundo, .k-tela-conversa, .k-feitos, .k-solte-aqui, [role="dialog"], [role="alertdialog"]';

const semMovimento = () => document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function blocos(raiz: Element, saida: HTMLElement[] = []): HTMLElement[] {
  for (const f of raiz.children) {
    if (!(f instanceof HTMLElement) || f.matches(PRESO)) continue;
    const painel = f.matches(PAINEL);
    if (f.querySelector(PRESO) || (!painel && f.querySelector(PAINEL))) blocos(f, saida);
    else saida.push(f);
  }
  return saida;
}

/** anima o que está na tela e o que chegar enquanto a troca dura, todos no mesmo relógio */
function entrar(raiz: HTMLElement): () => void {
  const inicio = performance.now();
  const feitos: HTMLElement[] = [];
  const animacoes: Animation[] = [];
  const animar = () => {
    const passado = performance.now() - inicio;
    if (passado >= DURACAO) return;
    // abriu uma janela dentro de um bloco que ainda está entrando: ele chega na hora, para não prender a janela
    feitos.forEach((f, i) => { if (f.querySelector(PRESO)) animacoes[i].cancel(); });
    blocos(raiz).forEach((el, ordem) => {
      if (feitos.some((f) => f.contains(el) || el.contains(f))) return;
      feitos.push(el);
      // só o quadro inicial: o final é o que o elemento já tem (um cartão translúcido continua translúcido)
      const a = el.animate([{ opacity: 0, translate: '0 8px', offset: 0 }],
        { duration: ENTRA, delay: SAI + Math.min(ordem, ULTIMO) * PASSO, easing: CURVA, fill: 'backwards' });
      a.currentTime = passado;
      // enquanto está aparecendo, o desfoque do vidro não se vê (o bloco ainda é transparente) e só pesaria
      el.dataset.entrando = '';
      a.onfinish = a.oncancel = () => { delete el.dataset.entrando; };
      animacoes.push(a);
    });
  };
  animar();
  const vigia = new MutationObserver(animar);
  vigia.observe(raiz, { childList: true, subtree: true });
  const fim = window.setTimeout(() => vigia.disconnect(), DURACAO);
  return () => { vigia.disconnect(); window.clearTimeout(fim); animacoes.forEach((a) => a.cancel()); };
}

interface Retrato { copia: HTMLElement; lugar: DOMRect; rolados: Array<[number, number, number]> }

function retratar(el: HTMLElement): Retrato {
  const rolados: Retrato['rolados'] = [];
  el.querySelectorAll('*').forEach((n, i) => { if (n.scrollTop || n.scrollLeft) rolados.push([i, n.scrollTop, n.scrollLeft]); });
  const copia = el.cloneNode(true) as HTMLElement;
  const dentro = copia.querySelectorAll('*');
  dentro.forEach((n) => {
    // sem identificadores repetidos nem grupo de opções que desmarque o da tela nova
    n.removeAttribute('id');
    n.removeAttribute('name');
    n.removeAttribute('autofocus');
    if (n.matches('iframe, video, audio, source')) { n.removeAttribute('src'); n.removeAttribute('srcdoc'); n.removeAttribute('autoplay'); }
  });
  return { copia, lugar: el.getBoundingClientRect(), rolados };
}

/** a tela velha: uma cópia parada no mesmo lugar, que não recebe clique, teclado nem leitor de tela */
function sair(destino: HTMLElement, { copia, lugar, rolados }: Retrato): () => void {
  copia.classList.add('k-troca-velha'); // sem desfoque nem desenho repetido (kit.css)
  copia.inert = true;
  copia.setAttribute('aria-hidden', 'true');
  Object.assign(copia.style, {
    position: 'fixed', top: `${lugar.top}px`, left: `${lugar.left}px`, width: `${lugar.width}px`, height: `${lugar.height}px`,
    margin: '0', pointerEvents: 'none', zIndex: '5',
  });
  destino.appendChild(copia);
  if (rolados.length) {
    const dentro = copia.querySelectorAll('*');
    for (const [i, topo, lado] of rolados) { dentro[i].scrollTop = topo; dentro[i].scrollLeft = lado; }
  }
  const tirar = () => copia.remove();
  copia.animate([{ opacity: 0 }], { duration: SAI, fill: 'forwards' }).onfinish = tirar;
  const garantia = window.setTimeout(tirar, SAI * 3);
  return () => { window.clearTimeout(garantia); tirar(); };
}

export class TrocaSuave extends Component<{ chave: string | number; className?: string; children: ReactNode }> {
  private caixa = createRef<HTMLDivElement>();
  private parar: Array<() => void> = [];

  private limpar() {
    this.parar.forEach((f) => f());
    this.parar = [];
  }

  getSnapshotBeforeUpdate(antes: Readonly<{ chave: string | number }>): Retrato | null {
    const el = this.caixa.current;
    if (antes.chave === this.props.chave || !el || semMovimento()) return null;
    this.limpar();
    return retratar(el);
  }

  componentDidUpdate(_antes: unknown, _estado: unknown, retrato?: Retrato | null) {
    const el = this.caixa.current;
    if (!retrato || !el?.parentElement) return;
    this.parar = [sair(el.parentElement, retrato), entrar(el)];
  }

  componentWillUnmount() { this.limpar(); }

  render() {
    return <div ref={this.caixa} className={this.props.className}>{this.props.children}</div>;
  }
}
