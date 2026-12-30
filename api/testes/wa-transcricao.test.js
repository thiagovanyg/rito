// Áudio e vídeo recebidos pelo WhatsApp (QR) e transcrição pela OpenAI. Sem rede: uma "OpenAI" falsa em 127.0.0.1 responde.
// Cobre: guardar e servir o áudio, transcrição ligada/desligada, sem chave, sem aceite, erro da OpenAI e tentativas, arquivo
// grande, vídeo sem transcrição, o texto da transcrição NÃO entrar na mensagem (nada chega à IA), cargos, auditoria,
// registro de integrações sem a chave e isolamento entre escritórios.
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
let pglite, socket, servidor, base, db, fecharBanco, pastaMidia, falso;
const pedidos = []; // o que a "OpenAI" falsa recebeu
let modo = 'ok'; // ok | erro500 | erro401 | limite_uma_vez
let limiteJaDado = false;
const CHAVE = 'sk-TESTE-transcricao-0001';
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 2)]);
const AMR = Buffer.concat([Buffer.from('#!AMR\n'), Buffer.alloc(100, 3)]);

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const tipo = res.headers.get('content-type') || '';
    return { status: res.status, tipo, corpo: tipo.includes('json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaMidia = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-trans-midia-'));
  falso = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (p) => partes.push(p));
    req.on('end', () => {
      const corpo = Buffer.concat(partes).toString('latin1');
      pedidos.push({ url: req.url, auth: req.headers.authorization, tipo: req.headers['content-type'], corpo });
      const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (modo === 'erro500') return json({ error: { message: 'boom SEGREDO-NO-CORPO' } }, 500);
      if (modo === 'erro401') return json({ error: { message: 'bad key' } }, 401);
      if (modo === 'limite_uma_vez' && !limiteJaDado) { limiteJaDado = true; return json({ error: {} }, 429); }
      return json({ text: '  Bom dia, doutor. Quero saber do meu processo.  ' });
    });
  });
  await new Promise((ok2) => falso.listen(0, '127.0.0.1', ok2));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    WA_MIDIA_PASTA: pastaMidia, LIMITE_ESCRITA_MIN: '0', TRANSCRICAO_ESPERA_MS: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), OPENAI_TRANSCRICAO_URL_TESTE: `http://127.0.0.1:${falso.address().port}/v1/audio/transcriptions`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((ok2) => servidor.listen(0, '127.0.0.1', ok2));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok2) => servidor?.close(ok2));
  await new Promise((ok2) => falso?.close(ok2));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['OPENAI_TRANSCRICAO_URL_TESTE', 'WA_MIDIA_PASTA', 'TRANSCRICAO_ESPERA_MS']) delete process.env[k];
  if (pastaMidia) fs.rmSync(pastaMidia, { recursive: true, force: true });
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const SEC = sessao();
const ctx = {}; let seq = 0;
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
// chega um áudio/vídeo do contato (como o Baileys entrega) e espera a transcrição em segundo plano terminar
async function chegar(buf, { tipo = 'audio', voz = true, texto = '(mensagem sem texto: áudio, foto, vídeo ou arquivo)', fone = `9299${String(1000000 + ++seq).slice(1)}`, conta = ctx.conta, numeroId = null } = {}) {
  const { receber } = await import('../src/atendimento.js');
  const r = await receber(conta, { jid: `55${fone}@s.whatsapp.net`, numero: `55${fone}`, nome: 'Contato', texto, waId: `W${++seq}-${Date.now()}`,
    anexo: { buf, nome: tipo === 'video' ? 'video.mp4' : 'audio.ogg', legenda: null, tipo, voz } }, { numeroId });
  await (await import('../src/wa-transcricao.js')).aguardarTranscricoes();
  return r;
}
const ultimaMidia = async () => (await sql('SELECT * FROM wa_midias ORDER BY id DESC LIMIT 1'))[0];

test('preparação: dois escritórios e equipe', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.contaB = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Beta'")).rows[0].id;
});

