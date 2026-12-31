// WhatsApp, etapa 6 (parte 6): as fotos de perfil dos contatos. Tudo inventado e sem internet: testes/baileys-falso.mjs faz o
// papel dos celulares, e o download é de mentira.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { falso } from './baileys-falso.mjs';

registerHooks({
  resolve(nome, contexto, proximo) {
    return nome === 'baileys' ? { url: new URL('./baileys-falso.mjs', import.meta.url).href, shortCircuit: true } : proximo(nome, contexto);
  },
});

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, wa, atendimento, fotos, raiz;

function sessao() {
  let cookie = null;
  const s = async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const bytes = Buffer.from(await res.arrayBuffer());
    let j = null; try { j = JSON.parse(bytes.toString()); } catch { /* imagem */ }
    return { status: res.status, corpo: j, bytes, tipo: res.headers.get('content-type') };
  };
  return s;
}
async function ok(s, metodo, caminho, corpo) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(r.status === 200 || r.status === 201, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

const ANA = sessao(); // a dona
const RUI = sessao(); // advogado, com o próprio número
const ctx = {};
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
const um = async (t, v) => (await sql(t, v))[0];
const sockDe = (n) => falso.da(n === null ? `conta-${ctx.conta}` : `conta-${ctx.conta}-n${n}`);
let seq = 0;
const novoFone = () => `55929${String(84000000 + ++seq)}`;
const jidDe = (fone) => `${fone}@s.whatsapp.net`;
async function ate(condicao, oQue, ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
/** chega uma mensagem pelo número n (null: a Organização); devolve a conversa */
async function chega(n, nome, haMinutos = 1) {
  const fone = novoFone(); const id = `FT${String(++seq).padStart(6, '0')}`;
  sockDe(n).chega({ key: { remoteJid: jidDe(fone), fromMe: false, id }, pushName: nome, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: 'oi' } });
  const m = await ate(() => um('SELECT conversa_id FROM wa_mensagens WHERE wa_id = $1', [id]), 'mensagem gravada');
  await sql('UPDATE wa_conversas SET ultima_entrada_em = $2, ultima_saida_em = NULL, criado_em = $2 WHERE id = $1', [m.conversa_id, new Date(Date.now() - haMinutos * 60000).toISOString()]);
  return { id: m.conversa_id, jid: jidDe(fone), fone, nome };
}

// ---------- o download de mentira ----------
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto inventada 1')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('foto inventada 2')]);
const enderecos = new Map(); // endereço → () => Response
let baixados = [];
const fetchFalso = async (u, opcoes) => {
  assert.equal(opcoes.redirect, 'error'); assert.ok(opcoes.signal);
  baixados.push(String(u));
  return (enderecos.get(String(u)) ?? (() => new Response('', { status: 404 })))();
};
function temFoto(conversa, bytes = JPEG) {
  const url = `https://pps.whatsapp.net/v/${conversa.id}-${++seq}.jpg`;
  enderecos.set(url, () => new Response(bytes));
  falso.fotos.set(conversa.jid, url);
}
const erro = (codigo) => Object.assign(new Error('falha inventada'), codigo ? { data: codigo } : {});

let relogio = Date.now();
/** uma volta da rotina, "segundos" depois da anterior; devolve o que foi pedido ao WhatsApp */
async function volta(segundos = 20) {
  relogio += segundos * 1000;
  const antes = falso.fotosPedidas.length;
  await fotos.passoDasFotos({ agora: relogio, fetchFn: fetchFalso });
  return falso.fotosPedidas.slice(antes);
}
const fotoDe = (c) => um('SELECT foto, mime, versao, buscada_em, proxima_em FROM wa_fotos WHERE conversa_id = $1', [c.id]);
const vencer = (c) => sql('UPDATE wa_fotos SET proxima_em = $2 WHERE conversa_id = $1', [c.id, new Date(relogio - 1000).toISOString()]);
const dias = (x, de) => Math.round((new Date(x).getTime() - de) / 86400000);
const zerar = async () => { await sql('DELETE FROM wa_conversas'); falso.fotos.clear(); fotos.esquecerRitmo(); };

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-fotos-'));
  for (const p of ['sessoes', 'midia']) fs.mkdirSync(path.join(raiz, p));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', IA_PROVEDOR: 'nenhum',
    WA_PASTA: path.join(raiz, 'sessoes'), WA_MIDIA_PASTA: path.join(raiz, 'midia'), LIMITE_ESCRITA_MIN: '0', LIMITE_LOGIN_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), WA_RELIGAR_MS: '40', WA_SUBIDA_INTERVALO_MS: '40', WA_QR_PESSOAL: '1',
  });
  delete process.env.DATAJUD_API_KEY; delete process.env.WA_FOTOS;
  falso.varios = true;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  wa = await import('../src/whatsapp.js');
  atendimento = await import('../src/atendimento.js');
  fotos = await import('../src/wa-fotos.js');
  await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
  fotos.iniciarFotos(); // com MONITOR=0 não há relógio: só liga o aviso de foto trocada; as voltas são chamadas à mão
});
after(async () => {
  fotos?.pararFotos();
  await wa?.pausarWhatsapp({ ms: 500 });
  falso.varios = false; falso.fotos.clear();
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'AUTOMACAO_WA_INTERVALO_S', 'WA_QR_PESSOAL', 'WA_RELIGAR_MS', 'WA_SUBIDA_INTERVALO_MS', 'WA_FOTOS']) delete process.env[k];
  process.env.WHATSAPP_PROVEDOR = 'simulador';
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

