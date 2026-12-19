// Monitoramento (E07b): quem pode o quê, consultar agora sem duplicar nem rodar duas vezes, relatório das consultas,
// linha do tempo sem esconder publicação e isolamento entre escritórios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, regras, ctrl, intim, fecharBanco, pasta, djen;
let itensDjen = [];
let demoraMs = 0;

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
const A = sessao(), B = sessao(), SEC = sessao();
const ctx = {};

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-monitoramento-'));
  djen = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const pagina = Number(new URL(req.url, 'http://x').searchParams.get('pagina') || 1);
    if (demoraMs) return void setTimeout(() => res.end(JSON.stringify({ status: 'success', count: itensDjen.length, items: pagina === 1 ? itensDjen : [] })), demoraMs);
    res.end(JSON.stringify({ status: 'success', count: itensDjen.length, items: pagina === 1 ? itensDjen : [] }));
  });
  await new Promise((ok) => djen.listen(0, '127.0.0.1', ok));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', IA_PROVEDOR: 'nenhum', DOCS_PASTA: pasta, LIMITE_ESCRITA_MIN: '0',
    DJEN_URL: `http://127.0.0.1:${djen.address().port}`, DJEN_INTERVALO_MS: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  regras = await import('../src/publicacoes-regras.js');
  ctrl = await import('../src/controladoria.js');
  intim = await import('../src/intimacoes.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await new Promise((ok) => djen?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

const cnj = (n) => {
  const seq = String(n).padStart(7, '0');
  const dv = 98n - (BigInt(`${seq}2026826010000`) % 97n);
  return `${seq}${String(dv).padStart(2, '0')}20268260100`;
};
const ADV = sessao(), EST = sessao();
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const dia = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const item = (id, data) => ({ id, numero_processo: cnj(id), data_disponibilizacao: data, texto: `Fica a parte exemplo intimada do despacho número ${id}, no prazo legal de quinze dias úteis.`,
  siglaTribunal: 'TJSP', tipoComunicacao: 'Intimação', destinatarios: [{ nome: 'Parte Exemplo', polo: 'A' }], destinatarioadvogados: [] });
const parar = async (chave) => { for (let i = 0; i < 400 && intim.consultandoDjen(chave); i++) await new Promise((ok) => setTimeout(ok, 25)); };

test('preparo: dois escritórios, com advogado, estagiária e secretária', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.conta = a.corpo.conta.id;
  await B('POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'davi@exemplo.test'], [EST, 'estagiario', 'eva@exemplo.test'], [SEC, 'secretaria', 'sara@exemplo.test']]) {
    const eq = await A('POST', '/api/equipe', { nome: email.split('@')[0], email, papel });
    assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
    await s('POST', '/api/auth/entrar', { email, senha: eq.corpo.senha_provisoria });
    if (papel === 'advogado') ctx.adv = eq.corpo.usuario?.id ?? eq.corpo.membro?.id ?? eq.corpo.id;
  }
});

