// Etapa 1 da reorganização do WhatsApp: o Rito guarda tudo o que passa pelo número conectado por QR.
// Cobre: mensagem que chegou com o Rito fora do ar (o Baileys entrega como 'append'), mensagem escrita no celular
// (fromMe), a corrida com o que o próprio Rito envia, e foto/documento guardados sem o Google.
// Sem rede e sem credencial: o 'baileys' é trocado por testes/baileys-falso.mjs.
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
import { messageSecretCrypto } from '../node_modules/baileys/lib/Utils/message-secret-crypto.js';
import { proto } from '../node_modules/baileys/lib/index.js';

registerHooks({
  resolve(nome, contexto, proximo) {
    return nome === 'baileys' ? { url: new URL('./baileys-falso.mjs', import.meta.url).href, shortCircuit: true } : proximo(nome, contexto);
  },
});

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, wa, atendimento, pastaMidia, pastaSessoes;

const JPG = (n = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, n)]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)]);

function sessao() {
  let cookie = null;
  return Object.assign(async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const tipo = res.headers.get('content-type') || '';
    return { status: res.status, corpo: tipo.includes('json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer()) };
  }, { cookie: () => cookie });
}
const A = sessao(); const B = sessao();
const ctx = {};
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
const um = async (t, v) => (await sql(t, v))[0];

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaMidia = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-perder-midia-'));
  pastaSessoes = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-perder-sessao-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', WA_RITMO: '0', IA_PROVEDOR: 'nenhum',
    WA_PASTA: pastaSessoes, WA_MIDIA_PASTA: pastaMidia, LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  wa = await import('../src/whatsapp.js');
  atendimento = await import('../src/atendimento.js');
});

after(async () => {
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  process.env.WHATSAPP_PROVEDOR = 'simulador';
  for (const p of [pastaMidia, pastaSessoes]) if (p) fs.rmSync(p, { recursive: true, force: true });
});

// ---------- o que "chega" do WhatsApp ----------
let seq = 0;
const novoFone = () => `55929${String(80000000 + ++seq)}`;
const novoId = (p = 'MSG') => `${p}${String(++seq).padStart(6, '0')}`;
const ha = (ms) => new Date(Math.floor((Date.now() - ms) / 1000) * 1000); // segundos inteiros, como o WhatsApp manda
const MIN = 60000; const HORA = 60 * MIN; const DIA = 24 * HORA;
const msg = ({ fone, jid = `${fone}@s.whatsapp.net`, id = novoId(), texto = 'Olá', em = new Date(), doCelular = false, message, nome = 'Contato', chave = {} }) => ({
  key: { remoteJid: jid, fromMe: doCelular, id, ...chave }, pushName: doCelular ? 'Escritório de Teste' : nome,
  messageTimestamp: Math.floor(em.getTime() / 1000), message: message || { conversation: texto },
});
const chegar = (mensagens, type = 'notify') => falso.sock.ev.emit('messages.upsert', { messages: [mensagens].flat(), type });
async function ate(condicao, oQue = 'condição', ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
const gravada = (id) => ate(() => um('SELECT * FROM wa_mensagens WHERE wa_id = $1', [id]), `mensagem ${id} gravada`);
// para provar que algo NÃO aconteceu: manda uma mensagem comum depois e espera ela terminar
const respiro = async () => { await new Promise((r) => setTimeout(r, 250)); };
const conversa = (fone) => um('SELECT * FROM wa_conversas WHERE numero = $1', [fone]);
const mensagens = (fone) => sql('SELECT m.* FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE c.numero = $1 ORDER BY m.criado_em, m.id', [fone]);

test('preparação: escritório com o número ligado por QR', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
  await wa.iniciarQr(ctx.conta);
  assert.equal((await wa.status(ctx.conta)).conectado, true);
});

// ---------- 1. mensagens que chegaram com o Rito fora do ar ----------
test('mensagem recebida com o Rito fora do ar é recuperada uma única vez, com a hora certa', async () => {
  const fone = novoFone(); const t1 = ha(2 * HORA); const t2 = ha(2 * HORA - MIN);
  const m1 = msg({ fone, texto: 'Preciso de um advogado', em: t1 }); const m2 = msg({ fone, texto: 'É urgente', em: t2 });
  chegar(m1, 'append'); chegar(m2, 'append');
  await gravada(m2.key.id);
  chegar([m1, m2], 'append'); chegar(m1, 'notify'); // o WhatsApp entregou de novo
  await respiro();
  const ms = await mensagens(fone);
  assert.deepEqual(ms.map((m) => m.texto), ['Preciso de um advogado', 'É urgente']);
  assert.deepEqual(ms.map((m) => new Date(m.criado_em).getTime()), [t1.getTime(), t2.getTime()], 'hora em que foi escrita, não a da recuperação');
  assert.ok(ms.every((m) => m.direcao === 'entrada' && m.pelo_celular === false));
});

