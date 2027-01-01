// A lista única de prazos e tarefas (E14c, passo 4): um cartão, o prazo da mesma publicação e o prazo confirmado no
// cartão são um item só; só o fim do caminho cumpre; nada atrasado fica de fora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, pasta, db;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    if (corpo === undefined && metodo === 'POST') corpo = {}; // a API exige JSON
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}
const DONO = sessao(), ADV = sessao(), ASS = sessao(), EST = sessao(), SEC = sessao(), OUTRO = sessao();
const ctx = {};

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-afazeres-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', IA_PROVEDOR: 'nenhum', DOCS_PASTA: pasta, LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

function cnj(n) {
  const seq = String(n).padStart(7, '0');
  const dv = 98n - (BigInt(`${seq}2026826010000`) % 97n);
  return `${seq}${String(dv).padStart(2, '0')}20268260100`;
}
const HOJE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus' }).format(new Date());
const dia = (n) => new Date(Date.parse(`${HOJE}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));

async function ok(quem, metodo, caminho, corpo) {
  const r = await quem(metodo, caminho, corpo);
  assert.ok(r.status < 300, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

/** Envia uma publicação fictícia pela porta de entrada e devolve o id do cartão criado. */
const confirmarData = (intimacao) => ok(ADV, 'POST', `/api/intimacoes/${intimacao}/data-conferida`, {});
async function publicacao(n) {
  const res = await fetch(ctx.endereco.replace(/^https?:\/\/[^/]+/, base), { method: 'POST',
    body: JSON.stringify({ processo: cnj(n), data: dia(-1), texto: `Intimação fictícia ${n}: manifeste-se a parte autora sobre o documento ${n} juntado aos autos.` }) });
  assert.equal(res.status, 200);
  const [i] = await sql('SELECT id, card_id FROM intimacoes WHERE numero_limpo = $1', [cnj(n)]);
  assert.ok(i?.card_id, 'a publicação precisa virar cartão');
  return { card: i.card_id, intimacao: i.id };
}

// simula o que a IA e a automação "prazo do cartão = prazo sugerido" fariam
const sugerir = (card, data) => sql(`UPDATE cards SET prazo = $2::date, valores = valores || jsonb_build_object('data_prazo_ia', $2::text) WHERE id = $1`, [card, data]);

const afazeres = async (quem = ADV) => (await ok(quem, 'GET', '/api/afazeres')).itens;
const doCartao = async (card, quem = ADV) => (await afazeres(quem)).filter((i) => i.card_id === card && i.tipo === 'cartao');
const oItem = async (card, quem = ADV) => { const r = await doCartao(card, quem); assert.equal(r.length, 1, `esperava um item do cartão ${card}: ${JSON.stringify(r)}`); return r[0]; };
const prazoDe = async (id) => (await sql('SELECT situacao, vencimento::text AS vencimento, cumprido_pelo_cartao FROM prazos WHERE id = $1', [id]))[0];
const faseDe = async (card) => (await sql('SELECT fase_id, prazo::text AS prazo, arquivado FROM cards WHERE id = $1', [card]))[0];
const linhasDoPrazo = async (id) => (await afazeres()).filter((i) => i.prazo_id === id);
const emDia = async () => (await ok(ADV, 'GET', '/api/prazos/em-dia')).em_dia;
const manual = async (titulo, prazo, fase, quadro = ctx.quadro) => (await ok(ADV, 'POST', `/api/fluxos/${quadro}/cards`,
  { titulo, fase_id: fase, ...(prazo === null ? {} : { prazo: dia(prazo) }) })).card.id;

test('preparo: escritório, equipe, Monitoramento, Peticionamento que passa adiante e Protocolo', async () => {
  const a = await ok(DONO, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  ctx.conta = a.conta.id;
  await ok(OUTRO, 'POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [quem, papel] of [[ADV, 'advogado'], [ASS, 'assistente'], [EST, 'estagiario'], [SEC, 'secretaria']]) {
    const m = await ok(DONO, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email: `${papel}@exemplo.test`, papel, acesso_processos: 'todos' });
    await ok(quem, 'POST', '/api/auth/entrar', { email: `${papel}@exemplo.test`, senha: m.senha_provisoria });
  }
  for (const [rotulo, tipo] of [['Data prazo IA', 'data'], ['Prazo petição', 'data']]) await ok(DONO, 'POST', '/api/fluxo-campos', { rotulo, tipo });
  const quadro = async (nome, setor) => (await ok(DONO, 'POST', '/api/fluxos', { nome, setor })).fluxo.id;
  const fase = async (q, nome, extra = {}) => (await ok(DONO, 'POST', `/api/fluxos/${q}/fases`, { nome, ...extra })).fase.id;
  ctx.quadro = await quadro('Monitoramento fictício', 'controladoria');
  ctx.entrada = await fase(ctx.quadro, 'Entrada');
  ctx.ordem = await fase(ctx.quadro, 'Ordem');
  ctx.final = await fase(ctx.quadro, 'Resolvidas', { conclusao: true });
  ctx.perda = await fase(ctx.quadro, 'Perdidas');
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda] } });
  ctx.pet = await quadro('Peticionamento fictício', 'juridico');
  ctx.petEntrada = await fase(ctx.pet, 'Entrada');
  ctx.petConcluido = await fase(ctx.pet, 'Concluído', { conclusao: true });
  ctx.proto = await quadro('Protocolo fictício', 'juridico');
  ctx.fila = await fase(ctx.proto, 'Fila de protocolo');
  ctx.protocolado = await fase(ctx.proto, 'Protocolado', { conclusao: true });
  await ok(DONO, 'POST', '/api/automacoes', { fluxo_id: ctx.pet, nome: 'Concluído: passar para o Protocolo', ativa: true,
    gatilho: { tipo: 'entrou_fase', fase_id: ctx.petConcluido }, acoes: [{ tipo: 'enviar', fluxo_id: ctx.proto, fase_id: ctx.fila }] });
  await ok(DONO, 'PUT', '/api/controladoria', { fluxo_id: ctx.quadro });
  ctx.endereco = (await ok(DONO, 'POST', '/api/publicacoes/fontes', { nome: 'Captador Teste' })).endereco;
});

test('publicação: "Definir prazo" até conferir; confirmado, aparece uma vez com a data e a publicação fica lida', async () => {
  const pub = ctx.pub = await publicacao(1);
  let i = await oItem(pub.card);
  assert.deepEqual([i.a_conferir, i.cumprir, i.feito], [true, null, false]);
  assert.equal((await sql('SELECT lida_em FROM intimacoes WHERE id = $1', [pub.intimacao]))[0].lida_em, null);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(6) });
  i = await oItem(pub.card);
  assert.deepEqual([i.a_conferir, i.data, i.cumprir, i.prazo_id], [false, dia(6), 'cartao', null]);
  assert.ok((await sql('SELECT lida_em FROM intimacoes WHERE id = $1', [pub.intimacao]))[0].lida_em, 'fica lida');
  assert.equal((await oItem(pub.card, ASS)).cumprir, 'cartao');
  assert.equal((await oItem(pub.card, EST)).cumprir, null);
  assert.equal((await doCartao(pub.card, SEC)).length, 0, 'secretaria não vê prazos');
});

test('o prazo criado da mesma publicação e o cartão são uma linha só, e a data muda nos dois lugares', async () => {
  const pub = ctx.pub;
  await confirmarData(pub.intimacao); // sem a data confirmada, a API não cria prazo
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 30 });
  ctx.prazo = prazo.id;
  let i = await oItem(pub.card);
  assert.deepEqual([i.data, i.prazo_id], [dia(6), prazo.id], 'uma data só: a mais próxima');
  assert.equal((await afazeres()).filter((x) => x.chave === `prazo:${prazo.id}`).length, 0, 'não conta duas vezes');
  // ajustar na tela de prazos leva a data ao cartão
  await ok(ADV, 'POST', `/api/prazos/${prazo.id}/adiar`, { vencimento: dia(12), motivo: 'teste' });
  assert.equal((await faseDe(pub.card)).prazo, dia(12));
  i = await oItem(pub.card);
  assert.deepEqual([i.data, i.a_conferir], [dia(12), false]);
  // ajustar no cartão leva a data ao prazo, com histórico
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(8) });
  assert.equal((await prazoDe(prazo.id)).vencimento, dia(8));
  assert.equal((await oItem(pub.card)).data, dia(8));
  const h = await ok(ADV, 'GET', `/api/prazos/${prazo.id}/historico`);
  assert.ok(h.historico.some((x) => x.motivo === 'Data ajustada no cartão'));
  // estagiário não muda a data já definida
  assert.equal((await EST('PATCH', `/api/cards/${pub.card}`, { prazo: dia(40) })).status, 403);
  assert.equal((await prazoDe(prazo.id)).vencimento, dia(8));
  assert.equal((await oItem(pub.card)).data, dia(8), 'a data do prazo cadastrado não some');
});

test('estagiário e secretaria não concluem, não dão como perdido nem arquivam cartão com prazo', async () => {
  const card = ctx.pub.card;
  for (const quem of [EST, SEC]) {
    for (const corpo of [{ fase_id: ctx.final }, { fase_id: ctx.final, simular: true }, { fase_id: ctx.perda }]) {
      const r = await quem('POST', `/api/cards/${card}/mover`, corpo);
      assert.equal(r.status, quem === SEC ? 404 : 403, JSON.stringify(r.corpo)); // a secretaria nem vê o quadro
    }
    assert.equal((await quem('POST', `/api/cards/${card}/arquivar`)).status, quem === SEC ? 404 : 403);
    assert.equal((await quem('POST', `/api/cards/${card}/cumprir`)).status, 403);
  }
  assert.notEqual((await faseDe(card)).fase_id, ctx.final);
  await ok(EST, 'POST', `/api/cards/${card}/mover`, { fase_id: ctx.ordem }); // fase comum: pode
  const semPrazo = await manual('sem prazo', null, ctx.entrada);
  await ok(EST, 'POST', `/api/cards/${semPrazo}/mover`, { fase_id: ctx.final }); // sem prazo: nada muda
});

test('cumprir leva o cartão ao fim e cumpre o prazo junto, contado uma vez; desfazer volta os dois', async () => {
  const card = ctx.pub.card;
  await ok(ASS, 'POST', `/api/cards/${card}/cumprir`);
  assert.equal((await faseDe(card)).fase_id, ctx.final);
  assert.deepEqual(await prazoDe(ctx.prazo), { situacao: 'cumprido', vencimento: dia(8), cumprido_pelo_cartao: card });
  let i = await oItem(card);
  assert.deepEqual([i.feito, i.cumprir], [true, null]);
  // "Cumpridos por você": conta para quem cumpriu, não para os outros
  assert.equal((await ok(ASS, 'GET', '/api/paineis/meus-prazos')).cumpridos, 1);
  assert.equal((await ok(ADV, 'GET', '/api/paineis/meus-prazos')).cumpridos, 0);
  assert.equal((await linhasDoPrazo(ctx.prazo)).length, 0, 'o prazo cumprido não vira segunda linha');
  assert.equal((await EST('POST', `/api/cards/${card}/desfazer-cumprir`)).status, 403);
  await ok(ASS, 'POST', `/api/cards/${card}/desfazer-cumprir`);
  assert.equal((await faseDe(card)).fase_id, ctx.ordem);
  assert.equal((await prazoDe(ctx.prazo)).situacao, 'aberto');
  i = await oItem(card);
  assert.deepEqual([i.feito, i.prazo_id, i.cumprir], [false, ctx.prazo, 'cartao']);
  // arrastar no quadro até o fim vale o mesmo que cumprir; voltar reabre
  await ok(ADV, 'POST', `/api/cards/${card}/mover`, { fase_id: ctx.final });
  assert.equal((await prazoDe(ctx.prazo)).situacao, 'cumprido');
  await ok(ADV, 'POST', `/api/cards/${card}/mover`, { fase_id: ctx.ordem });
  assert.equal((await prazoDe(ctx.prazo)).situacao, 'aberto');
});

test('cumprido na tela de prazos, deixa de aparecer no cartão; reaberto, volta a ser uma linha', async () => {
  const card = ctx.pub.card;
  await ok(ADV, 'POST', `/api/cards/${card}/conferir-prazo`, { prazo: dia(8) });
  await ok(ADV, 'POST', `/api/prazos/${ctx.prazo}/cumprir`);
  assert.equal((await doCartao(card)).length, 0);
  assert.deepEqual((await linhasDoPrazo(ctx.prazo)).map((i) => [i.tipo, i.feito]), [['prazo', true]]);
  assert.equal((await ok(ADV, 'GET', '/api/paineis/meus-prazos')).cumpridos, 1);
  assert.equal((await ok(ADV, 'GET', `/api/cards/${card}`)).card.prazo_fatal, null);
  await ok(ADV, 'POST', `/api/prazos/${ctx.prazo}/reabrir`);
  const i = await oItem(card);
  assert.deepEqual([i.data, i.prazo_id], [dia(8), ctx.prazo]);
});

test('corrigir a data da publicação volta a pedir o prazo, ainda numa linha só', async () => {
  const pub = await publicacao(2);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(9) });
  await sql('UPDATE intimacoes SET data_a_conferir = true WHERE id = $1', [pub.intimacao]);
  await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/data-conferida`, { data: dia(-3) });
  const i = await oItem(pub.card);
  assert.deepEqual([i.a_conferir, i.data, i.cumprir], [true, dia(9), null]);
});

