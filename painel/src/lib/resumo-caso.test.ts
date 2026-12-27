import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumoDoCaso } from './resumo-caso.ts';
import type { CampoFluxo, TipoCampo } from './api-fluxos.ts';

const campo = (id: number, chave: string, tipo: TipoCampo): CampoFluxo => ({ id, chave, rotulo: chave, tipo, opcoes: {}, ajuda: null, ativo: true } as unknown as CampoFluxo);
const campos = [campo(1, 'cpf', 'cpf'), campo(2, 'parte_contraria', 'texto_curto'), campo(3, 'honorarios_percentual', 'selecao'), campo(4, 'honorarios_estimados', 'moeda'),
  campo(5, 'relato_fatos', 'texto_longo'), campo(6, 'pasta_drive', 'link')];
const valores = { cpf: '11144477735', parte_contraria: 'Banco Fictício', honorarios_percentual: '30% (trinta por cento)', honorarios_estimados: 450000, relato_fatos: 'Descontos.', pasta_drive: 'https://example.com/pasta' };
const texto = (r: ReturnType<typeof resumoDoCaso>, rotulo: string) => r.linhas.find((l) => l.rotulo === rotulo)?.texto.replace(/\s/g, ' ');

test('mostra o que está preenchido, com máscara, e junta os honorários', () => {
  const r = resumoDoCaso({ cliente_nome: 'Joana Exemplo', valores }, campos, new Set());
  assert.deepEqual(r.linhas.map((l) => l.rotulo), ['Cliente', 'CPF', 'Parte contrária', 'Honorários', 'Relato']);
  assert.equal(texto(r, 'CPF'), '111.444.777-35');
  assert.equal(texto(r, 'Honorários'), '30%, cerca de R$ 4.500,00');
  assert.equal(r.pasta, 'https://example.com/pasta');
});

test('não repete o que a fase pergunta, não inventa linha vazia e só abre endereço da internet', () => {
  const r = resumoDoCaso({ cliente_nome: null, valores: { ...valores, honorarios_percentual: null, pasta_drive: 'javascript:alert(1)' } }, campos, new Set([1, 5]));
  assert.deepEqual(r.linhas.map((l) => l.rotulo), ['Parte contrária', 'Honorários']);
  assert.equal(texto(r, 'Honorários'), 'R$ 4.500,00');
  assert.equal(r.pasta, null);
  assert.equal(resumoDoCaso({ cliente_nome: null, valores }, campos, new Set([6])).pasta, null);
});
