// Que ícone cada quadro tem no menu. A escolha fica nos ajustes do quadro (config.icone); sem escolha, o Rito sugere
// um pelo nome ou pelo setor, sem repetir o de outro quadro. O desenho de cada um está em components/iconesQuadro.ts.

export const ICONES_QUADRO = [
  ['alvo', 'Alvo'], ['foguete', 'Foguete'], ['caneta', 'Caneta'], ['enviar', 'Envio'], ['radar', 'Radar'], ['peticao', 'Petição'],
  ['martelo', 'Martelo'], ['pasta', 'Pasta'], ['moeda', 'Cifrão'], ['relogio', 'Relógio'], ['bandeira', 'Bandeira'], ['funil', 'Funil'],
  ['caixa', 'Caixa de entrada'], ['megafone', 'Megafone'], ['pessoa', 'Pessoa nova'], ['estrela', 'Estrela'], ['coracao', 'Aperto de mão'],
  ['etiqueta', 'Etiqueta'], ['calculadora', 'Calculadora'], ['quadro', 'Quadro'],
] as const;
export type IconeQuadro = typeof ICONES_QUADRO[number][0];

export const ehIconeQuadro = (v: unknown): v is IconeQuadro => ICONES_QUADRO.some(([id]) => id === v);

// a ordem importa: "Controladoria de publicações" é radar, "Protocolo / Distribuição" é envio
const PELO_NOME: Array<[RegExp, IconeQuadro]> = [
  [/monitor|controlad|publica|intima/, 'radar'], [/petic/, 'peticao'], [/protocol|distribui/, 'enviar'], [/ativa|boas.vindas|onboard/, 'foguete'],
  [/produc|redac/, 'caneta'], [/financ|cobran|recebi/, 'moeda'], [/audien/, 'martelo'], [/crm|comercial|venda|lead/, 'alvo'],
];
const PELO_SETOR: Record<string, IconeQuadro> = { comercial: 'alvo', operacional: 'pasta', juridico: 'martelo', controladoria: 'radar' };

export interface QuadroComIcone { id: number; nome: string; setor: string; config?: { icone?: string | null } }

export function iconesDosQuadros(quadros: QuadroComIcone[]): Map<number, IconeQuadro> {
  const out = new Map<number, IconeQuadro>();
  const usados = new Set<IconeQuadro>();
  for (const q of quadros) {
    const escolhido = q.config?.icone;
    if (ehIconeQuadro(escolhido)) { out.set(q.id, escolhido); usados.add(escolhido); }
  }
  for (const q of [...quadros].sort((a, b) => a.id - b.id)) {
    if (out.has(q.id)) continue;
    const nome = q.nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const sugeridos = [PELO_NOME.find(([r]) => r.test(nome))?.[1], PELO_SETOR[q.setor]].filter((x): x is IconeQuadro => !!x);
    const icone = [...sugeridos, ...ICONES_QUADRO.map(([id]) => id)].find((i) => !usados.has(i)) ?? sugeridos[0] ?? 'quadro';
    out.set(q.id, icone);
    usados.add(icone);
  }
  return out;
}
