// Regras de tela do cartão de quadro (E14c, passo 3): o que o prazo escreve, a cor da faixa da fase, a ordem
// escolhida por pessoa e como mostrar uma mudança que ainda está nos 5 segundos do "Desfazer".
// A ordem e a contagem de verdade são da API (ela olha todos os cartões); aqui não se reordena nada.
import type { Card } from './api-fluxos.ts';
import { semaforoDoCard, type CorSemaforo } from './semaforo.ts';

export const DIAS_URGENTE = 3;

export const ORDENS = [
  ['prazo', 'Prazo mais próximo'],
  ['sem_prazo', 'Sem prazo primeiro'],
  ['novos', 'Criação: mais novos'],
  ['antigos', 'Criação: mais antigos'],
] as const;
export type Ordem = typeof ORDENS[number][0];

export interface PrazoNoCartao {
  texto: string;
  completo: string;
  cor: CorSemaforo;
  /** ninguém conferiu o prazo desta publicação */
  conferir: boolean;
}

/** A única linha de prazo do cartão. `dias` = dias até o prazo que vale (null = nenhuma data). Sem prazo, nada. */
export function prazoNoCartao(dias: number | null, card: { prazo_a_conferir?: boolean }, fase: { conclusao?: boolean; perda?: boolean } = {}): PrazoNoCartao | null {
  if (card.prazo_a_conferir) {
    if (dias !== null && dias <= DIAS_URGENTE) {
      const s = semaforoDoCard(dias);
      return { texto: `${s.rotulo} · Definir prazo`, completo: `${s.completo}, mas ninguém conferiu este prazo ainda`, cor: s.cor, conferir: true };
    }
    return { texto: 'Definir prazo', completo: 'Ninguém conferiu o prazo deste cartão ainda', cor: 'neutro', conferir: true };
  }
  if (dias === null) return null;
  const s = semaforoDoCard(dias, fase);
  return { texto: s.rotulo, completo: s.completo, cor: s.cor, conferir: false };
}

/** A linha menor do cartão: a tarefa aberta que vence primeiro. Vermelha só se atrasou ou se passa do prazo fatal. */
export function tarefaNoCartao(card: Pick<Card, 'tarefa' | 'prazo_fatal' | 'prazo_a_conferir'>, hoje: string): { texto: string; alerta: boolean } | null {
  const t = card.tarefa;
  if (!t) return null;
  const quem = [t.responsavel_nome?.split(' ')[0], t.abertas > 1 ? `+ ${t.abertas - 1}` : ''].filter(Boolean).map((x) => ` · ${x}`).join('');
  if (!t.vencimento) return { texto: `Tarefa sem vencimento${quem}`, alerta: false };
  const v = t.vencimento.slice(0, 10);
  const dm = v.slice(5).split('-').reverse().join('/');
  const atrasada = v < hoje;
  const passa = !card.prazo_a_conferir && !!card.prazo_fatal && v > card.prazo_fatal.slice(0, 10);
  return { texto: `Tarefa ${atrasada ? `venceu ${dm}` : v === hoje ? 'vence hoje' : `vence ${dm}`}${passa ? ', depois do fatal' : ''}${quem}`, alerta: atrasada || passa };
}

/** Campos de formulário que o topo do cartão já mostra: o prazo fatal e o palpite da IA. */
export const CAMPO_FATAL = 'prazo_peticao';
export const CAMPOS_DO_TOPO = [CAMPO_FATAL, 'data_prazo_ia'];
/** O prazo já está definido (ou, em publicação, conferido)? Então a fase não o pede de novo. */
export const prazoResolvido = (c: Pick<Card, 'publicacao' | 'prazo' | 'prazo_a_conferir'>) => (c.publicacao ? !c.prazo_a_conferir : !!c.prazo);

/** Cor quase preta some no tema escuro. */
const quasePreta = (cor: string) => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(cor);
  return !!m && Math.max(...m.slice(1).map((x) => parseInt(x, 16))) < 85;
};

/** Cor da faixa da fase. No quadro da Controladoria tudo é cinza; cor quase preta também vira cinza. */
export function corDaFase(cor: string | null | undefined, setor: string): string {
  return setor === 'controladoria' || !cor || quasePreta(cor) ? 'var(--sem-cinza)' : cor;
}

/** Para onde o cartão pode ir a partir da fase dele. */
export function destinos<F extends { id: number; ativo: boolean }>(
  fases: F[], de: number, restringir: boolean | undefined, transicoes: Array<{ de: number; para: number }>,
): F[] {
  return fases.filter((f) => f.ativo && f.id !== de && (!restringir || transicoes.some((t) => t.de === de && t.para === f.id)));
}

