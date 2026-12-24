import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comItem, semItens } from './endereco.ts';

test('abrir um item guarda o que já estava no endereço, inclusive endereços antigos', () => {
  assert.equal(comItem('http://x/?quadro=3#procedimentos', 'cartao', 7), 'http://x/?quadro=3&cartao=7#procedimentos');
  assert.equal(comItem('http://x/#inicio', 'processo', 5, 'processos'), 'http://x/?processo=5#processos');
  assert.equal(comItem('http://x/?processo=5#processos', 'processo', null), 'http://x/#processos');
});

test('trocar de tela pelo menu não leva o item da anterior, e o quadro escolhido continua', () => {
  assert.equal(semItens('http://x/?processo=5&cartao=2&aba=oabs&quadro=3#processos', 'inicio'), 'http://x/?quadro=3#inicio');
});