test('a recuperada entra como não lida e na fila, cria lead, e nada é enviado; a saudação também não sai depois', async () => {
  const fone = novoFone(); const em = ha(3 * HORA); const enviados = falso.enviados.length;
  const m = msg({ fone, texto: 'Bom dia, fui demitido', em, nome: 'Fulano Fictício' });
  chegar(m, 'append'); await gravada(m.key.id); await respiro();
  let c = await conversa(fone);
  assert.equal(c.nao_lidas, 1); assert.equal(c.status, 'aberta'); assert.ok(c.lead_id); assert.equal(c.aviso_lead_em, null);
  assert.equal(new Date(c.aguardando_equipe_desde).getTime(), em.getTime(), 'espera desde a hora em que escreveu');
  assert.equal(new Date(c.ultima_entrada_em).getTime(), em.getTime());
  const l = await um('SELECT * FROM leads WHERE id = $1', [c.lead_id]);
  assert.equal(l.mensagem, 'Bom dia, fui demitido'); assert.equal(new Date(l.ultima_entrada_em).getTime(), em.getTime());
  const inbox = (await ok(A, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.numero === fone);
  assert.equal(inbox.vez, 'escritorio'); assert.equal(inbox.nao_lidas, 1);
  // ele escreve de novo, agora ao vivo: já não é o primeiro contato
  const m2 = msg({ fone, texto: 'Alguém aí?' });
  chegar(m2); await gravada(m2.key.id); await respiro();
  c = await conversa(fone);
  assert.equal(c.nao_lidas, 2);
  assert.equal(falso.enviados.length, enviados, 'nada saiu do número');
});

test('contato novo ao vivo continua recebendo a saudação (o que já existia)', async () => {
  const fone = novoFone(); const m = msg({ fone, texto: 'Oi, primeira vez' });
  chegar(m); await ate(() => falso.enviados.find((e) => e.jid.startsWith(fone)), 'saudação enviada');
  await respiro();
  assert.deepEqual((await mensagens(fone)).map((x) => [x.direcao, x.autor, x.pelo_celular]), [['entrada', 'contato', false], ['saida', 'sistema', false]],
    'a saudação aparece uma vez só, sem virar "escrita no celular"');
});

test('fila e mensagem ao vivo do mesmo contato no mesmo aviso: ninguém é saudado como novo', async () => {
  const fone = novoFone(); const enviados = falso.enviados.length;
  const antiga = msg({ fone, texto: 'escrevi de madrugada', em: ha(6 * HORA) }); const viva = msg({ fone, texto: 'e agora de novo' });
  // o Baileys junta os avisos e usa o tipo do primeiro: a antiga pode vir marcada como 'notify'
  chegar(antiga, 'notify'); chegar(viva, 'notify');
  await gravada(viva.key.id); await respiro();
  assert.deepEqual((await mensagens(fone)).map((x) => x.texto), ['escrevi de madrugada', 'e agora de novo']);
  assert.equal(falso.enviados.length, enviados);
});

test('mensagem antiga demais é ignorada; a de 29 dias ainda entra', async () => {
  const velha = novoFone(); const quase = novoFone();
  chegar(msg({ fone: velha, em: ha(31 * DIA) }), 'append');
  const m = msg({ fone: quase, em: ha(29 * DIA) });
  chegar(m, 'append'); await gravada(m.key.id); await respiro();
  assert.equal(await conversa(velha), undefined);
});

test('recuperada mais antiga que a última já gravada: fica no lugar certo e não volta o relógio da conversa', async () => {
  const fone = novoFone();
  const nova = msg({ fone, texto: 'a mais nova', em: ha(10 * MIN) }); const antiga = msg({ fone, texto: 'a mais antiga', em: ha(2 * DIA) });
  chegar(nova, 'append'); await gravada(nova.key.id);
  chegar(antiga, 'append'); await gravada(antiga.key.id); await respiro();
  const c = await conversa(fone);
  assert.equal(Math.floor(new Date(c.ultima_entrada_em) / 1000), nova.messageTimestamp);
  assert.equal((await um('SELECT mensagem FROM leads WHERE id = $1', [c.lead_id])).mensagem, 'a mais nova');
  const d = await ok(A, 'GET', `/api/whatsapp/inbox/${c.id}`);
  assert.deepEqual(d.mensagens.map((x) => x.texto), ['a mais antiga', 'a mais nova']);
  assert.equal((await ok(A, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.id === c.id).ultima_mensagem, 'a mais nova');
  assert.deepEqual((await ok(A, 'GET', `/api/whatsapp/conversas/${c.id}`)).mensagens.map((x) => x.texto), ['a mais antiga', 'a mais nova']);
});

test('cliente: recuperada não recebe resposta do assistente, mas SAIR e a resposta ao lembrete valem', async () => {
  const fone = novoFone(); const enviados = falso.enviados.length;
  const cli = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', telefone: fone.slice(2) })).cliente.id;
  await sql('UPDATE clientes SET whatsapp_autorizado = true WHERE id = $1', [cli]);
  // lembrete enviado há 5 h, compromisso amanhã; ele respondeu "1" há 3 h, com o Rito fora do ar
  const comp = (await um(`INSERT INTO compromissos (tipo, titulo, inicio, cliente_id) VALUES ('atendimento', 'Reunião', now() + interval '1 day', $1) RETURNING id`, [cli])).id;
  await sql(`INSERT INTO wa_fila (cliente_id, compromisso_id, tipo, jid, texto, situacao, enviada_em) VALUES ($1, $2, 'confirmacao', $3, 'lembrete', 'enviada', now() - interval '5 hours')`, [cli, comp, `${fone}@s.whatsapp.net`]);
  const antes = msg({ fone, texto: '1', em: ha(8 * HORA) }); // antes do lembrete: não é resposta a ele
  chegar(antes, 'append'); await gravada(antes.key.id); await respiro();
  assert.equal((await um('SELECT situacao FROM compromissos WHERE id = $1', [comp])).situacao, 'agendado');
  const resposta = msg({ fone, texto: '1', em: ha(3 * HORA) });
  chegar(resposta, 'append'); await gravada(resposta.key.id);
  await ate(async () => (await um('SELECT situacao FROM compromissos WHERE id = $1', [comp])).situacao === 'confirmado', 'compromisso confirmado');
  const sair = msg({ fone, texto: 'SAIR', em: ha(2 * HORA) });
  chegar(sair, 'append'); await gravada(sair.key.id);
  await ate(async () => (await um('SELECT whatsapp_autorizado AS a FROM clientes WHERE id = $1', [cli])).a === false, 'autorização retirada');
  const c = await conversa(fone);
  assert.equal(c.cliente_id, cli); assert.equal(c.lead_id, null); assert.ok(c.aguardando_equipe_desde); assert.equal(c.nao_lidas, 3);
  assert.equal(falso.enviados.length, enviados);
});

test('automação: a recuperada cria o cartão, mas o passo de WhatsApp não envia (nem na automação seguinte da cadeia)', async () => {
  const motor = await import('../src/automacoes.js');
  const fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'CRM' })).fluxo.id;
  const novo = (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Novo' })).fase.id;
  const contato = (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Contato' })).fase.id;
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Whatsapp', tipo: 'telefone' });
  await sql(`INSERT INTO crm_config (ativo, fluxo_id, fase_id, campo_telefone) VALUES (true, $1, $2, 'whatsapp') ON CONFLICT (conta_id) DO UPDATE SET ativo = true, fluxo_id = $1, fase_id = $2`, [fluxo, novo]);
  const { numero } = await ok(A, 'POST', '/api/whatsapp/numeros', { nome: 'Campanhas', provedor: 'simulador' });
  await sql('UPDATE wa_numeros SET conectado = true, envia_automacao = true WHERE id = $1', [numero.id]);
  const zap = { tipo: 'whatsapp', numero_id: numero.id, telefone_campo: 'whatsapp', texto: 'Olá, {{card.titulo}}!' };
  const criar = async (nome, corpo) => {
    const { automacao } = await ok(A, 'POST', '/api/automacoes', { fluxo_id: fluxo, nome, ...corpo });
    await sql('UPDATE automacoes SET ativa = true WHERE id = $1', [automacao.id]);
    return automacao.id;
  };
  const primeira = await criar('ao criar', { gatilho: { tipo: 'card_criado' }, acoes: [zap, { tipo: 'mover', fase_id: contato }] });
  const segunda = await criar('ao mover', { gatilho: { tipo: 'entrou_fase', fase_id: contato }, acoes: [zap] });
  const execucoes = (cardId) => sql('SELECT * FROM automacao_execucoes WHERE card_id = $1 ORDER BY id', [cardId]);
  const cartaoDe = (fone) => ate(() => um('SELECT ca.* FROM cards ca JOIN wa_conversas c ON c.id = ca.conversa_id WHERE c.numero = $1', [fone]), 'cartão criado');
  const automaticas = async () => (await um(`SELECT count(*)::int AS n FROM wa_mensagens WHERE texto LIKE 'Olá, %!'`)).n;

  // pelo número da automação, para o envio ser possível de verdade
  const fone = novoFone();
  await atendimento.receber(ctx.conta, { jid: `${fone}@s.whatsapp.net`, numero: fone, nome: 'Recuperado', texto: 'oi', waId: novoId(), quando: ha(HORA), recuperada: true }, { numeroId: numero.id });
  const card = await cartaoDe(fone);
  await motor.processar(ctx.conta);
  let es = await execucoes(card.id);
  assert.deepEqual(es.map((e) => [e.automacao_id, e.situacao]), [[primeira, 'ok'], [segunda, 'ok']]);
  assert.match(es[0].passos[0].texto, /fora do ar/); assert.match(es[1].passos[0].texto, /fora do ar/);
  assert.equal((await um('SELECT fase_id FROM cards WHERE id = $1', [card.id])).fase_id, contato, 'o resto da automação roda');
  assert.equal(await automaticas(), 0);

  // a mesma automação, com mensagem ao vivo, envia
  const vivo = novoFone();
  await atendimento.receber(ctx.conta, { jid: `${vivo}@s.whatsapp.net`, numero: vivo, nome: 'Ao Vivo', texto: 'oi', waId: novoId() }, { numeroId: numero.id });
  const c2 = await cartaoDe(vivo);
  await motor.processar(ctx.conta);
  es = await execucoes(c2.id);
  assert.deepEqual(es.map((e) => e.situacao), ['ok', 'ok']); assert.equal(await automaticas(), 2, 'ao vivo, as duas automações enviam');
  await sql('UPDATE automacoes SET ativa = false'); await sql('UPDATE crm_config SET ativo = false');
});

// ---------- 2. mensagens escritas no celular ----------
test('mensagem escrita no celular entra como saída da equipe e tira a conversa da fila; o assistente e a saudação se calam', async () => {
  const fone = novoFone();
  const m = msg({ fone, texto: 'Preciso de ajuda' });
  chegar(m); await ate(() => falso.enviados.find((e) => e.jid.startsWith(fone)), 'saudação'); await respiro();
  assert.ok((await conversa(fone)).aguardando_equipe_desde);
  const enviados = falso.enviados.length;
  const r = msg({ fone, texto: 'Oi! Aqui é a Ana, pelo celular', doCelular: true });
  chegar(r); const g = await gravada(r.key.id);
  assert.equal(g.direcao, 'saida'); assert.equal(g.autor, 'equipe'); assert.equal(g.usuario_id, null); assert.equal(g.pelo_celular, true);
  let c = await conversa(fone);
  assert.equal(c.aguardando_equipe_desde, null); assert.equal(c.nao_lidas, 0); assert.ok(new Date(c.pausado_ate) > new Date());
  assert.notEqual(c.nome, 'Escritório de Teste', 'o nome do contato não vira o nosso');
  assert.equal((await um('SELECT situacao FROM leads WHERE id = $1', [c.lead_id])).situacao, 'em_atendimento');
  const lista = await ok(A, 'GET', '/api/whatsapp/inbox');
  assert.equal(lista.conversas.find((x) => x.id === c.id).vez, 'cliente');
  const d = await ok(A, 'GET', `/api/whatsapp/inbox/${c.id}`);
  assert.equal(d.mensagens.at(-1).pelo_celular, true);
  assert.ok(!(await ok(A, 'GET', '/api/radar?de=todos')).itens.some((i) => i.tipo === 'lead' && i.id === `lead:${c.lead_id}`), 'fora do Radar');
  // o contato responde: volta para a fila, sem saudação
  const m2 = msg({ fone, texto: 'Obrigado, e agora?' });
  chegar(m2); await gravada(m2.key.id); await respiro();
  c = await conversa(fone);
  assert.ok(c.aguardando_equipe_desde); assert.equal(c.nao_lidas, 1);
  assert.equal(falso.enviados.length, enviados);
});

test('cliente com o assistente ligado: respondido pelo celular, o assistente fica quieto', async () => {
  const fone = novoFone();
  await ok(A, 'POST', '/api/clientes', { nome: 'Outro Cliente', tipo_pessoa: 'PF', telefone: fone.slice(2) });
  const r = msg({ fone, texto: 'Bom dia, tudo certo?', doCelular: true });
  chegar(r); await gravada(r.key.id);
  const enviados = falso.enviados.length;
  const m = msg({ fone, texto: 'menu' });
  chegar(m); await gravada(m.key.id); await respiro();
  assert.equal(falso.enviados.length, enviados);
  assert.ok((await conversa(fone)).aguardando_equipe_desde);
});

test('escrever pelo celular para um contato novo cria a conversa, não cria lead e não envia nada', async () => {
  const fone = novoFone(); const enviados = falso.enviados.length; const leads = (await um('SELECT count(*)::int AS n FROM leads')).n;
  const r = msg({ fone, texto: 'Olá, sou do escritório', doCelular: true });
  chegar(r); await gravada(r.key.id); await respiro();
  let c = await conversa(fone);
  assert.equal(c.lead_id, null); assert.equal(c.nao_lidas, 0); assert.equal(c.aguardando_equipe_desde, null); assert.equal(c.nome, null);
  assert.equal((await um('SELECT count(*)::int AS n FROM leads')).n, leads);
  // quando ele responde, vira lead como sempre, mas sem a saudação de primeiro contato
  const m = msg({ fone, texto: 'Oi, pode falar' });
  chegar(m); await gravada(m.key.id); await respiro();
  c = await conversa(fone);
  assert.ok(c.lead_id); assert.equal(falso.enviados.length, enviados);
});

test('grupo, status, canal, transmissão, robô da Meta e o próprio número continuam de fora', async () => {
  const antes = (await um('SELECT count(*)::int AS n FROM wa_conversas')).n; const enviados = falso.enviados.length;
  const jids = ['120363000@g.us', 'status@broadcast', '120363111@newsletter', '5592999@broadcast', '13135550002@bot'];
  for (const doCelular of [true, false]) for (const type of ['notify', 'append']) chegar(jids.map((jid) => msg({ jid, doCelular })), type);
  chegar([msg({ jid: '559230001000@s.whatsapp.net', doCelular: true }), msg({ jid: '777000@lid', doCelular: true })]);
  chegar(msg({ fone: novoFone(), doCelular: true, message: { reactionMessage: { text: '👍' } } }));
  chegar(msg({ fone: novoFone(), message: { protocolMessage: {} } }), 'append');
  await respiro();
  assert.equal((await um('SELECT count(*)::int AS n FROM wa_conversas')).n, antes);
  assert.equal(falso.enviados.length, enviados);
});

test('o que sai pelo painel não é duplicado: eco antes de a resposta do envio chegar, e depois', async () => {
  const fone = novoFone(); const m = msg({ fone, texto: 'Oi' });
  chegar(m); await gravada(m.key.id); await respiro();
  const c = await conversa(fone); const jaTinha = (await mensagens(fone)).length;
  for (const eco of ['antes', 'depois']) {
    falso.eco = eco;
    const r = await ok(A, 'POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: `Resposta ${eco}` }, 201).catch(async () => { throw new Error('envio pelo painel falhou'); });
    assert.ok(r);
  }
  const foto = await ok(A, 'POST', `/api/whatsapp/conversas/${c.id}/midia`, { arquivo_base64: JPG(9).toString('base64'), nome: 'foto.jpg' });
  assert.ok(foto);
  await respiro();
  falso.eco = 'antes';
  const ms = (await mensagens(fone)).slice(jaTinha);
  assert.equal(ms.length, 3, JSON.stringify(ms.map((x) => x.texto)));
  assert.ok(ms.every((x) => x.pelo_celular === false && x.usuario_id && x.wa_id && !x.erro), 'todas com autor e com o id do WhatsApp');
});

test('recuperadas dos dois lados fora de ordem: o que a equipe já respondeu no celular não volta para a fila', async () => {
  const fone = novoFone();
  const pergunta = msg({ fone, texto: 'Qual o horário?', em: ha(4 * HORA) });
  const resposta = msg({ fone, texto: 'Às 14h', em: ha(3 * HORA), doCelular: true });
  chegar(resposta, 'append'); await gravada(resposta.key.id);
  chegar(pergunta, 'append'); await gravada(pergunta.key.id); await respiro();
  let c = await conversa(fone);
  assert.equal(c.aguardando_equipe_desde, null); assert.equal(c.nao_lidas, 0);
  assert.equal((await um('SELECT situacao FROM leads WHERE id = $1', [c.lead_id])).situacao, 'em_atendimento');
  assert.deepEqual((await mensagens(fone)).map((x) => x.texto), ['Qual o horário?', 'Às 14h']);
  // nova pergunta de 1 h atrás e, atrasada, uma resposta de 2 h atrás: a pergunta continua esperando
  const outra = msg({ fone, texto: 'E o endereço?', em: ha(HORA) });
  chegar(outra, 'append'); await gravada(outra.key.id);
  const atrasada = msg({ fone, texto: 'Qualquer coisa me avise', em: ha(2 * HORA), doCelular: true });
  chegar(atrasada, 'append'); await gravada(atrasada.key.id); await respiro();
  c = await conversa(fone);
  assert.equal(new Date(c.aguardando_equipe_desde).getTime(), outra.messageTimestamp * 1000); assert.equal(c.nao_lidas, 1);
});

test('endereço "@lid": a mensagem do celular entra na conversa do contato, nunca numa com o nosso número', async () => {
  const fone = novoFone(); const lid = `${fone}9@lid`;
  const m = msg({ jid: lid, texto: 'Oi pelo endereço novo', chave: { remoteJidAlt: `${fone}@s.whatsapp.net` } });
  chegar(m); await gravada(m.key.id); await respiro();
  const c = await conversa(fone);
  // no celular, o campo alternativo traz o NOSSO número
  const r1 = msg({ jid: lid, texto: 'resposta 1', doCelular: true, chave: { remoteJidAlt: '559230001000@s.whatsapp.net' } });
  const r2 = msg({ fone, texto: 'resposta 2', doCelular: true }); // a mesma pessoa, agora pelo telefone
  chegar(r1); await gravada(r1.key.id); chegar(r2); await gravada(r2.key.id);
  assert.equal((await gravada(r1.key.id)).conversa_id, c.id); assert.equal((await gravada(r2.key.id)).conversa_id, c.id);
  assert.equal(await conversa('559230001000'), undefined);
  // contato que só o celular conhecia: o telefone vem do mapa do WhatsApp
  const outro = novoFone(); falso.telefoneDoLid['88@lid'] = `${outro}:0@s.whatsapp.net`;
  const r3 = msg({ jid: '88@lid', texto: 'oi', doCelular: true });
  chegar(r3); await gravada(r3.key.id);
  assert.ok(await conversa(outro));
});

// ---------- 3. fotos e documentos ----------
const comArquivo = (m, arquivo) => { falso.arquivos.set(m.key.id, arquivo); return m; };
const midia = (id) => ate(() => um(`SELECT md.*, w.id AS mensagem, w.texto FROM wa_mensagens w JOIN wa_midias md ON md.id = w.midia_id WHERE w.wa_id = $1`, [id]), `arquivo da mensagem ${id}`);

test('foto e documento são guardados sem Google, dos dois lados, e abrem pelo painel', async () => {
  assert.equal(await um('SELECT 1 FROM google_config'), undefined, 'sem Google neste escritório');
  const fone = novoFone();
  const foto = comArquivo(msg({ fone, message: { imageMessage: { caption: 'meu RG', fileLength: 504 } } }), JPG(1));
  const pdf = comArquivo(msg({ fone, message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: 'contrato.pdf', caption: 'segue o contrato' } } } } }), PDF);
  chegar(foto); chegar(pdf);
  const f = await midia(foto.key.id); const p = await midia(pdf.key.id);
  assert.equal(f.tipo, 'imagem'); assert.equal(f.texto, 'meu RG');
  assert.equal(p.tipo, 'documento'); assert.equal(p.nome, 'contrato.pdf'); assert.equal(p.texto, 'segue o contrato');
  const aberta = await A('GET', `/api/whatsapp/midias/${f.id}`);
  assert.equal(aberta.status, 200); assert.ok(aberta.corpo.equals(JPG(1)));
  assert.equal((await B('GET', `/api/whatsapp/midias/${f.id}`)).status, 404, 'outro escritório não vê');
  assert.equal((await um('SELECT count(*)::int AS n FROM drive_fila')).n, 0);
  // da equipe, pelo celular; e uma foto que chegou com o Rito fora do ar
  const doCel = comArquivo(msg({ fone, doCelular: true, message: { documentMessage: { fileName: 'procuração.pdf' } } }), PDF);
  const antiga = comArquivo(msg({ fone, em: ha(DIA), message: { imageMessage: {} } }), JPG(2));
  chegar(doCel); chegar(antiga, 'append');
  assert.equal((await midia(doCel.key.id)).nome, 'procuração.pdf'); assert.equal((await midia(antiga.key.id)).tipo, 'imagem');
  const d = await ok(A, 'GET', `/api/whatsapp/inbox/${(await conversa(fone)).id}`);
  assert.equal(d.mensagens.filter((x) => x.midia).length, 4);
});

