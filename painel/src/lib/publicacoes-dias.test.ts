import test from 'node:test';
import assert from 'node:assert/strict';
import { explicaRecesso, juntarDiasVazios } from './publicacoes-dias.ts';

test('dias vazios seguidos viram uma linha; "não consultado" não se mistura com "sem publicação"', () => {
  const blocos = juntarDiasVazios<string>(
    [['2026-12-24', []], ['2026-12-23', []], ['2026-12-22', ['pub']], ['2026-12-21', []], ['2026-12-20', []], ['2026-12-19', []]],
    (d) => (d >= '2026-12-20' ? 'sem publicação' : 'não consultado'),
  );
  assert.deepEqual(blocos.map((b) => [b.ate, b.de, b.dias, b.vazio]), [
    ['2026-12-24', '2026-12-23', 2, 'sem publicação'],
    ['2026-12-22', '2026-12-22', 1, null],
    ['2026-12-21', '2026-12-20', 2, 'sem publicação'],
    ['2026-12-19', '2026-12-19', 1, 'não consultado'],
  ]);
});

test('o recesso só é explicado quando empurrou a data', () => {
  assert.match(explicaRecesso('2026-12-22', '2027-01-07') || '', /recesso/);
  assert.match(explicaRecesso('2026-12-18', '2027-01-07') || '', /recesso/);
  assert.equal(explicaRecesso('2026-11-27', '2026-11-30'), null); // só fim de semana
  assert.equal(explicaRecesso('2027-01-08', '2027-01-11'), null);
  assert.equal(explicaRecesso(null, '2027-01-07'), null);
});
