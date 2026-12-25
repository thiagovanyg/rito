// Regra da casa: toda busca de texto ignora acento e maiúscula ("Patricia" acha "Patrícia"). No painel, a mesma regra
// está em painel/src/lib/busca.ts.
export const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** A mesma regra dentro do SQL. As maiúsculas entram na troca porque o lower() de banco em locale C não baixa "Ó". */
export const semAcentoSql = (col) => `lower(translate(${col}, 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn'))`;

/** Valor para comparar com LIKE: sem acento, e com % _ \ digitados valendo como letra. */
export const contendo = (busca) => `%${semAcento(busca).trim().replace(/[%_\\]/g, '\\$&')}%`;
