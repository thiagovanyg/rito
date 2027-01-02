// Etapa 10 do WhatsApp: o ritmo das respostas automáticas da Organização (src/wa-ritmo.js, migração 845).
// Relógio simulado: nenhum teste espera de verdade. WhatsApp por QR Code de mentira (testes/baileys-falso.mjs), uma conexão só com o
// banco (se a espera ou o "digitando…" segurassem a conexão, as consultas feitas no meio travariam). Só dados fictícios.
import { test, before, after, beforeEach } from 'node:test';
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
const MIGRACOES = path.join(AQUI, '..', 'migracoes');
let pglite, socket, servidor, base, db, wa, atendimento, ritmo, pastaMidia, pastaSessoes;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}
const ANA = sessao(); const BIA = sessao(); // donas do Alfa e do Beta
const EQUIPE = {};                          // advogado, assistente, estagiario, secretaria do Alfa
const ctx = { ids: {} };
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (t, v, conta = ctx.conta) => db.comConta(conta, () => db.comLixeira(() => db.linhas(t, v)));
const um = async (t, v, conta) => (await sql(t, v, conta))[0];

// ---------- o relógio de mentira ----------
let salto = 0; let sorte = 0.5; let dormidas = []; let aoDormir = null;
const relogio = { agora: () => Date.now() + salto, aleatorio: () => sorte, dormir: async (ms) => { salto += ms; dormidas.push(ms); await aoDormir?.(ms); } };
const avancar = (s) => { salto += s * 1000; };
const rodada = (op) => ritmo.rodadaDoRitmo(op);
// quem segurasse a única conexão do banco travaria aqui
const bancoLivre = () => Promise.race([sql('SELECT 1 AS n'), new Promise((_, nao) => { setTimeout(() => nao(new Error('a conexão do banco ficou presa')), 3000).unref(); })]);

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaMidia = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-ritmo-midia-'));
  pastaSessoes = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-ritmo-sessao-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', IA_PROVEDOR: 'nenhum',
    WA_PASTA: pastaSessoes, WA_MIDIA_PASTA: pastaMidia, LIMITE_ESCRITA_MIN: '0', RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  for (const k of ['DATAJUD_API_KEY', 'WA_RITMO', 'WA_RITMO_SIMULADOR']) delete process.env[k];
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(MIGRACOES);
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  wa = await import('../src/whatsapp.js');
  atendimento = await import('../src/atendimento.js');
  ritmo = await import('../src/wa-ritmo.js');
  ritmo.trocarRelogio(relogio);

  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  const contas = (await db.banco().query('SELECT id, nome FROM contas')).rows;
  ctx.conta = contas.find((c) => c.nome === 'Alfa').id; ctx.beta = contas.find((c) => c.nome === 'Beta').id;
  for (const papel of ['advogado', 'assistente', 'estagiario', 'secretaria']) {
    const nova = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email: `${papel}@alfa.test`, papel, ...(papel === 'advogado' ? { oab: '123', oab_uf: 'AM' } : {}) });
    EQUIPE[papel] = sessao();
    await ok(EQUIPE[papel], 'POST', '/api/auth/entrar', { email: `${papel}@alfa.test`, senha: nova.senha_provisoria }, 200);
    await EQUIPE[papel]('POST', '/api/auth/senha', { senha_atual: nova.senha_provisoria, senha_nova: 'SenhaForte123' });
    ctx.ids[papel] = (await um('SELECT id FROM usuarios WHERE email = $1', [`${papel}@alfa.test`])).id;
  }
  for (const s of [ANA, BIA]) await ok(s, 'PATCH', '/api/whatsapp/config', { expediente: { dias: [0, 1, 2, 3, 4, 5, 6], ini: '00:00', fim: '23:59' } });
  await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
  await wa.iniciarQr(ctx.conta);
  await ate(async () => (await wa.status(ctx.conta)).conectado, 'conectado');
});

after(async () => {
  ritmo?.trocarRelogio(null);
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'WA_RITMO_NUMERO_S']) delete process.env[k];
  process.env.WHATSAPP_PROVEDOR = 'simulador';
  for (const p of [pastaMidia, pastaSessoes]) if (p) fs.rmSync(p, { recursive: true, force: true });
});

beforeEach(async () => {
  salto = 0; sorte = 0.5; dormidas = []; aoDormir = null; falso.aoDigitar = null; falso.presencas.length = 0; falso.eco = 'antes';
  process.env.WA_RITMO_NUMERO_S = '0.001';
  await sql('DELETE FROM wa_esperas'); await sql('UPDATE wa_numeros SET ultimo_envio_auto = NULL');
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: null, saudacao_lead: { ativo: true } });
});

async function ate(condicao, oQue = 'condição', ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
let seq = 0;
const novoFone = () => `55929${String(70000000 + ++seq)}`;
const jidDe = (fone) => `${fone}@s.whatsapp.net`;
// o contato escreve: o caminho de verdade da entrada, esperando terminar
const escreve = (fone, texto, extra = {}) => atendimento.receber(ctx.conta, { jid: jidDe(fone), numero: fone, nome: 'Contato Fictício', texto, waId: `RIT${++seq}`, ...extra });
const doCelular = (fone, texto) => { const id = `CEL${++seq}`;
  falso.sock.ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: jidDe(fone), fromMe: true, id }, messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto } }] });
  return ate(() => um('SELECT 1 FROM wa_mensagens WHERE wa_id = $1', [id]), 'mensagem do celular'); };
