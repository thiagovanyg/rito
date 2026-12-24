import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comItem, paraItem, semItens } from './endereco.ts';

test('abrir um item guarda o que já estava no endereço, inclusive endereços antigos', () => {
  assert.equal(comItem('http://x/?quadro=3#procedimentos', 'cartao', 7), 'http://x/?quadro=3&cartao=7#procedimentos');
  assert.equal(comItem('http://x/#inicio', 'processo', 5, 'processos'), 'http://x/?processo=5#processos');
  assert.equal(comItem('http://x/?processo=5#processos', 'processo', null), 'http://x/#processos');
});

test('trocar de tela pelo menu não leva o item da anterior, e o quadro escolhido continua', () => {
  assert.equal(semItens('http://x/?processo=5&cartao=2&aba=oabs&quadro=3#processos', 'inicio'), 'http://x/?quadro=3#inicio');
});

test('ir de uma janela para outra tela fecha a janela; na mesma tela, a aba escolhida fica', () => {
  assert.equal(paraItem('http://x/?prazo=1#prazos', 'processo', 5, 'processos'), 'http://x/?processo=5#processos');
  assert.equal(paraItem('http://x/?processo=5&cartao=2#processos', 'peca', 9, 'pecas'), 'http://x/?peca=9#pecas');
  assert.equal(paraItem('http://x/?aba=novidades&prazo=1#processos', 'processo', 5, 'processos'), 'http://x/?aba=novidades&processo=5#processos');
  assert.equal(paraItem('http://x/?aba=oabs&quadro=3#integracoes', 'cliente', 4, 'clientes'), 'http://x/?quadro=3&cliente=4#clientes');
  assert.equal(paraItem('http://x/?processo=5#processos', 'prazo', 1), 'http://x/?processo=5&prazo=1#processos', 'por cima, o processo fica');
});

test('a aba de dentro não passa para outra aba, nem a aba de um item para outro', () => {
  assert.equal(comItem('http://x/?aba=whatsapp&sub=ia#integracoes', 'aba', 'tokens'), 'http://x/?aba=tokens#integracoes');
  assert.equal(comItem('http://x/?cartao=1&parte=tarefas#fluxo', 'cartao', 2), 'http://x/?cartao=2#fluxo');
  assert.equal(comItem('http://x/?processo=1&parte=equipe#processos', 'processo', null), 'http://x/#processos');
  assert.equal(semItens('http://x/?aba=google&sub=registro&parte=x#integracoes', 'inicio'), 'http://x/#inicio');
});