test('Peticionamento: "Concluído" passa o cartão adiante e o prazo continua aberto; só o Protocolo cumpre', async () => {
  const card = await manual('contestação fictícia', 2, ctx.petEntrada, ctx.pet);
  assert.equal((await oItem(card)).cumprir, null, 'no Peticionamento não há Cumprir');
  const r = await ADV('POST', `/api/cards/${card}/cumprir`);
  assert.equal(r.status, 409);
  assert.equal((await EST('POST', `/api/cards/${card}/mover`, { fase_id: ctx.petConcluido })).status, 403);
  await ok(ADV, 'POST', `/api/cards/${card}/mover`, { fase_id: ctx.petConcluido });
  let i = await oItem(card);
  assert.deepEqual([i.feito, i.data], [false, dia(2)], 'concluído no Peticionamento não é prazo cumprido');
  // a automação leva ao Protocolo em segundo plano
  for (let n = 0; n < 100 && (await sql('SELECT fluxo_id FROM cards WHERE id = $1', [card]))[0].fluxo_id !== ctx.proto; n++) await new Promise((ok) => setTimeout(ok, 50));
  assert.equal((await sql('SELECT fluxo_id FROM cards WHERE id = $1', [card]))[0].fluxo_id, ctx.proto, 'foi ao Protocolo');
  i = await oItem(card);
  assert.deepEqual([i.feito, i.cumprir], [false, 'cartao']);
  await ok(ADV, 'POST', `/api/cards/${card}/cumprir`);
  assert.equal((await faseDe(card)).fase_id, ctx.protocolado);
  assert.equal((await oItem(card)).feito, true);
});