const enviados = (fone) => falso.enviados.filter((x) => x.jid === jidDe(fone)).map((x) => x.conteudo.text);
const conversa = (fone) => um('SELECT * FROM wa_conversas WHERE numero = $1', [fone]);
const espera = (fone) => um('SELECT e.* FROM wa_esperas e JOIN wa_conversas c ON c.id = e.conversa_id WHERE c.numero = $1 ORDER BY e.id DESC LIMIT 1', [fone]);
const faltam = async (fone) => Math.round((new Date((await espera(fone)).sair_em).getTime() - relogio.agora()) / 1000);
async function cliente({ nome = 'Carla Cliente', autorizado = true } = {}) {
  const fone = novoFone();
  const c = await ok(ANA, 'POST', '/api/clientes', { nome, telefone: fone.slice(2) });
  await sql('UPDATE clientes SET whatsapp_autorizado = $2 WHERE id = $1', [c.cliente?.id ?? c.id, autorizado]);
  return { fone, id: c.cliente?.id ?? c.id };
}
/** troca o atendente por um que anota o que recebeu */
async function espiando(fn) {
  const original = ritmo.ATENDENTES.atendimento; const visto = [];
  ritmo.ATENDENTES.atendimento = (x) => { visto.push(x.mensagens.map((m) => m.texto)); return original(x); };
  try { await fn(visto); } finally { ritmo.ATENDENTES.atendimento = original; }
}

// ---------- espera e junção ----------
test('três mensagens seguidas: uma resposta só, depois da espera, que considera as três', async () => {
  const fone = novoFone();
  await espiando(async (visto) => {
    for (const t of ['Oi', 'Preciso de ajuda', 'É sobre uma demissão']) { assert.equal((await escreve(fone, t)).acao, 'aguardando'); avancar(5); }
    await rodada();
    assert.deepEqual(enviados(fone), [], 'ainda não é hora');
    assert.equal((await um('SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1', [(await conversa(fone)).id])).n, 3, 'as mensagens são gravadas na hora');
    assert.ok((await conversa(fone)).aguardando_equipe_desde, 'e a conversa já está na fila da equipe');
    const det = await ok(ANA, 'GET', `/api/whatsapp/inbox/${(await conversa(fone)).id}`);
    assert.equal(det.espera.mensagens, 3);
    avancar(60);
    await rodada(); await rodada();
    assert.equal(enviados(fone).length, 1);
    assert.match(enviados(fone)[0], /Recebemos sua mensagem/);
    assert.deepEqual(visto, [['Oi', 'Preciso de ajuda', 'É sobre uma demissão']]);
    assert.equal((await espera(fone)).situacao, 'enviada');
    assert.equal((await ok(ANA, 'GET', `/api/whatsapp/inbox/${det.conversa.id}`)).espera, null);
  });
});

test('a espera é sorteada entre o mínimo e o máximo; mensagem nova recomeça, até 3 minutos da primeira', async () => {
  for (const [s, segundos] of [[0, 20], [0.5, 40], [1, 60]]) {
    sorte = s; const fone = novoFone(); await escreve(fone, 'Oi');
    assert.equal(await faltam(fone), segundos);
  }
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: { espera_min_s: 50, espera_max_s: 100 } });
  sorte = 1; const fone = novoFone();
  await escreve(fone, 'um'); avancar(60); await escreve(fone, 'dois');
  assert.equal(await faltam(fone), 100, 'recomeçou');
  avancar(60); await escreve(fone, 'três');
  assert.equal(await faltam(fone), 60, 'teto de 180 s desde a primeira');
  avancar(50); await escreve(fone, 'quatro');
  assert.equal(await faltam(fone), 10, 'o teto não anda');
  sorte = 0; const outro = novoFone(); // sorteio menor nunca adianta a hora já marcada
  sorte = 1; await escreve(outro, 'um'); sorte = 0; await escreve(outro, 'dois');
  assert.equal(await faltam(outro), 100);
});

test('"digitando…" aparece antes, some depois e nunca deixa o escritório "on-line"; desligado, não aparece; falhando, a resposta sai', async () => {
  let fone = novoFone(); await escreve(fone, 'Oi'); avancar(60); await rodada();
  assert.deepEqual(falso.presencas.map((p) => p.tipo), ['composing', 'paused']);
  assert.ok(falso.presencas.every((p) => p.jid === jidDe(fone)));
  assert.ok(dormidas.length === 1 && dormidas[0] >= 2000 && dormidas[0] <= 5000);
  falso.presencas.length = 0; fone = novoFone(); await escreve(fone, 'Oi'); avancar(60);
  falso.aoDigitar = async () => { throw new Error('sem presença'); };
  await rodada(); assert.equal(enviados(fone).length, 1);
  falso.aoDigitar = null; falso.presencas.length = 0;
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: { digitando: false } });
  fone = novoFone(); await escreve(fone, 'Oi'); avancar(60); await rodada();
  assert.equal(enviados(fone).length, 1); assert.deepEqual(falso.presencas, []);
});

