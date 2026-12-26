import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Afazer } from './afazeres.ts';
import { recorteDosPrazos } from './recorte-prazos.ts';

const HOJE = '2026-10-10';
const item = (e: Partial<Afazer>) => ({ tipo: 'prazo', data: null, feito: false, ...e }) as Afazer;
const itens = {
  vencido: item({ data: '2026-10-09' }), hoje: item({ data: HOJE }), em2: item({ data: '2026-10-12' }), em3: item({ data: '2026-10-13' }),
  semData: item({}), feitoMeu: item({ data: '2026-10-01', feito: true, feito_por: 7 }), feitoDeOutro: item({ data: '2026-10-20', feito: true, feito_por: 8 }),
};
const quais = (ver: string) => Object.entries(itens).filter(([, i]) => recorteDosPrazos(ver, 7)!.passa(i, HOJE)).map(([n]) => n);

test('cada número dos Dashboards abre só o que ele conta', () => {
  assert.deepEqual(quais('atrasados'), ['vencido']);
  assert.deepEqual(quais('ate2'), ['hoje', 'em2']);
  assert.deepEqual(quais('ate7'), ['hoje', 'em2', 'em3']);
  assert.deepEqual(quais('abertos'), ['vencido', 'hoje', 'em2', 'em3', 'semData']);
  assert.deepEqual(quais('conferidos'), ['vencido', 'hoje', 'em2', 'em3', 'semData']);
  assert.equal(recorteDosPrazos('conferidos', 7)!.passa(item({ a_conferir: true }), HOJE), false);
  assert.deepEqual(quais('cumpridos'), ['feitoMeu', 'feitoDeOutro']);
  assert.deepEqual(quais('meus'), ['feitoMeu']);
});

test('com pessoa, sem recorte e com recorte desconhecido', () => {
  assert.equal(recorteDosPrazos('abertos-12', 7)?.quem, 12);
  assert.equal(recorteDosPrazos('abertos-0', 7)?.quem, 0);
  assert.equal(recorteDosPrazos('abertos', 7)?.quem, null);
  assert.equal(recorteDosPrazos(null, 7), null);
  assert.equal(recorteDosPrazos('qualquer', 7), null);
});
