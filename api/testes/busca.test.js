// Regra da casa: toda busca de texto ignora acento e maiúscula, nos dois sentidos (src/busca.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { contendo, semAcento } from '../src/busca.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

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
async function ok(quem, metodo, caminho, corpo) {
  const r = await quem(metodo, caminho, corpo);
  assert.ok(r.status < 300, `${metodo} ${caminho} → ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok_) => servidor.listen(0, '127.0.0.1', ok_));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok_) => servidor?.close(ok_));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const DONO = sessao();
const achou = async (caminho, chave) => (await ok(DONO, 'GET', caminho))[chave];

test('texto: sem acento, minúsculo, e % _ valem como letra', () => {
  assert.equal(semAcento('AÇÃO Patrícia'), 'acao patricia');
  assert.equal(contendo('50%_'), '%50\\%\\_%');
});

test('cliente, processo, caso, cartão e busca geral: "Patricia" acha "Patrícia"', async () => {
  await ok(DONO, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  const { cliente } = await ok(DONO, 'POST', '/api/clientes', { nome: 'PATRÍCIA Gonçalves', tipo_pessoa: 'PF' });
  await ok(DONO, 'POST', '/api/clientes', { nome: 'Jose Antonio', tipo_pessoa: 'PF' });
  const { processo } = await ok(DONO, 'POST', '/api/processos', { numero_cnj: '0000001-86.2026.8.04.0001', cliente_ids: [cliente.id] });
  await ok(DONO, 'POST', '/api/casos', { cliente_id: cliente.id, titulo: 'Ação de cobrança' });
  const { fluxo } = await ok(DONO, 'POST', '/api/fluxos', { nome: 'Teste' });
  await ok(DONO, 'POST', `/api/fluxos/${fluxo.id}/fases`, { nome: 'Início' });
  await ok(DONO, 'POST', `/api/fluxos/${fluxo.id}/cards`, { titulo: 'Revisão da Patrícia' });

  for (const q of ['patricia', 'Patrícia', 'goncalves']) {
    const e = encodeURIComponent(q);
    assert.deepEqual((await achou(`/api/clientes?busca=${e}`, 'clientes')).map((c) => c.id), [cliente.id], q);
    assert.deepEqual((await achou(`/api/processos?busca=${e}`, 'processos')).map((p) => p.id), [processo.id], q);
    assert.equal((await achou(`/api/casos?busca=${e}`, 'casos')).length, 1, q);
    const grupos = (await achou(`/api/busca?q=${e}`, 'grupos')).map((g) => g.tipo);
    assert.ok(grupos.includes('clientes') && grupos.includes('processos'), q);
  }
  // o contrário também: digitar com acento acha o que foi cadastrado sem
  assert.equal((await achou(`/api/clientes?busca=${encodeURIComponent('José Antônio')}`, 'clientes')).length, 1);
  assert.equal((await achou('/api/casos?busca=acao', 'casos')).length, 1);
  assert.equal((await achou(`/api/fluxos/${fluxo.id}/cards?texto=revisao%20da%20patricia`, 'cards')).length, 1);
  assert.equal((await achou('/api/clientes?busca=%25', 'clientes')).length, 0, '% não vale como curinga');
});
