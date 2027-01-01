// Prazo dos cartões de quadro (E14c, passo 3): a ordem e a contagem olham todos os cartões (não só a página
// entregue), publicação sem conferência fica logo abaixo dos urgentes, e só advogado ou assistente jurídico confere.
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
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-quadros-prazo-'));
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
async function publicacao(n) {
  const res = await fetch(ctx.endereco.replace(/^https?:\/\/[^/]+/, base), { method: 'POST',
    body: JSON.stringify({ processo: cnj(n), data: dia(-1), texto: `Intimação fictícia ${n}: manifeste-se a parte autora sobre o documento ${n} juntado aos autos.` }) });
  assert.equal(res.status, 200);
  const [i] = await sql('SELECT id, card_id FROM intimacoes WHERE numero_limpo = $1', [cnj(n)]);
  assert.ok(i?.card_id, 'a publicação precisa virar cartão');
  return { card: i.card_id, intimacao: i.id };
}

// simula o que a IA e a automação "prazo do cartão = prazo sugerido" fariam
// a fonte destes testes não diz o que a data é: sem alguém confirmar, a API não cria prazo
const confirmarData = (intimacao) => ok(ADV, 'POST', `/api/intimacoes/${intimacao}/data-conferida`, {});
const sugerir = (card, data) => sql(`UPDATE cards SET prazo = $2::date, valores = valores || jsonb_build_object('data_prazo_ia', $2::text) WHERE id = $1`, [card, data]);

async function manual(titulo, prazo, fase = ctx.ordem) {
  const r = await ok(DONO, 'POST', `/api/fluxos/${ctx.quadro}/cards`, { titulo, fase_id: fase, ...(prazo === null ? {} : { prazo: dia(prazo) }) });
  return r.card.id;
}

const listar = async (extra = {}, quem = DONO, fase = ctx.ordem) => ok(quem, 'GET', `/api/fluxos/${ctx.quadro}/cards?${new URLSearchParams({ fase, ...extra })}`);
const nomes = (r) => r.cards.map((c) => ctx.nomes[c.id]);
const ver = async (id, quem = DONO) => (await ok(quem, 'GET', `/api/cards/${id}`)).card;

test('preparo: escritório, equipe, quadro da Controladoria, fases e fonte de publicações', async () => {
  const a = await ok(DONO, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  ctx.conta = a.conta.id;
  await ok(OUTRO, 'POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [quem, papel] of [[ADV, 'advogado'], [ASS, 'assistente'], [EST, 'estagiario'], [SEC, 'secretaria']]) {
    const m = await ok(DONO, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email: `${papel}@exemplo.test`, papel, acesso_processos: 'todos' });
    await ok(quem, 'POST', '/api/auth/entrar', { email: `${papel}@exemplo.test`, senha: m.senha_provisoria });
  }
  for (const [rotulo, tipo] of [['Data prazo IA', 'data'], ['Prazo petição', 'data'], ['Número processo', 'texto_curto'], ['Obrigatório', 'texto_curto']]) {
    const r = await DONO('POST', '/api/fluxo-campos', { rotulo, tipo });
    if (rotulo === 'Obrigatório') ctx.campo = r.corpo.campo;
  }
  const chaves = (await sql('SELECT chave FROM fluxo_campos')).map((c) => c.chave);
  assert.ok(chaves.includes('data_prazo_ia') && chaves.includes('prazo_peticao'), chaves.join());
  ctx.quadro = (await ok(DONO, 'POST', '/api/fluxos', { nome: 'Monitoramento fictício', setor: 'controladoria' })).fluxo.id;
  const fase = async (nome, extra = {}) => (await ok(DONO, 'POST', `/api/fluxos/${ctx.quadro}/fases`, { nome, ...extra })).fase.id;
  ctx.entrada = await fase('Entrada');
  ctx.ordem = await fase('Ordem');
  ctx.final = await fase('Resolvidas', { conclusao: true });
  await ok(DONO, 'PUT', '/api/controladoria', { fluxo_id: ctx.quadro });
  ctx.endereco = (await ok(DONO, 'POST', '/api/publicacoes/fontes', { nome: 'Captador Teste' })).endereco;
});