test('"Prazos em dia" conta o prazo do cartão, uma vez só', async () => {
  const antes = await emDia();
  const atrasado = await manual('cartão atrasado', -2, ctx.ordem);
  const depois = await emDia();
  assert.equal(depois.vencidos_abertos, antes.vencidos_abertos + 1);
  // com o prazo cadastrado da mesma publicação, um só
  const pub = await publicacao(3);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(-1) });
  await confirmarData(pub.intimacao); // sem a data confirmada, a API não cria prazo
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 1, inicio: dia(-20) });
  assert.equal((await emDia()).vencidos_abertos, depois.vencidos_abertos + 1);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/cumprir`);
  const fim = await emDia();
  assert.equal(fim.vencidos_abertos, depois.vencidos_abertos);
  assert.equal(fim.com_atraso, depois.com_atraso + 1);
  assert.equal((await prazoDe(prazo.id)).situacao, 'cumprido');
  await ok(ADV, 'POST', `/api/cards/${atrasado}/arquivar`);
});

test('CRM: fase de conclusão que é de perda não cumpre prazo; ali só se abre o cartão', async () => {
  const crm = (await ok(DONO, 'POST', '/api/fluxos', { nome: 'CRM fictício', setor: 'comercial' })).fluxo.id;
  const fase = async (nome, extra = {}) => (await ok(DONO, 'POST', `/api/fluxos/${crm}/fases`, { nome, ...extra })).fase.id;
  const entrada = await fase('Contato');
  const fechado = await fase('Contrato fechado', { conclusao: true });
  const fora = await fase('Desqualificado', { conclusao: true });
  await ok(DONO, 'PATCH', `/api/fluxos/${crm}`, { config: { fases_perda: [fora] } });
  await ok(DONO, 'POST', '/api/automacoes', { fluxo_id: crm, nome: 'Fechado: passar adiante', ativa: false,
    gatilho: { tipo: 'entrou_fase', fase_id: fechado }, acoes: [{ tipo: 'enviar', fluxo_id: ctx.pet, fase_id: ctx.petEntrada }] });
  const card = await manual('contato fictício', 1, entrada, crm);
  assert.equal((await oItem(card)).cumprir, null);
  assert.equal((await ADV('POST', `/api/cards/${card}/cumprir`)).status, 409);
  assert.equal((await faseDe(card)).fase_id, entrada, 'o cartão não saiu do lugar');
  await ok(ADV, 'POST', `/api/cards/${card}/mover`, { fase_id: fora });
  assert.equal((await doCartao(card)).length, 0, 'perdido sai da lista e não aparece como cumprido');
});

const doRadar = async (quem, de = 'todos') => (await ok(quem, 'GET', `/api/radar?de=${de}&dias=7`)).itens.filter((i) => i.tipo === 'prazo');

test('sino: o prazo que está só no cartão avisa, uma vez só, e quem não vê prazos não recebe', async () => {
  const card = await manual('prazo só no cartão', 1, ctx.ordem);
  const longe = await manual('prazo longe', 30, ctx.ordem);
  const it = (await doRadar(ADV)).filter((i) => i.card_id === card);
  assert.deepEqual(it.map((i) => [i.titulo, i.urgencia, i.quando]), [['prazo só no cartão', 'alta', dia(1)]]);
  assert.equal((await doRadar(ADV)).filter((i) => i.card_id === longe).length, 0);
  assert.ok((await ok(ADV, 'GET', '/api/notificacoes')).itens.some((i) => i.card_id === card));
  assert.equal((await doRadar(SEC)).filter((i) => i.card_id).length, 0);
  assert.ok(!JSON.stringify((await ok(SEC, 'GET', '/api/notificacoes')).itens).includes('prazo só no cartão'));
  // com prazo cadastrado da mesma publicação, um aviso só, com a data mais próxima
  const pub = await publicacao(4);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(2) });
  await confirmarData(pub.intimacao); // sem a data confirmada, a API não cria prazo
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 1, inicio: dia(-1) });
  const dela = (await doRadar(ADV)).filter((i) => i.id === `prazo:${prazo.id}` || i.card_id === pub.card);
  assert.equal(dela.length, 1, JSON.stringify(dela));
  assert.equal(dela[0].quando, (await oItem(pub.card)).data);
  // cumprido, o aviso sai
  await ok(ADV, 'POST', `/api/cards/${card}/cumprir`);
  assert.equal((await doRadar(ADV)).filter((i) => i.card_id === card).length, 0);
});

test('quadro restrito: quem tem o processo vê o prazo, sem o cartão; quem não tem o processo não vê nada', async () => {
  const numero = cnj(77);
  const { processo } = await ok(DONO, 'POST', '/api/processos', { numero_cnj: numero });
  const card = await manual('NOME INTERNO DO CARTÃO', 1, ctx.ordem);
  const solto = await manual('CARTÃO SEM PROCESSO', 1, ctx.ordem);
  await sql('UPDATE cards SET processo_id = $2 WHERE id = $1', [card, processo.id]);
  const antes = await emDia();
  const cargo = (await ok(DONO, 'POST', '/api/cargos', { nome: 'Controladoria fictícia', papel_base: 'advogado' })).cargo.id;
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [cargo] } });
  const tudo = await afazeres(EST);
  const meu = tudo.filter((i) => i.chave === `card:${card}`);
  assert.deepEqual(meu.map((i) => [i.tipo, i.data, i.card_id, i.cumprir, i.quadro, i.fase, i.processo.id]), [['prazo', dia(1), null, null, null, null, processo.id]]);
  assert.ok(!JSON.stringify(tudo).includes('NOME INTERNO') && !JSON.stringify(tudo).includes('CARTÃO SEM PROCESSO'));
  assert.equal((await EST('GET', `/api/cards/${card}`)).status, 404, 'o cartão continua fechado');
  const aviso = (await doRadar(EST)).filter((i) => i.id === `card:${card}`);
  assert.deepEqual(aviso.map((i) => [i.card_id, i.processo.id, i.titulo]), [[null, processo.id, 'Prazo fatal do processo']]);
  // quem vê o quadro continua com uma linha só, a do cartão
  assert.equal((await oItem(card, DONO)).titulo, 'NOME INTERNO DO CARTÃO');
  assert.deepEqual(await emDia(), antes);
  // sem acesso ao processo, o prazo não aparece
  const [est] = await sql(`SELECT id FROM usuarios WHERE email = 'estagiario@exemplo.test'`);
  await sql(`UPDATE usuarios SET acesso_processos = 'selecionados' WHERE id = $1`, [est.id]);
  assert.equal((await afazeres(EST)).filter((i) => i.chave === `card:${card}`).length, 0);
  await sql(`UPDATE usuarios SET acesso_processos = 'todos' WHERE id = $1`, [est.id]);
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [] } });
  for (const c of [card, solto]) await ok(ADV, 'POST', `/api/cards/${c}/arquivar`);
});

test('processo e ficha do cliente: o prazo que está só no cartão aparece e conta, uma vez só', async () => {
  const { cliente } = await ok(DONO, 'POST', '/api/clientes', { nome: 'Cliente Fictício do Cartão' });
  const { processo } = await ok(DONO, 'POST', '/api/processos', { numero_cnj: cnj(88), cliente_ids: [cliente.id] });
  const card = await manual('Cartão só do processo', -1, ctx.ordem);
  await sql('UPDATE cards SET processo_id = $2 WHERE id = $1', [card, processo.id]);
  const numeros = async () => {
    const p = (await ok(ADV, 'GET', `/api/processos/${processo.id}`)).processo;
    const naLista = (await ok(ADV, 'GET', '/api/processos')).processos.find((x) => x.id === processo.id);
    const c = (await ok(ADV, 'GET', '/api/clientes?limite=500')).clientes.find((x) => x.id === cliente.id);
    return [p.prazos_abertos, p.prazos_atrasados, naLista.prazos_abertos, naLista.prazos_atrasados, c.prazos_abertos, c.prazos_atrasados];
  };
  const doProcesso = async () => (await ok(ADV, 'GET', `/api/afazeres?processo=${processo.id}`)).itens;
  const doCliente = async () => (await ok(ADV, 'GET', `/api/afazeres?cliente=${cliente.id}`)).itens;

  assert.deepEqual(await numeros(), [1, 1, 1, 1, 1, 1]);
  assert.deepEqual((await doProcesso()).map((i) => [i.tipo, i.card_id, i.data]), [['cartao', card, dia(-1)]]);
  assert.deepEqual((await doCliente()).map((i) => i.card_id), [card]);
  const analise = await ok(ADV, 'GET', `/api/processos/${processo.id}/analise`);
  assert.match(analise.resumo.texto, /Prazos abertos: Cartão só do processo até/);
  assert.ok(!analise.resumo.texto.includes('Nenhum prazo aberto'));

  // um prazo cadastrado no mesmo processo soma: são dois, e nenhum conta em dobro
  await ok(ADV, 'POST', '/api/prazos', { processo_id: processo.id, descricao: 'Prazo cadastrado fictício', vencimento: dia(4) });
  assert.deepEqual(await numeros(), [2, 1, 2, 1, 2, 1]);
  assert.equal((await doProcesso()).length, 2);

  // quem não vê o quadro continua vendo a data, sem o nome do cartão, também no processo e no resumo
  const cargo = (await ok(DONO, 'POST', '/api/cargos', { nome: 'Outra controladoria fictícia', papel_base: 'advogado' })).cargo.id;
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [cargo] } });
  const vistos = (await ok(EST, 'GET', `/api/afazeres?processo=${processo.id}`)).itens;
  assert.ok(vistos.some((i) => i.titulo === 'Prazo fatal do processo' && i.data === dia(-1) && i.card_id === null));
  const resumo = (await ok(EST, 'GET', `/api/processos/${processo.id}/analise`)).resumo.texto;
  assert.ok(resumo.includes('Prazo fatal do processo') && !resumo.includes('Cartão só do processo'));
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [] } });
  // secretaria: nada do jurídico
  assert.equal((await ok(SEC, 'GET', `/api/afazeres?processo=${processo.id}`)).itens.filter((i) => i.tipo !== 'tarefa').length, 0);
  // o filtro de outro escritório não alcança este processo
  assert.equal((await ok(OUTRO, 'GET', `/api/afazeres?processo=${processo.id}`)).itens.length, 0);
  await ok(ADV, 'POST', `/api/cards/${card}/arquivar`);
});

test('IA na nuvem: o título do cartão e o nome do cliente não saem; quem lê vê os dados no lugar', async () => {
  const cliente = (await ok(DONO, 'POST', '/api/clientes', { nome: 'Joana Inventada de Souza' })).cliente.id;
  const processo = (await ok(ADV, 'POST', '/api/processos', { numero_cnj: cnj(880), cliente_ids: [cliente] })).processo.id;
  const card = await manual('JOANA x Banco Fictício (529.982.247-25)', 4, ctx.ordem);
  await sql('UPDATE cards SET processo_id = $2 WHERE id = $1', [card, processo]);
  await ok(ADV, 'POST', '/api/prazos', { processo_id: processo, descricao: 'Réplica de Joana Inventada de Souza', vencimento: dia(6) });
  const { analisarProcesso, resumoComIa } = await import('../src/analise.js');
  const { cerebroDoProcesso, cerebroComIa } = await import('../src/cerebro.js');
  const prazosDeCartao = (await ok(ADV, 'GET', `/api/processos/${processo}/analise`)).prazos_de_cartao;
  assert.equal(prazosDeCartao.length, 1);
  const saiu = [];
  const fetchFn = async (_url, o) => {
    saiu.push(o.body);
    const texto = JSON.parse(o.body).messages.at(-1).content;
    const marcadores = texto.match(/\[NOME_\d+\]/g) || [];
    return new Response(JSON.stringify({ message: { content: `O que exige ação: ${marcadores.join(' e ')}` }, done: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  process.env.IA_PROVEDOR = 'ollama';
  try {
    await db.comConta(ctx.conta, async () => {
      const a = await resumoComIa(await analisarProcesso(processo, { prazosDeCartao }), { fetchFn });
      const c = await cerebroComIa(await cerebroDoProcesso(processo, { prazosDeCartao }), { fetchFn });
      for (const r of [a, c]) {
        assert.equal(r.fonte, 'ia', r.aviso);
        assert.match(r.texto, /JOANA x Banco Fictício \(529\.982\.247-25\)/);
        assert.match(r.texto, /Joana Inventada de Souza/);
      }
    });
  } finally { process.env.IA_PROVEDOR = 'nenhum'; }
  assert.equal(saiu.length, 2);
  for (const corpo of saiu) {
    assert.doesNotMatch(corpo, /joana|banco fictício|529\.982/i);
    assert.match(corpo, /prazo fatal do cartão \[NOME_1\] até/);
  }
});

test('lista de processos: a busca olha todos, por cliente, número e tribunal, e o limite chega a 500', async () => {
  for (let n = 900; n < 956; n++) await ok(ADV, 'POST', '/api/processos', { numero_cnj: cnj(n) });
  const achar = async (busca) => (await ok(ADV, 'GET', `/api/processos?busca=${encodeURIComponent(busca)}`)).processos.map((p) => p.numero_cnj.replace(/\D/g, ''));
  assert.equal((await ok(ADV, 'GET', '/api/processos')).processos.length, 50, 'sem pedir mais, 50');
  assert.ok((await ok(ADV, 'GET', '/api/processos?limite=500')).processos.length > 55);
  assert.deepEqual(await achar('joana inventada'), [cnj(880)], 'antigo, fora dos 50 mais novos');
  assert.deepEqual(await achar(cnj(880).slice(0, 9)), [cnj(880)]);
  assert.equal((await achar('tjsp')).length, 50);
  assert.equal((await ADV('GET', '/api/processos?limite=501')).status, 400);
});

test('fuso: Manaus sem escolha; o escolhido vale no "hoje", no banco e na sessão, só naquele escritório', async () => {
  const noBanco = async () => (await sql("SELECT current_setting('TimeZone') AS fuso"))[0].fuso;
  const diaEm = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  assert.equal((await ok(EST, 'GET', '/api/eu')).conta.fuso, 'America/Manaus');
  assert.equal(await noBanco(), 'America/Manaus');
  assert.equal((await ADV('PUT', '/api/ajustes', { fuso: 'Pacific/Kiritimati' })).status, 403, 'só o dono');
  // um fuso 18 horas à frente: na maior parte do dia, o "hoje" é outro
  await ok(DONO, 'PUT', '/api/ajustes', { fuso: 'Pacific/Kiritimati' });
  assert.equal((await ok(ADV, 'GET', '/api/afazeres')).hoje, diaEm('Pacific/Kiritimati'));
  assert.equal((await ok(ADV, 'GET', '/api/afazeres/numeros')).hoje, diaEm('Pacific/Kiritimati'));
  assert.equal((await ok(ADV, 'GET', '/api/eu')).conta.fuso, 'Pacific/Kiritimati');
  assert.equal(await noBanco(), 'Pacific/Kiritimati');
  assert.equal((await ok(OUTRO, 'GET', '/api/eu')).conta.fuso, 'America/Manaus', 'o outro escritório não muda');
  assert.equal((await ok(OUTRO, 'GET', '/api/afazeres')).hoje, diaEm('America/Manaus'));
  for (const fuso of ['-04:00', 'Marte/Olimpo', 'US/Inexistente']) assert.equal((await DONO('PUT', '/api/ajustes', { fuso })).status, 400, fuso);
  await ok(DONO, 'PUT', '/api/ajustes', { fuso: null });
  assert.equal(await noBanco(), 'America/Manaus');
});

test('listas longas: nenhum atrasado ou de hoje fica de fora, e a contagem é de todos', async () => {
  const conta = async () => {
    const itens = await afazeres(DONO);
    return { prazos: itens.filter((i) => i.tipo === 'prazo' && !i.feito && i.data <= HOJE).length, tarefas: itens.filter((i) => i.tipo === 'tarefa' && !i.feito && i.data <= HOJE).length };
  };
  const antes = await conta();
  await sql(`INSERT INTO prazos (descricao, vencimento) SELECT 'prazo ' || g, $1::date - (g % 400) FROM generate_series(1, 700) g`, [HOJE]);
  await sql(`INSERT INTO tarefas (titulo, vencimento) SELECT 'tarefa ' || g, $1::date - (g % 400) FROM generate_series(1, 700) g`, [HOJE]);
  assert.deepEqual(await conta(), { prazos: antes.prazos + 700, tarefas: antes.tarefas + 700 });
});

test('números da Home: petições de hoje, contatos e mensagens, gráfico e novidades, por cargo e por escritório', async () => {
  const numeros = async (quem) => ok(quem, 'GET', '/api/afazeres/numeros');
  const antes = await numeros(ADV);
  const [conversa] = await sql(`WITH n AS (INSERT INTO wa_numeros (nome, provedor, principal) VALUES ('Organização', 'conexao', true) RETURNING id)
    INSERT INTO wa_conversas (jid, numero_id) SELECT '5500900000001@s.whatsapp.net', id FROM n RETURNING id`);
  await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, erro) VALUES ($1, 'saida', 'ia', 'a', NULL), ($1, 'saida', 'equipe', 'b', NULL),
    ($1, 'saida', 'equipe', 'c', 'falhou'), ($1, 'entrada', 'contato', 'd', NULL), ($1, 'saida', 'sistema', 'e', NULL)`, [conversa.id]);
  await sql(`INSERT INTO pecas (titulo, tipo, situacao, conteudo) VALUES ('fictícia 1', 'contestacao', 'revisao', '[]'), ('fictícia 2', 'procuracao', 'revisao', '[]')`);
  const n = await numeros(ADV);
  assert.deepEqual(n.atendimento, { contatos: 1, contatos_ontem: 0, mensagens: 2, mensagens_ia: 1 });
  assert.deepEqual(n.peticoes, { feitas: antes.peticoes.feitas + 1, aguardando: antes.peticoes.aguardando + 1 }, 'procuração não é petição');
  assert.equal(n.semanas.length, 8);
  assert.ok(n.semanas.at(-1).total >= 1, 'o prazo cumprido hoje entra na semana');
  assert.equal(typeof n.novidades.publicacoes, 'number');
  const s = await numeros(SEC);
  assert.deepEqual([s.peticoes, s.semanas, s.novidades.publicacoes, s.novidades.andamentos], [null, null, null, null]);
  const o = await numeros(OUTRO);
  assert.deepEqual([o.atendimento.mensagens, o.peticoes.feitas, o.novidades.publicacoes, o.semanas.at(-1).total], [0, 0, 0, 0]);
});

