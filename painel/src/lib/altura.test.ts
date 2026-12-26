import test from 'node:test';
import assert from 'node:assert/strict';
import { alturaGuardada, comAltura } from './altura.ts';
import { teclaDaBusca } from './atalho.ts';

test('a altura só vale para a mesma parte e a mesma largura de janela', () => {
  const t = comAltura(comAltura(null, 'agenda', 1366, 298), 'whatsapp', 1366, 127);
  assert.equal(alturaGuardada(t, 'agenda', 1366), 298);
  assert.equal(alturaGuardada(t, 'whatsapp', 1366), 127);
  assert.equal(alturaGuardada(t, 'agenda', 390), null);
  assert.equal(alturaGuardada(t, 'outra', 1366), null);
});

test('zero é uma altura conhecida (nada a mostrar), diferente de não saber', () => {
  assert.equal(alturaGuardada(comAltura(null, 'agenda', 390, 0), 'agenda', 390), 0);
});

test('conteúdo estragado não derruba a tela', () => {
  for (const ruim of ['', '{', 'null', '[]', '"x"', '{"agenda":5}', '{"agenda":{"largura":1366,"altura":"x"}}']) assert.equal(alturaGuardada(ruim, 'agenda', 1366), null);
  assert.equal(alturaGuardada(comAltura('{', 'agenda', 1366, 10), 'agenda', 1366), 10);
});

test('atalho da busca: Ctrl no Windows e no Linux, ⌘ no Mac', () => {
  assert.equal(teclaDaBusca('Win32'), 'Ctrl K');
  assert.equal(teclaDaBusca('Linux x86_64'), 'Ctrl K');
  assert.equal(teclaDaBusca('MacIntel'), '⌘K');
});