test('ordem: urgentes no topo, "Definir prazo" logo abaixo, nas quatro ordenações', async () => {
  const pub = await publicacao(1);
  const urgentePub = await publicacao(2);
  await sugerir(urgentePub.card, dia(0));
  await sql('UPDATE cards SET fase_id = $2 WHERE id = ANY($1::int[])', [[pub.card, urgentePub.card], ctx.ordem]);
  const c = {
    atrasado: await manual('atrasado', -1),
    tres: await manual('tres', 3),
    cinco: await manual('cinco', 5),
    vinte: await manual('vinte', 20),
    semA: await manual('semA', null),
    semB: await manual('semB', null),
    definir: pub.card,
    iaHoje: urgentePub.card,
  };
  ctx.cards = c;
  ctx.nomes = Object.fromEntries(Object.entries(c).map(([n, id]) => [id, n]));
  // idade fixa: criação e entrada na fase em horas atrás (o atrasado é o mais antigo na fase)
  const idade = { atrasado: 90, vinte: 80, cinco: 70, semA: 60, tres: 50, definir: 40, iaHoje: 30, semB: 20 };
  for (const [n, h] of Object.entries(idade)) {
    await sql(`UPDATE cards SET criado_em = now() - make_interval(hours => $2), entrou_na_fase_em = now() - make_interval(hours => $2) WHERE id = $1`, [c[n], h]);
  }
  const topo = ['atrasado', 'iaHoje', 'tres', 'definir'];
  assert.deepEqual(nomes(await listar({ ordem: 'prazo' })), [...topo, 'cinco', 'vinte', 'semB', 'semA']);
  assert.deepEqual(nomes(await listar({ ordem: 'sem_prazo' })), [...topo, 'semB', 'semA', 'cinco', 'vinte']);
  assert.deepEqual(nomes(await listar({ ordem: 'novos' })), [...topo, 'semB', 'semA', 'cinco', 'vinte']);
  assert.deepEqual(nomes(await listar({ ordem: 'antigos' })), [...topo, 'vinte', 'cinco', 'semA', 'semB']);
  assert.equal((await DONO('GET', `/api/fluxos/${ctx.quadro}/cards?ordem=xx`)).status, 400);
});

test('o urgente que ficaria fora da primeira página vem nela, e a contagem considera todos', async () => {
  // sem "ordem" (como antes), o atrasado seria o último da fase
  assert.equal(nomes(await listar()).at(-1), 'atrasado');
  const p1 = await listar({ ordem: 'prazo', limite: 1 });
  assert.deepEqual(nomes(p1), ['atrasado']);
  assert.equal(p1.quantidade, 8);
  assert.equal(p1.urgentes, 2, 'atrasado e o de hoje (mesmo sugerido pela IA); o de 3 dias não conta');
  const p2 = await listar({ ordem: 'prazo', limite: 3, pagina: 2 });
  assert.deepEqual(nomes(p2), ['definir', 'cinco', 'vinte']);
});

test('o que o cartão informa: efetivo, a conferir e sugerido', async () => {
  const hoje = await ver(ctx.cards.iaHoje);
  assert.equal(hoje.prazo_a_conferir, true);
  assert.equal(hoje.prazo_efetivo, dia(0));
  assert.equal(hoje.prazo_sugerido, dia(0));
  const definir = await ver(ctx.cards.definir);
  assert.equal(definir.prazo_a_conferir, true);
  assert.equal(definir.prazo_efetivo, null);
  const comum = await ver(ctx.cards.cinco);
  assert.equal(comum.prazo_a_conferir, false);
  assert.equal(comum.publicacao, false);
});

