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
