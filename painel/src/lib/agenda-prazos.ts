// Onde cada prazo fatal aparece na Agenda. A lista é a mesma da tela Prazos (lib/afazeres.ts); aqui só se decide o lugar,
// sem repetir nenhum e sem deixar escondido o que é urgente: o que está atrasado, o que vence em até 3 dias fora do período
// na tela e a publicação que ninguém conferiu vão para a faixa do topo, em qualquer semana. Tarefa não entra.
import { diasAte, ehFatal, type Afazer } from './afazeres.ts';

export interface PrazosNaAgenda {
  atrasados: Afazer[];
  /** vence de hoje a 3 dias, mas o dia não está no período que se vê */
  urgentesFora: Afazer[];
  /** publicação que ninguém conferiu (com data sugerida ou sem data) */
  definir: Afazer[];
  /** dia AAAA-MM-DD → prazos confirmados daquele dia (e os cumpridos, se pedidos) */
  porDia: Map<string, Afazer[]>;
}

const porData = (a: Afazer, b: Afazer) => (a.data || '9999').localeCompare(b.data || '9999') || a.titulo.localeCompare(b.titulo, 'pt-BR');

/** `de` incluído, `ate` excluído, ambos AAAA-MM-DD */
export function separarPrazos(itens: Afazer[], hoje: string, de: string, ate: string, mostrarFeitos: boolean): PrazosNaAgenda {
  const r: PrazosNaAgenda = { atrasados: [], urgentesFora: [], definir: [], porDia: new Map() };
  const noDia = (i: Afazer) => r.porDia.set(i.data!, [...(r.porDia.get(i.data!) || []), i]);
  const noPeriodo = (d: string) => d >= de && d < ate;
  for (const i of [...itens].sort(porData)) {
    if (!ehFatal(i) || i.perdido) continue;
    if (i.feito) { if (mostrarFeitos && i.data && noPeriodo(i.data)) noDia(i); continue; }
    if (i.data && i.data < hoje) r.atrasados.push(i);
    else if (i.a_conferir) r.definir.push(i);
    else if (!i.data) r.definir.push(i);
    else if (noPeriodo(i.data)) noDia(i);
    else if (diasAte(i.data, hoje) <= 3) r.urgentesFora.push(i);
  }
  return r;
}