test('mensagem que chega durante o "digitando…" entra na mesma resposta', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Quero entregar um documento'); avancar(60);
  let uma = true;
  aoDormir = async () => { if (uma) { uma = false; await escreve(fone, 'São duas páginas'); } };
  await espiando(async (visto) => {
    await rodada(); assert.deepEqual(enviados(fone), []);
    avancar(60); await rodada();
    assert.equal(enviados(fone).length, 1);
    assert.deepEqual(visto, [['Quero entregar um documento', 'São duas páginas']]);
  });
  // a saudação também: a segunda mensagem, sozinha, não teria resposta nenhuma
  const novo = novoFone(); await escreve(novo, 'Oi'); avancar(60); uma = true;
  aoDormir = async () => { if (uma) { uma = false; assert.equal((await escreve(novo, 'Tudo bem?')).acao, 'aguardando'); } };
  await rodada(); assert.deepEqual(enviados(novo), []); assert.equal((await espera(novo)).mensagens.length, 2); assert.equal(await faltam(novo), 40);
  avancar(60); await rodada(); assert.equal(enviados(novo).length, 1); assert.match(enviados(novo)[0], /Recebemos sua mensagem/);
});

test('"1" e depois "obrigado" é o pedido 1; dois pedidos têm as duas respostas; texto livre é lido junto', async () => {
  const a = await cliente(); await escreve(a.fone, '3'); await escreve(a.fone, 'Obrigado!'); avancar(60); await rodada();
  assert.equal(enviados(a.fone).length, 1); assert.match(enviados(a.fone)[0], /compromisso/i);
  const b = await cliente(); await escreve(b.fone, 'Oi'); await escreve(b.fone, 'bom dia'); avancar(60); await rodada();
  assert.equal(enviados(b.fone).length, 1); assert.match(enviados(b.fone)[0], /2 - Falar com a equipe/);
  const c = await cliente(); await escreve(c.fone, '3'); await escreve(c.fone, 'atendente'); avancar(60); await rodada();
  assert.equal(enviados(c.fone).length, 2); assert.equal((await conversa(c.fone)).ia_pausada, true, 'passou para a equipe depois de responder');
  const d = await cliente(); await escreve(d.fone, 'quando é a'); await escreve(d.fone, 'minha audiencia mesmo?'); avancar(60); await rodada();
  assert.equal(enviados(d.fone).length, 1); assert.match(enviados(d.fone)[0], /compromisso/i);
});

test('assistente de contatos novos LIGADO: pedido de pessoa, cumprimentos e respostas curtas não se perdem na junção', async () => {
  const ligar = (ativo) => ok(ANA, 'PUT', '/api/whatsapp/assistente', { ativo });
  const juntas = async (...textos) => { const fone = novoFone(); for (const t of textos) await escreve(fone, t); avancar(60); await rodada();
    return { fone, sai: enviados(fone), conv: await conversa(fone), tr: await um('SELECT t.* FROM triagens t JOIN wa_conversas c ON c.id = t.conversa_id WHERE c.numero = $1', [fone]) }; };
  await ligar(true);
  try {
    for (const textos of [['Oi', 'atendente'], ['advogado', 'Oi'], ['Oi', 'quero falar com uma pessoa', 'obrigado']]) {
      const r = await juntas(...textos);
      assert.equal(r.sai.length, 1, textos.join()); assert.equal(r.tr.etapa, 'equipe', textos.join()); assert.equal(r.tr.motivo_equipe, 'pediu para falar com a equipe');
      assert.equal(r.conv.ia_pausada, true); assert.ok(r.conv.aguardando_equipe_desde);
    }
    const relato = await juntas('Oi', 'Fui demitido sem receber', 'atendente');
    assert.equal(relato.tr.etapa, 'equipe'); assert.deepEqual(relato.tr.estado.relatos, ['Fui demitido sem receber'], 'o que contou fica para a equipe');
    const oi = await juntas('Oi', 'Boa tarde', 'Tudo bem?');
    assert.equal(oi.sai.length, 1); assert.deepEqual(oi.tr.estado.relatos, [], 'cumprimento não é relato'); assert.doesNotMatch(oi.sai[0], /sinto muito|chato/i);
    const livre = await juntas('Oi', 'Fui demitido ontem', 'Não me pagaram nada', 'obrigada');
    assert.deepEqual(livre.tr.estado.relatos, ['Fui demitido ontem\nNão me pagaram nada']); assert.notEqual(livre.tr.etapa, 'equipe');
    const parar = await juntas('Oi', 'sair'); assert.equal(parar.tr.estado.relatos.length, 0); assert.ok(parar.sai.length <= 1);
  } finally { await ligar(false); }
});

// ---------- a equipe ----------
test('a equipe respondeu antes, pelo Rito ou pelo celular: a automática não sai, e a da equipe sai na hora', async () => {
  const a = novoFone(); await escreve(a, 'Oi');
  await ok(ANA, 'POST', `/api/whatsapp/conversas/${(await conversa(a)).id}/responder`, { texto: 'Bom dia!' });
  assert.equal(enviados(a).length, 1, 'saiu na hora'); assert.deepEqual(dormidas, []); assert.deepEqual(falso.presencas, []);
  assert.equal((await ok(ANA, 'GET', `/api/whatsapp/inbox/${(await conversa(a)).id}`)).espera, null);
  avancar(60); await rodada();
  assert.equal(enviados(a).length, 1); assert.deepEqual([(await espera(a)).situacao, (await espera(a)).motivo], ['cancelada', 'A equipe respondeu antes.']);
  const b = novoFone(); await escreve(b, 'Oi'); await doCelular(b, 'Oi, tudo bem?'); avancar(60); await rodada();
  assert.deepEqual(enviados(b), []);
  // respondeu no meio do "digitando…"
  const c = novoFone(); await escreve(c, 'Oi'); avancar(60);
  aoDormir = async () => { aoDormir = null; await ok(ANA, 'POST', `/api/whatsapp/conversas/${(await conversa(c)).id}/responder`, { texto: 'Cheguei' }); };
  await rodada(); assert.equal(enviados(c).length, 1); assert.match(enviados(c)[0], /Cheguei/);
});