test('fase de conclusão: sem urgência, sem "Definir prazo" e fora da contagem', async () => {
  const pub = await publicacao(3);
  await sugerir(pub.card, dia(-5));
  // concluída antes desta regra existir: hoje a API não deixa concluir sem conferir
  await sql('UPDATE cards SET fase_id = $2 WHERE id = $1', [pub.card, ctx.final]);
  const r = await listar({ ordem: 'prazo' }, DONO, ctx.final);
  assert.equal(r.urgentes, 0);
  assert.equal(r.cards[0].prazo_a_conferir, false);
});

test('conferir prazo: só advogado ou assistente jurídico, com auditoria; mudança posterior pede de novo', async () => {
  const id = ctx.cards.definir;
  const rota = `/api/cards/${id}/conferir-prazo`;
  assert.equal((await EST('POST', rota, { prazo: dia(10) })).status, 403);
  // a secretaria nem vê cartão ligado a processo
  assert.ok([403, 404].includes((await SEC('POST', rota, { prazo: dia(10) })).status));
  assert.equal((await OUTRO('POST', rota, { prazo: dia(10) })).status, 404);
  assert.equal((await ASS('POST', rota, {})).status, 400);
  assert.equal((await ASS('POST', `/api/cards/${ctx.cards.cinco}/conferir-prazo`, { prazo: dia(10) })).status, 400);
  assert.equal((await ver(id)).prazo_a_conferir, true);

  const r = await ASS('POST', rota, { prazo: dia(10) });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.card.prazo_a_conferir, false);
  assert.equal(r.corpo.card.prazo_efetivo, dia(10));
  const [reg] = await sql(`SELECT usuario_nome, depois FROM auditoria WHERE acao = 'card.prazo_conferido' AND entidade_id = $1`, [String(id)]);
  assert.equal(reg.usuario_nome, 'Pessoa assistente');
  assert.equal(reg.depois.prazo, dia(10));

  // conferido, quem não confere não muda nem apaga a data
  for (const prazo of [dia(30), null]) assert.equal((await EST('PATCH', `/api/cards/${id}`, { prazo })).status, 403);
  assert.deepEqual([(await ver(id)).prazo, (await ver(id)).prazo_a_conferir], [dia(10), false]);
  // advogado digitando a data no cartão também confere
  await ok(ADV, 'PATCH', `/api/cards/${id}`, { prazo: dia(12) });
  assert.equal((await ver(id)).prazo_a_conferir, false);
});

test('"Não há prazo": tira a data sugerida e fica registrado; nova sugestão pede conferência', async () => {
  const id = ctx.cards.iaHoje;
  const r = await ok(ADV, 'POST', `/api/cards/${id}/conferir-prazo`, { sem_prazo: true });
  assert.equal(r.card.prazo, null);
  assert.equal(r.card.prazo_efetivo, null, 'a sugestão da IA deixa de contar');
  assert.equal(r.card.prazo_a_conferir, false);
  const [reg] = await sql(`SELECT usuario_nome, antes FROM auditoria WHERE acao = 'card.sem_prazo' AND entidade_id = $1`, [String(id)]);
  assert.equal(reg.usuario_nome, 'Pessoa advogado');
  assert.equal(reg.antes.prazo, dia(0));
  await sugerir(id, dia(2));
  const c = await ver(id);
  assert.equal(c.prazo_a_conferir, true);
  assert.equal(c.prazo_efetivo, dia(2));
});

test('estagiário preenchendo o prazo da petição não confere; advogado confere', async () => {
  const pub = await publicacao(4);
  await ok(EST, 'PATCH', `/api/cards/${pub.card}`, { valores: { prazo_peticao: dia(1) } });
  let c = await ver(pub.card);
  assert.equal(c.prazo_a_conferir, true);
  assert.equal(c.prazo_efetivo, dia(1), 'a data digitada aparece mesmo sem conferência');
  await ok(ADV, 'PATCH', `/api/cards/${pub.card}`, { valores: { prazo_peticao: dia(2) } });
  c = await ver(pub.card);
  assert.equal(c.prazo_a_conferir, false);
  assert.equal(c.prazo_efetivo, dia(2));
});

