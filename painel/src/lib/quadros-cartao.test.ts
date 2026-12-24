import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aplicarMudancas, corDaFase, destinos, parteDoCartao, prazoNoCartao, proximaFase, tarefaNoCartao, type Coluna } from './quadros-cartao.ts';
import { criarFila } from './adiados.ts';
import type { Card } from './api-fluxos.ts';

test('prazo do cartão: sem data não escreve nada; sem conferência pede "Definir prazo"', () => {
  assert.equal(prazoNoCartao(null, {}), null);
  assert.equal(prazoNoCartao(0, {})?.texto, 'Hoje');
  assert.equal(prazoNoCartao(10, { prazo_a_conferir: true })?.texto, 'Definir prazo');
  assert.equal(prazoNoCartao(null, { prazo_a_conferir: true })?.texto, 'Definir prazo');
  const urgente = prazoNoCartao(0, { prazo_a_conferir: true })!;
  assert.equal(urgente.texto, 'Hoje · Definir prazo');
  assert.equal(urgente.cor, 'vermelho');
  assert.match(prazoNoCartao(-2, { prazo_a_conferir: true })!.texto, /^Atrasado 2D · Definir prazo$/);
});

test('cor da faixa: Controladoria e cor quase preta em cinza', () => {
  assert.equal(corDaFase('#3b82f6', 'juridico'), '#3b82f6');
  assert.equal(corDaFase('#3b82f6', 'controladoria'), 'var(--sem-cinza)');
  assert.equal(corDaFase('#111827', 'juridico'), 'var(--sem-cinza)');
  assert.equal(corDaFase(null, 'comercial'), 'var(--sem-cinza)');
});

test('seta: respeita os movimentos permitidos e sugere a fase seguinte', () => {
  const fases = [{ id: 1, ativo: true }, { id: 2, ativo: true }, { id: 3, ativo: true }, { id: 4, ativo: false }];
  assert.deepEqual(destinos(fases, 2, false, []).map((f) => f.id), [1, 3]);
  assert.deepEqual(destinos(fases, 2, true, [{ de: 2, para: 1 }]).map((f) => f.id), [1]);
  assert.equal(proximaFase(fases, 2, destinos(fases, 2, false, []))?.id, 3);
  assert.equal(proximaFase(fases, 3, destinos(fases, 3, false, []))?.id, 1);
});

test('parte do cartão: cliente, nome do formulário ou primeira parte da publicação', () => {
  assert.equal(parteDoCartao({ cliente_nome: 'Ana', valores: {} }), 'Ana');
  assert.equal(parteDoCartao({ cliente_nome: null, valores: { partes_envolvidos: 'Bia Souza; Empresa X' } }), 'Bia Souza');
  assert.equal(parteDoCartao({ cliente_nome: null, valores: {} }), null);
});

const card = (id: number, fase: number, prazo: string | null = null) =>
  ({ id, fase_id: fase, titulo: `c${id}`, prazo_efetivo: prazo, fase_fechada: false }) as Card;

test('mudança esperando o "Desfazer": o cartão aparece no destino e as contagens acompanham, uma vez só', () => {
  const colunas: Record<number, Coluna | 'erro'> = {
    1: { cards: [card(10, 1, '2026-12-20')], quantidade: 40, urgentes: 2 },
    2: { cards: [card(20, 2, '2026-12-25'), card(21, 2)], quantidade: 2, urgentes: 0 },
  };
  const opcoes = { fechada: (f: number) => f === 3 };
  const mudancas = [{ card: card(10, 1), para: 2 }];
  const depois = aplicarMudancas(colunas, mudancas, '2026-12-24', opcoes);
  const origem = depois[1] as Coluna;
  const destino = depois[2] as Coluna;
  assert.deepEqual([origem.quantidade, origem.urgentes, origem.cards.length], [39, 1, 0]);
  assert.deepEqual(destino.cards.map((c) => c.id), [10, 20, 21]); // urgente vai para o topo
  assert.deepEqual([destino.quantidade, destino.urgentes], [3, 1]);
  // depois que o servidor gravou e a tela releu, aplicar de novo não conta duas vezes
  assert.deepEqual(aplicarMudancas(depois, mudancas, '2026-12-24', opcoes), depois);
  // sem urgência, entra logo depois dos urgentes
  const outro = aplicarMudancas({ 1: { cards: [card(11, 1)], quantidade: 1, urgentes: 0 }, 2: colunas[2] },
    [{ card: card(11, 1), para: 2 }], '2026-12-24', opcoes);
  assert.deepEqual((outro[2] as Coluna).cards.map((c) => c.id), [20, 11, 21]);
  // arquivar só tira da fase
  const arquivado = aplicarMudancas(colunas, [{ card: card(10, 1), arquivar: true }], '2026-12-24', opcoes);
  assert.equal((arquivado[1] as Coluna).quantidade, 39);
  assert.equal(arquivado[2], colunas[2]);
  // fase que não deu para ler continua avisando erro
  assert.equal(aplicarMudancas({ 1: colunas[1], 2: 'erro' }, mudancas, '2026-12-24', opcoes)[2], 'erro');
});