test('a resposta da equipe falhou: não conta como resposta, e o contato não fica esquecido', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); const { id } = await conversa(fone);
  falso.falhaAoEnviar = new Error('recusada'); await ANA('POST', `/api/whatsapp/conversas/${id}/responder`, { texto: 'Bom dia' });
  avancar(60); await rodada();
  assert.ok(enviados(fone).length === 1 || (await conversa(fone)).aguardando_equipe_desde, 'ou responde, ou vai para a fila');
  assert.notEqual((await espera(fone)).motivo, 'A equipe respondeu antes.');
  // a que pode ter chegado conta
  const b = novoFone(); await escreve(b, 'Oi');
  await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, erro) VALUES ($1, 'saida', 'equipe', 'x', 'O WhatsApp não respondeu a tempo')`, [(await conversa(b)).id]);
  avancar(60); await rodada(); assert.deepEqual(enviados(b), []); assert.equal((await espera(b)).motivo, 'A equipe respondeu antes.');
});

test('o que mudou durante a espera cancela a resposta', async () => {
  const casos = {
    'assumiu (pausou a IA)': (c) => ok(ANA, 'POST', `/api/whatsapp/conversas/${c.id}/assistente`, { ligado: false }, 200),
    'puxou para si': (c) => ok(ANA, 'POST', `/api/whatsapp/inbox/${c.id}/puxar`, {}, 200),
    'passou a ter responsável': (c) => ok(ANA, 'PATCH', `/api/whatsapp/inbox/${c.id}`, { responsavel_id: ctx.ids.advogado }),
    encerrou: (c) => ok(ANA, 'PATCH', `/api/whatsapp/inbox/${c.id}`, { status: 'resolvida' }),
    'foi para a lixeira': (c) => sql('UPDATE wa_conversas SET excluida_em = now() WHERE id = $1', [c.id]),
    'pediu para excluir': (c) => sql('UPDATE wa_conversas SET exclusao_pedida_em = now() WHERE id = $1', [c.id]),
    'virou cliente': (c) => ok(ANA, 'POST', '/api/clientes', { nome: 'Novo Cliente', telefone: c.numero.slice(2) }),
    'desligou a saudação': () => ok(ANA, 'PATCH', '/api/whatsapp/config', { saudacao_lead: { ativo: false } }),
  };
  for (const [nome, mudar] of Object.entries(casos)) {
    const fone = novoFone(); await escreve(fone, 'Oi'); await mudar(await conversa(fone)); avancar(60); await rodada();
    assert.deepEqual(enviados(fone), [], nome); assert.equal((await espera(fone)).situacao, 'cancelada', nome);
  }
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { saudacao_lead: { ativo: true } });
  const { fone } = await cliente(); await escreve(fone, 'Oi'); await sql('UPDATE wa_conexoes SET ia_ligada = false');
  avancar(60); await rodada(); await sql('UPDATE wa_conexoes SET ia_ligada = true');
  assert.deepEqual(enviados(fone), [], 'desligou as respostas a clientes'); assert.ok((await conversa(fone)).aguardando_equipe_desde);
});

test('conversa apagada de vez ou anonimizada (LGPD): nada sai e nada sobra', async () => {
  const a = novoFone(); await escreve(a, 'Oi'); await sql('DELETE FROM wa_conversas WHERE numero = $1', [a]);
  const { fone, id } = await cliente(); await escreve(fone, 'Oi'); const conv = (await conversa(fone)).id;
  await ok(ANA, 'POST', `/api/clientes/${id}/anonimizar`, { confirmar: true }, 200);
  assert.equal((await um('SELECT count(*)::int AS n FROM wa_esperas')).n, 0);
  avancar(60); await rodada(); assert.deepEqual([enviados(a), enviados(fone)], [[], []]);
  assert.equal((await um(`SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'`, [conv])).n, 0);
});

test('botão Cancelar: quem vê a conversa cancela; vai para a fila da equipe e para a auditoria; outro escritório não alcança', async () => {
  for (const [papel, s] of Object.entries({ dono: ANA, ...EQUIPE })) {
    const fone = novoFone(); await escreve(fone, 'Oi'); const { id } = await conversa(fone);
    const ve = (await s('GET', `/api/whatsapp/inbox/${id}`)).status === 200;
    const r = await s('POST', `/api/whatsapp/inbox/${id}/cancelar-resposta`, {});
    const responde = (await s('POST', `/api/whatsapp/conversas/${id}/responder`, { texto: '' })).status; // 400 = pode responder, faltou o texto
    assert.equal(r.status, ve && responde === 400 ? 200 : 403, `${papel}: cancela quem pode responder (${r.status}, ${responde})`);
    if (r.status === 200) {
      assert.equal((await s('POST', `/api/whatsapp/inbox/${id}/cancelar-resposta`, {})).status, 409);
      assert.ok((await conversa(fone)).aguardando_equipe_desde);
      const aud = await um("SELECT * FROM auditoria WHERE acao = 'whatsapp.resposta_cancelar' AND entidade_id::text = $1", [String(id)]);
      assert.ok(aud, papel); assert.equal(JSON.stringify(aud).includes('Recebemos'), false);
    }
    avancar(60); await rodada(); assert.equal(enviados(fone).length, r.status === 200 ? 0 : 1, papel);
  }
  const fone = novoFone(); await escreve(fone, 'Oi'); const { id } = await conversa(fone);
  assert.equal((await BIA('POST', `/api/whatsapp/inbox/${id}/cancelar-resposta`, {})).status, 404);
  assert.equal((await sql('SELECT 1 FROM wa_esperas', [], ctx.beta)).length, 0);
  avancar(60); await rodada(); assert.equal(enviados(fone).length, 1);
});