test('prazo criado a partir da publicação conta como conferido e aparece no cartão', async () => {
  const pub = await publicacao(5);
  await confirmarData(pub.intimacao);
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 15 });
  const c = await ver(pub.card);
  assert.equal(c.prazo_a_conferir, false);
  assert.equal(c.prazo_efetivo, prazo.vencimento);
});

test('publicação sem conferência não é concluída nem arquivada, por pessoa ou automação', async () => {
  const pub = await publicacao(6);
  await sugerir(pub.card, dia(0));
  const mover = (quem, corpo = {}) => quem('POST', `/api/cards/${pub.card}/mover`, { fase_id: ctx.final, ...corpo });
  for (const quem of [EST, ASS, DONO]) {
    const r = await mover(quem);
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /Ninguém conferiu o prazo/);
    assert.equal((await quem('POST', `/api/cards/${pub.card}/arquivar`, {})).status, 409);
  }
  assert.equal((await mover(EST, { simular: true })).status, 409, 'a tela é avisada antes dos 5 segundos');
  const { gravar } = await import('../src/rotas-fluxos.js');
  await assert.rejects(db.comConta(ctx.conta, () => gravar(pub.card, { fase_id: ctx.final })), /Ninguém conferiu/);
  assert.equal((await ver(pub.card)).prazo_a_conferir, true);
  // entre fases de trabalho, e cartão que não é de publicação, seguem livres
  await ok(EST, 'POST', `/api/cards/${pub.card}/mover`, { fase_id: ctx.ordem });
  // decisão do usuário (24/12/2026): arquivar cartão com prazo fatal é de advogado ou assistente jurídico
  const comPrazo = await manual('comum', 0);
  assert.equal((await EST('POST', `/api/cards/${comPrazo}/arquivar`, {})).status, 403);
  await ok(ASS, 'POST', `/api/cards/${comPrazo}/arquivar`, {});
  // estagiário digitar a data não resolve; advogado digitando a data ao concluir, sim
  assert.equal((await mover(EST, { valores: { prazo_peticao: dia(1) } })).status, 409);
  assert.equal((await mover(ADV, { valores: { prazo_peticao: dia(2) } })).status, 200);

  const outra = await publicacao(7);
  await ok(ASS, 'POST', `/api/cards/${outra.card}/conferir-prazo`, { sem_prazo: true });
  await ok(EST, 'POST', `/api/cards/${outra.card}/arquivar`, {});
});

test('fase de perda também exige a conferência', async () => {
  const pub = await publicacao(8);
  await sql(`UPDATE fluxos SET config = config || jsonb_build_object('fases_perda', jsonb_build_array($2::int)) WHERE id = $1`, [ctx.quadro, ctx.ordem]);
  try {
    assert.equal((await EST('POST', `/api/cards/${pub.card}/mover`, { fase_id: ctx.ordem })).status, 409);
  } finally { await sql(`UPDATE fluxos SET config = config - 'fases_perda' WHERE id = $1`, [ctx.quadro]); }
});

