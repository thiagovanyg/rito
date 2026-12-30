import test from 'node:test';
import assert from 'node:assert/strict';
import { AVISO_EXPORTACAO } from './aviso-lgpd.ts';

test('LGPD: o aviso da exportação não afirma que existe conversa em número pessoal', () => {
  assert.match(AVISO_EXPORTACAO, /igual para todos os clientes: pode haver ou não/);
});
