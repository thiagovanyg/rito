// Semáforo de cores do Rito: UM só lugar que decide vermelho, amarelo ou verde.
//   vermelho = atrasado, vence hoje ou amanhã, Radar "crítica" ou "alta"
//   amarelo  = vence em 2 a 5 dias, Radar "média"
//   verde    = cumprido, pago ou em dia (mais de 5 dias)
//   neutro   = sem prazo ou sem informação
// A cor nunca é o único sinal: toda resposta traz também o texto ("Atrasado 3d", "Hoje", "Em 4 dias").
// Não depende de rede: recebe o número de dias (use diffDiasIso de lib/format.ts) ou o nome da gravidade.

export type CorSemaforo = 'vermelho' | 'amarelo' | 'verde' | 'neutro';
export type TomPilula = 'urgente' | 'alerta' | 'ok' | undefined;

export interface SituacaoSemaforo {
  cor: CorSemaforo;
  rotulo: string;
  /** Tom já no formato da `Pilula` do kit (neutro = sem tom). */
  tom: TomPilula;
}

export const LIMITE_VERMELHO_DIAS = 1; // vence hoje ou amanhã
export const LIMITE_AMARELO_DIAS = 5; // de 2 a 5 dias

const TOM: Record<CorSemaforo, TomPilula> = { vermelho: 'urgente', amarelo: 'alerta', verde: 'ok', neutro: undefined };

function montar(cor: CorSemaforo, rotulo: string): SituacaoSemaforo {
  return { cor, rotulo, tom: TOM[cor] };
}

/** `dias` = dias até o vencimento (negativo = atrasado, 0 = hoje). `cumprido` ganha sempre o verde. */
export function semaforoPorDias(dias: number | null | undefined, opcoes: { cumprido?: boolean; rotuloCumprido?: string } = {}): SituacaoSemaforo {
  if (opcoes.cumprido) return montar('verde', opcoes.rotuloCumprido || 'Cumprido');
  if (dias === null || dias === undefined || Number.isNaN(dias)) return montar('neutro', 'Sem prazo');
  if (dias < 0) return montar('vermelho', `Atrasado ${-dias}d`);
  if (dias === 0) return montar('vermelho', 'Hoje');
  if (dias <= LIMITE_VERMELHO_DIAS) return montar('vermelho', 'Amanhã');
  if (dias <= LIMITE_AMARELO_DIAS) return montar('amarelo', `Em ${dias} dias`);
  return montar('verde', `Em ${dias} dias`);
}

/** Gravidade do Radar: crítica/alta = vermelho; média = amarelo; baixa = verde. */
export function semaforoPorGravidade(gravidade: string | null | undefined): SituacaoSemaforo {
  const g = (gravidade || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (g === 'critica' || g === 'alta') return montar('vermelho', g === 'critica' ? 'Crítica' : 'Alta');
  if (g === 'media') return montar('amarelo', 'Média');
  if (g === 'baixa') return montar('verde', 'Baixa');
  return montar('neutro', '—');
}
