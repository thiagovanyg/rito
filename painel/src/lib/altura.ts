// Altura que uma parte da tela tinha da última vez, neste aparelho: enquanto os dados não chegam, o lugar já fica
// reservado e nada pula. Guarda só números (nenhum dado do escritório).
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

const CHAVE = 'rito-alturas';
type Mapa = Record<string, { largura: number; altura: number }>;

function ler(texto: string | null): Mapa {
  try { const m = JSON.parse(texto || '{}'); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; } catch { return {}; }
}

/** null = ainda não se sabe (primeira vez, ou a janela tem outra largura) */
export function alturaGuardada(texto: string | null, parte: string, largura: number): number | null {
  const a = ler(texto)[parte];
  return a && a.largura === largura && Number.isFinite(a.altura) && a.altura >= 0 ? a.altura : null;
}

export function comAltura(texto: string | null, parte: string, largura: number, altura: number): string {
  return JSON.stringify({ ...ler(texto), [parte]: { largura, altura } });
}

/** `pronto`: os dados daquela parte já chegaram (ou falharam) */
export function useAlturaLembrada(parte: string, pronto: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [altura] = useState(() => { try { return alturaGuardada(localStorage.getItem(CHAVE), parte, window.innerWidth); } catch { return null; } });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!pronto || !el || el.offsetParent === null) return; // escondida: não há o que medir
    try { localStorage.setItem(CHAVE, comAltura(localStorage.getItem(CHAVE), parte, window.innerWidth, el.offsetHeight)); } catch { /* sem armazenamento: só não lembra */ }
  }, [pronto, parte]);
  const estilo: CSSProperties | undefined = !pronto && altura ? { minHeight: altura } : undefined;
  return { ref, altura, estilo };
}