test('áudio da equipe pelo celular é guardado e não vai para a transcrição; o do contato segue a regra de sempre', async () => {
  const fone = novoFone();
  const nosso = comArquivo(msg({ fone, doCelular: true, message: { audioMessage: { ptt: true } } }), OGG);
  const dele = comArquivo(msg({ fone, message: { audioMessage: { ptt: true } } }), OGG);
  chegar(nosso); chegar(dele);
  const a = await midia(nosso.key.id); const b = await midia(dele.key.id);
  assert.equal(a.tipo, 'audio'); assert.equal(a.voz, true); assert.equal(a.transcricao_situacao, null);
  assert.equal(b.transcricao_situacao, 'indisponivel');
});

test('arquivo grande, com erro ou de visualização única: a mensagem fica, sem o arquivo', async () => {
  const fone = novoFone(); const baixados = falso.baixados.length;
  const grande = msg({ fone, message: { videoMessage: { fileLength: 17 * 1024 * 1024 } } });
  const unica = msg({ fone, message: { viewOnceMessageV2: { message: { imageMessage: {} } } } });
  chegar([grande, unica]); await gravada(grande.key.id); await gravada(unica.key.id); await respiro();
  assert.equal(falso.baixados.length, baixados, 'nem baixa');
  const falha = comArquivo(msg({ fone, message: { imageMessage: {} } }), new Error('sem rede'));
  const exe = comArquivo(msg({ fone, message: { documentMessage: { fileName: 'virus.exe' } } }), Buffer.from('MZ....'));
  const maior5 = comArquivo(msg({ fone, message: { imageMessage: {} } }), Buffer.concat([JPG(3), Buffer.alloc(6 * 1024 * 1024)]));
  chegar([falha, exe, maior5]);
  assert.equal((await midia(maior5.key.id)).tipo, 'imagem', 'foto recebida acima de 5 MB é guardada');
  await respiro();
  for (const m of [grande, unica, falha, exe]) assert.equal((await gravada(m.key.id)).midia_id, null);
});