test('preparação: a Organização e o número de Rui ligados por QR', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@f.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  const r = await ok(ANA, 'POST', '/api/equipe', { nome: 'Rui Advogado', email: 'rui@f.test', papel: 'advogado' });
  await ok(RUI, 'POST', '/api/auth/entrar', { email: 'rui@f.test', senha: r.senha_provisoria });
  await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar');
  await ate(() => sockDe(null), 'conexão da Organização');
  sockDe(null).ler('559230001111');
  await ate(async () => (await um('SELECT situacao FROM wa_conexoes'))?.situacao === 'conectado', 'Organização conectada');
  ctx.org = (await ate(() => um('SELECT id FROM wa_numeros WHERE principal'), 'número principal')).id;
  ctx.rui = (await ok(RUI, 'POST', '/api/whatsapp/meu-numero', { nome: 'Celular do Rui' })).numero.id;
  await ok(RUI, 'POST', `/api/whatsapp/meu-numero/${ctx.rui}/conectar`);
  sockDe(ctx.rui).ler('559230002222');
  await ate(() => wa.situacaoDoNumero(ctx.conta, ctx.rui).situacao === 'conectado', 'número do Rui');
  assert.deepEqual(wa.conexoesDeQrConectadas().map((x) => x.numeroId).sort(), [ctx.rui, null].sort());
});

test('ritmo: uma foto a cada 20 s por conexão, as mais recentes primeiro, sempre pela conexão do número da conversa', async () => {
  const antiga = await chega(null, 'Org antiga', 500);
  const nova = await chega(null, 'Org nova', 5);
  const doRui = await chega(ctx.rui, 'Do Rui', 50);
  for (const c of [antiga, nova, doRui]) temFoto(c);
  const um1 = await volta();
  assert.deepEqual(um1.map((p) => [p.pasta, p.jid]).sort(), [[`conta-${ctx.conta}`, nova.jid], [`conta-${ctx.conta}-n${ctx.rui}`, doRui.jid]].sort());
  assert.deepEqual(await volta(5), [], 'ainda não passaram 20 s');
  assert.deepEqual((await volta(15)).map((p) => p.jid), [antiga.jid]);
  assert.deepEqual(await volta(), [], 'todas já têm foto');
  const f = await fotoDe(nova);
  assert.deepEqual([Buffer.from(f.foto), f.mime, f.versao, dias(f.proxima_em, relogio - 35000)], [JPEG, 'image/jpeg', 1, 7]);
  Object.assign(ctx, { antiga, nova, doRui });
});