test('Cancelar com a mensagem já saindo: não diz que cancelou; a seguinte não sai', async () => {
  const { fone } = await cliente(); await escreve(fone, '3'); await escreve(fone, 'atendente'); const { id } = await conversa(fone); avancar(60);
  const cancelar = () => ok(ANA, 'POST', `/api/whatsapp/inbox/${id}/cancelar-resposta`, {}, 200);
  const auditado = async () => (await um("SELECT acao FROM auditoria WHERE entidade_id::text = $1 AND acao LIKE 'whatsapp.resposta%' ORDER BY id DESC LIMIT 1", [String(id)])).acao;
  let r; aoDormir = async () => { if (enviados(fone).length === 1 && !r) r = await cancelar(); };
  await rodada();
  assert.equal(r.ja_saindo, true); assert.equal(enviados(fone).length, 1, 'a segunda não sai'); assert.equal(await auditado(), 'whatsapp.resposta_cancelar_tarde');
  // durante o "digitando…" nada saiu: cancela de verdade
  await sql('UPDATE wa_conversas SET ia_pausada = false WHERE id = $1', [id]); await escreve(fone, '3'); avancar(120); r = null; aoDormir = async () => { r ??= await cancelar(); };
  await rodada();
  assert.equal(r.ja_saindo, false); assert.equal(enviados(fone).length, 1); assert.equal(await auditado(), 'whatsapp.resposta_cancelar');
  // cancelaram entre a última conferência e a entrega (um gatilho faz o papel de quem clica: a linha já não está "enviando")
  const novo = novoFone(); await escreve(novo, 'Oi'); avancar(60);
  const comoDono = async (t) => { await pglite.exec('RESET ROLE'); try { await pglite.exec(t); } finally { await pglite.exec('SET ROLE rito_app'); } };
  await comoDono(`CREATE FUNCTION ja_cancelada() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
    CREATE TRIGGER ja_cancelada BEFORE UPDATE OF saindo ON wa_esperas FOR EACH ROW EXECUTE FUNCTION ja_cancelada()`);
  try { await rodada(); } finally { await comoDono('DROP TRIGGER ja_cancelada ON wa_esperas; DROP FUNCTION ja_cancelada()'); }
  assert.deepEqual(enviados(novo), []);
});

// ---------- queda, atraso e repetição ----------
test('o Rito reiniciou durante a espera: a resposta sai uma vez; atrasada mais de 10 minutos, não sai e vai para a equipe', async () => {
  const a = novoFone(); await escreve(a, 'Oi');
  const outro = await import('../src/wa-ritmo.js?reinicio'); outro.trocarRelogio(relogio); // memória nova, mesmo banco
  await outro.encerrarInterrompidas(); avancar(60); await outro.rodadaDoRitmo(); await outro.rodadaDoRitmo();
  assert.equal(enviados(a).length, 1);
  const { fone: b } = await cliente(); await escreve(b, 'Oi'); assert.equal((await conversa(b)).aguardando_equipe_desde, null);
  avancar(40 + 601); await rodada();
  assert.deepEqual(enviados(b), []); assert.equal((await espera(b)).situacao, 'vencida'); assert.ok((await conversa(b)).aguardando_equipe_desde);
  const c = novoFone(); await escreve(c, 'Oi'); avancar(40 + 590); await rodada(); assert.equal(enviados(c).length, 1, 'dentro dos 10 minutos ainda sai');
});

test('número fora do ar: espera voltar, sem perder a vez', async () => {
  const fone = novoFone(); await escreve(fone, 'Oi'); avancar(60);
  falso.sock.ev.emit('connection.update', { connection: 'connecting' });
  const antes = falso.sock; antes.ev.emit('connection.update', { connection: 'close' });
  await ate(async () => !(await wa.organizacaoConectada(ctx.conta)), 'caiu');
  await rodada(); assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).situacao, 'esperando');
  await wa.iniciarQr(ctx.conta); await ate(() => wa.organizacaoConectada(ctx.conta), 'voltou');
  await rodada(); assert.equal(enviados(fone).length, 1);
});

test('o Rito caiu no meio do envio: não repete, avisa a equipe e marca a mensagem como não confirmada', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); const c = await conversa(fone);
  await sql(`UPDATE wa_esperas SET situacao = 'enviando', reservada_em = now() WHERE conversa_id = $1`, [c.id]);
  await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto) VALUES ($1, 'saida', 'sistema', 'Olá')`, [c.id]);
  avancar(60); await rodada(); assert.deepEqual(enviados(fone), [], 'reservada não é pega de novo');
  await ritmo.encerrarInterrompidas(); await rodada();
  assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).situacao, 'incerta');
  const m = await um(`SELECT erro FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'`, [c.id]);
  assert.ok(atendimento.envioIncerto(m.erro)); assert.ok((await conversa(fone)).aguardando_equipe_desde);
});

