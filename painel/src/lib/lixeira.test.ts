import test from 'node:test';
import assert from 'node:assert/strict';
import { frasesDaExclusao, resultadoDaExclusao } from './lixeira.ts';

const base = { conversas: 1, com_cartao: 0, pessoais: 0, pessoais_com_cartao: 0, lembretes: 0, dias: 30, historico_disponivel: true, recusadas: [] };
const tudo = (x: Partial<typeof base>) => JSON.stringify(frasesDaExclusao({ ...base, ...x }));

test('excluir conversa: a janela diz o que sai, o que fica e que o celular não é tocado', () => {
  assert.deepEqual(frasesDaExclusao(base).map(([t]) => t), ['Sai do Rito', 'Fica']);
  assert.match(tudo({}), /no celular e no WhatsApp/); assert.match(tudo({}), /cópias de segurança/);
  assert.match(tudo({ lembretes: 2 }), /2 lembretes automáticos/);
});

test('excluir conversa: cartão, número pessoal e servidor sem PDF são avisados', () => {
  assert.doesNotMatch(tudo({ com_cartao: 1 }), /quem vê o quadro/);
  assert.match(tudo({ com_cartao: 1, pessoais: 1, pessoais_com_cartao: 1 }), /quem vê o quadro do cartão vai poder ler/);
  assert.match(tudo({ com_cartao: 1, historico_disponivel: false }), /não será excluída/);
  assert.match(tudo({ conversas: 3, com_cartao: 2 }), /2 destas conversas têm cartão/);
});

test('excluir conversa: o resultado conta as que saíram, as que esperam e as que ficaram', () => {
  assert.equal(resultadoDaExclusao({ excluidas: 1, em_andamento: 0, recusadas: [] }), 'Conversa excluída. Ela fica 30 dias na lixeira.');
  assert.match(resultadoDaExclusao({ excluidas: 0, em_andamento: 1, recusadas: [{ id: 1, motivo: 'X.' }] }), /assim que o histórico.*Uma não foi excluída: X\./);
});
