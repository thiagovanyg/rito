import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separarPrazos } from './agenda-prazos.ts';
import type { Afazer } from './afazeres.ts';

const item = (chave: string, data: string | null, extra: Partial<Afazer> = {}): Afazer => ({
  chave, tipo: 'prazo', titulo: chave, data, a_conferir: false, feito: false, feito_em: null, card_id: null, prazo_id: 1,
  tarefa_id: null, quadro: null, fase: null, cumprir: null, responsavel: null, cliente: null, processo: null, ...extra,
});
const chaves = (l: Afazer[] | undefined) => (l || []).map((i) => i.chave);
// sábado 26/12: o que vence domingo já é da semana seguinte
const HOJE = '2026-12-26';
const lista = [
  item('atrasado', '2026-12-01'), item('hoje', '2026-12-26'), item('amanha', '2026-12-27'), item('em4', '2026-12-30'),
  item('cartao', '2026-12-22', { tipo: 'cartao' }), item('definir-perto', '2026-12-27', { a_conferir: true }),
  item('definir-sem', null, { a_conferir: true }), item('definir-velho', '2026-12-10', { a_conferir: true }),
  item('feito', '2026-12-23', { feito: true }), item('perdido', '2026-12-26', { perdido: true }),
  item('tarefa', '2026-12-26', { tipo: 'tarefa' }),
];
const semana = () => separarPrazos(lista, HOJE, '2026-12-20', '2026-12-27', true);

test('atrasados e "definir" ficam na faixa; o urgente de fora da semana também; tarefa e perdido não entram', () => {
  const r = semana();
  assert.deepEqual(chaves(r.atrasados), ['atrasado', 'definir-velho', 'cartao']);
  assert.deepEqual(chaves(r.definir), ['definir-perto', 'definir-sem']);
  assert.deepEqual(chaves(r.urgentesFora), ['amanha']);
  assert.deepEqual(chaves(r.porDia.get('2026-12-26')), ['hoje']);
  assert.deepEqual(chaves(r.porDia.get('2026-12-23')), ['feito']);
});

test('nenhum aparece duas vezes', () => {
  const r = semana();
  const todos = [...chaves(r.atrasados), ...chaves(r.urgentesFora), ...chaves(r.definir), ...[...r.porDia.values()].flatMap(chaves)];
  assert.equal(new Set(todos).size, todos.length);
});

test('em outra semana, o de hoje continua à vista; cumpridos escondidos quando pedido', () => {
  const r = separarPrazos(lista, HOJE, '2027-01-03', '2027-01-10', false);
  assert.deepEqual(chaves(r.urgentesFora), ['hoje', 'amanha']);
  assert.equal(r.porDia.size, 0);
  assert.equal(separarPrazos(lista, HOJE, '2026-12-20', '2026-12-27', false).porDia.has('2026-12-23'), false);
});
