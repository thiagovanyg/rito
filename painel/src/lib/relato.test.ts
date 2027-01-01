import { test } from 'node:test';
import assert from 'node:assert/strict';
import { custo, dataDoFato, dolar, etapaDaPeticao, lerData, levarApontamentos, passosDaAnalise } from './relato.ts';

test('apontamentos por salvar: vão para o rascunho atual sem apagar o que outra pessoa salvou', () => {
  assert.equal(levarApontamentos('salvo e mais', 'salvo', 'salvo'), 'salvo e mais');
  assert.equal(levarApontamentos('meu', '', ''), 'meu');
  assert.equal(levarApontamentos('meu', 'salvo', 'de outra pessoa'), 'de outra pessoa\n\nmeu');
});

test('data do fato: vai e volta, com dia, só mês ou só ano', () => {
  for (const [api, tela] of [['2024-03-12', '12/03/2024'], ['2024-03', 'mar/2024'], ['2024', '2024'], [null, 'Sem data']] as const) {
    assert.equal(dataDoFato(api), tela);
    assert.equal(lerData(tela), api);
  }
  assert.equal(lerData('3/2024'), '2024-03');
  assert.equal(lerData('março/2024'), '2024-03');
  for (const ruim of ['31/02/2024', '13/2024', 'ontem', '12-03-2024']) assert.equal(lerData(ruim), undefined, ruim);
});

test('custo: estimativa para cima, desconhecido nunca vira zero', () => {
  assert.equal(dolar(0.4412, true), 'US$ 0,45');
  assert.equal(dolar(0.45, true), 'US$ 0,45');
  assert.equal(custo(0.38), 'custou US$ 0,38');
  assert.equal(custo(0.004), 'custou menos de US$ 0,01');
  assert.equal(custo(null), 'custo não calculado');
});

test('passos: andamento e parada na parte certa', () => {
  const base = { etapa: 'leitura', parte: 2, partes: 3, transcrever: true, etapa_em: '2026-12-31T12:00:00Z' } as const;
  const agora = new Date('2026-12-31T12:01:10Z').getTime();
  const viva = passosDaAnalise({ ...base, situacao: 'rodando' }, agora);
  assert.deepEqual(viva.map((p) => p.estado), ['ok', 'ok', 'agora', 'depois']);
  assert.equal(viva[2].sub, 'Parte 2 de 3, começou há 1 minuto');
  const parou = passosDaAnalise({ ...base, situacao: 'interrompida' }, agora);
  assert.deepEqual(parou.map((p) => p.estado), ['ok', 'ok', 'erro']);
  assert.equal(parou[2].sub, 'Parou na parte 2 de 3');
  assert.deepEqual(passosDaAnalise({ ...base, etapa: 'fila', transcrever: false, situacao: 'fila' }, agora).map((p) => p.estado), ['depois', 'depois', 'depois']);
});

test('petição: cada etapa tem frase, e etapa desconhecida não quebra a tela', () => {
  const frases = ['fila', 'preparo', 'tese', 'pesquisa', 'redacao', 'gravacao'].map(etapaDaPeticao);
  assert.equal(new Set(frases).size, 6);
  assert.equal(etapaDaPeticao('nova'), 'Escrevendo o rascunho da peça');
});
