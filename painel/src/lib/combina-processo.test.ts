import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combina } from './combina-processo.ts';

const p = { numero_cnj: '0000500-52.2026.8.26.0100', classe: 'Procedimento Comum', tribunal: 'tjsp', clientes: [{ id: 1, nome: 'Zuleica Inventada' }] } as unknown as Parameters<typeof combina>[0];

test('acha pelo nome, tribunal, classe e número com ou sem pontuação', () => {
  for (const b of ['', 'zuleica', 'TJSP', 'comum', '0000500-52', '000050052', '2026826']) assert.equal(combina(p, b), true, b);
});

test('poucos algarismos soltos não acham qualquer processo', () => {
  for (const b of ['maria', 'vara 1', '052 x', '99999']) assert.equal(combina(p, b), false, b);
});