const mudanca = [{ card: card(1, 1), para: 2 }];
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('"Desfazer" antes do tempo: nada vai para o servidor', async () => {
  const fila = criarFila(20);
  let enviados = 0;
  const id = fila.adiar({ texto: 'x', mudancas: mudanca, gravar: async () => { enviados++; } });
  assert.equal(fila.desfazer(id), true);
  await espera(40);
  assert.equal(enviados, 0);
  assert.equal(fila.estado().fila.length, 0);
});

test('passado o tempo, grava uma vez só, avisa a tela e sai da fila', async () => {
  const fila = criarFila(10);
  let enviados = 0;
  let relidas = 0;
  fila.aoGravar(() => { relidas++; });
  const id = fila.adiar({ texto: 'x', mudancas: mudanca, gravar: async () => { enviados++; } });
  await espera(40);
  await fila.gravarTudo();
  assert.deepEqual([enviados, relidas, fila.estado().fila.length], [1, 1, 0]);
  assert.equal(fila.desfazer(id), false);
});

test('trocar de tela ou fechar a página: o pedido sai na mesma hora, sem esperar os 5 segundos', async () => {
  const fila = criarFila(60000);
  const enviados: number[] = [];
  fila.adiar({ texto: 'a', mudancas: mudanca, gravar: async () => { enviados.push(1); } });
  fila.adiar({ texto: 'b', mudancas: mudanca, gravar: async () => { enviados.push(2); } });
  const fim = fila.gravarTudo();
  assert.deepEqual(enviados, [1, 2]); // antes de qualquer espera
  await fim;
  assert.equal(fila.estado().fila.length, 0);
});

test('mexer de novo no cartão grava antes o que esperava; falha ao gravar aparece em aviso', async () => {
  const fila = criarFila(60000);
  fila.adiar({ texto: 'Movido para “B”: c1', mudancas: mudanca, gravar: async () => { throw new Error('Sem conexão.'); } });
  await fila.gravarDoCartao(99);
  assert.equal(fila.estado().fila.length, 1);
  await fila.gravarDoCartao(1);
  assert.equal(fila.estado().fila.length, 0);
  assert.match(fila.estado().falhas[0].texto, /Não foi gravado: Movido para “B”: c1\. Sem conexão\./);
  fila.fecharFalha(fila.estado().falhas[0].id);
  assert.equal(fila.estado().falhas.length, 0);
});

test('linha da tarefa: quem, quando e quantas; vermelha só se atrasou ou se passa do fatal', () => {
  const t = (vencimento: string | null, abertas = 1) => ({ id: 1, titulo: 'x', vencimento, responsavel_nome: 'Ana Souza', abertas });
  const ver = (tarefa: ReturnType<typeof t> | null, prazo_fatal: string | null = '2027-01-20', prazo_a_conferir = false) =>
    tarefaNoCartao({ tarefa, prazo_fatal, prazo_a_conferir }, '2027-01-10');
  assert.equal(ver(null), null);
  assert.deepEqual(ver(t('2027-01-18')), { texto: 'Tarefa vence 18/01 · Ana', alerta: false });
  assert.deepEqual(ver(t('2027-01-10', 3)), { texto: 'Tarefa vence hoje · Ana · + 2', alerta: false });
  assert.deepEqual(ver(t('2027-01-08')), { texto: 'Tarefa venceu 08/01 · Ana', alerta: true });
  assert.deepEqual(ver(t('2027-01-22')), { texto: 'Tarefa vence 22/01, depois do fatal · Ana', alerta: true });
  assert.equal(ver(t('2027-01-22'), '2027-01-20', true)?.alerta, false, 'data que ninguém conferiu não serve de comparação');
  assert.deepEqual(ver(t(null)), { texto: 'Tarefa sem vencimento · Ana', alerta: false });
});