test('zip, doc antigo, foto do iPhone e outros vídeos são guardados; o que o navegador não abre fica para baixar', async () => {
  const fone = novoFone(); const b = (...x) => Buffer.concat([...x.map((y) => Buffer.from(y)), Buffer.alloc(300, 1)]);
  const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; const ZIP = [0x50, 0x4b, 3, 4]; const EBML = [0x1a, 0x45, 0xdf, 0xa3];
  const aceitos = [
    ['provas.zip', b(ZIP), 'documento', 'application/zip'], ['contrato antigo.doc', b(OLE), 'documento', 'application/msword'],
    ['planilha.xls', b(OLE), 'documento', 'application/vnd.ms-excel'], ['fotos.rar', b('Rar!\x1a\x07\x00'), 'documento', 'application/vnd.rar'],
    ['modelo.odt', b(ZIP), 'documento', 'application/vnd.oasis.opendocument.text'], ['IMG_1.HEIC', b([0, 0, 0, 24], 'ftypheic'), 'documento', 'image/heic'],
    ['nota.xml', Buffer.from('<?xml version="1.0"?><nfe/>'), 'documento', 'application/xml'], ['camera.avi', b('RIFF', [1, 1, 1, 1], 'AVI '), 'documento', 'video/x-msvideo'],
    ['tela.mkv', b(EBML, 'matroska V_VP9'), 'documento', 'video/x-matroska'], ['tela.webm', b(EBML, 'webm V_VP9'), 'video', 'video/webm'],
    ['iphone.mov', b([0, 0, 0, 20], 'ftypqt  '), 'video', 'video/mp4'], ['gravacao.wav', b('RIFF', [1, 1, 1, 1], 'WAVE'), 'audio', 'audio/wav'],
  ].map(([nome, buf, tipo, mime]) => ({ nome, tipo, mime, m: comArquivo(msg({ fone, message: { documentMessage: { fileName: nome } } }), buf) }));
  const recusados = [['instalar.msi', b(OLE)], ['app.apk', b(ZIP)], ['macro.docm', b(ZIP)], ['pagina.html', Buffer.from('<html></html>')], ['figura.svg', Buffer.from('<svg/>')], ['programa.exe', b('MZ')]]
    .map(([nome, buf]) => comArquivo(msg({ fone, message: { documentMessage: { fileName: nome } } }), buf));
  const video = comArquivo(msg({ fone, message: { videoMessage: {} } }), b('RIFF', [1, 1, 1, 1], 'AVI ')); // chegou como vídeo, em formato que não toca
  chegar([...aceitos.map((a) => a.m), ...recusados, video]);
  for (const a of aceitos) {
    const md = await midia(a.m.key.id);
    assert.deepEqual([md.tipo, md.mime], [a.tipo, a.mime], a.nome);
    if (a.nome !== 'iphone.mov') assert.equal(md.nome, a.nome);
  }
  assert.equal((await midia(video.key.id)).tipo, 'documento');
  await respiro();
  for (const m of recusados) assert.equal((await gravada(m.key.id)).midia_id, null, m.message.documentMessage.fileName);
  const zip = await midia(aceitos[0].m.key.id);
  const r = await fetch(`${base}/api/whatsapp/midias/${zip.id}`, { headers: { Cookie: A.cookie() } });
  assert.match(r.headers.get('content-disposition'), /^attachment/); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  // pelo painel, a lista de envio continua a mesma
  const c = await conversa(fone);
  assert.equal((await A('POST', `/api/whatsapp/conversas/${c.id}/midia`, { arquivo_base64: b(ZIP).toString('base64'), nome: 'a.zip' })).status, 400);
});