test('prazo criado vale no lugar da data da IA, e cumprido deixa de pesar no cartão', async () => {
  const pub = await publicacao(9);
  await sugerir(pub.card, dia(-1));
  await confirmarData(pub.intimacao);
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/prazo`, { dias: 15 });
  assert.equal((await ver(pub.card)).prazo_efetivo, prazo.vencimento);
  await ok(ADV, 'POST', `/api/prazos/${prazo.id}/cumprir`, {});
  let c = await ver(pub.card);
  assert.equal(c.prazo_efetivo, null);
  assert.equal(c.prazo_a_conferir, false);
  await ok(ADV, 'POST', `/api/prazos/${prazo.id}/reabrir`, {});
  assert.equal((await ver(pub.card)).prazo_efetivo, prazo.vencimento, 'reaberto, volta a contar');

  // a data que uma pessoa confirmou no cartão continua valendo, se for anterior
  const p2 = await publicacao(10);
  await confirmarData(p2.intimacao);
  await sugerir(p2.card, dia(1));
  await ok(ADV, 'POST', `/api/cards/${p2.card}/conferir-prazo`, { prazo: dia(1) });
  const z = (await ok(ADV, 'POST', `/api/intimacoes/${p2.intimacao}/prazo`, { dias: 15 })).prazo;
  assert.equal((await ver(p2.card)).prazo_efetivo, dia(1));
  // confirmada no cartão com a mesma data do prazo: cumprir o prazo resolve os dois
  await ok(ADV, 'POST', `/api/cards/${p2.card}/conferir-prazo`, { prazo: z.vencimento });
  await ok(ADV, 'POST', `/api/prazos/${z.id}/cumprir`, {});
  c = await ver(p2.card);
  assert.equal(c.prazo_efetivo, null);
});

test('corrigir a data da publicação faz o cartão pedir conferência de novo, mesmo com prazo já criado', async () => {
  const marcar = (id) => sql('UPDATE intimacoes SET data_a_conferir = true WHERE id = $1', [id]);
  const pub = await publicacao(11);
  await marcar(pub.intimacao);
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(9) });
  await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/data-conferida`, {});
  assert.equal((await ver(pub.card)).prazo_a_conferir, false, 'só confirmar a data não muda nada');
  await marcar(pub.intimacao);
  await ok(ADV, 'POST', `/api/intimacoes/${pub.intimacao}/data-conferida`, { data: dia(-3) });
  let r = await ver(pub.card);
  assert.equal(r.prazo_a_conferir, true);
  assert.equal(r.prazo_refazer, true);
  assert.equal(r.prazo_sugerido, null, 'o prazo contado da data errada não é sugerido');
  assert.equal(r.prazo_efetivo, dia(9), 'mas continua na cor e na ordem até alguém conferir');
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(7) });
  r = await ver(pub.card);
  assert.equal(r.prazo_a_conferir, false);
  assert.equal(r.prazo_refazer, false);
  assert.equal(r.prazo_sugerido, dia(7));

  const com = await publicacao(12);
  await confirmarData(com.intimacao);
  const { prazo } = await ok(ADV, 'POST', `/api/intimacoes/${com.intimacao}/prazo`, { dias: 15 });
  await marcar(com.intimacao); // a dúvida sobre a data apareceu depois do prazo
  await ok(ADV, 'POST', `/api/intimacoes/${com.intimacao}/data-conferida`, { data: dia(-3) });
  const c = await ver(com.card);
  assert.equal(c.prazo_a_conferir, true);
  assert.equal(c.prazo_efetivo, prazo.vencimento, 'o prazo aberto continua contando até alguém conferir');
});

