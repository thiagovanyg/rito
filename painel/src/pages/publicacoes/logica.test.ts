import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ItemFila } from './api.ts';
import { acha, diaDa, falta, lerRecorte, passa, tom, SEM_FILTRO } from './logica.ts';

const base = { numero_cnj: '9900112-32.2026.8.04.0001', oab: '99901/AM', clientes: [{ id: 1, nome: 'João Fictício', polo: 'ativo' }], partes: [], busca: 'Manifeste-se sobre a contestação',
  prazos: [], lida_em: null, sigla_tribunal: 'TJAM', processo_id: 1, situacao: null, resolvida_em: null,
  prazo_sugerido: { vencimento: '2027-01-08', certeza: 'regra' } } as unknown as ItemFila;

test('cor e texto do prazo', () => {
  assert.equal(tom('2027-01-01', '2027-01-01'), 'hoje');
  assert.equal(tom('2027-01-02', '2027-01-01'), 'amanha');
  assert.equal(tom('2027-01-04', '2027-01-01'), 'atencao');
  assert.equal(tom('2027-01-05', '2027-01-01'), null);
  assert.equal(falta('2026-12-30', '2027-01-01'), 'atrasado há 2 dias');
});

test('palpite genérico não vira data', () => {
  assert.equal(diaDa(base), '2027-01-08');
  assert.equal(diaDa({ ...base, prazo_sugerido: { ...base.prazo_sugerido!, certeza: 'generica' } }), null);
});

test('busca sem acento e pelo número sem pontuação', () => {
  assert.ok(acha(base, 'joao contestacao'));
  assert.ok(acha(base, '99001123220268040001'));
  assert.ok(!acha(base, 'maria'));
});

test('filtros e recorte dos Dashboards', () => {
  assert.ok(passa(base, SEM_FILTRO, '2027-01-01'));
  assert.ok(!passa(base, { ...SEM_FILTRO, ate: '3' }, '2027-01-01'));
  assert.ok(!passa(base, { ...SEM_FILTRO, conferir: true }, '2027-01-01'));
  assert.deepEqual(lerRecorte('mes-2026-10', '2027-01-01'), { desde: '2026-10-01', ate: '2026-10-31', soPendentes: false, texto: 'Mostrando só as publicações de 10/2026' });
  assert.equal(lerRecorte('novas', '2027-01-01')?.soPendentes, true);
  assert.equal(lerRecorte(null, '2027-01-01'), null);
});