test('rota e lista: a lista leva só a versão; a imagem vem à parte, não marca como lida e o pessoal é só da pessoa', async () => {
  const { nova, doRui } = ctx;
  await sql('UPDATE wa_conversas SET nao_lidas = 3 WHERE id = $1', [nova.id]);
  const lista = await ok(ANA, 'GET', '/api/whatsapp/inbox');
  assert.equal(lista.conversas.find((c) => c.id === nova.id).foto_versao, 1);
  assert.doesNotMatch(JSON.stringify(lista), /foto inventada|base64|"foto":/);
  const r = await ANA('GET', `/api/whatsapp/inbox/${nova.id}/foto?v=1`);
  assert.deepEqual([r.status, r.tipo, r.bytes], [200, 'image/jpeg', JPEG]);
  assert.equal((await um('SELECT nao_lidas FROM wa_conversas WHERE id = $1', [nova.id])).nao_lidas, 3);
  assert.equal((await ANA('GET', `/api/whatsapp/inbox/${doRui.id}/foto`)).status, 404, 'a dona não vê a foto do pessoal');
  assert.equal((await RUI('GET', `/api/whatsapp/inbox/${doRui.id}/foto`)).status, 200);
  assert.equal((await ok(RUI, 'GET', `/api/whatsapp/inbox/${doRui.id}`)).conversa.foto_versao, 1);
  const semFoto = await chega(null, 'Sem foto ainda', 1);
  assert.equal((await ANA('GET', `/api/whatsapp/inbox/${semFoto.id}/foto`)).status, 404);
});

test('vencidas: depois de 7 dias, só quem teve movimento no último mês; a versão só muda se a foto mudar', async () => {
  const { nova, antiga } = ctx;
  await volta(); // a "sem foto ainda", do teste anterior
  await vencer(nova); await vencer(antiga);
  await sql("UPDATE wa_conversas SET ultima_entrada_em = now() - interval '40 days', criado_em = now() - interval '40 days' WHERE id = $1", [antiga.id]);
  assert.deepEqual((await volta()).map((p) => p.jid), [nova.jid]);
  assert.equal((await fotoDe(nova)).versao, 1);
  assert.deepEqual(await volta(), [], 'sem movimento há 40 dias: não busca');
  temFoto(nova, PNG); await vencer(nova); await volta();
  const f = await fotoDe(nova);
  assert.deepEqual([Buffer.from(f.foto), f.mime, f.versao], [PNG, 'image/png', 2]);
});

test('aviso de foto trocada: só marca como vencida, sem buscar na hora', async () => {
  const { nova } = ctx;
  const antes = falso.fotosPedidas.length;
  sockDe(null).ev.emit('contacts.update', [{ id: nova.jid, imgUrl: 'changed' }, { id: ctx.antiga.jid, notify: 'só o nome' }]);
  await ate(async () => new Date((await fotoDe(nova)).proxima_em) <= new Date(), 'marcada como vencida');
  assert.equal(falso.fotosPedidas.length, antes);
  assert.ok(new Date((await fotoDe(ctx.antiga)).proxima_em) > new Date());
});