test('limite de arquivos por dia: o contato que passa dele não enche o disco, e a equipe não é afetada', async () => {
  const fone = novoFone(); const primeira = comArquivo(msg({ fone, message: { imageMessage: {} } }), JPG(4));
  chegar(primeira); const md = await midia(primeira.key.id);
  await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, midia_id) SELECT conversa_id, 'entrada', 'contato', 'x', $2 FROM wa_mensagens, generate_series(1, 99) WHERE id = $1`, [md.mensagem, md.id]);
  const demais = comArquivo(msg({ fone, message: { imageMessage: {} } }), JPG(5)); const equipe = comArquivo(msg({ fone, doCelular: true, message: { imageMessage: {} } }), JPG(6));
  chegar(demais); chegar(equipe);
  await midia(equipe.key.id); await respiro();
  assert.equal((await gravada(demais.key.id)).midia_id, null);
});

test('a mensagem é gravada antes de o arquivo baixar; respondida no meio, nada automático sai', async () => {
  const fone = novoFone(); const enviados = falso.enviados.length;
  let soltar; const presa = new Promise((r) => { soltar = r; });
  const foto = comArquivo(msg({ fone, message: { imageMessage: {} } }), JPG(7));
  falso.antesDeBaixar = (id) => (id === foto.key.id ? presa : null);
  chegar(foto);
  assert.equal((await gravada(foto.key.id)).midia_id, null);
  await new Promise((r) => setTimeout(r, 20));
  const r = msg({ fone, texto: 'Recebi a foto!', doCelular: true });
  chegar(r); await gravada(r.key.id);
  soltar(); falso.antesDeBaixar = null;
  await midia(foto.key.id); await respiro();
  assert.equal(falso.enviados.length, enviados, 'a saudação não sai depois da resposta da equipe');
  assert.equal((await conversa(fone)).aguardando_equipe_desde, null);
});

test('contato e localização enviados aparecem na conversa', async () => {
  const fone = novoFone();
  const c = msg({ fone, em: ha(HORA), message: { contactMessage: { displayName: 'Testemunha', vcard: 'TEL;waid=5592911112222:+55' } } });
  const l = msg({ fone, em: ha(HORA - MIN), message: { locationMessage: { degreesLatitude: -3.1, degreesLongitude: -60.02 } } });
  chegar([c, l], 'append');
  assert.equal((await gravada(c.key.id)).texto, '(contato enviado: Testemunha, 5592911112222)');
  assert.match((await gravada(l.key.id)).texto, /q=-3\.1,-60\.02/);
});

test('mensagem escrita e já corrigida com o Rito fora do ar: entra com o texto corrigido (o Baileys junta as duas)', async () => {
  const fone = novoFone();
  const m = msg({ fone, em: ha(HORA), message: { editedMessage: { message: { conversation: 'O número certo é 123' } } } });
  const foto = msg({ fone, em: ha(HORA - MIN), message: { editedMessage: { message: { imageMessage: { caption: 'legenda corrigida' } } } } });
  chegar([m, foto], 'append');
  assert.equal((await gravada(m.key.id)).texto, 'O número certo é 123');
  assert.equal((await gravada(foto.key.id)).texto, 'legenda corrigida');
  // o aviso de edição em si não é mensagem nova
  const aviso = msg({ fone, message: { editedMessage: { message: { protocolMessage: { type: 14, editedMessage: { conversation: 'x' } } } } } });
  chegar(aviso); await respiro();
  assert.equal((await mensagens(fone)).length, 2);
});

// ---------- 5. mensagens editadas ----------
const edicaoChega = ({ fone, jid = `${fone}@s.whatsapp.net`, id, texto, doCelular = false, message }) => falso.sock.ev.emit('messages.update', [{ key: { remoteJid: jid, fromMe: doCelular, id },
  update: { message: { editedMessage: { message: message || { conversation: texto } } }, messageTimestamp: Math.floor(Date.now() / 1000) } }]);
const historico = (id) => sql('SELECT e.* FROM wa_mensagens_edicoes e JOIN wa_mensagens m ON m.id = e.mensagem_id WHERE m.wa_id = $1 ORDER BY e.id', [id]);
async function conversaRespondida(texto = 'O valor é 100') {
  const fone = novoFone(); const m = msg({ fone, texto: 'Qual o valor?' });
  chegar(m); await gravada(m.key.id); await respiro();
  const conv = await conversa(fone);
  const { mensagem } = await ok(A, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto });
  await respiro();
  return { fone, conv, mensagem, entrada: m, rota: `/api/whatsapp/conversas/${conv.id}/mensagens/${mensagem.id}/editar` };
}

for (const eco of ['antes', 'depois']) {
  test(`editar pelo Rito: sai como edição, guarda o texto anterior uma vez só (eco ${eco})`, async () => {
    falso.eco = eco;
    try {
      const { fone, conv, mensagem, rota } = await conversaRespondida();
      const tela = async () => (await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}`)).mensagens;
      const antes = (await tela()).find((x) => x.id === mensagem.id);
      assert.equal(antes.edicao.texto, 'O valor é 100', 'o campo abre sem a assinatura'); assert.ok(new Date(antes.edicao.ate) > new Date()); assert.equal(antes.edicoes, null);
      assert.ok((await tela()).filter((x) => x.id !== mensagem.id).every((x) => x.edicao === null), 'só a própria mensagem');
      await ok(A, 'POST', rota, { texto: 'O valor é 200' }, 200);
      const env = falso.enviados.at(-1);
      assert.deepEqual(env.conteudo, { text: '*Ana:* O valor é 200', edit: { remoteJid: conv.jid, fromMe: true, id: mensagem.wa_id } });
      await respiro();
      await ok(A, 'POST', rota, { texto: 'O valor é 300' }, 200);
      await respiro();
      const ms = await mensagens(fone);
      const saidas = ms.filter((x) => x.id === mensagem.id);
      assert.equal(ms.length, (await tela()).length); assert.equal(ms.filter((x) => /valor é/.test(x.texto)).length, 1, 'não vira mensagem nova');
      assert.equal(saidas[0].texto, '*Ana:* O valor é 300'); assert.ok(saidas[0].editada_em);
      assert.deepEqual((await historico(mensagem.wa_id)).map((h) => h.texto_anterior), ['*Ana:* O valor é 100', '*Ana:* O valor é 200']);
      assert.deepEqual((await tela()).find((x) => x.id === mensagem.id).edicoes.map((e) => [e.texto, e.por]), [['*Ana:* O valor é 100', 'Ana Dona'], ['*Ana:* O valor é 200', 'Ana Dona']]);
      const aud = await sql("SELECT * FROM auditoria WHERE acao = 'whatsapp.mensagem_editar' AND entidade_id = $1", [String(conv.id)]).catch(() => sql("SELECT * FROM auditoria WHERE acao = 'whatsapp.mensagem_editar'"));
      assert.ok(aud.length >= 2); assert.doesNotMatch(JSON.stringify(aud), /valor é/, 'a auditoria não guarda o texto');
      // o mesmo texto de novo: nada sai
      const n = falso.enviados.length; await ok(A, 'POST', rota, { texto: 'O valor é 300' }, 200); assert.equal(falso.enviados.length, n);
    } finally { falso.eco = 'antes'; }
  });
}

