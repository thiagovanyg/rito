// Regra da casa: toda busca de texto ignora acento e maiúscula ("Patricia" acha "Patrícia"). No painel, a mesma regra
// está em painel/src/lib/busca.ts.
export const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A mesma regra dentro do SQL. As maiúsculas entram na troca porque o lower() de banco em locale C não baixa "Ó". */
export const semAcentoSql = (col) => `lower(translate(${col}, 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn'))`;

/** Valor para comparar com LIKE: sem acento, e com % _ \ digitados valendo como letra. */
export const contendo = (busca) => `%${semAcento(busca).trim().replace(/[%_\\]/g, '\\$&')}%`;

const VARIANTES = { a: 'aàáâãäAÀÁÂÃÄ', e: 'eèéêëEÈÉÊË', i: 'iìíîïIÌÍÎÏ', o: 'oòóôõöOÒÓÔÕÖ', u: 'uùúûüUÙÚÛÜ', c: 'cçCÇ', n: 'nñNÑ' };
/** A mesma regra como padrão para o operador ~ do banco: quando há muito texto (mensagens), é ~15 vezes mais rápido que
 * traduzir cada linha com semAcentoSql. O que foi digitado vale como letra: nada vira comando do padrão. */
export const padraoSemAcento = (busca) => [...semAcento(busca).trim()].map((l) => {
  if (VARIANTES[l]) return `[${VARIANTES[l]}]`;
  if (!/[\p{L}\p{N}]/u.test(l)) return `\\${l}`;
  const maiuscula = l.toUpperCase();
  return maiuscula !== l && maiuscula.length === l.length ? `[${l}${maiuscula}]` : l;
}).join('');
