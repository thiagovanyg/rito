// "Ver tarefas da equipe" (E14c, passo 4): sem a autorização do dono, cada um vê e altera só as próprias tarefas e as
// sem responsável, em toda rota que lista ou conta tarefas.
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
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-tarefas-equipe-'));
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

const HOJE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));

async function ok(quem, metodo, caminho, corpo) {
  const r = await quem(metodo, caminho, corpo);
  assert.ok(r.status < 300, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

const PESSOAS = { advogado: ADV, assistente: ASS, estagiario: EST, secretaria: SEC };
const titulos = async (quem, extra = '') => (await ok(quem, 'GET', `/api/tarefas?situacao=aberta${extra}`)).tarefas.map((t) => t.titulo).sort();
const noRadar = async (quem, de) => (await ok(quem, 'GET', `/api/radar?tipos=tarefa&de=${de}`)).itens.map((i) => i.titulo).sort();
const TODAS = () => ['de advogado', 'de assistente', 'de estagiario', 'de secretaria', 'do cartão', 'sem responsável'];
const liberar = (papel, v, quem = DONO) => quem('PATCH', `/api/equipe/${ctx.id[papel]}`, { ver_tarefas_equipe: v });

test('preparo: escritório, equipe, cliente, tarefas de cada um e uma tarefa de cartão', async () => {
  const a = await ok(DONO, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  ctx.conta = a.conta.id;
  await ok(OUTRO, 'POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  ctx.id = {};
  for (const [papel, quem] of Object.entries(PESSOAS)) {
    const m = await ok(DONO, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email: `${papel}@exemplo.test`, papel, acesso_processos: 'todos' });
    ctx.id[papel] = m.usuario.id;
    await ok(quem, 'POST', '/api/auth/entrar', { email: `${papel}@exemplo.test`, senha: m.senha_provisoria });
  }
  ctx.cliente = (await ok(DONO, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF' })).cliente.id;
  ctx.tarefa = {};
  for (const [titulo, papel] of [...Object.keys(PESSOAS).map((p) => [`de ${p}`, p]), ['sem responsável', null]]) {
    const r = await ok(DONO, 'POST', '/api/tarefas', { titulo, vencimento: HOJE, cliente_id: ctx.cliente, responsavel_id: papel ? ctx.id[papel] : null });
    ctx.tarefa[titulo] = r.tarefa.id;
  }
  const quadro = (await ok(DONO, 'POST', '/api/fluxos', { nome: 'Quadro fictício', setor: 'juridico' })).fluxo.id;
  const fase = (await ok(DONO, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Entrada' })).fase.id;
  ctx.card = (await ok(DONO, 'POST', `/api/fluxos/${quadro}/cards`, { titulo: 'Cartão fictício', fase_id: fase })).card.id;
  await ok(DONO, 'POST', `/api/cards/${ctx.card}/tarefas`, { titulo: 'do cartão', vencimento: HOJE, responsavel_id: ctx.id.estagiario });
  ctx.tarefa['do cartão'] = (await sql("SELECT id FROM tarefas WHERE titulo = 'do cartão'"))[0].id;
});

test('sem autorização, cada cargo vê só as próprias tarefas e as sem responsável (lista, cliente e Radar)', async () => {
  for (const [papel, quem] of Object.entries(PESSOAS)) {
    const esperadas = [`de ${papel}`, ...(papel === 'estagiario' ? ['do cartão'] : []), 'sem responsável'].sort();
    assert.deepEqual(await titulos(quem), esperadas, `${papel}: lista`);
    assert.deepEqual(await titulos(quem, '&responsavel=eu'), esperadas, `${papel}: só minhas`);
    const cli = await quem('GET', `/api/clientes/${ctx.cliente}`);
    if (cli.status === 200) assert.ok(cli.corpo.tarefas.every((t) => esperadas.includes(t.titulo)), `${papel}: ficha do cliente`);
    assert.deepEqual(await noRadar(quem, 'todos'), esperadas, `${papel}: Radar`);
    assert.equal((await ok(quem, 'GET', '/api/radar/resumo?de=todos&tipos=tarefa')).total, esperadas.length, `${papel}: número do menu`);
    assert.equal((await ok(quem, 'GET', '/api/eu')).permissoes.tarefas_equipe, false);
  }
  assert.deepEqual(await titulos(DONO), TODAS(), 'o dono vê todas');
  assert.deepEqual(await noRadar(DONO, 'todos'), TODAS());
});

test('sem autorização, não altera a tarefa de colega; dentro do cartão nada muda para o jurídico', async () => {
  for (const [papel, quem] of Object.entries(PESSOAS)) {
    const alheia = ctx.tarefa[papel === 'advogado' ? 'de assistente' : 'de advogado'];
    for (const [metodo, caminho, corpo] of [['POST', 'concluir'], ['POST', 'cancelar'], ['POST', 'reabrir'], ['PATCH', '', { titulo: 'mexi' }]]) {
      const r = await quem(metodo, `/api/tarefas/${alheia}${caminho ? `/${caminho}` : ''}`, corpo);
      assert.equal(r.status, 403, `${papel} ${metodo} ${caminho}`);
    }
  }
  await ok(ADV, 'POST', `/api/tarefas/${ctx.tarefa['do cartão']}/concluir`);
  await ok(ADV, 'POST', `/api/tarefas/${ctx.tarefa['do cartão']}/reabrir`);
  assert.equal((await SEC('POST', `/api/tarefas/${ctx.tarefa['do cartão']}/concluir`)).status, 403, 'secretaria segue sem mexer na de colega');
  await ok(ADV, 'POST', `/api/tarefas/${ctx.tarefa['sem responsável']}/concluir`);
  await ok(ADV, 'POST', `/api/tarefas/${ctx.tarefa['sem responsável']}/reabrir`);
});

test('só o dono autoriza; com a autorização a pessoa vê e altera, e a retirada volta atrás', async () => {
  for (const quem of Object.values(PESSOAS)) assert.equal((await liberar('advogado', true, quem)).status, 403);
  assert.equal((await liberar('advogado', 'sim')).status, 400);
  for (const [papel, quem] of Object.entries(PESSOAS)) {
    assert.equal((await liberar(papel, true)).status, 200);
    assert.deepEqual(await titulos(quem), TODAS(), `${papel}: passa a ver todas`);
    assert.deepEqual(await noRadar(quem, 'todos'), TODAS(), `${papel}: Radar`);
    assert.equal((await ok(quem, 'GET', '/api/eu')).permissoes.tarefas_equipe, true);
    const alheia = ctx.tarefa[papel === 'advogado' ? 'de assistente' : 'de advogado'];
    await ok(quem, 'POST', `/api/tarefas/${alheia}/concluir`);
    await ok(quem, 'POST', `/api/tarefas/${alheia}/reabrir`);
    assert.equal((await liberar(papel, false)).status, 200);
    assert.equal((await titulos(quem)).length, papel === 'estagiario' ? 3 : 2, `${papel}: retirada vale na hora`);
    assert.equal((await quem('POST', `/api/tarefas/${alheia}/concluir`)).status, 403);
  }
  const trilha = await sql("SELECT acao, usuario_nome, entidade_id, antes, depois FROM auditoria WHERE acao IN ('equipe.liberar_tarefas','equipe.retirar_tarefas') ORDER BY id");
  assert.equal(trilha.length, 8);
  assert.deepEqual([trilha[0].acao, trilha[0].usuario_nome, trilha[0].entidade_id, trilha[0].depois.ver_tarefas_equipe, trilha[0].antes.ver_tarefas_equipe],
    ['equipe.liberar_tarefas', 'Ana', String(ctx.id.advogado), true, false]);
});

test('outro escritório não autoriza ninguém daqui nem vê as tarefas daqui', async () => {
  assert.equal((await liberar('advogado', true, OUTRO)).status, 404);
  assert.deepEqual(await titulos(OUTRO), []);
  assert.equal((await OUTRO('POST', `/api/tarefas/${ctx.tarefa['de advogado']}/concluir`)).status, 404);
  assert.equal((await titulos(ADV)).length, 2);
});