test('editar pelo Rito: negrito no começo do texto não é confundido com a assinatura', async () => {
  const { mensagem, conv, rota } = await conversaRespondida();
  await ok(A, 'POST', rota, { texto: '*Valor:* 100 reais' }, 200);
  assert.equal((await gravada(mensagem.wa_id)).texto, '*Ana:* *Valor:* 100 reais');
  await sql('UPDATE wa_mensagens SET texto = $2 WHERE id = $1', [mensagem.id, '*Atenção:* sem assinatura']);
  assert.equal((await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}`)).mensagens.find((x) => x.id === mensagem.id).edicao.texto, '*Atenção:* sem assinatura');
  await ok(A, 'POST', rota, { texto: '*Aviso:* corrigido' }, 200);
  assert.equal((await gravada(mensagem.wa_id)).texto, '*Aviso:* corrigido');
});

test('editar pelo Rito: recusas (prazo, arquivo, falha, recebida, outro autor, outro escritório, outra conversa)', async () => {
  const { conv, mensagem, entrada, rota } = await conversaRespondida();
  const editados = () => falso.enviados.filter((e) => e.conteudo.edit).length; const n = editados();
  const caminho = (id, c = conv.id) => `/api/whatsapp/conversas/${c}/mensagens/${id}/editar`;
  assert.equal((await A('POST', rota, { texto: '  ' })).status, 400);
  assert.equal((await B('POST', rota, { texto: 'x' })).status, 404);
  assert.equal((await A('POST', caminho((await gravada(entrada.key.id)).id), { texto: 'x' })).status, 403);
  const outra = await conversaRespondida();
  assert.equal((await A('POST', caminho(mensagem.id, outra.conv.id), { texto: 'x' })).status, 404);
  const mudar = async (campos, status, desfazer) => {
    await sql(`UPDATE wa_mensagens SET ${campos} WHERE id = $1`, [mensagem.id]);
    const r = await A('POST', rota, { texto: 'x' }); assert.equal(r.status, status, `${campos}: ${JSON.stringify(r.corpo)}`);
    assert.equal((await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}`)).mensagens.find((x) => x.id === mensagem.id).edicao, null, campos);
    await sql(`UPDATE wa_mensagens SET ${desfazer} WHERE id = $1`, [mensagem.id]);
  };
  await mudar('usuario_id = NULL', 403, `usuario_id = ${mensagem.usuario_id}`);
  await mudar("erro = 'não saiu'", 409, 'erro = NULL');
  await mudar("criado_em = now() - interval '15 minutes'", 409, 'criado_em = now()');
  // arquivo enviado: só texto se edita
  const { mensagem: foto } = await ok(A, 'POST', `/api/whatsapp/conversas/${conv.id}/midia`, { arquivo_base64: JPG(7).toString('base64'), nome: 'foto.jpg', legenda: 'veja' });
  assert.equal((await A('POST', caminho(foto.id), { texto: 'x' })).status, 409);
  assert.equal(editados(), n, 'nenhuma edição saiu');
  // o WhatsApp falhou: o texto fica como estava
  falso.falhaAoEnviar = new Error('Connection Closed');
  assert.equal((await A('POST', rota, { texto: 'não vai sair' })).status, 502);
  assert.equal((await gravada(mensagem.wa_id)).texto, '*Ana:* O valor é 100'); assert.equal((await historico(mensagem.wa_id)).length, 0);
});