test('configurar (OAB, nomes, certificado, fontes, Controladoria) é só do dono', async () => {
  for (const s of [ADV, EST, SEC]) {
    assert.equal((await s('POST', '/api/oabs', { oab: '123456/SP' })).status, 403);
    assert.equal((await s('POST', '/api/termos', { cliente_id: 1, termo: 'Parte Exemplo' })).status, 403);
    assert.equal((await s('POST', '/api/mni/credenciais', { tribunal: 'trf1', endpoint: 'https://pje1g.trf1.jus.br/pje/intercomunicacao', cpf: '52998224725', senha: 'x' })).status, 403);
    assert.equal((await s('POST', '/api/publicacoes/fontes', { nome: 'Outra' })).status, 403);
    assert.equal((await s('PUT', '/api/controladoria', { fluxo_id: null })).status, 403);
  }
  const r = await A('POST', '/api/oabs', { oab: '123456/SP' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.oab = r.corpo.oab.id;
  await parar(`oab:${ctx.conta}:${ctx.oab}`);
  assert.equal((await ADV('DELETE', `/api/oabs/${ctx.oab}`)).status, 403);
});

test('consultar agora: só advogado, nunca duas juntas, sem duplicar publicação', async () => {
  for (const s of [EST, SEC]) assert.equal((await s('POST', '/api/publicacoes/consultar-agora')).status, 403);
  await sql(`UPDATE oabs_monitoradas SET consultado_em = now() - interval '1 hour', ultima_data = $1 RETURNING id`, [dia(-20)]);
  itensDjen = [item(501, dia(-40)), item(502, dia(0))];
  demoraMs = 300;
  const [um, dois] = [await ADV('POST', '/api/publicacoes/consultar-agora'), await ADV('POST', '/api/publicacoes/consultar-agora')];
  assert.equal(um.status, 202, JSON.stringify(um.corpo));
  assert.equal(um.corpo.iniciadas, 1);
  assert.equal(dois.corpo.iniciadas, 0);
  assert.equal(dois.corpo.em_andamento, 1);
  await parar(`oab:${ctx.conta}:${ctx.oab}`);
  demoraMs = 0;
  assert.equal((await ADV('POST', '/api/publicacoes/consultar-agora')).corpo.recentes, 1);
  await sql(`UPDATE oabs_monitoradas SET consultado_em = now() - interval '1 hour' RETURNING id`);
  await ADV('POST', '/api/publicacoes/consultar-agora');
  await parar(`oab:${ctx.conta}:${ctx.oab}`);
  assert.equal((await sql('SELECT count(*)::int AS n FROM intimacoes'))[0].n, 2);
});

test('linha do tempo: o período mostra tudo e diz o que ficou para trás', async () => {
  const r = await ADV('GET', `/api/intimacoes?tudo=1&desde=${dia(-13)}`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.intimacoes.length, 1);
  assert.equal(r.corpo.antes.total, 1);
  assert.equal(r.corpo.antes.ultima, dia(-40));
  assert.equal(r.corpo.intimacoes[0].destinatarios[0].nome, 'Parte Exemplo');
  assert.equal((await ADV('GET', `/api/intimacoes?tudo=1&desde=${dia(-60)}`)).corpo.intimacoes.length, 2);
});

test('linha do tempo: período De/Até obrigatório, na ordem e de no máximo 1 ano', async () => {
  const pedir = (q) => ADV('GET', `/api/intimacoes?tudo=1${q}`);
  for (const [q, texto] of [['', /data inicial/], [`&ate=${dia(0)}`, /data inicial/], [`&desde=${dia(-5)}&ate=${dia(-6)}`, /antes da inicial/],
    [`&desde=${dia(3)}`, /futuro/], ['&desde=2025-01-01&ate=2026-01-02', /1 ano/], [`&desde=${dia(-400)}`, /1 ano/]]) {
    const r = await pedir(q);
    assert.equal(r.status, 400, q);
    assert.match(r.corpo.erro, texto, q);
  }
  assert.equal((await pedir('&desde=2025-01-01&ate=2026-01-01')).status, 200); // 366 dias exatos
  assert.equal((await pedir(`&desde=${dia(-365)}`)).status, 200);
  // o Até corta o que é mais novo; o que ficou antes do De continua contado
  const r = await pedir(`&desde=${dia(-60)}&ate=${dia(-20)}`);
  assert.equal(r.corpo.intimacoes.length, 1);
  assert.equal(r.corpo.intimacoes[0].data_disponibilizacao.slice(0, 10), dia(-40));
  assert.equal(r.corpo.antes.total, 0);
  assert.equal(r.corpo.depois.total, 1); // a mais nova não some sem aviso
  assert.equal((await pedir(`&desde=${dia(-13)}`)).corpo.depois.total, 0);
  assert.equal((await pedir(`&desde=${dia(-13)}`)).corpo.antes.total, 1);
});

test('relatório das consultas: registra acerto e erro, só advogado, cada escritório o seu', async () => {
  await sql(`UPDATE oabs_monitoradas SET consultado_em = now() - interval '1 hour' RETURNING id`);
  const r0 = await intim.consultarOab(ctx.conta, ctx.oab, { manual: true, fetchFn: async () => ({ ok: false, status: 429, json: async () => ({}), headers: new Headers() }) });
  assert.equal(r0.ok, false);
  const r = await ADV('GET', '/api/publicacoes/relatorio');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.oabs.length, 1);
  assert.ok(r.corpo.oabs[0].ultimo_erro);
  assert.ok(r.corpo.historico.some((h) => h.ok) && r.corpo.historico.some((h) => !h.ok && h.erro));
  assert.ok((await ADV('GET', '/api/publicacoes/relatorio?erros=1')).corpo.historico.every((h) => !h.ok || h.erro));
  for (const s of [EST, SEC]) assert.equal((await s('GET', '/api/publicacoes/relatorio')).status, 403);
  const outro = await B('GET', '/api/publicacoes/relatorio');
  assert.equal(outro.corpo.historico.length, 0);
  assert.equal(outro.corpo.oabs.length, 0);
});
