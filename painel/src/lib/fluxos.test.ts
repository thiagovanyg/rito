import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faltando, mostrarValor, mudancas, prazoDoCard, prazoQueVale } from './fluxos.ts';
import type { CampoFluxo, ItemFormulario, TipoCampo } from './api-fluxos.ts';

const campo = (id: number, tipo: TipoCampo, chave: string): CampoFluxo => ({ id, chave, rotulo: chave, tipo, opcoes: {}, ajuda: null, ativo: true });
const campos = new Map([campo(1, 'selecao', 'area'), campo(2, 'texto_curto', 'empresa')].map((c) => [c.id, c]));
const itens: ItemFormulario[] = [
  { campo_id: 1, obrigatorio: true, visivel_se: null, posicao: 0 },
  { campo_id: 2, obrigatorio: true, visivel_se: { campo_id: 1, operador: 'igual', valor: 'Trabalhista' }, posicao: 1 },
];

test('obrigatório só vale quando o campo aparece', () => {
  assert.deepEqual(faltando(itens, campos, {}).map((c) => c.chave), ['area']);
  assert.deepEqual(faltando(itens, campos, { area: 'Trabalhista' }).map((c) => c.chave), ['empresa']);
  assert.deepEqual(faltando(itens, campos, { area: 'Cível' }), []);
});

test('valores em texto de leitura', () => {
  assert.equal(mostrarValor(campo(3, 'cpf', 'cpf'), '52998224725'), '529.982.247-25');
  assert.equal(mostrarValor(campo(4, 'moeda', 'v'), 150050).replace(/\s/g, ' '), 'R$ 1.500,50');
  assert.equal(mostrarValor(campo(5, 'data', 'd'), '2026-12-18'), '18/12/2026');
  assert.equal(mostrarValor(campo(6, 'telefone', 't'), '11988887777'), '(11) 98888-7777');
});

test('prazo mais próximo e só o que mudou', () => {
  assert.equal(prazoDoCard({ prazo: '2026-12-30', vence_na_fase_em: '2026-12-20' }), '2026-12-20');
  assert.equal(prazoDoCard({ prazo: null, vence_na_fase_em: null }), null);
  assert.deepEqual(mudancas({ a: 'x', b: 'y' }, { a: 'x', b: '', c: 1 }), { b: null, c: 1 });
});

test('prazo que vale: nulo da API é "sem prazo", não a data antiga do cartão', () => {
  const c = { prazo: '2026-12-01', vence_na_fase_em: null };
  assert.equal(prazoQueVale({ ...c, prazo_efetivo: null }), null);
  assert.equal(prazoQueVale({ ...c, prazo_efetivo: '2026-12-15' }), '2026-12-15');
  assert.equal(prazoQueVale(c), '2026-12-01');
});