test('um prazo só: "Prazo fatal" do formulário e o prazo do cartão andam juntos, e a fase não cobra de novo', async () => {
  const [campo] = await sql(`SELECT id, rotulo FROM fluxo_campos WHERE chave = 'prazo_peticao'`);
  const [antes] = await sql('SELECT itens FROM fluxo_formularios WHERE fluxo_id = $1 AND fase_id = $2', [ctx.quadro, ctx.ordem]);
  await ok(DONO, 'PUT', `/api/fluxos/${ctx.quadro}/formularios`, { fase_id: ctx.ordem, itens: [{ campo_id: campo.id, obrigatorio: true }] });
  const { fases } = await ok(DONO, 'GET', `/api/fluxos/${ctx.quadro}`);
  const destino = fases.find((f) => f.ativo && !f.conclusao && f.id !== ctx.ordem).id;
  const sair = (id, quem = ADV, corpo = {}) => quem('POST', `/api/cards/${id}/mover`, { fase_id: destino, simular: true, ...corpo });
  try {
    // publicação: cobra enquanto ninguém confere, mesmo que uma automação tenha posto a data
    const pub = await publicacao(20);
    await ok(EST, 'POST', `/api/cards/${pub.card}/mover`, { fase_id: ctx.ordem });
    const { gravar } = await import('../src/rotas-fluxos.js');
    await db.comConta(ctx.conta, () => gravar(pub.card, { prazo: dia(8) }, [], { automacao: true }));
    let c = await ver(pub.card);
    assert.equal(c.valores.prazo_peticao, undefined, 'automação não preenche o que é de uma pessoa');
    assert.equal((await sair(pub.card)).status, 400);
    await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(9) });
    c = await ver(pub.card);
    assert.deepEqual([c.prazo, c.valores.prazo_peticao, c.prazo_fatal], [dia(9), dia(9), dia(9)]);
    assert.equal((await sair(pub.card)).status, 200);
    // "Não há prazo" também resolve
    await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { sem_prazo: true });
    c = await ver(pub.card);
    assert.deepEqual([c.prazo, c.valores.prazo_peticao, c.prazo_fatal, c.prazo_a_conferir], [null, undefined, null, false]);
    assert.equal((await sair(pub.card)).status, 200);
    // digitar no formulário muda o prazo do cartão; apagar o prazo apaga o campo
    const comum = await manual('prazo único', null);
    assert.equal((await sair(comum)).status, 400);
    await ok(EST, 'PATCH', `/api/cards/${comum}`, { valores: { prazo_peticao: dia(6) } });
    assert.equal((await ver(comum)).prazo, dia(6));
    await ok(ASS, 'PATCH', `/api/cards/${comum}`, { prazo: dia(7) });
    assert.equal((await ver(comum)).valores.prazo_peticao, dia(7));
    await ok(ADV, 'PATCH', `/api/cards/${comum}`, { prazo: null });
    assert.equal((await ver(comum)).valores.prazo_peticao, undefined);
  } finally { await ok(DONO, 'PUT', `/api/fluxos/${ctx.quadro}/formularios`, { fase_id: ctx.ordem, itens: antes?.itens || [] }); }
});

test('prazo fatal já definido: estagiário não muda nem apaga por caminho nenhum; onde não há data, anota', async () => {
  const id = await manual('prazo definido', 3, ctx.entrada);
  const recusa = async (caminho, corpo, metodo = 'POST') => {
    const r = await EST(metodo, `/api/cards/${id}${caminho}`, corpo);
    assert.equal(r.status, 403, `${caminho} ${JSON.stringify(corpo)}: ${JSON.stringify(r.corpo)}`);
    assert.match(r.corpo.erro, /advogado ou assistente jurídico/);
  };
  for (const v of [dia(20), null]) {
    await recusa('', { prazo: v }, 'PATCH');
    await recusa('', { valores: { prazo_peticao: v } }, 'PATCH');
    await recusa('/mover', { fase_id: ctx.ordem, valores: { prazo_peticao: v } });
    await recusa('/mover', { fase_id: ctx.ordem, simular: true, valores: { prazo_peticao: v } });
  }
  assert.deepEqual([(await ver(id)).prazo, (await ver(id)).valores.prazo_peticao], [dia(3), dia(3)]);
  await recusa('/arquivar', {});
  // o resto do cartão continua livre, e mandar a mesma data de novo não é mudar
  await ok(EST, 'PATCH', `/api/cards/${id}`, { titulo: 'prazo definido, outro título', prazo: dia(3), valores: { prazo_peticao: dia(3) } });
  await ok(EST, 'POST', `/api/cards/${id}/mover`, { fase_id: ctx.ordem });
  // sem data: anota uma vez; depois de anotada em cartão comum, já é o prazo definido
  const vazio = await manual('sem data ainda', null);
  await ok(EST, 'PATCH', `/api/cards/${vazio}`, { prazo: dia(5) });
  assert.equal((await EST('PATCH', `/api/cards/${vazio}`, { prazo: null })).status, 403);
  await ok(ASS, 'PATCH', `/api/cards/${vazio}`, { prazo: null });
  // publicação que ninguém conferiu: a data é anotação, dá para corrigir, e continua pedindo conferência
  const pub = await publicacao(77);
  await ok(EST, 'PATCH', `/api/cards/${pub.card}`, { prazo: dia(9) });
  await ok(EST, 'PATCH', `/api/cards/${pub.card}`, { prazo: dia(8) });
  assert.equal((await ver(pub.card)).prazo_a_conferir, true);
  // conferida como "Não há prazo": anotar uma data volta a pedir conferência
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { sem_prazo: true });
  await ok(EST, 'PATCH', `/api/cards/${pub.card}`, { prazo: dia(4) });
  assert.equal((await ver(pub.card)).prazo_a_conferir, true);
});

