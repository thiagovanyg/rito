// Tela estreita (celular): o mesmo corte em que o menu vira a barra de baixo (components/MenuLateral.css).
import { useSyncExternalStore } from 'react';

const CONSULTA = '(max-width: 767px)';
export const eCelular = () => typeof window !== 'undefined' && window.matchMedia(CONSULTA).matches;
const acompanhar = (avisar: () => void) => {
  const m = window.matchMedia(CONSULTA);
  m.addEventListener('change', avisar);
  return () => m.removeEventListener('change', avisar);
};
export const useCelular = () => useSyncExternalStore(acompanhar, eCelular);
