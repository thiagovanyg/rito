export interface Situacao { rotulo: string; tom?: 'ok' | 'urgente' | 'alerta' | 'azul' | 'suave' }
/** a etiqueta de quem passa por aprovação: despesa e horas */
export const situacaoRevisao = (s: string): Situacao =>
  s === 'aberto' ? { rotulo: 'A aprovar', tom: 'alerta' } : s === 'aprovado' ? { rotulo: 'Aprovada', tom: 'azul' }
    : s === 'glosado' ? { rotulo: 'Glosada', tom: 'suave' } : { rotulo: 'Faturada', tom: 'azul' };
