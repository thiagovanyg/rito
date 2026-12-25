import test from 'node:test';
import assert from 'node:assert/strict';
import { contem, semAcento } from './busca.ts';

test('busca ignora acento e maiúscula, dos dois lados', () => {
  assert.ok(contem('patricia', 'Patrícia Gonçalves'));
  assert.ok(contem('PATRÍCIA', 'patricia goncalves'));
  assert.ok(contem('goncalves', 'Patrícia Gonçalves'));
  assert.ok(contem('acao de cobranca', 'AÇÃO DE COBRANÇA'));
  assert.ok(contem('jo\u0061\u0303o', 'João')); // acento digitado como letra separada
  assert.ok(!contem('patricio', 'Patrícia'));
});

test('busca vazia mostra tudo; campo vazio não quebra', () => {
  assert.ok(contem('  ', 'x'));
  assert.ok(!contem('x', null, undefined));
  assert.ok(contem('15', 'João', 15));
  assert.equal(semAcento(null), '');
});
