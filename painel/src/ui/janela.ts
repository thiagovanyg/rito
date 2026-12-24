// Janela aberta por cima da tela: diz o nome ao leitor de tela e cuida do foco do teclado.
// Ao abrir, o foco entra na janela (ou fica no campo com autoFocus); o Tab dá a volta dentro dela; ao fechar, volta
// para onde estava.
import { useEffect, useId, useRef, useState } from 'react';

const JANELA = '[role="dialog"]';
const FOCAVEIS = 'a[href], button, input, select, textarea, summary, iframe, [tabindex]:not([tabindex="-1"])';

/** o que tinha o foco quando cada janela abriu: se ele estava em outra janela que já fechou, volta-se ao dela */
const abertaPor = new WeakMap<Element, Element | null>();

function devolver(janela: Element) {
  if (janela.isConnected) return; // a janela não fechou (em desenvolvimento o React desfaz e refaz os efeitos)
  const atual = document.activeElement;
  if (atual && atual !== document.body) return; // o foco já está em outro lugar
  let alvo = abertaPor.get(janela) ?? null;
  while (alvo && !alvo.isConnected) alvo = abertaPor.get(alvo.closest(JANELA) as Element) ?? null;
  if (alvo instanceof HTMLElement) alvo.focus({ preventScroll: true });
}

/** `janela` vai no elemento da janela; `idTitulo`, no título dela. */
export function useJanela<T extends HTMLElement = HTMLDivElement>() {
  const idTitulo = useId();
  const ref = useRef<T>(null);
  const [antes] = useState(() => document.activeElement); // lido antes de um autoFocus mudar o foco
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    abertaPor.set(el, antes);
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const tab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const itens = [...el.querySelectorAll<HTMLElement>(FOCAVEIS)].filter((x) => !x.matches(':disabled') && x.getClientRects().length);
      const primeiro = itens[0] ?? el;
      const ultimo = itens[itens.length - 1] ?? el;
      const onde = document.activeElement;
      if (e.shiftKey ? onde === primeiro || onde === el : onde === ultimo) {
        e.preventDefault();
        (e.shiftKey ? ultimo : primeiro).focus();
      }
    };
    el.addEventListener('keydown', tab);
    return () => { el.removeEventListener('keydown', tab); devolver(el); };
  }, [antes]);
  return { idTitulo, janela: { ref, role: 'dialog', 'aria-modal': true, 'aria-labelledby': idTitulo, tabIndex: -1 } as const };
}