test('o envio falhou: não repete e vai para a equipe', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); avancar(60);
  falso.falhaAoEnviar = new Error('recusada'); await rodada(); await rodada();
  assert.deepEqual(enviados(fone), []); assert.ok(['falhou', 'incerta'].includes((await espera(fone)).situacao)); assert.ok((await conversa(fone)).aguardando_equipe_desde);
});

test('dois relógios ao mesmo tempo: no máximo um envio', async () => {
  const outro = await import('../src/wa-ritmo.js?segundo'); outro.trocarRelogio(relogio);
  const fones = [1, 2, 3].map(novoFone); for (const f of fones) await escreve(f, 'Oi');
  avancar(60); await Promise.all([rodada(), outro.rodadaDoRitmo(), rodada(), outro.rodadaDoRitmo()]); await rodada();
  for (const f of fones) assert.equal(enviados(f).length, 1);
  // o outro relógio reservou entre a leitura e a reserva deste (aqui, um gatilho faz o papel do outro)
  const fone = novoFone(); await escreve(fone, 'Oi'); avancar(60);
  const comoDono = async (t) => { await pglite.exec('RESET ROLE'); try { await pglite.exec(t); } finally { await pglite.exec('SET ROLE rito_app'); } };
  await comoDono(`CREATE FUNCTION outro_relogio() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE wa_esperas SET situacao = 'enviando', reservada_em = now() WHERE situacao = 'esperando'; RETURN NEW; END $$;
    CREATE TRIGGER outro_relogio AFTER UPDATE ON wa_numeros FOR EACH ROW EXECUTE FUNCTION outro_relogio()`);
  await rodada(); await comoDono('DROP TRIGGER outro_relogio ON wa_numeros; DROP FUNCTION outro_relogio()');
  assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).situacao, 'enviando');
});

test('o servidor vai parar no meio do "digitando…": a resposta volta a esperar e sai depois, uma vez', async () => {
  const fone = novoFone(); await escreve(fone, 'Oi'); avancar(60);
  let pausa; aoDormir = async () => { aoDormir = null; pausa = ritmo.pausarRitmo(); };
  await rodada(); await pausa;
  assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).situacao, 'esperando');
  await ritmo.iniciarRitmo(); await rodada(); assert.equal(enviados(fone).length, 1);
});

test('o servidor vai parar: entre a decisão e o envio nada sai e a equipe fica sabendo; pausa que começa depois não segura a parada', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); avancar(60); const original = ritmo.ATENDENTES.atendimento; let pausa;
  ritmo.ATENDENTES.atendimento = async (x) => { const d = await original(x); pausa = ritmo.pausarRitmo(); return d; };
  try { await rodada(); } finally { ritmo.ATENDENTES.atendimento = original; }
  await pausa; assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).motivo, 'O Rito foi reiniciado antes do envio.'); assert.ok((await conversa(fone)).aguardando_equipe_desde);
  await ritmo.iniciarRitmo();
  const b = novoFone(); await escreve(b, 'Oi'); avancar(60);
  ritmo.trocarRelogio({ agora: relogio.agora, aleatorio: relogio.aleatorio }); // dormir de verdade
  falso.aoDigitar = async () => { pausa ??= ritmo.pausarRitmo(); }; pausa = undefined; const t0 = Date.now();
  try { await rodada(); await pausa; } finally { ritmo.trocarRelogio(relogio); }
  assert.ok(Date.now() - t0 < 1500, 'não dormiu'); assert.equal((await espera(b)).situacao, 'esperando'); assert.deepEqual(enviados(b), []);
  falso.aoDigitar = null; await ritmo.iniciarRitmo(); await rodada(); assert.equal(enviados(b).length, 1);
});

// ---------- intervalo e conexão ----------
test('intervalo mínimo na mesma conversa e espaço entre conversas diferentes', async () => {
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: { espera_min_s: 5, espera_max_s: 5, intervalo_s: 120, digitando: false } });
  const { fone } = await cliente(); await escreve(fone, '3'); avancar(6); await rodada(); assert.equal(enviados(fone).length, 1);
  await escreve(fone, '3'); avancar(20); await rodada(); assert.equal(enviados(fone).length, 1, 'cedo demais');
  avancar(120); await rodada(); assert.equal(enviados(fone).length, 2);
  process.env.WA_RITMO_NUMERO_S = '10'; await sql('UPDATE wa_numeros SET ultimo_envio_auto = NULL');
  const [a, b] = [novoFone(), novoFone()]; await escreve(a, 'Oi'); await escreve(b, 'Oi'); avancar(6);
  await rodada(); assert.equal(enviados(a).length + enviados(b).length, 1);
  avancar(11); await rodada(); assert.equal(enviados(a).length + enviados(b).length, 2);
  // o espaço conta do envio, não da reserva (o "digitando…" fica no meio)
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: null }); const c = novoFone(); await escreve(c, 'Oi'); avancar(60); await rodada(); assert.equal(enviados(c).length, 1);
  const marca = new Date((await um('SELECT ultimo_envio_auto AS em FROM wa_numeros WHERE principal')).em).getTime(); assert.ok(Math.abs(relogio.agora() - marca) < 1500);
});

test('nem a espera nem o "digitando…" seguram a conexão do banco', async () => {
  const { fone } = await cliente(); await escreve(fone, '3'); await escreve(fone, 'atendente'); await bancoLivre(); avancar(60);
  let vezes = 0; aoDormir = async () => { await bancoLivre(); vezes++; }; falso.aoDigitar = async () => { await bancoLivre(); vezes++; };
  await rodada(); assert.equal(enviados(fone).length, 2); assert.ok(vezes >= 4);
});