test('vencimento antes do fatal: recua de fim de semana e feriado, mas não atravessa o recesso', async () => {
  const { vencimentoAntesDe } = await import('../src/prazo-cartao.js');
  const v = (base, n) => db.comConta(ctx.conta, () => vencimentoAntesDe(base, n));
  const ano = Number(HOJE.slice(0, 4)) + 2; // longe o bastante para não cair em "hoje"
  const semana = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
  for (const d of [`${ano}-01-20`, `${ano}-01-14`, `${ano}-03-10`]) {
    const r = await v(d);
    const recuo = (Date.parse(d) - Date.parse(r)) / 86400000;
    assert.ok(recuo >= 3 && recuo <= 5, `${d} → ${r}`);
    assert.ok(![0, 6].includes(semana(r)), r);
  }
  assert.ok(await v(`${ano}-01-02`, 1) < `${ano}-01-01`, 'pula o feriado de 1º de janeiro');
  assert.equal(await v(dia(1)), HOJE, 'nunca antes de hoje');
});

test('tarefa no cartão: a que vence primeiro, vencimento sugerido 3 dias antes e aviso quando o fatal muda', async () => {
  const pub = await publicacao(21);
  const abrir = () => ok(ADV, 'GET', `/api/cards/${pub.card}`);
  assert.equal((await abrir()).vencimento_sugerido, null, 'sem prazo conferido não há o que sugerir');
  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(20) });
  let d = await abrir();
  assert.ok(d.vencimento_sugerido <= dia(17) && d.vencimento_sugerido >= dia(10), d.vencimento_sugerido);
  assert.equal(d.card.tarefa, null);
  const criar = async (titulo, n) => (await ok(ADV, 'POST', `/api/cards/${pub.card}/tarefas`, { titulo, vencimento: n === null ? null : dia(n) })).tarefa;
  await criar('sem data', null);
  const revisar = await criar('revisar', 19);
  const juntar = await criar('juntar documento', 17);
  d = await abrir();
  assert.deepEqual([d.card.tarefa.titulo, d.card.tarefa.vencimento, d.card.tarefa.abertas], ['juntar documento', dia(17), 3]);
  assert.ok(d.card.tarefa.responsavel_nome);
  assert.equal(d.card.prazo_efetivo, dia(20), 'a tarefa não muda a cor nem a ordem');
  assert.ok(d.tarefas.every((t) => t.conferir_vencimento === false));

  await ok(ADV, 'POST', `/api/cards/${pub.card}/conferir-prazo`, { prazo: dia(18) });
  d = await abrir();
  const marcadas = () => d.tarefas.filter((t) => t.conferir_vencimento).map((t) => t.titulo).sort();
  assert.deepEqual(marcadas(), ['juntar documento', 'revisar']);
  await ok(ADV, 'PATCH', `/api/tarefas/${revisar.id}`, { vencimento: dia(16) });
  await ok(ADV, 'PATCH', `/api/tarefas/${juntar.id}`, { vencimento: dia(17) }); // conferiu e manteve
  d = await abrir();
  assert.deepEqual(marcadas(), []);
  assert.ok(d.eventos.some((e) => e.tipo === 'tarefa' && e.dados.vencimento && e.de === dia(19) && e.para === dia(16)));
  // concluir as tarefas não cumpre o prazo fatal
  for (const t of d.tarefas) await ok(ADV, 'POST', `/api/tarefas/${t.id}/concluir`, {});
  d = await abrir();
  assert.deepEqual([d.card.tarefa, d.card.prazo_fatal], [null, dia(18)]);
});

