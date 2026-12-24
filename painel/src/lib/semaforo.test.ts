import test from 'node:test';
import assert from 'node:assert/strict';
import { corDaPeca, corDoItem, semaforoDoCard, semaforoPorDias, semaforoPorGravidade, TOM_DA_COR } from './semaforo.ts';

test('régua de dias: -1, 0, 1, 2, 3 e 4 dias', () => {
  const casos: Array<[number, string, string, string]> = [
    [-3, 'vermelho', 'Atrasado 3D', 'Atrasado há 3 dias'],
    [-1, 'vermelho', 'Atrasado 1D', 'Atrasado há 1 dia'],
    [0, 'vermelho', 'Hoje', 'Vence hoje'],
    [1, 'laranja', 'Amanhã', 'Vence amanhã'],
    [2, 'amarelo', '2 dias', 'Vence em 2 dias'],
    [3, 'amarelo', '3 dias', 'Vence em 3 dias'],
    [4, 'neutro', '4 dias', 'Vence em 4 dias'],
  ];
  for (const [dias, cor, rotulo, completo] of casos) {
    assert.equal(semaforoPorDias(dias).cor, cor, `cor com ${dias} dia(s)`);
    assert.equal(semaforoPorDias(dias).rotulo, rotulo, `texto com ${dias} dia(s)`);
    assert.equal(semaforoPorDias(dias).completo, completo, `texto inteiro com ${dias} dia(s)`);
  }
});

test('nenhum prazo sai azul: azul é só o que não é prazo', () => {
  for (let dias = -400; dias <= 400; dias++) assert.notEqual(semaforoPorDias(dias).cor, 'azul', `${dias} dias`);
});

test('sem data é cinza; cumprido é verde, mesmo atrasado', () => {
  assert.equal(semaforoPorDias(null).cor, 'neutro');
  assert.equal(semaforoPorDias(undefined).tom, undefined);
  assert.equal(semaforoPorDias(Number.NaN).rotulo, 'Sem data');
  assert.equal(semaforoPorDias(null).completo, 'Sem data de vencimento');
  assert.equal(semaforoPorDias(-10, { cumprido: true }).cor, 'verde');
  assert.equal(semaforoPorDias(4, { cumprido: true, rotuloCumprido: 'Concluída' }).rotulo, 'Concluída');
});

test('nenhum prazo aberto sai verde, por mais longe que vença', () => {
  for (let dias = -400; dias <= 400; dias++) assert.notEqual(semaforoPorDias(dias).cor, 'verde', `${dias} dias`);
});

test('cada cor tem o seu tom de pílula', () => {
  assert.equal(semaforoPorDias(0).tom, 'urgente');
  assert.equal(semaforoPorDias(1).tom, 'laranja');
  assert.equal(semaforoPorDias(3).tom, 'alerta');
  assert.equal(semaforoPorDias(9).tom, undefined);
  assert.equal(TOM_DA_COR.azul, 'azul');
  assert.equal(TOM_DA_COR.verde, 'ok');
});

test('gravidade do Radar: baixa é cinza', () => {
  assert.equal(semaforoPorGravidade('critica').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('Crítica').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('alta').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('media').cor, 'amarelo');
  assert.equal(semaforoPorGravidade('baixa').cor, 'neutro');
  assert.equal(semaforoPorGravidade('xyz').cor, 'neutro');
});

test('item do Radar: prazo e tarefa seguem os dias, não a gravidade', () => {
  assert.equal(corDoItem('prazo', 'alta', 1), 'laranja');
  assert.equal(corDoItem('prazo', 'media', 2), 'amarelo');
  assert.equal(corDoItem('prazo', 'alta', 9), 'neutro');
  assert.equal(corDoItem('tarefa', 'alta', -2), 'vermelho');
});

test('item do Radar: publicação e contato novos são amarelos; dado negativo é vermelho', () => {
  assert.equal(corDoItem('intimacao', 'critica', null), 'amarelo');
  assert.equal(corDoItem('movimentacao', 'alta', null), 'amarelo');
  assert.equal(corDoItem('lead', 'critica', null), 'amarelo');
  assert.equal(corDoItem('compromisso', 'alta', null), 'amarelo');
  assert.equal(corDoItem('novo_processo', 'alta', null), 'vermelho');
  assert.equal(corDoItem('documento', 'baixa', null), 'neutro');
});

test('peça: rascunho cinza, revisão amarelo, pronta azul, protocolada verde', () => {
  assert.equal(corDaPeca('rascunho'), 'neutro');
  assert.equal(corDaPeca('revisao'), 'amarelo');
  assert.equal(corDaPeca('pronta'), 'azul');
  assert.equal(corDaPeca('protocolada'), 'verde');
  assert.equal(corDaPeca('arquivada'), 'neutro');
});

test('cartão concluído é verde e o perdido é cinza, mesmo com a data passada', () => {
  assert.deepEqual([semaforoDoCard(-5, { conclusao: true }).cor, semaforoDoCard(-5, { conclusao: true }).rotulo], ['verde', 'Concluído']);
  assert.deepEqual([semaforoDoCard(-5, { conclusao: true, perda: true }).cor, semaforoDoCard(-5, { perda: true }).rotulo], ['neutro', 'Encerrado']);
  for (const dias of [-5, 0, 1, 3, 9, null]) assert.deepEqual(semaforoDoCard(dias, { conclusao: false }), semaforoPorDias(dias));
});