// ---------- o que continua na hora ----------
test('SAIR vale na hora e a confirmação é a única resposta; "1" do lembrete confirma na hora', async () => {
  const a = await cliente(); await escreve(a.fone, 'Oi'); await escreve(a.fone, 'SAIR');
  assert.equal((await um('SELECT whatsapp_autorizado AS v FROM clientes WHERE id = $1', [a.id])).v, false, 'antes de qualquer resposta');
  avancar(60); await rodada(); assert.equal(enviados(a.fone).length, 1); assert.doesNotMatch(enviados(a.fone)[0], /Falar com a equipe/);
  // limite da hora estourado: o SAIR continua valendo
  const b = await cliente(); process.env.WA_RESPOSTAS_AUTO_HORA = '1';
  await escreve(b.fone, '3'); avancar(60); await rodada(); assert.notEqual((await escreve(b.fone, '3')).acao, 'aguardando', 'no limite, nem espera'); await escreve(b.fone, 'SAIR'); delete process.env.WA_RESPOSTAS_AUTO_HORA;
  assert.equal((await um('SELECT whatsapp_autorizado AS v FROM clientes WHERE id = $1', [b.id])).v, false);

  const c = await cliente(); const fim = new Date(Date.now() + 2 * 86400000);
  const comp = await um(`INSERT INTO compromissos (cliente_id, tipo, titulo, inicio, situacao) VALUES ($1, 'atendimento', 'Reunião fictícia', $2, 'agendado') RETURNING id`, [c.id, fim]);
  const antes = falso.enviados.length;
  const lembrar = await ANA('POST', `/api/compromissos/${comp.id}/lembrete`, {});
  assert.ok(lembrar.status < 300, JSON.stringify(lembrar.corpo));
  const { enviarProxima } = await import('../src/secretaria.js');
  await db.comConta(ctx.conta, () => enviarProxima(ctx.conta, { ignorarJanela: true })); // a fila dos lembretes, que não passa pela espera
  assert.equal(falso.enviados.length, antes + 1, '"Enviar lembrete agora" sai na hora'); assert.deepEqual(falso.presencas.filter((p) => p.jid === jidDe(c.fone)), []);
  await escreve(c.fone, '1'); await escreve(c.fone, 'obrigada');
  assert.equal((await um('SELECT situacao FROM compromissos WHERE id = $1', [comp.id])).situacao, 'confirmado', 'na hora');
  assert.equal(enviados(c.fone).length, 1); avancar(60); await rodada(); assert.equal(enviados(c.fone).length, 2, 'uma resposta só');

  // SAIR e depois "1": os dois pedidos são feitos, e a resposta é a do SAIR
  const d = await cliente(); const seg = await um(`INSERT INTO compromissos (cliente_id, tipo, titulo, inicio, situacao) VALUES ($1, 'atendimento', 'Outra reunião', $2, 'agendado') RETURNING id`, [d.id, fim]);
  await ANA('POST', `/api/compromissos/${seg.id}/lembrete`, {}); await db.comConta(ctx.conta, () => enviarProxima(ctx.conta, { ignorarJanela: true }));
  await escreve(d.fone, 'SAIR'); await escreve(d.fone, '1'); avancar(60); await rodada();
  assert.equal((await um('SELECT situacao FROM compromissos WHERE id = $1', [seg.id])).situacao, 'confirmado');
  assert.equal(enviados(d.fone).length, 2); assert.equal(enviados(d.fone)[1], enviados(a.fone)[0], 'a confirmação do SAIR');
});

test('número pessoal e extra: nenhuma espera, nenhum "digitando…", nada sai sozinho', async () => {
  const extra = await um(`INSERT INTO wa_numeros (nome, provedor, funcao) VALUES ('Extra fictício', 'baileys', 'geral') RETURNING id`);
  const pessoal = (await db.comConta(ctx.conta, () => db.linhas(`INSERT INTO wa_numeros (nome, provedor, funcao, usuario_id) VALUES ('Pessoal fictício', 'baileys', 'pessoal', $1) RETURNING id`, [ctx.ids.advogado]), { usuarioId: ctx.ids.advogado }))[0];
  for (const n of [extra.id, pessoal.id]) {
    const fone = novoFone();
    await atendimento.receber(ctx.conta, { jid: jidDe(fone), numero: fone, nome: 'X', texto: 'Oi', waId: `EXT${++seq}` }, { numeroId: n });
    assert.equal(await espera(fone), undefined);
    const conv = await conversa(fone);
    assert.equal(await db.comConta(ctx.conta, () => ritmo.ritmoDaConversa(ctx.conta, conv, 'atendimento')), null);
    avancar(300); falso.presencas.length = 0; await rodada();
    assert.deepEqual(enviados(fone), []); assert.ok(falso.presencas.every((p) => p.jid !== jidDe(fone)));
  }
});

test('mensagem recuperada não responde nem espera, e cancela a que esperava', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); await escreve(fone, 'Escrevi com o Rito fora do ar', { recuperada: true });
  avancar(60); await rodada(); assert.deepEqual(enviados(fone), []); assert.equal((await espera(fone)).situacao, 'cancelada'); assert.ok((await conversa(fone)).aguardando_equipe_desde);
});