test('filtro por período usa a data que o cartão mostra, na lista, na quantidade e na contagem', async () => {
  const pub = await publicacao(13);
  await sql(`UPDATE cards SET valores = valores || jsonb_build_object('data_prazo_ia', $2::text) WHERE id = $1`, [pub.card, dia(0)]);
  const ate = await listar({ prazo_ate: dia(0), ordem: 'prazo' }, DONO, ctx.entrada);
  assert.ok(ate.cards.some((c) => c.id === pub.card));
  assert.equal(ate.quantidade, ate.cards.length);
  assert.equal(ate.urgentes, ate.cards.length);
  assert.ok(ate.cards.every((c) => c.prazo_efetivo <= dia(0)));
  const depois = await listar({ prazo_de: dia(1), prazo_ate: dia(60) }, DONO, ctx.entrada);
  assert.ok(!depois.cards.some((c) => c.id === pub.card));
  assert.ok(depois.cards.length > 0 && depois.cards.every((c) => c.prazo_efetivo >= dia(1)));
});

test('simular confere tudo e não move; o que a fase cobra aparece na hora', async () => {
  const id = ctx.cards.cinco;
  const r = await ok(DONO, 'POST', `/api/cards/${id}/mover`, { fase_id: ctx.final, simular: true });
  assert.equal(r.simulado, true);
  assert.equal((await ver(id)).fase_id, ctx.ordem);
  assert.equal((await sql(`SELECT count(*)::int AS n FROM card_eventos WHERE card_id = $1 AND tipo = 'moveu'`, [id]))[0].n, 0);
  await ok(DONO, 'PUT', `/api/fluxos/${ctx.quadro}/formularios`, { fase_id: ctx.ordem, itens: [{ campo_id: ctx.campo.id, obrigatorio: true }] });
  const f = await DONO('POST', `/api/cards/${id}/mover`, { fase_id: ctx.final, simular: true });
  assert.equal(f.status, 400);
  assert.deepEqual(f.corpo.faltando, ['Obrigatório']);
});

test('quem confere por token não vale', async () => {
  const { podeConferirPrazo } = await import('../src/prazo-cartao.js');
  assert.equal(podeConferirPrazo({ papel: 'dono' }), true);
  assert.equal(podeConferirPrazo({ papel: 'assistente' }), true);
  assert.equal(podeConferirPrazo({ papel: 'dono', via_token: true }), false);
  assert.equal(podeConferirPrazo({ papel: 'estagiario' }), false);
});

test('o ícone do quadro é guardado nos ajustes, vem na lista dos quadros e pode voltar ao automático', async () => {
  const icone = async () => (await ok(DONO, 'GET', '/api/fluxos')).fluxos.find((f) => f.id === ctx.quadro).config.icone;
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { icone: 'radar' } });
  assert.equal(await icone(), 'radar');
  assert.equal((await DONO('PATCH', `/api/fluxos/${ctx.quadro}`, { config: { icone: '<svg>' } })).status, 400);
  await ok(DONO, 'PATCH', `/api/fluxos/${ctx.quadro}`, { config: { icone: null } });
  assert.equal(await icone(), null);
});
