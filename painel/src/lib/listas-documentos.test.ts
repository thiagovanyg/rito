import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deTexto, erroNasListas, limpar, paraTexto, tiposParaEscolher } from './listas-documentos.ts';

const LISTAS = {
  '*': ['RG e CPF, ou CNH (frente e verso, foto legível)'],
  'Consumidor - Aéreo': ['Se foi bagagem: relatório (RIB), etiqueta e lista', 'Passagem'],
};

test('documento com vírgula ou dois-pontos continua sendo um só, na ida e na volta', () => {
  assert.deepEqual(deTexto(paraTexto(LISTAS)), LISTAS);
});
test('texto colado: título, documentos e linhas vazias; sem título vale para todos', () => {
  assert.deepEqual(deTexto('- RG\n\nTODOS OS CASOS\n- CPF\n\nTrabalhista\n• CTPS\n- CTPS\n-\nSem documento'), { '*': ['RG', 'CPF'], Trabalhista: ['CTPS'] });
});
test('limpar tira vazios, repetidos e tipos sem documento', () => {
  assert.deepEqual(limpar({ A: [' x ', '', 'x'], B: ['', ' '] }), { A: ['x'] });
});
test('documento longo demais é avisado, não cortado', () => {
  assert.equal(erroNasListas(LISTAS), null);
  assert.match(erroNasListas({ '*': ['a'.repeat(121)] }) || '', /Todos os casos.*121 letras/);
});
test('tipos: geral, opções do campo (sem ligar para maiúsculas) e os que ficaram fora do campo', () => {
  const t = tiposParaEscolher({ 'consumidor - aéreo': ['a', ''], Antigo: ['b'] }, ['Consumidor - Aéreo', 'Outro']);
  assert.deepEqual(t.map((x) => [x.tipo, x.rotulo, x.total, x.fora]), [
    ['*', 'Todos os casos', 0, false], ['consumidor - aéreo', 'Consumidor - Aéreo', 1, false], ['Outro', 'Outro', 0, false], ['Antigo', 'Antigo', 1, true]]);
});
