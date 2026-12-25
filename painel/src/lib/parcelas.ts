// Datas das cobranças mensais, para mostrar ANTES de salvar. A mesma conta da API (api/src/parcelas.js).
import type { Cobranca, Honorario } from './api';

/** a mesma data, `meses` depois; dia 31 vira o último dia do mês curto */
export function mesesDepois(iso: string, meses: number): string {
  const [a, m, d] = iso.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m + meses, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(d, ultimo))).toISOString().slice(0, 10);
}
export const datasMensais = (primeiro: string, meses: number) => Array.from({ length: meses }, (_, i) => mesesDepois(primeiro, i));

/** as que ainda faltam receber, da que vence antes para a que vence depois */
export const emAberto = (h: Pick<Honorario, 'cobrancas'>): Cobranca[] =>
  (h.cobrancas || []).filter((p) => p.situacao === 'aberta' || p.situacao === 'atrasada')
    .sort((a, b) => (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999') || a.ordem - b.ordem);

const MODALIDADE: Record<Honorario['modalidade'], string> = { fixo: 'Fixo', parcelado: 'Parcelado', mensal: 'Mensal', exito: 'Êxito', fatura: 'Fatura' };
/** "Mensal, 12 meses", "Parcelado em 3x", "Êxito de 30% + valor fixo" */
export function comoCobra(h: Pick<Honorario, 'modalidade' | 'parcelas' | 'percentual_exito' | 'valor_total_centavos'>): string {
  if (h.modalidade === 'mensal') return `Mensal, ${h.parcelas} ${h.parcelas === 1 ? 'mês' : 'meses'}`;
  if (h.modalidade === 'parcelado') return `Parcelado em ${h.parcelas}x`;
  if (h.modalidade === 'exito') return `Êxito${h.percentual_exito ? ` de ${String(h.percentual_exito).replace('.', ',')}%` : ''}${h.valor_total_centavos ? ' + valor fixo' : ''}`;
  return MODALIDADE[h.modalidade];
}