test('transcrição desligada: o áudio é guardado com player, aviso claro e nada vai à OpenAI', async () => {
  const antes = pedidos.length;
  await chegar(OGG);
  const md = await ultimaMidia();
  assert.equal(md.tipo, 'audio'); assert.equal(md.voz, true); assert.equal(md.transcricao_situacao, 'indisponivel');
  assert.match(md.transcricao_aviso, /desligada/);
  assert.equal(pedidos.length, antes);
  const c = await ok(A, 'GET', '/api/whatsapp/transcricao');
  assert.equal(c.transcricao.ligada, false); assert.equal(c.transcricao.pronta, false);
});

test('o arquivo é servido com o tipo certo (OGG/Opus) e a conversa mostra a situação da transcrição', async () => {
  const md = await ultimaMidia();
  const r = await A('GET', `/api/whatsapp/midias/${md.id}`);
  assert.equal(r.status, 200); assert.match(r.tipo, /audio\/ogg/); assert.deepEqual(r.corpo, OGG);
  const conv = (await sql('SELECT id FROM wa_conversas ORDER BY id DESC LIMIT 1'))[0].id;
  const d = await ok(A, 'GET', `/api/whatsapp/inbox/${conv}`);
  const m = d.mensagens.find((x) => x.midia);
  assert.equal(m.midia.tipo, 'audio'); assert.equal(m.midia.transcricao.situacao, 'indisponivel');
  assert.equal(m.texto, '(mensagem sem texto: áudio, foto, vídeo ou arquivo)');
});

test('só o dono liga e desliga; a auditoria registra quem fez', async () => {
  for (const s of [ADV, SEC]) await ok(s, 'PUT', '/api/whatsapp/transcricao', { ligada: true }, 403);
  const t = (await ok(A, 'PUT', '/api/whatsapp/transcricao', { ligada: true })).transcricao;
  assert.equal(t.ligada, true); assert.equal(t.pronta, false); assert.match(t.motivo, /chave da OpenAI/);
  await ok(A, 'PUT', '/api/whatsapp/transcricao', { modelo: 'nome inválido!' }, 400);
  const aud = await sql(`SELECT usuario_nome, acao, depois FROM auditoria WHERE acao LIKE 'whatsapp.transcricao%'`);
  assert.equal(aud.length, 1); assert.equal(aud[0].acao, 'whatsapp.transcricao_ligar'); assert.equal(aud[0].usuario_nome, 'Ana Dona');
  assert.equal(JSON.stringify(aud).includes(CHAVE), false);
});

test('ligada, mas sem chave ou sem o aceite: aviso claro, nada enviado', async () => {
  const antes = pedidos.length;
  await chegar(OGG);
  assert.match((await ultimaMidia()).transcricao_aviso, /chave da OpenAI/);
  await ok(A, 'PUT', '/api/agentes/provedores/openai', { token: CHAVE });
  await chegar(OGG);
  const md = await ultimaMidia();
  assert.equal(md.transcricao_situacao, 'indisponivel'); assert.match(md.transcricao_aviso, /aceite/);
  assert.equal(pedidos.length, antes);
});

test('com chave e aceite: transcreve em português, mostra o texto e NÃO mexe no texto da mensagem', async () => {
  await ok(A, 'PUT', '/api/agentes/provedores/openai', { aceite_nuvem: true });
  const r = await ok(A, 'GET', '/api/whatsapp/transcricao');
  assert.equal(r.transcricao.pronta, true);
  await chegar(OGG);
  const md = await ultimaMidia();
  assert.equal(md.transcricao_situacao, 'pronta'); assert.equal(md.transcricao_texto, 'Bom dia, doutor. Quero saber do meu processo.');
  assert.equal(md.transcricao_modelo, 'gpt-transcribe'); assert.equal(md.transcricao_tentativas, 1);
  const p = pedidos.at(-1);
  assert.equal(p.auth, `Bearer ${CHAVE}`); assert.match(p.tipo, /multipart\/form-data/);
  assert.match(p.corpo, /name="model"\r\n\r\ngpt-transcribe/); assert.match(p.corpo, /name="languages"\r\n\r\npt/);
  assert.match(p.corpo, /filename="audio\.ogg"/);
  const msg = (await sql('SELECT texto FROM wa_mensagens WHERE midia_id = $1', [md.id]))[0];
  assert.equal(msg.texto, '(mensagem sem texto: áudio, foto, vídeo ou arquivo)');
  assert.equal((await sql(`SELECT count(*)::int AS n FROM wa_mensagens WHERE texto ILIKE '%processo%'`))[0].n, 0, 'a transcrição não entra em nenhuma mensagem (nada chega à IA)');
  const conv = (await sql('SELECT id FROM wa_conversas ORDER BY id DESC LIMIT 1'))[0].id;
  const d = await ok(A, 'GET', `/api/whatsapp/inbox/${conv}`);
  assert.equal(d.mensagens.find((x) => x.midia).midia.transcricao.texto, md.transcricao_texto);
});

