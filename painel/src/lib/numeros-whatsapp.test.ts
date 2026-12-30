import test from 'node:test';
import assert from 'node:assert/strict';
import { AVISO_NAO_LIBERADO, buscaNoServidor, criarSequencia, destacar, escolhaValida, itensDoSeletor, mostrarSeletor, ordenarComFixadas, passoDaConsulta,
  segundosRestantes, situacaoDoCartao, type RespostaQr } from './numeros-whatsapp.ts';

const qr = { ativo: true, conectado: false, provedor: 'baileys' };
const texto = (n: object, liberado = true) => { const c = situacaoDoCartao({ ...qr, ...n }, liberado); return [c.texto, c.acao]; };

test('cartão do número por QR: texto e botão por situação', () => {
  assert.deepEqual(texto({ situacao: 'conectado', conectado: true }), ['Conectado', 'desconectar']);
  assert.deepEqual(texto({ situacao: 'conectando' }), ['Conectando…', null]);
  assert.deepEqual(texto({ situacao: 'aguardando_qr' }), ['Aguardando a leitura do QR Code', 'mostrar-qr']);
  assert.deepEqual(texto({ situacao: 'desconectado' }), ['Desconectado', 'conectar']);
  assert.equal(situacaoDoCartao({ ...qr, situacao: 'desconectado', motivo: 'Saiu no celular.' }, true).motivo, 'Saiu no celular.');
  assert.deepEqual(texto({ ativo: false }), ['Desativado', 'reativar']);
});

test('cartão: interruptor desligado, Organização, outros provedores e número de outra pessoa', () => {
  const c = situacaoDoCartao(qr, false);
  assert.deepEqual([c.acao, c.nota], ['desconectar', AVISO_NAO_LIBERADO]);
  assert.deepEqual(texto({ ativo: false }, false), ['Desativado', null]);
  assert.deepEqual(texto({ principal: true, provedor: 'conexao', conectado: true }), ['Conectado', null]);
  assert.match(situacaoDoCartao({ ...qr, principal: true, provedor: 'conexao' }, true).nota || '', /Integrações › WhatsApp/);
  assert.deepEqual(texto({ provedor: 'meta' }), ['Desconectado', 'conectar']);
  assert.deepEqual(texto({ conectado: null }), [null, null]);
  assert.deepEqual(texto({ conectado: null, ativo: false }), ['Desativado', null]);
});

test('contagem do QR Code', () => {
  assert.equal(segundosRestantes('2026-12-30T10:00:30.000Z', Date.parse('2026-12-30T10:00:00.000Z')), 30);
  assert.equal(segundosRestantes('2026-12-30T10:00:00.000Z', Date.parse('2026-12-30T10:01:00.000Z')), 0);
  assert.equal(segundosRestantes(null, 0), null);
});

const r = (x: Partial<RespostaQr>): RespostaQr => ({ situacao: 'aguardando_qr', conectado: false, erro: null, qr_png: null, qr_expira_em: null, ...x });

test('consulta do QR: conectando não é erro; conectado e erro param; rede insiste e avisa na terceira', () => {
  for (const situacao of ['aguardando_qr', 'conectando'] as const) assert.deepEqual(passoDaConsulta(2, r({ situacao })), { falhas: 0, parar: false, fim: null, erro: null, aviso: null });
  assert.equal(passoDaConsulta(0, r({ situacao: 'conectado', conectado: true })).fim, 'conectado');
  const venceu = passoDaConsulta(0, r({ situacao: 'desconectado', erro: 'O QR Code venceu sem ser lido. Gere outro.' }));
  assert.deepEqual([venceu.parar, venceu.fim, venceu.erro], [true, 'erro', 'O QR Code venceu sem ser lido. Gere outro.']);
  let f = 0;
  for (const [i, aviso] of [null, null, true].entries()) {
    const p = passoDaConsulta(f, null, { status: 0, mensagem: 'sem rede' });
    assert.equal(p.parar, false, `falha ${i + 1}`); assert.equal(!!p.aviso, !!aviso, `falha ${i + 1}`); f = p.falhas;
  }
  assert.equal(passoDaConsulta(0, null, { status: 500, mensagem: 'x' }).parar, false);
  assert.deepEqual([passoDaConsulta(0, null, { status: 404, mensagem: 'Número não encontrado.' }).parar, passoDaConsulta(0, null, { status: 404, mensagem: 'Número não encontrado.' }).erro], [true, 'Número não encontrado.']);
});

const numeros = [
  { id: 1, nome: 'Organização', ativo: true, conectado: true, principal: true },
  { id: 2, nome: 'Pós-venda', ativo: true, conectado: false },
  { id: 3, nome: 'WhatsApp da Ana', ativo: true, conectado: true, funcao: 'pessoal', meu: true },
];

test('seletor: ordem, situação em palavras e quantas esperam', () => {
  const itens = itensDoSeletor(numeros, [{ numero_id: 1, aguardando: 2 }, { numero_id: 3, aguardando: 1 }, { numero_id: null, aguardando: 4 }], false);
  assert.deepEqual(itens.map((i) => i.rotulo), ['Todos', 'Meu WhatsApp', 'Organização', 'Pós-venda']);
  assert.deepEqual(itens.map((i) => i.aguardando), [7, 1, 2, 0]);
  assert.deepEqual(itens.map((i) => i.situacao), [null, 'conectado', 'conectado', 'desconectado']);
});

test('seletor: convite, um número só e escolha lembrada', () => {
  assert.deepEqual(itensDoSeletor(numeros.slice(0, 1), [], true).map((i) => i.id), ['todos', 'meu', 1]);
  assert.equal(mostrarSeletor(numeros.slice(0, 1), false), false);
  assert.equal(mostrarSeletor(numeros.slice(0, 1), true), true);
  const itens = itensDoSeletor(numeros, [], false);
  assert.equal(escolhaValida('3', itens), 3);
  assert.equal(escolhaValida('99', itens), 'todos');
  assert.equal(escolhaValida(null, itens), 'todos');
  assert.equal(escolhaValida('meu', itensDoSeletor(numeros.slice(0, 1), [], true)), 'meu');
});

test('fixadas primeiro, mantendo a ordem de quem não é fixada', () => {
  assert.deepEqual(ordenarComFixadas([{ id: 1 }, { id: 2, fixada: true }, { id: 3 }, { id: 4, fixada: true }]).map((c) => c.id), [2, 4, 1, 3]);
});

test('busca: resposta atrasada não vale; a partir de 3 letras vai ao servidor', () => {
  const s = criarSequencia();
  const a = s.proxima(); const b = s.proxima();
  assert.equal(s.atual(a), false); assert.equal(s.atual(b), true);
  assert.equal(buscaNoServidor(' ab '), false); assert.equal(buscaNoServidor('abc'), true);
});

test('destaque: ignora acento e maiúscula, e devolve o texto original em pedaços', () => {
  assert.deepEqual(destacar('A Petição está pronta, peticao 2', 'peticao'), [
    { t: 'A ', achado: false }, { t: 'Petição', achado: true }, { t: ' está pronta, ', achado: false }, { t: 'peticao', achado: true }, { t: ' 2', achado: false }]);
  assert.deepEqual(destacar('<b>oi</b>', '<b>'), [{ t: '<b>', achado: true }, { t: 'oi</b>', achado: false }]);
  assert.deepEqual(destacar('nada', 'xyz'), [{ t: 'nada', achado: false }]);
});
