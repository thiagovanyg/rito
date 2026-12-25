// Regra da casa: toda busca de texto ignora acento e maiúscula ("Patricia" acha "Patrícia"; "acao" acha "Ação").
// Na API, a mesma regra está em api/src/busca.js.
export const semAcento = (v: unknown) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** o que foi digitado aparece em algum dos textos? Busca vazia = sim */
export function contem(busca: string, ...textos: unknown[]): boolean {
  const t = semAcento(busca).trim();
  return !t || textos.some((x) => semAcento(x).includes(t));
}