test('modelo configurável: o nome escolhido pelo dono vai na chamada (com "language" nos modelos antigos)', async () => {
  await ok(A, 'PUT', '/api/whatsapp/transcricao', { modelo: 'gpt-4o-mini-transcribe' });
  await chegar(OGG);
  const p = pedidos.at(-1);
  assert.match(p.corpo, /name="model"\r\n\r\ngpt-4o-mini-transcribe/); assert.match(p.corpo, /name="language"\r\n\r\npt/);
  await ok(A, 'PUT', '/api/whatsapp/transcricao', { modelo: '' });
});

test('erro da OpenAI: 3 tentativas, depois "falhou"; o registro não leva a chave nem o corpo da resposta', async () => {
  modo = 'erro500';
  const antes = pedidos.length;
  await chegar(OGG);
  const md = await ultimaMidia();
  assert.equal(md.transcricao_situacao, 'falhou'); assert.equal(md.transcricao_tentativas, 3); assert.equal(pedidos.length - antes, 3);
  const logs = await sql(`SELECT * FROM integracao_logs WHERE etapa = 'transcricao_audio'`);
  assert.ok(logs.length >= 3);
  const texto = JSON.stringify(logs) + JSON.stringify(md);
  assert.equal(texto.includes(CHAVE), false); assert.equal(texto.includes('SEGREDO-NO-CORPO'), false);
  assert.equal(logs.at(-1).nivel, 'erro');
  // mensagem e player continuam na conversa
  assert.ok((await sql('SELECT 1 FROM wa_mensagens WHERE midia_id = $1', [md.id])).length);
});

test('chave recusada (401) não insiste; limite (429) tenta de novo e funciona', async () => {
  modo = 'erro401';
  let antes = pedidos.length;
  await chegar(OGG);
  assert.equal(pedidos.length - antes, 1); assert.equal((await ultimaMidia()).transcricao_situacao, 'falhou');
  modo = 'limite_uma_vez'; limiteJaDado = false; antes = pedidos.length;
  await chegar(OGG);
  const md = await ultimaMidia();
  assert.equal(pedidos.length - antes, 2); assert.equal(md.transcricao_situacao, 'pronta'); assert.equal(md.transcricao_tentativas, 2);
  modo = 'ok';
});

