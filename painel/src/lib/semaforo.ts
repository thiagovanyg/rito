// Semáforo de cores do Rito: UM só lugar que decide a cor de prazo, tarefa, publicação e contato.
//   vermelho = vencido ou vence hoje; dado negativo; saída de dinheiro
//   laranja  = vence amanhã
//   amarelo  = vence em 2 ou 3 dias; publicação nova não lida; contato novo; peça em revisão
//   azul     = vence em mais de 3 dias; em andamento; valor a receber não vencido; peça pronta para protocolar
//   verde    = SÓ o que está feito (cumprido, concluído, pago, peça protocolada)
//   neutro   = cinza: arquivado, sem ação, sem data, gravidade baixa, peça em rascunho
// Os dias são CORRIDOS e valem só para a cor: o cálculo do vencimento é outro e não passa por aqui.
// A cor nunca é o único sinal: toda resposta traz também o texto ("Atrasado 3d", "Hoje", "Em 4 dias").
// Não depende de rede: recebe o número de dias (use diffDiasIso de lib/format.ts) ou o nome da gravidade.

export type CorSemaforo = 'vermelho' | 'laranja' | 'amarelo' | 'azul' | 'verde' | 'neutro';
export type TomPilula = 'urgente' | 'laranja' | 'alerta' | 'azul' | 'ok' | undefined;

export interface SituacaoSemaforo {
  cor: CorSemaforo;
  rotulo: string;
  /** Tom já no formato da `Pilula` e do `Kpi` do kit (neutro = sem tom). */
  tom: TomPilula;
}

export const LIMITE_AMARELO_DIAS = 3; // vence em 2 ou 3 dias; acima disso é azul

export const TOM_DA_COR: Record<CorSemaforo, TomPilula> = {
  vermelho: 'urgente', laranja: 'laranja', amarelo: 'alerta', azul: 'azul', verde: 'ok', neutro: undefined,
};

function montar(cor: CorSemaforo, rotulo: string): SituacaoSemaforo {
  return { cor, rotulo, tom: TOM_DA_COR[cor] };
}

/** `dias` = dias até o vencimento (negativo = atrasado, 0 = hoje). `cumprido` ganha sempre o verde. */
export function semaforoPorDias(dias: number | null | undefined, opcoes: { cumprido?: boolean; rotuloCumprido?: string } = {}): SituacaoSemaforo {
  if (opcoes.cumprido) return montar('verde', opcoes.rotuloCumprido || 'Cumprido');
  if (dias === null || dias === undefined || Number.isNaN(dias)) return montar('neutro', 'Sem prazo');
  if (dias < 0) return montar('vermelho', `Atrasado ${-dias}d`);
  if (dias === 0) return montar('vermelho', 'Hoje');
  if (dias === 1) return montar('laranja', 'Amanhã');
  if (dias <= LIMITE_AMARELO_DIAS) return montar('amarelo', `Em ${dias} dias`);
  return montar('azul', `Em ${dias} dias`);
}

/** Cartão de quadro: em fase de conclusão está feito (verde) e em fase de perda está encerrado (cinza), mesmo com a data passada. */
export function semaforoDoCard(dias: number | null | undefined, fase: { conclusao?: boolean; perda?: boolean } = {}): SituacaoSemaforo {
  if (fase.perda) return montar('neutro', 'Encerrado');
  return semaforoPorDias(dias, { cumprido: fase.conclusao, rotuloCumprido: 'Concluído' });
}

/** Gravidade do Radar: crítica/alta = vermelho; média = amarelo; baixa = cinza. */
export function semaforoPorGravidade(gravidade: string | null | undefined): SituacaoSemaforo {
  const g = (gravidade || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (g === 'critica' || g === 'alta') return montar('vermelho', g === 'critica' ? 'Crítica' : 'Alta');
  if (g === 'media') return montar('amarelo', 'Média');
  if (g === 'baixa') return montar('neutro', 'Baixa');
  return montar('neutro', '—');
}

// Publicação, andamento e contato novos pedem leitura, mas não são vencimento: amarelo, mesmo que o Radar os
// ponha no topo da lista. Pedido de remarcação é o mesmo amarelo da Agenda.
const SEMPRE_AMARELO = ['intimacao', 'movimentacao', 'lead', 'compromisso'];

/** Cor de um item do Radar e das notificações. Prazo e tarefa com data seguem os dias; o resto, o tipo ou a gravidade. */
export function corDoItem(tipo: string, gravidade: string | null | undefined, dias: number | null | undefined): CorSemaforo {
  if ((tipo === 'prazo' || tipo === 'tarefa') && dias !== null && dias !== undefined && !Number.isNaN(dias)) return semaforoPorDias(dias).cor;
  if (SEMPRE_AMARELO.includes(tipo)) return 'amarelo';
  return semaforoPorGravidade(gravidade).cor;
}

export type SituacaoPecaSemaforo = 'rascunho' | 'revisao' | 'pronta' | 'protocolada' | 'arquivada';

/** Peça: cinza em rascunho (e arquivada), amarelo em revisão, azul pronta para protocolar, verde protocolada. */
export function corDaPeca(situacao: string): CorSemaforo {
  if (situacao === 'revisao') return 'amarelo';
  if (situacao === 'pronta') return 'azul';
  if (situacao === 'protocolada') return 'verde';
  return 'neutro';
}