test('editada no WhatsApp: pelo contato e pelo celular; fila, não lidas e envios não mudam', async () => {
  const { fone, conv, mensagem, entrada, rota } = await conversaRespondida();
  const antes = await conversa(fone); const n = falso.enviados.length;
  edicaoChega({ fone, id: entrada.key.id, texto: 'Qual o valor da consulta?' });
  edicaoChega({ fone, id: entrada.key.id, texto: 'Qual o valor da consulta?' }); // entregue de novo
  await ate(async () => (await gravada(entrada.key.id)).editada_em, 'edição do contato'); await respiro();
  assert.equal((await gravada(entrada.key.id)).texto, 'Qual o valor da consulta?');
  assert.deepEqual((await historico(entrada.key.id)).map((h) => [h.texto_anterior, h.editado_por]), [['Qual o valor?', null]]);
  if (conv.lead_id) assert.equal((await um('SELECT mensagem FROM leads WHERE id = $1', [conv.lead_id])).mensagem, 'Qual o valor da consulta?');
  // pelo Rito, depois pelo celular, e de volta ao texto do Rito
  await ok(A, 'POST', rota, { texto: 'O valor é 200' }, 200); await respiro();
  for (const t of ['O valor é 250', '*Ana:* O valor é 200']) {
    edicaoChega({ fone, id: mensagem.wa_id, texto: t, doCelular: true });
    await ate(async () => (await gravada(mensagem.wa_id)).texto === t, `celular: ${t}`);
  }
  assert.equal((await historico(mensagem.wa_id)).length, 3);
  const depois = await conversa(fone);
  for (const k of ['nao_lidas', 'aguardando_equipe_desde', 'ultima_entrada_em', 'ultima_saida_em', 'status']) assert.deepEqual(depois[k], antes[k], k);
  assert.equal(falso.enviados.length, n + 1, 'só a edição pedida saiu');
});

test('editada no WhatsApp: o contato não altera a mensagem da equipe nem a de outra conversa; grupo e desconhecida ficam de fora', async () => {
  const { fone, mensagem, entrada } = await conversaRespondida(); const outro = novoFone();
  edicaoChega({ fone, id: mensagem.wa_id, texto: 'O valor é 1' });
  edicaoChega({ fone: outro, id: entrada.key.id, texto: 'falsa' });
  edicaoChega({ jid: '123@g.us', id: entrada.key.id, texto: 'falsa' });
  edicaoChega({ fone, id: 'NAOEXISTE', texto: 'falsa' });
  edicaoChega({ fone, id: entrada.key.id, message: { reactionMessage: { text: '👍' } } });
  falso.sock.ev.emit('messages.update', [{ key: { remoteJid: `${fone}@s.whatsapp.net`, fromMe: true, id: mensagem.wa_id }, update: { status: 4 } }, {}, null]);
  await respiro();
  assert.equal((await gravada(mensagem.wa_id)).texto, '*Ana:* O valor é 100'); assert.equal((await gravada(entrada.key.id)).texto, 'Qual o valor?');
  assert.equal((await historico(mensagem.wa_id)).length + (await historico(entrada.key.id)).length, 0);
});

test('edição que chega colada na mensagem (ao vivo ou recuperada) não se perde', async () => {
  for (const tipo of ['notify', 'append']) {
    const fone = novoFone(); const m = msg({ fone, texto: 'errado' });
    chegar(m, tipo); edicaoChega({ fone, id: m.key.id, texto: 'certo' });
    await ate(async () => (await gravada(m.key.id)).texto === 'certo', `edição (${tipo})`);
  }
});

// Como o celular manda de verdade: a edição vem cifrada com a chave da mensagem original (messageSecret), num envelope que
// chega em 'messages.upsert'. Sem a chave, o Baileys descarta a edição sem avisar.
const EU = '777000@lid';
const comChave = (m, chave = crypto.randomBytes(32)) => { m.message = { ...m.message, messageContextInfo: { messageSecret: chave } }; return { m, chave }; };
function edicaoCifrada({ jid, id, chave, texto, doCelular = false, autor = doCelular ? EU : jid, em = new Date(), message }) {
  const iv = crypto.randomBytes(12);
  const claro = proto.Message.encode({ protocolMessage: { type: 14, key: { remoteJid: jid, fromMe: doCelular, id }, editedMessage: message || { conversation: texto }, timestampMs: em.getTime() } }).finish();
  const encPayload = messageSecretCrypto.encryptAddon(claro, chave, iv, id, { originalSender: autor, addonSender: autor }, 'Message Edit');
  return msg({ jid, doCelular, em, message: { secretEncryptedMessage: { targetMessageKey: { remoteJid: jid, fromMe: doCelular, id }, encPayload, encIv: iv, secretEncType: 2 } } });
}

