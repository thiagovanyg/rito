import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colunaDe, contar, etiquetaDe, ordenar, proximoFatal, type Afazer } from './afazeres.ts';

const HOJE = '2026-12-24';
const item = (chave: string, data: string | null, extra: Partial<Afazer> = {}): Afazer => ({
  chave, tipo: 'prazo', titulo: chave, data, a_conferir: false, feito: false, feito_em: null, card_id: null, prazo_id: null, tarefa_id: null,
  quadro: null, fase: null, cumprir: null, responsavel: null, cliente: null, processo: null, ...extra,
});

test('colunas por vencimento, e "Definir prazo" nunca esconde data próxima', () => {
  const casos: Array<[string | null, Partial<Afazer>, string]> = [
    ['2026-12-01', {}, 'atrasado'], ['2026-12-24', {}, 'hoje'], ['2026-12-25', {}, 'amanha'], ['2026-12-27', {}, 'ate3'],
    ['2026-12-28', {}, 'depois'], [null, {}, 'semdata'], ['2026-12-20', { a_conferir: true }, 'atrasado'],
    ['2026-12-24', { a_conferir: true }, 'hoje'], [null, { a_conferir: true }, 'definir'], ['2027-03-01', { a_conferir: true }, 'definir'],
    ['2026-12-01', { feito: true }, 'feito'],
  ];
  for (const [data, extra, coluna] of casos) assert.equal(colunaDe(item('x', data, extra), HOJE), coluna, `${data} ${JSON.stringify(extra)}`);
  assert.equal(etiquetaDe(item('x', '2026-12-24', { a_conferir: true }), HOJE).rotulo, 'Hoje · Definir prazo');
  assert.equal(etiquetaDe(item('x', null, { a_conferir: true }), HOJE).rotulo, 'Definir prazo');
});

test('em qualquer ordem, urgentes primeiro e "definir" logo depois', () => {
  const itens = [item('a depois', '2027-02-01'), item('b atrasado', '2026-12-10'), item('c definir', null, { a_conferir: true }),
    item('d feito', '2026-12-01', { feito: true, feito_em: '2026-12-23T10:00:00Z' }), item('e sem data', null), item('f hoje', HOJE)];
  for (const ordem of ['proximo', 'distante', 'titulo', 'responsavel'] as const) {
    const r = ordenar(itens, ordem, HOJE).map((i) => i.chave[0]);
    assert.deepEqual(r.slice(0, 2).sort(), ['b', 'f'], `${ordem}: urgentes`);
    assert.equal(r[2], 'c', `${ordem}: definir`);
    assert.equal(r.at(-1), 'd', `${ordem}: feito por último`);
  }
  assert.deepEqual(ordenar(itens, 'proximo', HOJE).map((i) => i.chave[0]), ['b', 'f', 'c', 'a', 'e', 'd']);
});

test('a contagem separa prazo fatal de tarefa e olha todos os itens', () => {
  const muitos = Array.from({ length: 900 }, (_, n) => item(`p${n}`, '2026-12-23'));
  const n = contar([...muitos, item('h', HOJE, { tipo: 'cartao' }), item('s', '2026-12-30'), item('t', '2026-12-23', { tipo: 'tarefa' }),
    item('tf', HOJE, { tipo: 'tarefa', feito: true, feito_em: '2026-12-24T15:00:00Z' })], HOJE);
  assert.deepEqual([n.prazosAtrasados, n.prazosHoje, n.prazosProximos, n.tarefasDoDia, n.tarefasFeitasHoje], [900, 1, 1, 1, 1]);
});

test('o destaque do processo é o prazo fatal mais próximo: nunca tarefa, cumprido ou perdido, e sem data não vira "nenhum"', () => {
  const r = proximoFatal([item('tarefa', '2026-12-01', { tipo: 'tarefa' }), item('cumprido', '2026-12-02', { feito: true }),
    item('perdido', '2026-12-03', { perdido: true }), item('definir', null, { tipo: 'cartao', a_conferir: true }), item('depois', '2027-01-10'), item('atrasado', '2026-12-20', { tipo: 'cartao' })]);
  assert.deepEqual([r.item?.chave, r.outros, r.semData], ['atrasado', 2, 1]);
  assert.equal(proximoFatal([item('definir', null, { tipo: 'cartao', a_conferir: true })]).item?.chave, 'definir');
  assert.equal(proximoFatal([item('tarefa', HOJE, { tipo: 'tarefa' })]).item, null);
});
