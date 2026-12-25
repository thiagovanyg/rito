import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { dataDoMomento, definirFusoEscritorio, diaLocal, fusoDoEscritorio, horaLocal, instanteDe } from './format.ts';

after(() => definirFusoEscritorio('America/Manaus'));

test('sem escolha do escritório, o horário é o de Manaus', () => {
  assert.equal(fusoDoEscritorio(), 'America/Manaus');
  assert.equal(diaLocal('2026-12-08T03:30:00Z'), '2026-12-07');
  assert.equal(horaLocal('2026-12-08T03:30:00Z'), '23:30');
  assert.equal(horaLocal('2026-12-08T04:00:00Z'), '00:00', 'meia-noite não vira 24:00');
  assert.equal(diaLocal(null), '');
  assert.equal(dataDoMomento('2026-12-08T03:30:00Z'), '07/12/2026', 'o que se faz às 23h30 não aparece no dia seguinte');
  assert.equal(dataDoMomento(null), '—');
});

test('o que se digita na agenda vai e volta igual, em qualquer fuso', () => {
  for (const [fuso, utc] of [['America/Manaus', '2026-12-24T18:30:00.000Z'], ['America/Sao_Paulo', '2026-12-24T17:30:00.000Z'],
    ['America/Rio_Branco', '2026-12-24T19:30:00.000Z'], ['America/Noronha', '2026-12-24T16:30:00.000Z']]) {
    definirFusoEscritorio(fuso);
    assert.equal(instanteDe('2026-12-24', '14:30'), utc, fuso);
    assert.deepEqual([diaLocal(utc), horaLocal(utc)], ['2026-12-24', '14:30'], fuso);
  }
  assert.equal(instanteDe('', ''), null);
  assert.equal(instanteDe('2026-13-40', '10:00'), null);
});

test('fuso inválido não troca o que está valendo', () => {
  definirFusoEscritorio('America/Manaus');
  definirFusoEscritorio('Marte/Olimpo');
  assert.equal(fusoDoEscritorio(), 'America/Manaus');
});
