import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconesDosQuadros, type QuadroComIcone } from './icones-quadro.ts';

const quadro = (id: number, nome: string, setor: string, icone?: string | null): QuadroComIcone => ({ id, nome, setor, config: { icone } });

test('cada quadro do escritório ganha um ícone diferente, sugerido pelo nome', () => {
  const r = iconesDosQuadros([
    quadro(1, 'CRM Comercial', 'comercial'), quadro(2, 'Ativação do cliente', 'operacional'), quadro(3, 'Produção jurídica inicial', 'juridico'),
    quadro(4, 'Protocolo / Distribuição', 'juridico'), quadro(5, 'Controladoria', 'controladoria'), quadro(6, 'Peticionamento', 'juridico'),
  ]);
  assert.deepEqual([...r.values()], ['alvo', 'foguete', 'caneta', 'enviar', 'radar', 'peticao']);
});

test('a escolha nos ajustes vale mais que a sugestão, e a sugestão não repete', () => {
  const r = iconesDosQuadros([quadro(1, 'Comercial', 'comercial'), quadro(2, 'Vendas', 'comercial', 'alvo'), quadro(3, 'Outro', 'comercial')]);
  assert.equal(r.get(2), 'alvo');
  assert.equal(new Set(r.values()).size, 3);
  // apelido desconhecido (versão antiga ou erro) cai na sugestão
  assert.equal(iconesDosQuadros([quadro(1, 'Monitoramento', 'controladoria', 'xyz')]).get(1), 'radar');
});

test('quadro que sobra não empurra o ícone dos outros', () => {
  const r = iconesDosQuadros([
    quadro(1, 'Comercial (teste)', 'comercial'), quadro(2, 'Produção (teste)', 'operacional'), quadro(3, 'Rascunho', 'operacional'),
    quadro(10, 'CRM Comercial', 'comercial'), quadro(11, 'Ativação do cliente', 'comercial'), quadro(12, 'Produção jurídica inicial', 'juridico'),
    quadro(13, 'Protocolo inicial', 'juridico'), quadro(14, 'Monitoramento', 'controladoria'), quadro(15, 'Peticionamento', 'juridico'),
  ]);
  assert.deepEqual([...r].sort((a, b) => a[0] - b[0]).map(([, i]) => i),
    ['alvo', 'caneta', 'pasta', 'funil', 'foguete', 'martelo', 'enviar', 'radar', 'peticao']);
});