/** A fase que a seta sugere: a primeira permitida depois da atual; sem nenhuma adiante, a primeira permitida. */
export function proximaFase<F extends { id: number }>(fases: F[], de: number, permitidas: F[]): F | undefined {
  const depois = new Set(fases.slice(fases.findIndex((f) => f.id === de) + 1).map((f) => f.id));
  return permitidas.find((f) => depois.has(f.id)) ?? permitidas[0];
}

export function parteDoCartao(c: Pick<Card, 'cliente_nome' | 'valores'>): string | null {
  const nome = c.cliente_nome || c.valores.nome_completo || String(c.valores.partes_envolvidos ?? '').split(';')[0].trim();
  return nome ? String(nome) : null;
}

// ---------- o que cada pessoa escolheu em cada quadro (fica no navegador) ----------
const ler = (chave: string): unknown => {
  try { return JSON.parse(localStorage.getItem(chave) || 'null'); } catch { return null; }
};
const gravar = (chave: string, v: unknown) => { try { localStorage.setItem(chave, JSON.stringify(v)); } catch { /* sem armazenamento */ } };
const chaveOrdem = (usuario: number, quadro: number) => `rito-quadro-ordem:${usuario}:${quadro}`;
const chaveEscondidas = (usuario: number, quadro: number) => `rito-quadro-escondidas:${usuario}:${quadro}`;

export function ordemSalva(usuario: number, quadro: number): Ordem {
  const v = ler(chaveOrdem(usuario, quadro));
  return ORDENS.some(([id]) => id === v) ? v as Ordem : 'prazo';
}
export const salvarOrdem = (usuario: number, quadro: number, ordem: Ordem) => gravar(chaveOrdem(usuario, quadro), ordem);
export function escondidasSalvas(usuario: number, quadro: number): number[] {
  const v = ler(chaveEscondidas(usuario, quadro));
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
}
export const salvarEscondidas = (usuario: number, quadro: number, fases: number[]) => gravar(chaveEscondidas(usuario, quadro), fases);

// ---------- mudanças esperando o "Desfazer" ----------
export interface Mudanca { card: Card; para?: number; arquivar?: boolean }
export interface Coluna { cards: Card[]; quantidade: number; urgentes: number; soma?: number }

/**
 * Como o quadro fica com as mudanças que ainda não foram gravadas. Só mexe no que ainda está no lugar antigo:
 * aplicar de novo depois de o servidor já ter gravado não conta o cartão duas vezes.
 */
export function aplicarMudancas(
  colunas: Record<number, Coluna | 'erro'>, mudancas: Mudanca[], hoje: string,
  opcoes: { fechada: (fase: number) => boolean; valorDe?: (c: Card) => number },
): Record<number, Coluna | 'erro'> {
  let out = colunas;
  const conta = (c: Card, fase: number) => (!opcoes.fechada(fase) && c.prazo_efetivo && c.prazo_efetivo <= hoje ? 1 : 0);
  const valor = (c: Card) => opcoes.valorDe?.(c) ?? 0;
  const urgente = (c: Card) => !c.fase_fechada && !!c.prazo_efetivo && diasEntre(hoje, c.prazo_efetivo) <= DIAS_URGENTE;
  for (const m of mudancas) {
    const de = m.card.fase_id;
    const origem = out[de];
    if (!origem || origem === 'erro') continue;
    const card = origem.cards.find((c) => c.id === m.card.id);
    if (!card || (!m.arquivar && (m.para === undefined || m.para === de))) continue;
    out = { ...out, [de]: {
      cards: origem.cards.filter((c) => c.id !== card.id), quantidade: origem.quantidade - 1,
      urgentes: origem.urgentes - conta(card, de), soma: origem.soma === undefined ? undefined : origem.soma - valor(card),
    } };
    const destino = m.arquivar ? undefined : out[m.para!];
    if (!destino || destino === 'erro') continue;
    const fechada = opcoes.fechada(m.para!);
    const novo: Card = { ...card, fase_id: m.para!, fase_fechada: fechada, vence_na_fase_em: null, formulario_pendente: false,
      ...(fechada ? { prazo_a_conferir: false } : {}) };
    // logo depois dos urgentes; um urgente vai para o topo
    const posicao = urgente(novo) ? 0 : destino.cards.filter(urgente).length;
    out = { ...out, [m.para!]: {
      cards: [...destino.cards.slice(0, posicao), novo, ...destino.cards.slice(posicao)], quantidade: destino.quantidade + 1,
      urgentes: destino.urgentes + conta(novo, m.para!), soma: destino.soma === undefined ? undefined : destino.soma + valor(novo),
    } };
  }
  return out;
}

const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate.slice(0, 10)}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
