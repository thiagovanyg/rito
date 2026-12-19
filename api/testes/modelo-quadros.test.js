// Importar modelo de quadros (E06 do plano): prévia sem gravar, tudo ou nada, automações desligadas, só o
// responsável e isolamento entre escritórios. Usa o modelo genérico de api/modelos/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const exemplo = () => JSON.parse(fs.readFileSync(process.env.MODELO_QUADROS || path.join(AQUI, '..', 'modelos', 'exemplo-quadros.json'), 'utf8'));
let pglite, socket, servidor, base, fecharBanco;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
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
});

const A = sessao(); // responsável do escritório A
const B = sessao(); // responsável do escritório B
const ADV = sessao();

async function ok(de, metodo, caminho, corpo, status) {
  const r = await de(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const importar = (de, modelo, simular = false) => de('POST', '/api/fluxos/modelo', { modelo, simular });
const quadros = async (de) => (await ok(de, 'GET', '/api/fluxos')).fluxos;

test('preparação', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  const m = await ok(A, 'POST', '/api/equipe', { nome: 'Pessoa advogada', email: 'adv@alfa.test', papel: 'advogado' });
  await ok(ADV, 'POST', '/api/auth/entrar', { email: 'adv@alfa.test', senha: m.senha_provisoria }, 200);
});

test('só o responsável importa, e o arquivo precisa ser um modelo', async () => {
  assert.equal((await importar(ADV, exemplo())).status, 403);
  assert.equal((await importar(A, { quadros: [] })).status, 400);
});

test('a prévia mostra o que seria criado e não grava nada', async () => {
  const r = await importar(A, exemplo(), true);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.quadros.length, exemplo().quadros.length);
  assert.equal((await quadros(A)).length, 0);
  assert.equal((await ok(A, 'GET', '/api/fluxo-campos')).campos.length, 0);
});

test('erro no meio desfaz tudo e diz onde foi', async () => {
  const m = exemplo();
  m.quadros.at(-1).automacoes = [{ nome: 'Quebrada', gatilho: { tipo: 'entrou_fase', fase: 'Não existe' }, acoes: [] }];
  const r = await importar(A, m);
  assert.equal(r.status, 400);
  assert.match(r.corpo.erro, /automação "Quebrada".*Não existe/);
  assert.equal((await quadros(A)).length, 0);
  assert.equal((await ok(A, 'GET', '/api/fluxo-campos')).campos.length, 0);
});

test('automação de WhatsApp ou de outro sistema não vem em arquivo', async () => {
  const m = exemplo();
  m.quadros[0].automacoes = [{ nome: 'Zap', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'whatsapp', numero_id: 1, texto: 'oi' }] }];
  assert.equal((await importar(A, m)).status, 400);
});

test('importa quadros, fases, campos, formulários e automações desligadas', async () => {
  const r = await importar(A, exemplo());
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const lista = await quadros(A);
  assert.equal(lista.length, exemplo().quadros.length);
  for (const [i, q] of exemplo().quadros.entries()) {
    const d = await ok(A, 'GET', `/api/fluxos/${lista[i].id}`);
    assert.deepEqual(d.fases.map((f) => f.nome), q.fases.map((f) => f.nome));
    assert.equal(d.formularios.filter((f) => f.fase_id).length, q.fases.filter((f) => f.formulario?.length).length);
  }
  const { automacoes } = await ok(A, 'GET', '/api/automacoes');
  assert.equal(automacoes.length, exemplo().quadros.flatMap((q) => q.automacoes || []).length);
  assert.ok(automacoes.every((a) => a.ativa === false));
});

test('não importa duas vezes e o outro escritório não vê nada', async () => {
  assert.equal((await importar(A, exemplo())).status, 409);
  assert.equal((await quadros(B)).length, 0);
  assert.equal((await ok(B, 'GET', '/api/fluxo-campos')).campos.length, 0);
});