test('no simulador a resposta é na hora; WA_RITMO=0 desliga a espera', async () => {
  const conv = { canal: 'whatsapp', numero_id: (await um('SELECT id FROM wa_numeros WHERE principal')).id };
  const vale = (c = conv) => db.comConta(ctx.conta, () => ritmo.ritmoDaConversa(ctx.conta, c, 'atendimento'));
  assert.ok(await vale()); assert.equal(await vale({ ...conv, canal: 'instagram' }), null);
  process.env.WA_RITMO = '0'; assert.equal(await vale(), null); delete process.env.WA_RITMO;
  process.env.WHATSAPP_PROVEDOR = 'simulador'; assert.equal(await vale(), null);
  process.env.WA_RITMO_SIMULADOR = '1'; assert.ok(await vale()); delete process.env.WA_RITMO_SIMULADOR; process.env.WHATSAPP_PROVEDOR = 'qr';
});

// ---------- configuração ----------
test('configuração: padrão, limites, só o dono, auditoria, voltar ao padrão e um escritório não muda o outro', async () => {
  const ver = async (s = ANA) => (await ok(s, 'GET', '/api/whatsapp/config')).config.ritmo;
  const PADRAO = { espera_min_s: 20, espera_max_s: 60, digitando: true, intervalo_s: 30 };
  assert.deepEqual(await ver(), PADRAO);
  for (const r of [{ espera_min_s: 4 }, { espera_min_s: 121 }, { espera_max_s: 181 }, { intervalo_s: -1 }, { intervalo_s: 301 }, { espera_min_s: 50, espera_max_s: 40 }, { espera_min_s: 70 }, { espera_min_s: 1.5 }, { espera_min_s: '' }, 'x', []]) {
    assert.equal((await ANA('PATCH', '/api/whatsapp/config', { ritmo: r })).status, 400, JSON.stringify(r));
  }
  for (const [papel, s] of Object.entries(EQUIPE)) assert.equal((await s('PATCH', '/api/whatsapp/config', { ritmo: { intervalo_s: 10 } })).status, 403, papel);
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: { espera_min_s: 30, espera_max_s: 90, agentes: { atendimento: { espera_min_s: 0 } } } });
  assert.deepEqual(await ver(), { ...PADRAO, espera_min_s: 30, espera_max_s: 90 }, 'o ritmo por agente não entra pela tela');
  assert.deepEqual(await ver(BIA), PADRAO);
  const aud = await um("SELECT antes, depois FROM auditoria WHERE acao = 'whatsapp.config' ORDER BY id DESC LIMIT 1");
  assert.deepEqual([aud.antes.ritmo.espera_min_s, aud.depois.ritmo.espera_min_s], [20, 30]);
  await ok(ANA, 'PATCH', '/api/whatsapp/config', { ritmo: null }); assert.deepEqual(await ver(), PADRAO);
});

test('encaixe para agentes: outro atendente usa a mesma espera, com ritmo próprio', async () => {
  assert.deepEqual(ritmo.ritmoDoAtendente({ ritmo: { espera_min_s: 20, espera_max_s: 60, agentes: { sdr: { espera_min_s: 8 } } } }, 'sdr'), { espera_min_s: 8, espera_max_s: 60 });
  ritmo.ATENDENTES.ficticio = async ({ mensagens, enviar }) => { await enviar(`Li ${mensagens.length}`, { autor: 'ia' }); await enviar('E digo mais', { autor: 'ia' }); return { acao: 'agente' }; };
  const fone = novoFone(); await escreve(fone, 'Oi'); await sql('DELETE FROM wa_esperas');
  const conv = await conversa(fone); const { id } = await um('SELECT id FROM wa_mensagens WHERE conversa_id = $1', [conv.id]);
  await db.comConta(ctx.conta, () => ritmo.entrarNaEspera({ contaId: ctx.conta, conv, atendente: 'ficticio', mensagemId: id, abrir: async () => true }));
  avancar(60); await rodada(); delete ritmo.ATENDENTES.ficticio;
  assert.deepEqual(enviados(fone), ['Li 1', 'E digo mais']); assert.equal(dormidas.length, 2, 'uma pausa antes de cada');
});

test('a tabela não guarda conteúdo', async () => {
  const fone = novoFone(); await escreve(fone, 'Segredo do contato'); avancar(60); await rodada();
  assert.doesNotMatch(JSON.stringify(await espera(fone)), /Segredo|Recebemos|Contato|5592/);
});

// por último: mexe no esquema
test('a migração 845 volta atrás e sobe de novo; quem esperava vai para a fila da equipe', async () => {
  const { fone } = await cliente(); await escreve(fone, 'Oi'); assert.equal((await conversa(fone)).aguardando_equipe_desde, null);
  const quantas = (await um('SELECT count(*)::int AS n FROM wa_mensagens')).n;
  const roteiro = fs.readFileSync(path.join(AQUI, '..', 'scripts', 'voltar-845.sql'), 'utf8');
  await pglite.exec('RESET ROLE'); await pglite.exec(roteiro);
  assert.equal((await pglite.query("SELECT to_regclass('wa_esperas') AS t")).rows[0].t, null);
  await assert.rejects(() => pglite.exec(roteiro), /não está aplicada/); await pglite.exec('ROLLBACK');
  assert.ok((await conversa(fone)).aguardando_equipe_desde); assert.equal((await um('SELECT count(*)::int AS n FROM wa_mensagens')).n, quantas);
  await (await import('../src/migrar.js')).migrar(MIGRACOES);
  const de = novoFone(); await escreve(de, 'Oi'); avancar(60); await rodada(); assert.equal(enviados(de).length, 1);
});
