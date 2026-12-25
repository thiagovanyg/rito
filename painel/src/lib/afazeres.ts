// Prazos e tarefas juntos (E14c, passo 4): em que coluna cada item cai, a ordem, a cor e as contagens. A lista vem
// inteira do servidor (GET /api/afazeres): as contas daqui consideram TODOS os itens.
// "prazo" é só o fatal (prazo cadastrado ou prazo fatal de cartão). A tarefa tem vencimento.
import { diaLocal } from './format.ts';
import { semaforoPorDias, type CorSemaforo, type TomPilula } from './semaforo.ts';

export type TipoAfazer = 'prazo' | 'cartao' | 'tarefa';
export interface Afazer {
  chave: string;
  tipo: TipoAfazer;
  titulo: string;
  data: string | null;
  /** publicação que ninguém conferiu: falta definir o prazo */
  a_conferir: boolean;
  feito: boolean;
  feito_em: string | null;
  /** quem cumpriu (só prazos e cartões) */
  feito_por?: number;
  perdido?: boolean;
  card_id: number | null;
  prazo_id: number | null;
  tarefa_id: number | null;
  quadro: string | null;
  fase: string | null;
  cartao?: string | null;
  /** o que o botão "Cumprir" faz para esta pessoa; null = não há (abrir o item) */
  cumprir: TipoAfazer | null;
  responsavel: { id: number; nome: string } | null;
  cliente: { id: number; nome: string } | null;
  processo: { id: number; numero_cnj: string | null } | null;
}
export interface Afazeres { hoje: string; itens: Afazer[] }

export type Coluna = 'atrasado' | 'hoje' | 'amanha' | 'ate3' | 'definir' | 'depois' | 'semdata' | 'feito';
export const COLUNAS: Array<{ id: Coluna; titulo: string; cor: CorSemaforo }> = [
  { id: 'atrasado', titulo: 'Atrasado', cor: 'vermelho' },
  { id: 'hoje', titulo: 'Hoje', cor: 'vermelho' },
  { id: 'amanha', titulo: 'Amanhã', cor: 'laranja' },
  { id: 'ate3', titulo: 'Até 3 dias', cor: 'amarelo' },
  { id: 'definir', titulo: 'Definir prazo', cor: 'amarelo' },
  { id: 'depois', titulo: 'Depois', cor: 'neutro' },
  { id: 'semdata', titulo: 'Sem data', cor: 'neutro' },
  { id: 'feito', titulo: 'Feito', cor: 'verde' },
];
const POSICAO = Object.fromEntries(COLUNAS.map((c, i) => [c.id, i])) as Record<Coluna, number>;

/** prazo fatal: o prazo cadastrado ou o do cartão */
export const ehFatal = (i: Afazer) => i.tipo !== 'tarefa';

export const diasAte = (data: string, hoje: string) => Math.round((Date.parse(`${data}T12:00:00Z`) - Date.parse(`${hoje}T12:00:00Z`)) / 86400000);

/** Publicação sem conferência com data sugerida perto entra nas colunas urgentes; sem isso, logo depois delas. */
export function colunaDe(i: Afazer, hoje: string): Coluna {
  if (i.feito) return 'feito';
  const dias = i.data ? diasAte(i.data, hoje) : null;
  if (dias !== null && dias <= 3) return dias < 0 ? 'atrasado' : dias === 0 ? 'hoje' : dias === 1 ? 'amanha' : 'ate3';
  if (i.a_conferir) return 'definir';
  return dias === null ? 'semdata' : 'depois';
}

export type Ordem = 'proximo' | 'distante' | 'titulo' | 'responsavel';
export const ORDENS: Array<{ id: Ordem; rotulo: string }> = [
  { id: 'proximo', rotulo: 'Vencimento mais próximo' },
  { id: 'distante', rotulo: 'Vencimento mais distante' },
  { id: 'titulo', rotulo: 'Nome (A a Z)' },
  { id: 'responsavel', rotulo: 'Responsável' },
];

const semFim = (d: string | null) => d || '9999-99-99';

/**
 * Em qualquer ordem: primeiro o atrasado e o que vence em até 3 dias, depois o que falta definir, depois o resto e por
 * último o feito. A ordem escolhida vale dentro de cada um desses blocos.
 */