test('sem foto ou escondida apaga a guardada (7 dias); falha mantém (1 dia); três falhas param a conexão por 1 hora', async () => {
  await zerar();
  const lista = [];
  for (let i = 1; i <= 6; i++) lista.push(await chega(null, `Caso ${i}`, i));
  const [semFoto, escondida, f1, f2, f3, depois] = lista;
  for (const c of lista) temFoto(c);
  for (let i = 0; i < 2; i++) await volta();
  // o contato tirou ou escondeu
  falso.fotos.delete(semFoto.jid); await vencer(semFoto); await volta();
  falso.fotos.set(escondida.jid, erro(401)); await vencer(escondida); await volta(); // as sem linha vêm antes das vencidas
  while (!(await fotoDe(depois))) await volta();
  if ((await fotoDe(semFoto)).foto) { await vencer(semFoto); await volta(); }
  if ((await fotoDe(escondida)).foto) { await vencer(escondida); await volta(); }
  for (const c of [semFoto, escondida]) { const f = await fotoDe(c); assert.deepEqual([f.foto, f.mime, dias(f.proxima_em, relogio)], [null, null, 7], c.nome); }
  // três falhas seguidas
  fotos.esquecerRitmo();
  falso.fotos.set(f1.jid, erro(500)); falso.fotos.set(f2.jid, erro()); enderecos.set(falso.fotos.get(f3.jid), () => new Response('', { status: 500 }));
  for (const c of [f1, f2, f3]) await vencer(c);
  for (let i = 0; i < 3; i++) assert.equal((await volta()).length, 1, `falha ${i + 1}`);
  for (const c of [f1, f2, f3]) { const f = await fotoDe(c); assert.deepEqual([Buffer.from(f.foto), dias(f.proxima_em, relogio)], [JPEG, 1], `${c.nome}: a foto continua`); }
  await vencer(depois);
  assert.deepEqual(await volta(), [], 'parada');
  assert.deepEqual(await volta(59 * 60), []);
  assert.equal((await volta(61)).length, 1);
  assert.equal((await um('SELECT situacao, ultimo_erro FROM wa_conexoes')).situacao, 'conectado');
});

test('download: só https do WhatsApp, sem redirecionamento, até 200 KB e só imagem de verdade', async () => {
  const baixa = (url, resposta) => fotos.baixarFoto(url, async (u, o) => { assert.equal(o.redirect, 'error'); return resposta(); });
  const boa = () => new Response(JPEG);
  assert.equal((await baixa('https://pps.whatsapp.net/a.jpg', boa)).mime, 'image/jpeg');
  for (const url of ['http://pps.whatsapp.net/a.jpg', 'https://exemplo.test/a.jpg', 'https://whatsapp.net.exemplo.test/a.jpg', 'https://falsowhatsapp.net/a.jpg', 'https://pps.whatsapp.net:8443/a.jpg', 'https://x@pps.whatsapp.net/a.jpg', 'https://127.0.0.1/a.jpg', 'file:///etc/passwd']) {
    await assert.rejects(baixa(url, () => assert.fail(`não era para pedir ${url}`)), /fora do WhatsApp/, url);
  }
  const u = 'https://pps.whatsapp.net/a.jpg';
  await assert.rejects(baixa(u, () => new Response('', { status: 302, headers: { location: 'https://exemplo.test/' } })), /302/);
  await assert.rejects(baixa(u, () => { throw new TypeError('redirect'); }), /redirect/);
  const grande = Buffer.concat([JPEG, Buffer.alloc(200 * 1024)]);
  await assert.rejects(baixa(u, () => new Response(grande)), /grande/);
  await assert.rejects(baixa(u, () => new Response(JPEG, { headers: { 'content-length': String(300 * 1024) } })), /grande/);
  await assert.rejects(baixa(u, () => new Response('<html>não sou foto</html>')), /não é uma foto/);
  await assert.rejects(baixa(u, () => new Response('GIF89a....')), /não é uma foto/);
});

