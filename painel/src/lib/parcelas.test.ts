import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comoCobra, datasMensais, emAberto } from './parcelas.ts';

test('datas mensais: atravessa o ano, e o dia 31 cai no último dia do mês curto sem se perder', () => {
  assert.deepEqual(datasMensais('2026-12-31', 4), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(datasMensais('2027-01-10', 12).at(-1), '2027-12-10');
});
test('em aberto: pela data, sem as pagas e as canceladas', () => {
  const p = (id: number, situacao: 'paga' | 'aberta' | 'atrasada' | 'cancelada', vencimento: string | null) =>
    ({ id, ordem: id, situacao, vencimento, valor_centavos: 1, pago_centavos: 0, falta_centavos: 1 });
  assert.deepEqual(emAberto({ cobrancas: [p(1, 'paga', '2026-01-01'), p(2, 'aberta', null), p(3, 'aberta', '2026-03-01'), p(4, 'atrasada', '2026-02-01')] }).map((x) => x.id), [4, 3, 2]);
  assert.deepEqual(emAberto({ cobrancas: null }), []);
});
test('como o contrato é cobrado, em palavras', () => {
  const h = (modalidade: 'mensal' | 'parcelado' | 'exito' | 'fixo', parcelas = 1, percentual_exito: number | null = null, valor_total_centavos = 0) => comoCobra({ modalidade, parcelas, percentual_exito, valor_total_centavos });
  assert.deepEqual([h('mensal', 12), h('mensal', 1), h('parcelado', 3), h('exito', 1, 12.5), h('exito', 1, 30, 100), h('fixo')],
    ['Mensal, 12 meses', 'Mensal, 1 mês', 'Parcelado em 3x', 'Êxito de 12,5%', 'Êxito de 30% + valor fixo', 'Fixo']);
});