test('"transcrever de novo": advogado pode, secretaria não; já pronto não repete', async () => {
  const falhou = (await sql(`SELECT id FROM wa_midias WHERE transcricao_situacao = 'falhou' ORDER BY id`))[0];
  await ok(SEC, 'POST', `/api/whatsapp/midias/${falhou.id}/transcrever`, undefined, 403);
  await ok(ADV, 'POST', `/api/whatsapp/midias/${falhou.id}/transcrever`, undefined, 202);
  await (await import('../src/wa-transcricao.js')).aguardarTranscricoes();
  assert.equal((await sql('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [falhou.id]))[0].s, 'pronta');
  await ok(ADV, 'POST', `/api/whatsapp/midias/${falhou.id}/transcrever`, undefined, 409);
});

test('formato que a OpenAI não aceita (AMR): guardado, sem chamar a OpenAI, com aviso', async () => {
  const antes = pedidos.length;
  await chegar(AMR);
  const md = await ultimaMidia();
  assert.equal(md.transcricao_situacao, 'falhou'); assert.match(md.transcricao_aviso, /formato/i); assert.equal(pedidos.length, antes);
});

test('arquivo grande demais é recusado sem derrubar o atendimento', async () => {
  const antes = (await sql('SELECT count(*)::int AS n FROM wa_midias'))[0].n;
  const grande = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(17 * 1024 * 1024)]);
  const r = await chegar(grande);
  assert.ok(!r.erro);
  assert.equal((await sql('SELECT count(*)::int AS n FROM wa_midias'))[0].n, antes);
  assert.ok((await sql(`SELECT 1 FROM wa_mensagens WHERE direcao = 'entrada' ORDER BY id DESC LIMIT 1`)).length, 'a mensagem chegou');
});

test('vídeo: guardado e tocável, sem transcrição e sem chamar a OpenAI', async () => {
  const antes = pedidos.length;
  await chegar(MP4, { tipo: 'video', voz: false });
  const md = await ultimaMidia();
  assert.equal(md.tipo, 'video'); assert.equal(md.transcricao_situacao, null); assert.equal(pedidos.length, antes);
  const r = await A('GET', `/api/whatsapp/midias/${md.id}`);
  assert.equal(r.status, 200); assert.match(r.tipo, /video\/mp4/);
});

test('transcrição desligada de novo: o áudio novo não vai à OpenAI; desligar fica na auditoria', async () => {
  await ok(A, 'PUT', '/api/whatsapp/transcricao', { ligada: false });
  const antes = pedidos.length;
  await chegar(OGG);
  assert.equal((await ultimaMidia()).transcricao_situacao, 'indisponivel'); assert.equal(pedidos.length, antes);
  assert.ok((await sql(`SELECT 1 FROM auditoria WHERE acao = 'whatsapp.transcricao_desligar'`)).length);
});

test('isolamento: outro escritório não vê o áudio nem a configuração, e não usa a chave do primeiro', async () => {
  const md = (await sql(`SELECT id FROM wa_midias WHERE tipo = 'audio' ORDER BY id DESC LIMIT 1`))[0];
  await ok(B, 'GET', `/api/whatsapp/midias/${md.id}`, undefined, 404);
  await ok(B, 'POST', `/api/whatsapp/midias/${md.id}/transcrever`, undefined, 404);
  const t = (await ok(B, 'GET', '/api/whatsapp/transcricao')).transcricao;
  assert.equal(t.ligada, false); assert.equal(t.chave, false);
  await ok(B, 'PUT', '/api/whatsapp/transcricao', { ligada: true });
  const antes = pedidos.length;
  await chegar(OGG, { conta: ctx.contaB });
  const mdB = (await db.comConta(ctx.contaB, () => db.linhas('SELECT * FROM wa_midias ORDER BY id DESC LIMIT 1')))[0];
  assert.equal(mdB.transcricao_situacao, 'indisponivel'); assert.equal(pedidos.length, antes);
  assert.equal((await db.comConta(ctx.contaB, () => db.linhas('SELECT count(*)::int AS n FROM wa_midias')))[0].n, 1);
});

// ---------- ajustes da revisão ----------
test('reinício no meio: ao subir, os áudios "pendente" são retomados; quem esgotou as 3 tentativas vira "falhou"', async () => {
  const { retomarTranscricoes, aguardarTranscricoes } = await import('../src/wa-transcricao.js');
  await ok(A, 'PUT', '/api/whatsapp/transcricao', { ligada: true });
  await chegar(OGG); await chegar(OGG);
  const [a, b] = (await sql(`SELECT id FROM wa_midias WHERE tipo = 'audio' ORDER BY id DESC LIMIT 2`)).map((x) => x.id);
  await sql(`UPDATE wa_midias SET transcricao_situacao = 'pendente', transcricao_texto = NULL, transcricao_tentativas = 1 WHERE id = $1`, [a]);
  await sql(`UPDATE wa_midias SET transcricao_situacao = 'pendente', transcricao_texto = NULL, transcricao_tentativas = 3 WHERE id = $1`, [b]);
  const antes = pedidos.length;
  await retomarTranscricoes(); await aguardarTranscricoes();
  const [ra] = await sql('SELECT transcricao_situacao AS s, transcricao_texto AS t FROM wa_midias WHERE id = $1', [a]);
  const [rb] = await sql('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [b]);
  assert.equal(ra.s, 'pronta'); assert.ok(ra.t);
  assert.equal(rb.s, 'falhou');
  assert.equal(pedidos.length - antes, 1, 'só o que ainda tinha tentativa foi enviado');
});

test('erro inesperado no trabalho de fundo: o áudio não fica "transcrevendo" para sempre', async () => {
  const { agendarTranscricao, aguardarTranscricoes } = await import('../src/wa-transcricao.js');
  await chegar(OGG);
  const { id } = await ultimaMidia();
  await sql(`UPDATE wa_midias SET transcricao_situacao = 'pendente', transcricao_tentativas = 0 WHERE id = $1`, [id]);
  await pglite.exec('RESET ROLE; ALTER TABLE wa_midias RENAME COLUMN transcricao_tentativas TO tentativas_temp'); // força um erro de banco fora do tratamento normal
  try { agendarTranscricao(ctx.conta, id); await aguardarTranscricoes(); } finally { await pglite.exec('RESET ROLE; ALTER TABLE wa_midias RENAME COLUMN tentativas_temp TO transcricao_tentativas; SET ROLE rito_app'); } // devolve o papel da aplicação: sem ele, a RLS não vale
  const [r] = await sql('SELECT transcricao_situacao AS s, transcricao_aviso AS a FROM wa_midias WHERE id = $1', [id]);
  assert.equal(r.s, 'falhou'); assert.match(r.a, /erro no servidor/);
  // e "Tentar transcrever" volta a funcionar
  await ok(ADV, 'POST', `/api/whatsapp/midias/${id}/transcrever`, undefined, 202);
  await aguardarTranscricoes();
  assert.equal((await sql('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [id]))[0].s, 'pronta');
});

test('número pessoal: o áudio é guardado e não vai à OpenAI sozinho, nem na retomada; só quando a pessoa pede', async () => {
  const { retomarTranscricoes, aguardarTranscricoes } = await import('../src/wa-transcricao.js');
  const { numero: n } = await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', nome: 'Pessoal', funcao: 'pessoal' });
  await sql('UPDATE wa_numeros SET conectado = true WHERE id = $1', [n.id]);
  const antes = pedidos.length;
  await chegar(OGG, { fone: '92988889999', numeroId: n.id });
  const md = await ultimaMidia();
  assert.equal(md.tipo, 'audio'); assert.equal(md.transcricao_situacao, 'indisponivel'); assert.match(md.transcricao_aviso, /só é transcrito se você pedir/);
  await sql("UPDATE wa_midias SET transcricao_situacao = 'pendente' WHERE id = $1", [md.id]);
  await retomarTranscricoes(); await aguardarTranscricoes();
  assert.equal((await ultimaMidia()).transcricao_situacao, 'indisponivel');
  assert.equal(pedidos.length, antes);
  assert.equal((await ADV('POST', `/api/whatsapp/midias/${md.id}/transcrever`)).status, 404, 'outra pessoa nem sabe que o áudio existe');
  await ok(A, 'POST', `/api/whatsapp/midias/${md.id}/transcrever`, undefined, 202); await aguardarTranscricoes();
  assert.equal((await ultimaMidia()).transcricao_situacao, 'pronta'); assert.equal(pedidos.length - antes, 1);
  assert.equal((await sql(`SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'`, [md.conversa_id]))[0].n, 0, 'nada sai pelo número pessoal');
});

test('cargo sem alcance da conversa: não ouve o áudio nem manda de novo à OpenAI (404)', async () => {
  const cargo = (await ok(A, 'POST', '/api/cargos', { nome: 'Sem alcance', papel_base: 'advogado', permissoes: { modulos: { whatsapp: ['ver', 'criar', 'editar'] }, alcance: 'meus' } })).cargo;
  const uid = (await sql(`SELECT id FROM usuarios WHERE email = 'adv@alfa.test'`))[0].id;
  await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: uid, cargo_id: cargo.id }, 200);
  const falhou = (await sql(`SELECT id FROM wa_midias WHERE transcricao_situacao IN ('falhou', 'indisponivel') ORDER BY id DESC LIMIT 1`))[0]
    || (await sql(`SELECT id FROM wa_midias WHERE tipo = 'audio' ORDER BY id DESC LIMIT 1`))[0];
  await sql(`UPDATE wa_midias SET transcricao_situacao = 'falhou' WHERE id = $1`, [falhou.id]);
  const antes = pedidos.length;
  await ok(ADV, 'GET', `/api/whatsapp/midias/${falhou.id}`, undefined, 404);
  await ok(ADV, 'POST', `/api/whatsapp/midias/${falhou.id}/transcrever`, undefined, 404);
  assert.equal(pedidos.length, antes);
  assert.equal((await sql('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [falhou.id]))[0].s, 'falhou');
});