for (const lid of [false, true]) {
  test(`edição cifrada, como o celular manda: do celular, do contato e a de uma mensagem do Rito${lid ? ' (endereço @lid)' : ''}`, async () => {
    const fone = novoFone(); const jid = lid ? `${fone.slice(4)}000@lid` : `${fone}@s.whatsapp.net`;
    if (lid) falso.telefoneDoLid[jid] = `${fone}@s.whatsapp.net`;
    const texto = async (id) => (await gravada(id)).texto;
    // contato
    const c = comChave(msg({ jid, texto: 'dia 10' })); chegar(c.m); await gravada(c.m.key.id); await respiro();
    const total = (await mensagens(fone)).length;
    chegar(edicaoCifrada({ jid, id: c.m.key.id, chave: c.chave, texto: 'dia 20' }));
    await ate(async () => await texto(c.m.key.id) === 'dia 20', 'edição do contato');
    // equipe no celular, duas vezes
    const e = comChave(msg({ jid, texto: 'sala 1', doCelular: true })); chegar(e.m); await gravada(e.m.key.id);
    for (const t of ['sala 2', 'sala 3']) chegar(edicaoCifrada({ jid, id: e.m.key.id, chave: e.chave, texto: t, doCelular: true }));
    await ate(async () => await texto(e.m.key.id) === 'sala 3', 'edição do celular');
    assert.deepEqual((await historico(e.m.key.id)).map((h) => h.texto_anterior), ['sala 1', 'sala 2']);
    // enviada pelo Rito e editada no celular
    const conv = await conversa(fone);
    const { mensagem } = await ok(A, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'às 9h' });
    chegar(edicaoCifrada({ jid, id: mensagem.wa_id, chave: falso.enviados.at(-1).chave, texto: '*Ana:* às 10h', doCelular: true }));
    await ate(async () => await texto(mensagem.wa_id) === '*Ana:* às 10h', 'edição da mensagem do Rito');
    assert.equal((await mensagens(fone)).length, total + 2, 'nenhuma edição virou mensagem');
    assert.doesNotMatch(JSON.stringify((await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}`)).mensagens), /chave|segredo/i, 'a chave não vai para a tela');
  });
}

test('edição cifrada: junto da mensagem na recuperação, e mensagem com arquivo', async () => {
  const fone = novoFone(); const jid = `${fone}@s.whatsapp.net`; const em = ha(HORA);
  const a = comChave(msg({ jid, texto: 'errado', em }));
  const f = comChave(msg({ jid, em: ha(HORA - MIN), message: { imageMessage: { caption: 'legenda errada' } } })); falso.arquivos.set(f.m.key.id, JPG(9));
  chegar([a.m, edicaoCifrada({ jid, id: a.m.key.id, chave: a.chave, texto: 'certo', em: ha(HORA - 2 * MIN) }), f.m,
    edicaoCifrada({ jid, id: f.m.key.id, chave: f.chave, em: ha(HORA - 3 * MIN), message: { imageMessage: { caption: 'legenda certa' } } })], 'append');
  await ate(async () => (await gravada(a.m.key.id)).texto === 'certo', 'texto'); await ate(async () => (await gravada(f.m.key.id)).texto === 'legenda certa', 'legenda');
  await ate(async () => (await gravada(f.m.key.id)).midia_id, 'a foto continua lá');
});

test('edição cifrada: chave errada, outro autor ou fora do prazo não mudam nada', async () => {
  const fone = novoFone(); const jid = `${fone}@s.whatsapp.net`;
  const { m, chave } = comChave(msg({ jid, texto: 'original' })); chegar(m); await gravada(m.key.id);
  chegar(edicaoCifrada({ jid, id: m.key.id, chave: crypto.randomBytes(32), texto: 'falsa' }));
  chegar(edicaoCifrada({ jid: `${novoFone()}@s.whatsapp.net`, id: m.key.id, chave, texto: 'falsa' }));
  const velha = comChave(msg({ jid, texto: 'velha', em: ha(HORA) })); chegar(velha.m, 'append'); await gravada(velha.m.key.id);
  chegar(edicaoCifrada({ jid, id: velha.m.key.id, chave: velha.chave, texto: 'falsa' }));
  const semChave = msg({ jid, texto: 'sem chave' }); chegar(semChave); await gravada(semChave.key.id);
  chegar(edicaoCifrada({ jid, id: semChave.key.id, chave, texto: 'falsa' }));
  await respiro(); await respiro();
  assert.equal((await mensagens(fone)).filter((x) => x.editada_em || x.texto === 'falsa').length, 0);
});

test('LGPD: apagar os dados do cliente apaga também os textos de antes das edições', async () => {
  const { fone, conv, entrada } = await conversaRespondida();
  edicaoChega({ fone, id: entrada.key.id, texto: 'corrigida' });
  await ate(async () => (await historico(entrada.key.id)).length === 1, 'histórico');
  const { cliente } = await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício da Edição' });
  await sql('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1', [conv.id, cliente.id]);
  const r = await A('POST', `/api/clientes/${cliente.id}/anonimizar`, { confirmacao: 'ANONIMIZAR', confirmar: true });
  assert.ok(r.status < 300, JSON.stringify(r.corpo));
  assert.equal((await historico(entrada.key.id)).length, 0);
});

test('banco fora do ar por um instante: a mensagem não se perde', async () => {
  const fone = novoFone(); let falhas = 1;
  wa.definirAoReceber((...a) => { if (falhas-- > 0) return Promise.reject(new Error('banco reiniciando')); return atendimento.receber(...a); });
  const m = msg({ fone, texto: 'chegou na hora errada', em: ha(HORA) });
  chegar(m, 'append'); await gravada(m.key.id);
  assert.equal((await mensagens(fone)).length, 1);
  wa.definirAoReceber(atendimento.receber);
});

test('ao desligar o servidor: fecha a conexão primeiro e termina de gravar o que já tinha chegado', async () => {
  const fones = Array.from({ length: 15 }, novoFone);
  chegar(fones.map((fone, i) => msg({ fone, texto: `fila ${i}`, em: ha(HORA - i * 1000) })), 'append');
  await wa.pausarWhatsapp();
  assert.equal(falso.sock.encerrado, true);
  for (const f of fones) assert.equal((await mensagens(f)).length, 1);
  await respiro();
});
