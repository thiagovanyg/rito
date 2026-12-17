import test from 'node:test';
import assert from 'node:assert/strict';
import { semaforoPorDias, semaforoPorGravidade } from './semaforo.ts';

test('régua de dias: limites do vermelho, amarelo e verde', () => {
  assert.equal(semaforoPorDias(-3).cor, 'vermelho');
  assert.equal(semaforoPorDias(-3).rotulo, 'Atrasado 3d');
  assert.equal(semaforoPorDias(0).cor, 'vermelho');
  assert.equal(semaforoPorDias(0).rotulo, 'Hoje');
  assert.equal(semaforoPorDias(1).cor, 'vermelho');
  assert.equal(semaforoPorDias(1).rotulo, 'Amanhã');
  assert.equal(semaforoPorDias(2).cor, 'amarelo');
  assert.equal(semaforoPorDias(5).cor, 'amarelo');
  assert.equal(semaforoPorDias(6).cor, 'verde');
  assert.equal(semaforoPorDias(5).rotulo, 'Em 5 dias');
});

test('cumprido é sempre verde; sem prazo é neutro', () => {
  assert.equal(semaforoPorDias(-10, { cumprido: true }).cor, 'verde');
  assert.equal(semaforoPorDias(null).cor, 'neutro');
  assert.equal(semaforoPorDias(undefined).tom, undefined);
});

test('tom da Pilula acompanha a cor', () => {
  assert.equal(semaforoPorDias(0).tom, 'urgente');
  assert.equal(semaforoPorDias(3).tom, 'alerta');
  assert.equal(semaforoPorDias(9).tom, 'ok');
});

test('gravidade do Radar', () => {
  assert.equal(semaforoPorGravidade('critica').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('Crítica').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('alta').cor, 'vermelho');
  assert.equal(semaforoPorGravidade('media').cor, 'amarelo');
  assert.equal(semaforoPorGravidade('baixa').cor, 'verde');
  assert.equal(semaforoPorGravidade('xyz').cor, 'neutro');
});
