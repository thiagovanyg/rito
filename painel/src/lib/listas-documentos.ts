// Documentos pedidos por tipo de ação (Configurações › CRM e contratos): um documento por linha, para o nome de cada um
// poder ter vírgula. "*" é a lista que vale para todos os casos.
export type Listas = Record<string, string[]>;
export const GERAL = '*';
export const NOME_GERAL = 'Todos os casos';
export const MAX_LETRAS = 120;

/** Sem linhas vazias, sem repetidos e sem tipos que ficaram vazios. */
export function limpar(listas: Listas): Listas {
  const saida: Listas = {};
  for (const [tipo, docs] of Object.entries(listas)) {
    const limpos = [...new Set(docs.map((d) => d.trim()).filter(Boolean))];
    if (tipo.trim() && limpos.length) saida[tipo.trim()] = limpos;
  }
  return saida;
}

/** Texto para ver e colar todas de uma vez: o tipo numa linha e, embaixo, "- documento". */
export const paraTexto = (listas: Listas) => Object.entries(limpar(listas))
  .map(([tipo, docs]) => [tipo === GERAL ? NOME_GERAL : tipo, ...docs.map((d) => `- ${d}`)].join('\n')).join('\n\n');

export function deTexto(texto: string): Listas {
  const listas: Listas = {};
  let tipo = GERAL;
  for (const bruta of texto.split('\n')) {
    const l = bruta.trim();
    if (!l) continue;
    const doc = l.match(/^[-•–]\s*(.*)$/);
    if (doc) (listas[tipo] ??= []).push(doc[1]);
    else tipo = l.toLowerCase() === NOME_GERAL.toLowerCase() ? GERAL : l;
  }
  return limpar(listas);
}

/** O servidor corta o que passa do limite: melhor avisar antes de salvar. */
export function erroNasListas(listas: Listas): string | null {
  for (const [tipo, docs] of Object.entries(limpar(listas))) {
    const longo = docs.find((d) => d.length > MAX_LETRAS);
    if (longo) return `Em "${tipo === GERAL ? NOME_GERAL : tipo}", o documento "${longo.slice(0, 40)}…" tem ${longo.length} letras. O máximo é ${MAX_LETRAS}.`;
  }
  return null;
}

/** Tipos para escolher na tela: a lista geral, as opções do campo e os que têm lista mas não estão no campo. */
export function tiposParaEscolher(listas: Listas, opcoes: string[]) {
  const noCampo = new Set(opcoes.map((o) => o.toLowerCase()));
  const guardado = (nome: string) => Object.keys(listas).find((k) => k.toLowerCase() === nome.toLowerCase()) ?? nome;
  const total = (tipo: string) => (limpar({ [tipo]: listas[tipo] || [] })[tipo] || []).length;
  return [
    { tipo: GERAL, rotulo: NOME_GERAL, total: total(GERAL), fora: false },
    ...opcoes.map((o) => ({ tipo: guardado(o), rotulo: o, total: total(guardado(o)), fora: false })),
    ...Object.keys(listas).filter((k) => k !== GERAL && !noCampo.has(k.toLowerCase())).map((k) => ({ tipo: k, rotulo: k, total: total(k), fora: true })),
  ];
}