export function ordenar(itens: Afazer[], ordem: Ordem, hoje: string): Afazer[] {
  const bloco = (i: Afazer) => {
    const p = POSICAO[colunaDe(i, hoje)];
    return p <= POSICAO.ate3 ? 0 : i.feito ? 3 : p === POSICAO.definir ? 1 : 2;
  };
  const escolhida: Record<Ordem, (a: Afazer, b: Afazer) => number> = {
    proximo: (a, b) => semFim(a.data).localeCompare(semFim(b.data)),
    distante: (a, b) => (b.data || '').localeCompare(a.data || ''),
    titulo: (a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'),
    responsavel: (a, b) => (a.responsavel?.nome || '￿').localeCompare(b.responsavel?.nome || '￿', 'pt-BR'),
  };
  return [...itens].sort((a, b) => bloco(a) - bloco(b)
    || (bloco(a) === 3 ? String(b.feito_em).localeCompare(String(a.feito_em)) : escolhida[ordem](a, b) || semFim(a.data).localeCompare(semFim(b.data)))
    || a.chave.localeCompare(b.chave, 'pt-BR', { numeric: true }));
}

/** A etiqueta da situação. "Definir prazo" nunca some: acompanha a data sugerida quando ela é próxima. */
export function etiquetaDe(i: Afazer, hoje: string): { rotulo: string; tom: TomPilula; cor: CorSemaforo; completo: string } {
  if (i.feito) return { rotulo: i.tipo === 'tarefa' ? 'Concluída' : 'Cumprido', tom: 'ok', cor: 'verde', completo: i.tipo === 'tarefa' ? 'Tarefa concluída' : 'Prazo cumprido' };
  if (i.perdido) return { rotulo: 'Perdido', tom: 'urgente', cor: 'vermelho', completo: 'Prazo perdido' };
  const s = semaforoPorDias(i.data ? diasAte(i.data, hoje) : null);
  if (!i.a_conferir) return s;
  const perto = i.data && diasAte(i.data, hoje) <= 3;
  return perto
    ? { rotulo: `${s.rotulo} · Definir prazo`, tom: s.tom, cor: s.cor, completo: `Data sugerida que ninguém conferiu: ${s.completo.toLowerCase()}` }
    : { rotulo: 'Definir prazo', tom: 'alerta', cor: 'amarelo', completo: 'Ninguém conferiu o prazo desta publicação' };
}

/**
 * O que o topo do processo e da ficha do cliente mostra: o prazo fatal em aberto mais próximo (nunca tarefa, nunca o já
 * cumprido ou perdido), quantos outros há e quantas publicações ainda estão sem data. Sem data nenhuma, o destaque é a
 * publicação a definir: nunca "nenhum prazo".
 */
export function proximoFatal(itens: Afazer[]): { item: Afazer | null; outros: number; semData: number } {
  const abertos = itens.filter((i) => ehFatal(i) && !i.feito && !i.perdido)
    .sort((a, b) => semFim(a.data).localeCompare(semFim(b.data)) || a.chave.localeCompare(b.chave, 'pt-BR', { numeric: true }));
  const item = abertos[0] ?? null;
  return { item, outros: Math.max(0, abertos.length - 1), semData: abertos.filter((i) => !i.data).length };
}

/** Os números do menu e da Home: só prazos fatais contam como urgência; tarefas têm a contagem delas. */
export function contar(itens: Afazer[], hoje: string) {
  const abertos = itens.filter((i) => !i.feito && !i.perdido);
  const com = (lista: Afazer[], f: (dias: number) => boolean) => lista.filter((i) => i.data && f(diasAte(i.data, hoje))).length;
  const prazos = abertos.filter(ehFatal);
  const tarefas = abertos.filter((i) => !ehFatal(i));
  return {
    prazosAtrasados: com(prazos, (d) => d < 0),
    prazosHoje: com(prazos, (d) => d === 0),
    prazosProximos: com(prazos, (d) => d > 0 && d <= 7),
    aDefinir: prazos.filter((i) => i.a_conferir).length,
    tarefasDoDia: com(tarefas, (d) => d <= 0),
    tarefasAtrasadas: com(tarefas, (d) => d < 0),
    tarefasFeitasHoje: itens.filter((i) => !ehFatal(i) && i.feito && diaLocal(i.feito_em) === hoje).length,
  };
}

/** subtítulo da linha: de onde é e de quem */
export const detalheDe = (i: Afazer) => [i.processo?.numero_cnj, i.cliente?.nome, i.quadro && `${i.quadro}${i.fase ? `: ${i.fase}` : ''}`]
  .filter(Boolean).join(' · ') || (i.tipo === 'tarefa' ? 'Tarefa' : '');
