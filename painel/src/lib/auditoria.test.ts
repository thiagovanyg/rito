import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { descreverAuditoria, moduloDaAuditoria, temFrase } from './auditoria.ts';

const r = (acao: string, entidade: string, extra = {}) => descreverAuditoria({ acao, entidade, antes: null, depois: null, ...extra });

test('auditoria: a frase diz o que foi feito e em quê', () => {
  assert.deepEqual(r('prazo.cumprir', 'prazo', { alvo: 'Contestação', depois: { situacao: 'cumprido' } }), { frase: 'Cumpriu o prazo “Contestação”', detalhes: '' });
  assert.equal(r('cliente.editar', 'cliente', { alvo: 'Patrícia Lima', depois: { cliente_id: 3, ativo: true } }).frase, 'Alterou o cadastro do cliente Patrícia Lima');
  assert.equal(r('fluxo.apagar', 'fluxo', { depois: { nome: 'CRM' } }).frase, 'Apagou o quadro “CRM”');
});

test('auditoria: mostra o que mudou, com data, valor e nome', () => {
  assert.equal(r('card.prazo_conferido', 'card', { alvo: 'X', antes: { prazo: '2027-01-13' }, depois: { prazo: '2027-01-20' } }).detalhes, 'prazo: de 13/01/2027 para 20/01/2027');
  assert.equal(r('processo.valor_causa', 'processo', { antes: { valor_causa_centavos: null }, depois: { valor_causa_centavos: 1000000 } }).detalhes, 'valor da causa: R$ 10.000,00');
  assert.equal(r('processo.equipe', 'processo', { antes: { equipe_id: 1 }, depois: { equipe_id: 2 }, nomes: { antes: { equipe_id: 'Cível' }, depois: { equipe_id: 'Trabalhista' } } }).detalhes, 'equipe: de Cível para Trabalhista');
  assert.equal(r('honorario.editar', 'honorario', { antes: { situacao: 'aberto', descricao: 'a' }, depois: { situacao: 'aberto', descricao: 'b' } }).detalhes, 'descrição alterada');
  assert.equal(r('whatsapp.setor_editar', 'wa_setor', { alvo: 'B', antes: { nome: 'A', ativo: true, cor: '#1' }, depois: { nome: 'B', ativo: true, cor: '#1' } }).detalhes, 'nome: de “A” para “B”');
  assert.equal(r('whatsapp.setor_editar', 'wa_setor', { alvo: 'B', antes: { ativo: true }, depois: { ativo: false } }).detalhes, 'desativado');
});

test('auditoria: não diz "ativado" sem saber se mudou, nem repete o êxito', () => {
  assert.equal(r('fluxo.editar', 'fluxo', { depois: { nome: 'CRM', ativo: true } }).detalhes, '');
  assert.equal(r('equipe.alterar_permissao', 'equipe', { depois: { ativo: false } }).detalhes, 'desativado');
  assert.equal(r('honorario.criar', 'honorario', { depois: { modalidade: 'exito', percentual_exito: 30 } }).detalhes, 'êxito: 30%');
});

test('auditoria: nada de código na tela, nem quando a ação é nova ou o item foi apagado', () => {
  const x = r('modulo_novo.coisa_editar', 'tabela_nova', { alvo: 'Y', depois: { chave_x: { a: 1 }, sha256: 'abc' } });
  assert.deepEqual(x, { frase: 'Fez uma alteração em Outros', detalhes: '' });
  assert.equal(r('honorario.criar', 'honorario').frase, 'Criou o contrato de honorários');
  assert.equal(r('equipe.alterar_processos', 'equipe').frase, 'Mudou quais processos pode ver');
  assert.equal(moduloDaAuditoria('wa_conversa'), 'WhatsApp');
});

test('auditoria: toda ação escrita na API tem frase', () => {
  const pasta = new URL('../../../api/src/', import.meta.url);
  const faltam = new Set<string>();
  for (const f of readdirSync(pasta).filter((n) => n.endsWith('.js'))) {
    const s = readFileSync(new URL(f, pasta), 'utf8');
    for (const m of s.matchAll(/(?:registrarAuditoria|auditar)\([\s\S]{0,200}?'([a-z_]+(?:\.[a-z_-]+)+)'/g)) if (!temFrase(m[1])) faltam.add(`${f}: ${m[1]}`);
  }
  assert.deepEqual([...faltam], []);
});
