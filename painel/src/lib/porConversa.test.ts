import test from 'node:test';
import assert from 'node:assert/strict';
import { daConversa, trocarDe } from './porConversa.ts';

test('o que se escreve numa conversa não aparece na outra', () => {
  const m = trocarDe({}, 1, 'para o cliente 1', '');
  assert.equal(daConversa(m, 1, ''), 'para o cliente 1');
  assert.equal(daConversa(m, 2, ''), '');
});

test('limpar depois de enviar apaga só a conversa enviada', () => {
  let m = trocarDe({}, 1, 'enviado', '');
  m = trocarDe(m, 2, 'ainda escrevendo', '');
  m = trocarDe(m, 1, '', '');
  assert.equal(daConversa(m, 1, ''), '');
  assert.equal(daConversa(m, 2, ''), 'ainda escrevendo');
});

test('troca a partir do valor atual da própria conversa', () => {
  const m = trocarDe(trocarDe({}, 1, 'Olá', ''), 2, (atual: string) => `${atual}tudo bem?`, '');
  assert.equal(daConversa(m, 1, ''), 'Olá');
  assert.equal(daConversa(m, 2, ''), 'tudo bem?');
});

test('anexo tirado fica vazio, sem voltar ao anterior', () => {
  const m = trocarDe(trocarDe<string | null>({}, 1, 'contrato.pdf', null), 1, null, null);
  assert.equal(daConversa(m, 1, null), null);
});

test('no chat interno cada sala guarda o seu', () => {
  const m = trocarDe({}, 'escritorio', 'para todos', '');
  assert.equal(daConversa(m, 'escritorio', ''), 'para todos');
  assert.equal(daConversa(m, 'p:2', ''), '');
});