test('fora da rotina: excluída, Instagram, anonimizada, número sem QR; e o limite de 200 por dia', async () => {
  await zerar();
  const excluida = await chega(null, 'Excluída', 1);
  const anon = await chega(null, 'Anonimizada', 2);
  await ok(ANA, 'POST', '/api/whatsapp/lixeira', { ids: [excluida.id] });
  await sql("UPDATE wa_conversas SET jid = 'anon-' || id || '@lgpd.invalid', numero = NULL WHERE id = $1", [anon.id]);
  await sql("INSERT INTO wa_conversas (jid, nome, canal) VALUES ('ig:123', 'Do Instagram', 'instagram')");
  const sim = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Sem QR', provedor: 'simulador' })).numero.id;
  await sql("INSERT INTO wa_conversas (jid, numero, nome, numero_id) VALUES ('5592900@s.whatsapp.net', '5592900', 'Do simulador', $1)", [sim]);
  assert.deepEqual(await volta(), []);
  // 200 buscas nas últimas 24 h (contadas do banco depois de um reinício)
  await sql(`INSERT INTO wa_conversas (jid, numero, nome, numero_id) SELECT '55929500' || g || '@s.whatsapp.net', '55929500' || g, 'Lote ' || g, $1 FROM generate_series(1, 201) g`, [ctx.org]);
  await sql(`INSERT INTO wa_fotos (conversa_id, buscada_em, proxima_em) SELECT id, $1, $2 FROM wa_conversas WHERE nome LIKE 'Lote %' ORDER BY id LIMIT 200`,
    [new Date(relogio).toISOString(), new Date(relogio + 7 * 86400000).toISOString()]);
  fotos.esquecerRitmo();
  assert.deepEqual(await volta(), []);
  assert.equal((await volta(86400)).length, 1, 'no dia seguinte continua');
});

test('LGPD: anonimizar o cliente apaga a foto', async () => {
  await zerar();
  const c = await chega(null, 'Cliente Ficticio', 1);
  temFoto(c); await volta();
  assert.ok((await fotoDe(c)).foto);
  const { cliente } = await ok(ANA, 'POST', '/api/clientes', { nome: 'Cliente Ficticio', telefone: c.fone });
  await sql('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1', [c.id, cliente.id]);
  await ok(ANA, 'POST', `/api/clientes/${cliente.id}/anonimizar`, { confirmar: true });
  assert.equal(await fotoDe(c), undefined);
  assert.deepEqual(await volta(), [], 'e não busca de novo');
});

test('anonimizada ou excluída enquanto a foto vinha: nada é guardado', async () => {
  for (const [nome, acao] of [
    ['anonimizada', async (c) => {
      const { cliente } = await ok(ANA, 'POST', '/api/clientes', { nome: 'No meio do caminho', telefone: c.fone });
      await sql('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1', [c.id, cliente.id]);
      await ok(ANA, 'POST', `/api/clientes/${cliente.id}/anonimizar`, { confirmar: true });
    }],
    ['excluída', (c) => ok(ANA, 'POST', '/api/whatsapp/lixeira', { ids: [c.id] })],
  ]) {
    await zerar();
    const c = await chega(null, `Será ${nome}`, 1);
    temFoto(c);
    let durante = 0;
    enderecos.set(falso.fotos.get(c.jid), async () => { await acao(c); durante++; return new Response(JPEG); });
    await volta();
    assert.equal(durante, 1, `${nome} durante o download`);
    assert.equal((await sql('SELECT count(*)::int AS n FROM wa_fotos'))[0].n, 0, nome);
  }
});

test('WA_FOTOS=0 desliga tudo: não busca, não mostra e não guarda', async () => {
  const c = await chega(null, 'Com foto', 1);
  temFoto(c); await volta();
  process.env.WA_FOTOS = '0';
  const outra = await chega(null, 'Outra', 1); temFoto(outra);
  assert.deepEqual(await volta(), []);
  assert.equal((await ANA('GET', `/api/whatsapp/inbox/${c.id}/foto`)).status, 404);
  assert.equal((await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.id === c.id).foto_versao, null);
  assert.equal((await ok(ANA, 'GET', `/api/whatsapp/inbox/${c.id}`)).conversa.foto_versao, null);
  delete process.env.WA_FOTOS;
  assert.equal((await volta()).length, 1);
});