test('Relatórios, Painéis e Jurimetria: o número é o da lista que ele abre, com os prazos que estão só em cartões', async () => {
  const paineis = async (quem) => {
    const r = (await ok(quem, 'GET', `/api/relatorios?de=${dia(-60)}&ate=${dia(60)}`)).prazos;
    const j = (await ok(quem, 'GET', '/api/jurimetria')).prazos;
    const p = await ok(quem, 'GET', '/api/jurimetria/juridica');
    return { r, j, p: p.atencao, faixas: p.prazos.urgencia, origem: p.prazos.origem };
  };
  const confere = async (quem) => {
    const { r, j, p, faixas } = await paineis(quem);
    const abertos = (await afazeres(quem)).filter((i) => i.tipo !== 'tarefa' && !i.feito);
    const n = (f) => abertos.filter(f).length;
    const atrasados = n((i) => i.data && i.data < HOJE);
    assert.deepEqual([r.abertos, j.abertos, p.prazos_abertos], Array(3).fill(abertos.length));
    assert.deepEqual([r.atrasados, j.vencidos_abertos, p.vencidos, faixas.vencidos], Array(4).fill(atrasados));
    assert.equal(p.vencem_2_dias, n((i) => i.data >= HOJE && i.data <= dia(2)));
    assert.equal(j.a_vencer_7, n((i) => i.data >= HOJE && i.data <= dia(7)));
    assert.equal(p.conferidos, n((i) => !i.a_conferir));
    assert.equal(Object.values(faixas).reduce((s, x) => s + x, 0), abertos.length, 'as faixas somam todos os abertos');
    assert.equal(r.por_pessoa.reduce((s, x) => s + x.abertos, 0), abertos.length);
    for (const x of r.por_pessoa) assert.equal(x.abertos, n((i) => (i.responsavel?.id ?? null) === x.id), x.nome);
  };
  await confere(ADV);
  const antes = await paineis(ADV);

  const card = await manual('atrasado só no cartão', -3, ctx.ordem);
  await confere(ADV);
  const com = await paineis(ADV);
  assert.deepEqual([com.r.atrasados - antes.r.atrasados, com.j.vencidos_abertos - antes.j.vencidos_abertos, com.p.vencidos - antes.p.vencidos, com.origem.cartao - antes.origem.cartao], [1, 1, 1, 1]);
  const doMes = (x, campo) => x.r.por_mes.find((m) => m.mes === dia(-3).slice(0, 7))[campo];
  assert.equal(doMes(com, 'perdidos') - doMes(antes, 'perdidos'), 1);

  // cumprido no cartão: sai dos atrasados e entra nos cumpridos, uma vez só, também depois de 30 dias
  await ok(ADV, 'POST', `/api/cards/${card}/cumprir`);
  await sql(`UPDATE cards SET entrou_na_fase_em = now() - interval '45 days' WHERE id = $1`, [card]);
  const feito = await paineis(ADV);
  assert.deepEqual([feito.r.atrasados, feito.r.cumpridos - antes.r.cumpridos, feito.j.cumpridos - antes.j.cumpridos, feito.origem.cartao - antes.origem.cartao], [antes.r.atrasados, 1, 1, 1]);
  assert.equal((await afazeres()).filter((i) => i.card_id === card).length, 0, 'a tela Prazos continua só com os últimos 30 dias');

  // cadastrado e cartão da mesma publicação contam um só
  const pub = await publicacao(9);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(-1) });
  await confirmarData(pub.intimacao); // sem a data confirmada, a API não cria prazo
  await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 1, inicio: dia(-1) });
  assert.equal((await paineis(ADV)).r.abertos - antes.r.abertos, 1);
  await confere(ADV);

  // perdido: conta como perdido e não como aberto
  await sql(`INSERT INTO prazos (descricao, vencimento, situacao) VALUES ('perdido fictício', $1, 'perdido')`, [dia(-5)]);
  const per = await paineis(ADV);
  assert.deepEqual([per.r.perdidos - antes.r.perdidos, per.j.perdidos - antes.j.perdidos, per.r.abertos - antes.r.abertos], [1, 1, 1]);
  assert.equal((await afazeres()).filter((i) => i.titulo === 'perdido fictício').length, 0);

  // quem não vê o quadro não conta os cartões soltos dele; o dono conta
  const solto = await manual('cartão de quadro fechado', -2, ctx.ordem);
  const cargo = (await ok(DONO, 'POST', '/api/cargos', { nome: 'Só controladoria', papel_base: 'advogado' })).cargo.id;
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [cargo] } });
  await confere(DONO);
  const doEst = (await ok(EST, 'GET', '/api/relatorios')).prazos;
  assert.equal(doEst.abertos, (await afazeres(EST)).filter((i) => i.tipo !== 'tarefa' && !i.feito).length);
  assert.ok((await paineis(DONO)).r.atrasados > doEst.atrasados, 'o cartão do quadro fechado não entra na conta de quem não o vê');
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { fases_perda: [ctx.perda], cargos: [] } });
  await ok(ADV, 'POST', `/api/cards/${solto}/arquivar`);
  assert.deepEqual((await ok(OUTRO, 'GET', '/api/jurimetria')).prazos.n, 0);
});

test('outro escritório não vê nada daqui nem mexe nos cartões', async () => {
  assert.deepEqual(await afazeres(OUTRO), []);
  assert.equal((await OUTRO('POST', `/api/cards/${ctx.pub.card}/cumprir`)).status, 404);
  assert.equal((await OUTRO('POST', `/api/cards/${ctx.pub.card}/desfazer-cumprir`)).status, 404);
});
