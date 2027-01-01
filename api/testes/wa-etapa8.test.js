// WhatsApp, etapa 8: "Criar cartão" com responsável, transcrição dos áudios do número pessoal ao criar o cartão e destino dos
// contatos novos por número. Sem internet: números no simulador, "OpenAI" falsa e dados inventados.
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
let pglite, socket, servidor, base, db, falso, raiz, atendimento, transcricao, crm, automacoes;
const pedidos = []; // o que a "OpenAI" falsa recebeu
let openaiFora = false;
const ogg = (n) => Buffer.concat([Buffer.from('OggS'), Buffer.alloc(100, n % 250)]);

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo, redirect: 'manual',
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const bruto = await res.text();
    let json = null; try { json = JSON.parse(bruto); } catch { /* arquivo */ }
    return { status: res.status, corpo: json, bruto };
  };
}
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(status ? r.status === status : r.status >= 200 && r.status < 300, `${metodo} ${caminho}: ${r.status} ${r.bruto}`);
  return r.corpo;
}
// ANA é a dona. RUI, advogado, tem o número pessoal. LIA tem cargo que cria cartão mas não edita; GIL cadastra números.
const ANA = sessao(); const RUI = sessao(); const BIA = sessao();
const OUTROS = { advogado: sessao(), estagiario: sessao(), secretaria: sessao(), lia: sessao(), gil: sessao() };
const ids = {}; const ctx = {};
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v)); // rotina do servidor
const um = async (t, v) => (await sql(t, v))[0];

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-etapa8-'));
  falso = http.createServer((req, res) => { req.resume(); req.on('end', () => {
    pedidos.push(req.url);
    res.writeHead(openaiFora ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(openaiFora ? { error: { message: 'fora' } } : { text: 'falado no audio reservado' }));
  }); });
  await new Promise((r) => falso.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1',
    MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', TRANSCRICAO_ESPERA_MS: '0',
    WA_MIDIA_PASTA: path.join(raiz, 'midia'), DOCS_PASTA: path.join(raiz, 'docs'), RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
    OPENAI_TRANSCRICAO_URL_TESTE: `http://127.0.0.1:${falso.address().port}/v1/audio/transcriptions`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  atendimento = await import('../src/atendimento.js');
  transcricao = await import('../src/wa-transcricao.js');
  crm = await import('../src/crm.js');
  automacoes = await import('../src/automacoes.js');
});
after(async () => {
  for (const s of [servidor, falso]) { s?.closeAllConnections(); await new Promise((r) => (s ? s.close(r) : r())); }
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_MIDIA_PASTA', 'DOCS_PASTA', 'OPENAI_TRANSCRICAO_URL_TESTE', 'TRANSCRICAO_ESPERA_MS', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

// o banco do teste é uma sessão só, já no papel da aplicação: para mexer na estrutura, volta a ser o dono e depois desfaz
const comoDonoDasTabelas = async (fn) => { await pglite.exec('RESET ROLE'); try { return await fn(); } finally { await pglite.exec('SET ROLE rito_app'); } };
let seq = 0;
const chegar = (numeroId, fone, { nome = `Contato ${fone.slice(-4)}`, texto = 'bom dia', ...m } = {}) =>
  atendimento.receber(ctx.conta, { jid: `${fone}@s.whatsapp.net`, numero: fone, nome, texto, waId: `E8-${++seq}`, ...m }, { numeroId });
const chegarAudio = (numeroId, fone, extra = {}) =>
  chegar(numeroId, fone, { texto: '(mensagem sem texto: áudio, foto, vídeo ou arquivo)', anexo: { buf: ogg(++seq), nome: 'audio.ogg', tipo: 'audio', voz: true }, ...extra });
const conversa = (numeroId, fone) => um('SELECT * FROM wa_conversas WHERE numero_id = $1 AND numero = $2', [numeroId, fone]);
// cartões do contato (pelas conversas dele em qualquer número), como [quadro, fase]
const cartoes = async (fone) => (await sql(`SELECT f.nome AS q, fa.nome AS f FROM cards c JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
  WHERE NOT c.arquivado AND (c.conversa_id IN (SELECT id FROM wa_conversas WHERE numero = $1) OR c.lead_id IN (SELECT lead_id FROM wa_conversas WHERE numero = $1))
  ORDER BY f.nome, c.id`, [fone])).map((x) => `${x.q}/${x.f}`);
const audiosDe = async (convId) => (await sql(`SELECT md.transcricao_situacao AS s FROM wa_midias md WHERE md.conversa_id = $1 AND md.tipo = 'audio' ORDER BY md.id`, [convId])).map((x) => x.s);
const saidas = async (where = 'true', v = []) => (await um(`SELECT count(*)::int AS n FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.direcao = 'saida' AND ${where}`, v)).n;
const destino = (s, numeroId, corpo, rota = 'numeros') => s('PUT', `/api/whatsapp/${rota}/${numeroId}/destino`, corpo);
const numeroNaTela = async (s, id) => (await ok(s, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.id === id);
const meuNaTela = async () => (await ok(RUI, 'GET', '/api/whatsapp/meu-numero')).numeros.find((n) => n.id === ids.pessoal);

test('preparação: equipe, quadros, CRM geral, quatro números e transcrição pronta', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@e8.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@e8.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ids.dona = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  ids.bia = (await ok(BIA, 'GET', '/api/eu')).usuario.id;
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const cargo = async (nome, fluxos, especiais) => (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome, papel_base: 'advogado', permissoes: { ...modelo.permissoes, alcance: 'escritorio', especiais,
    modulos: { ...modelo.permissoes.modulos, whatsapp: ['ver', 'criar', 'editar'], fluxos, configuracoes: ['ver', 'criar', 'editar'] } } })).cargo.id;
  const cargos = { rui: await cargo('Advogado com número', ['ver', 'criar', 'editar'], ['conectar_whatsapp']), lia: await cargo('Cria sem editar', ['ver', 'criar'], []), gil: await cargo('Cuida dos números', ['ver', 'criar', 'editar'], ['conectar_whatsapp']) };
  for (const [quem, s] of Object.entries({ rui: RUI, ...OUTROS })) {
    const m = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@e8.test`, papel: ['estagiario', 'secretaria'].includes(quem) ? quem : 'advogado' });
    ids[quem] = m.usuario.id;
    if (cargos[quem]) await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: m.usuario.id, cargo_id: cargos[quem] });
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@e8.test`, senha: m.senha_provisoria });
  }
  const quadro = async (nome, ...fases) => {
    const { fluxo } = await ok(ANA, 'POST', '/api/fluxos', { nome });
    const feitas = [];
    for (const f of fases) feitas.push((await ok(ANA, 'POST', `/api/fluxos/${fluxo.id}/fases`, { nome: f })).fase.id);
    return { id: fluxo.id, fases: feitas };
  };
  ctx.comercial = await quadro('Comercial', 'Novo lead', 'Triagem');
  ctx.trabalhista = await quadro('Trabalhista', 'Entrada', 'Análise');
  ctx.apagavel = await quadro('Apagável', 'Início');
  await ok(ANA, 'PUT', '/api/crm/config', { ativo: true, fluxo_id: ctx.comercial.id });
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { token: 'sk-TESTE-etapa8-0001' });
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { aceite_nuvem: true });
  assert.equal((await ok(ANA, 'PUT', '/api/whatsapp/transcricao', { ligada: true })).transcricao.pronta, true);

  ids.org = (await ok(ANA, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.principal)?.id;
  ids.extra = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Extra', provedor: 'simulador', telefone: '5592900000001' })).numero.id;
  ids.qr = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Extra por QR', provedor: 'simulador', telefone: '5592900000002' })).numero.id;
  // número extra por QR Code, sem celular de verdade: a trava de envio olha o provedor
  await sql(`UPDATE wa_numeros SET envia_automacao = false, provedor = 'baileys' WHERE id = $1`, [ids.qr]);
  ids.pessoal = (await ok(RUI, 'POST', '/api/whatsapp/numeros', { nome: 'Celular do Rui', provedor: 'simulador', funcao: 'pessoal', telefone: '5592900000003' })).numero.id;
  if (!ids.org) { await chegar(undefined, '5592900000099'); ids.org = (await um('SELECT id FROM wa_numeros WHERE principal')).id; }
  for (const id of [ids.org, ids.extra]) await ok(ANA, 'POST', `/api/whatsapp/numeros/${id}/conectar`, {}).catch(() => {});
});

test('nada configurado: todo número usa o geral, como antes', async () => {
  const n = await numeroNaTela(ANA, ids.extra);
  assert.deepEqual([n.destino.fluxo_id, n.destino.fase_id, n.destino.auto, n.destino.cria, n.destino.onde, n.destino.proprio, n.destino.aviso], [null, null, null, true, 'Comercial › Novo lead', false, null]);
  assert.deepEqual((await ok(ANA, 'GET', '/api/crm/config')).numeros, []);
  await chegar(ids.extra, '5592911110001');
  assert.deepEqual(await cartoes('5592911110001'), ['Comercial/Novo lead']);
});

test('quem muda o destino: nos números do escritório, só o dono; no pessoal, só a própria pessoa', async () => {
  const corpo = { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[1] };
  for (const [quem, s] of Object.entries(OUTROS)) assert.equal((await destino(s, ids.extra, corpo)).status, 403, quem);
  assert.equal((await destino(OUTROS.gil, ids.org, { auto: false })).status, 403, 'cadastrar números não basta');
  assert.equal((await destino(BIA, ids.extra, corpo)).status, 404, 'outro escritório');
  assert.equal((await destino(ANA, ids.pessoal, corpo)).status, 404, 'o pessoal de outra pessoa não existe para o dono');
  assert.equal((await destino(RUI, ids.pessoal, corpo)).status, 403, 'rota dos números do escritório é do dono');
  for (const [quem, s] of [['dona', ANA], ['outro escritório', BIA], ['colega', OUTROS.advogado]]) assert.equal((await destino(s, ids.pessoal, corpo, 'meu-numero')).status, 404, quem);
  assert.equal((await destino(RUI, ids.pessoal, { ...corpo, auto: true }, 'meu-numero')).status, 409);
  assert.equal((await destino(RUI, ids.extra, corpo, 'meu-numero')).status, 404);
  assert.equal((await um('SELECT count(*)::int AS n FROM wa_numeros WHERE destino_fluxo_id IS NOT NULL OR destino_auto IS NOT NULL')).n, 0);

  // o que não serve é recusado
  assert.equal((await destino(ANA, ids.extra, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.comercial.fases[0] })).status, 400, 'fase de outro quadro');
  assert.equal((await destino(ANA, ids.extra, { auto: 'sim' })).status, 400);
  await sql(`UPDATE fluxo_fases SET exige = 'peca' WHERE id = $1`, [ctx.trabalhista.fases[1]]);
  assert.equal((await destino(ANA, ids.extra, corpo)).status, 400, 'fase travada');
  await sql('UPDATE fluxo_fases SET exige = NULL WHERE id = $1', [ctx.trabalhista.fases[1]]);
  const biaNumero = (await ok(BIA, 'POST', '/api/whatsapp/numeros', { nome: 'Da Beta', provedor: 'simulador' })).numero.id;
  assert.equal((await destino(BIA, biaNumero, { fluxo_id: ctx.comercial.id })).status, 404, 'quadro de outro escritório');
  assert.equal((await destino(BIA, biaNumero, { auto: true })).status, 400, 'sem quadro nenhum');

  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { ...corpo, auto: null });
  await ok(RUI, 'PUT', `/api/whatsapp/meu-numero/${ids.pessoal}/destino`, { fluxo_id: ctx.trabalhista.id });
  assert.equal((await numeroNaTela(ANA, ids.extra)).destino.onde, 'Trabalhista › Análise');
  assert.deepEqual([(await meuNaTela()).destino.onde, (await meuNaTela()).destino.cria], ['Trabalhista › Entrada', false]);
  assert.equal((await numeroNaTela(ANA, ids.pessoal)).destino, undefined, 'o destino do pessoal não vai para outra pessoa');
  assert.deepEqual((await ok(ANA, 'GET', '/api/crm/config')).numeros.map((n) => [n.nome, n.onde]), [['Extra', 'Trabalhista › Análise']]);
  assert.deepEqual((await ok(OUTROS.gil, 'GET', '/api/crm/config')).numeros, []);
  const trilha = await sql(`SELECT usuario_id, entidade_id FROM auditoria WHERE acao = 'whatsapp.numero.destino' ORDER BY id`);
  assert.deepEqual(trilha.map((x) => [x.usuario_id, Number(x.entidade_id)]), [[ids.dona, ids.extra], [ids.rui, ids.pessoal]]);
});

test('dois números, dois destinos; desligado não cria; "sim" cria mesmo com o geral desligado', async () => {
  await chegar(ids.org, '5592922220001');
  await chegar(ids.extra, '5592922220002');
  assert.deepEqual(await cartoes('5592922220001'), ['Comercial/Novo lead']);
  assert.deepEqual(await cartoes('5592922220002'), ['Trabalhista/Análise']);

  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { auto: false });
  await chegar(ids.extra, '5592922220003');
  assert.deepEqual(await cartoes('5592922220003'), []);

  await ok(ANA, 'PUT', '/api/crm/config', { ativo: false });
  await chegar(ids.org, '5592922220004');
  assert.deepEqual(await cartoes('5592922220004'), []);
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { auto: true });
  await chegar(ids.extra, '5592922220005');
  assert.deepEqual(await cartoes('5592922220005'), ['Trabalhista/Análise']);
  await ok(ANA, 'PUT', '/api/crm/config', { ativo: true });
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { auto: null });
});

test('a mesma pessoa em dois números, e mensagens ao mesmo tempo: nunca dois cartões no mesmo quadro', async () => {
  const fone = '5592933330001';
  await Promise.all([chegar(ids.org, fone), chegar(ids.org, fone), chegar(ids.extra, fone), chegar(ids.extra, fone)]);
  assert.deepEqual(await cartoes(fone), ['Comercial/Novo lead', 'Trabalhista/Análise']);
  await chegar(ids.org, fone); await chegar(ids.extra, fone);
  assert.equal((await cartoes(fone)).length, 2);

  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { fluxo_id: ctx.comercial.id });
  const outra = '5592933330002';
  await Promise.all([chegar(ids.org, outra), chegar(ids.extra, outra)]);
  assert.deepEqual(await cartoes(outra), ['Comercial/Novo lead']);
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[1] });
});

test('mudar o destino vale para contato novo: quem já tem cartão daquela conversa não ganha outro', async () => {
  const fone = '5592933330003';
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.org}/destino`, { fluxo_id: null });
  await chegar(ids.org, fone);
  assert.deepEqual(await cartoes(fone), ['Comercial/Novo lead']);
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.org}/destino`, { fluxo_id: ctx.trabalhista.id });
  await chegar(ids.org, fone);
  assert.deepEqual(await cartoes(fone), ['Comercial/Novo lead']);
  await chegar(ids.org, '5592933330004');
  assert.deepEqual(await cartoes('5592933330004'), ['Trabalhista/Entrada']);
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.org}/destino`, { fluxo_id: null });
});

test('quadro ou fase desativados, travados ou apagados: o contato entra no geral e a tela avisa', async () => {
  const conferir = async (fone, onde, motivo) => {
    const r = await chegar(ids.extra, fone);
    assert.ok(r.acao, motivo);
    assert.deepEqual(await cartoes(fone), [onde], motivo);
    const d = (await numeroNaTela(ANA, ids.extra)).destino;
    assert.match(d.aviso, /não existem mais, estão desativados ou travados\. Usando o destino geral\./, motivo);
    assert.equal(d.proprio, false);
  };
  const fase = ctx.trabalhista.fases[1];
  await sql('UPDATE fluxo_fases SET ativo = false WHERE id = $1', [fase]);
  await conferir('5592944440001', 'Comercial/Novo lead', 'fase desativada');
  await sql('UPDATE fluxo_fases SET ativo = true, exige = $2 WHERE id = $1', [fase, 'peca']);
  await conferir('5592944440002', 'Comercial/Novo lead', 'fase travada');
  await sql('UPDATE fluxo_fases SET exige = NULL WHERE id = $1', [fase]);
  await sql('UPDATE fluxos SET ativo = false WHERE id = $1', [ctx.trabalhista.id]);
  await conferir('5592944440003', 'Comercial/Novo lead', 'quadro desativado');
  await sql('UPDATE fluxos SET ativo = true WHERE id = $1', [ctx.trabalhista.id]);
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { fluxo_id: ctx.apagavel.id });
  await ok(ANA, 'DELETE', `/api/fluxos/${ctx.apagavel.id}`);
  await conferir('5592944440004', 'Comercial/Novo lead', 'quadro apagado');

  // a fase do geral sumiu: entra na primeira do quadro geral
  await ok(ANA, 'PUT', '/api/crm/config', { fase_id: ctx.comercial.fases[1] });
  await sql('UPDATE fluxo_fases SET ativo = false WHERE id = $1', [ctx.comercial.fases[1]]);
  await chegar(ids.org, '5592944440005');
  assert.deepEqual(await cartoes('5592944440005'), ['Comercial/Novo lead']);
  await sql('UPDATE fluxo_fases SET ativo = true WHERE id = $1', [ctx.comercial.fases[1]]);
  await ok(ANA, 'PUT', '/api/crm/config', { fase_id: null });
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[1] });
});

test('lead dos anúncios da Meta continua no destino geral', async () => {
  const meta = await import('../src/meta.js');
  await db.comConta(ctx.conta, () => meta.salvarLead(ctx.conta, { id: 'anuncio-1', field_data: [{ name: 'full_name', values: ['Lead do Anúncio'] }, { name: 'phone_number', values: ['5592955550001'] }] }));
  const c = await um(`SELECT c.fluxo_id, c.fase_id FROM cards c JOIN leads l ON l.id = c.lead_id WHERE l.meta_lead_id = 'anuncio-1'`);
  assert.deepEqual([c.fluxo_id, c.fase_id], [ctx.comercial.id, ctx.comercial.fases[0]]);
});

test('cartão automático: nada sai pelo extra por QR, e mensagem recuperada não dispara envio', async () => {
  await sql('UPDATE wa_numeros SET envia_automacao = true WHERE id = $1', [ids.org]);
  const { automacao } = await ok(ANA, 'POST', '/api/automacoes', { fluxo_id: ctx.comercial.id, nome: 'Boas-vindas', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'whatsapp', numero_id: ids.org, texto: 'Recebemos sua mensagem.' }] });
  await ok(ANA, 'PATCH', `/api/automacoes/${automacao.id}`, { ativa: true });
  const rodar = () => automacoes.processar(ctx.conta);

  await chegar(ids.org, '5592966660001'); await rodar();
  assert.equal(await saidas('c.numero = $1 AND m.texto = $2', ['5592966660001', 'Recebemos sua mensagem.']), 1, 'controle: a automação envia quando a mensagem é de agora');
  await chegar(ids.org, '5592966660002', { recuperada: true, quando: new Date(Date.now() - 3600e3) }); await rodar();
  assert.deepEqual(await cartoes('5592966660002'), ['Comercial/Novo lead']);
  assert.equal(await saidas('c.numero = $1', ['5592966660002']), 0, 'recuperada');
  await chegar(ids.qr, '5592966660003'); await rodar();
  assert.deepEqual(await cartoes('5592966660003'), ['Comercial/Novo lead']);
  assert.equal(await saidas('c.numero_id = $1', [ids.qr]), 0, 'extra por QR');
  assert.equal(await saidas('c.numero = $1', ['5592966660003']), 0);
  await ok(ANA, 'PATCH', `/api/automacoes/${automacao.id}`, { ativa: false });
});

test('pessoal: contato novo com texto e áudio não cria lead, cartão nem transcrição, mesmo com o banco errado', async () => {
  const contar = async () => ({ leads: (await um('SELECT count(*)::int AS n FROM leads')).n, cards: (await um('SELECT count(*)::int AS n FROM cards')).n, openai: pedidos.length });
  const antes = await contar();
  await chegar(ids.pessoal, '5592977770001', { nome: 'Zuleica Reservada', texto: 'recado reservado' });
  await chegarAudio(ids.pessoal, '5592977770001', { nome: 'Zuleica Reservada' });
  await chegarAudio(ids.pessoal, '5592977770001', { nome: 'Zuleica Reservada' });
  await chegarAudio(ids.pessoal, '5592977770002', { nome: 'Outra Pessoa' });
  await transcricao.aguardarTranscricoes();
  assert.deepEqual(await contar(), antes);
  ctx.conv = (await conversa(ids.pessoal, '5592977770001')).id;
  ctx.outra = (await conversa(ids.pessoal, '5592977770002')).id;
  assert.deepEqual(await audiosDe(ctx.conv), ['indisponivel', 'indisponivel']);

  // alguém mexeu no banco e marcou "criar sozinho" no pessoal: o motor continua recusando
  await assert.rejects(sql('UPDATE wa_numeros SET destino_auto = true WHERE id = $1', [ids.pessoal]), /wa_numeros_destino_check/);
  await comoDonoDasTabelas(() => pglite.exec('ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_destino_check'));
  await sql('UPDATE wa_numeros SET destino_auto = true WHERE id = $1', [ids.pessoal]);
  const c = await um('SELECT * FROM wa_conversas WHERE id = $1', [ctx.conv]);
  assert.equal(await db.comConta(ctx.conta, () => crm.aoNovoLead({ conversa: c, leadId: null })), null);
  assert.deepEqual(await contar(), antes);
  await sql('UPDATE wa_numeros SET destino_auto = NULL WHERE id = $1', [ids.pessoal]);
});

test('pessoal: ninguém além da pessoa cria cartão, transcreve ou lê; a resposta é a de conversa que não existe', async () => {
  const antes = pedidos.length;
  for (const [quem, s] of [['dona', ANA], ...Object.entries(OUTROS), ['outro escritório', BIA]]) {
    for (const metodo of ['GET', 'POST']) {
      const corpo = metodo === 'POST' ? { fluxo_id: ctx.comercial.id, transcrever_audios: true } : undefined;
      const alheia = await s(metodo, `/api/whatsapp/inbox/${ctx.conv}/card`, corpo);
      const nada = await s(metodo, '/api/whatsapp/inbox/999999/card', corpo);
      assert.deepEqual([alheia.status, alheia.bruto], [nada.status, nada.bruto], `${quem} ${metodo}`);
      assert.ok(alheia.status >= 400, `${quem} ${metodo}`);
      assert.doesNotMatch(alheia.bruto, /Zuleica|977770001|reservado/, quem);
    }
  }
  await transcricao.aguardarTranscricoes();
  assert.equal(pedidos.length, antes);
  assert.deepEqual(await cartoes('5592977770001'), []);
});

test('pessoal: criar o cartão transcreve só aquela conversa, e nada disso vai para o cartão nem para a auditoria', async () => {
  const tela = await ok(RUI, 'GET', `/api/whatsapp/inbox/${ctx.conv}/card`);
  assert.deepEqual([tela.pessoal, tela.sugestao, tela.audios.quantos, tela.audios.por_vez, tela.audios.pronta, tela.pode_responsavel],
    [true, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[0] }, 2, 30, true, true]);
  const antes = pedidos.length;
  const r = await ok(RUI, 'POST', `/api/whatsapp/inbox/${ctx.conv}/card`, { responsavel_id: ids.advogado, transcrever_audios: true }, 201);
  assert.deepEqual(r.audios, { pedidos: 2, fora: 0, motivo: null });
  await transcricao.aguardarTranscricoes();
  assert.equal(pedidos.length, antes + 2);
  assert.deepEqual(await audiosDe(ctx.conv), ['pronta', 'pronta']);
  assert.deepEqual(await audiosDe(ctx.outra), ['indisponivel'], 'a outra conversa não');
  const card = await um('SELECT * FROM cards WHERE id = $1', [r.card_id]);
  assert.deepEqual([card.fluxo_id, card.responsavel_id, card.conversa_id, card.lead_id], [ctx.trabalhista.id, ids.advogado, ctx.conv, null]);

  // quem vê o quadro vê o cartão, não a conversa nem o texto dos áudios
  for (const s of [ANA, OUTROS.advogado]) {
    for (const caminho of [`/api/cards/${r.card_id}`, `/api/cards/${r.card_id}/conversa`]) assert.doesNotMatch((await s('GET', caminho)).bruto, /falado no audio/, caminho);
  }
  const trilha = await sql(`SELECT acao, entidade, entidade_id, antes, depois FROM auditoria WHERE acao IN ('crm.cartao.criar', 'crm.cartao.transcrever') AND usuario_id = $1`, [ids.rui]);
  assert.deepEqual(trilha.map((x) => x.acao).sort(), ['crm.cartao.criar', 'crm.cartao.transcrever']);
  assert.doesNotMatch(JSON.stringify(trilha), /Zuleica|977770001|falado|reservado/);

  // dentro do cartão, a própria pessoa vê o áudio e o texto dele (antes só aparecia o rótulo "mensagem sem texto")
  const noCartao = (await ok(RUI, 'GET', `/api/cards/${r.card_id}/conversa`)).mensagens.filter((m) => m.midia);
  assert.deepEqual(noCartao.map((m) => [m.midia.tipo, m.midia.transcricao.situacao, m.midia.transcricao.texto]),
    [['audio', 'pronta', 'falado no audio reservado'], ['audio', 'pronta', 'falado no audio reservado']]);
  assert.equal((await RUI('GET', `/api/whatsapp/midias/${noCartao[0].midia.id}`)).status, 200);
  for (const s of [ANA, OUTROS.advogado]) assert.equal((await s('GET', `/api/whatsapp/midias/${noCartao[0].midia.id}`)).status, 404);

  // o que chegar depois continua esperando o botão; pedir de novo não duplica o cartão nem transcreve
  await chegarAudio(ids.pessoal, '5592977770001', { nome: 'Zuleica Reservada' });
  const de_novo = await ok(RUI, 'POST', `/api/whatsapp/inbox/${ctx.conv}/card`, { transcrever_audios: true }, 200);
  assert.deepEqual([de_novo.card_id, de_novo.criado, de_novo.audios], [r.card_id, false, null]);
  await transcricao.aguardarTranscricoes();
  assert.deepEqual(await audiosDe(ctx.conv), ['pronta', 'pronta', 'indisponivel']);
});

test('pessoal: sem a caixa marcada nada vai à OpenAI; desligada ou com falha, o cartão nasce do mesmo jeito', async () => {
  const nova = async (fone) => { await chegarAudio(ids.pessoal, fone); return (await conversa(ids.pessoal, fone)).id; };
  const criar = (id, extra) => ok(RUI, 'POST', `/api/whatsapp/inbox/${id}/card`, extra, 201);
  const antes = pedidos.length;
  const semCaixa = await nova('5592977770010');
  assert.equal((await criar(semCaixa, {})).audios, null);
  const falsa = await nova('5592977770011');
  assert.equal((await criar(falsa, { transcrever_audios: 'sim' })).audios, null);

  await ok(ANA, 'PUT', '/api/whatsapp/transcricao', { ligada: false });
  const desligada = await nova('5592977770012');
  assert.equal((await ok(RUI, 'GET', `/api/whatsapp/inbox/${desligada}/card`)).audios.pronta, false);
  const r = await criar(desligada, { transcrever_audios: true });
  assert.deepEqual([r.criado, r.audios.pedidos, r.audios.fora], [true, 0, 1]);
  assert.match(r.audios.motivo, /Transcrição desligada/);
  await transcricao.aguardarTranscricoes();
  assert.equal(pedidos.length, antes);
  assert.deepEqual(await audiosDe(desligada), ['indisponivel']);
  await ok(ANA, 'PUT', '/api/whatsapp/transcricao', { ligada: true });

  openaiFora = true;
  const comFalha = await nova('5592977770013');
  const f = await criar(comFalha, { transcrever_audios: true });
  await transcricao.aguardarTranscricoes();
  openaiFora = false;
  assert.equal((await um('SELECT arquivado FROM cards WHERE id = $1', [f.card_id])).arquivado, false);
  assert.deepEqual(await audiosDe(comFalha), ['falhou']);
});

test('pessoal com muitos áudios: até 30 por vez, e a tela diz quantos ficaram de fora', async () => {
  const fone = '5592977770020';
  for (let i = 0; i < 33; i++) await chegarAudio(ids.pessoal, fone);
  const id = (await conversa(ids.pessoal, fone)).id;
  const antes = pedidos.length;
  const r = await ok(RUI, 'POST', `/api/whatsapp/inbox/${id}/card`, { transcrever_audios: true }, 201);
  assert.deepEqual(r.audios, { pedidos: 30, fora: 3, motivo: null });
  await transcricao.aguardarTranscricoes();
  assert.equal(pedidos.length, antes + 30);
  const s = await audiosDe(id);
  assert.deepEqual([s.slice(0, 3), s.slice(3).every((x) => x === 'pronta')], [['indisponivel', 'indisponivel', 'indisponivel'], true], 'os mais novos primeiro');
});

test('na Organização o pedido de transcrever é ignorado, e a sugestão é o destino do número', async () => {
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${ids.extra}/destino`, { auto: false });
  await chegar(ids.extra, '5592988880001');
  const id = (await conversa(ids.extra, '5592988880001')).id;
  const tela = await ok(ANA, 'GET', `/api/whatsapp/inbox/${id}/card`);
  assert.deepEqual([tela.pessoal, tela.audios, tela.sugestao], [false, null, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[1] }]);
  // quem não é advogado só cria na primeira fase: a sugestão e o padrão respeitam
  assert.deepEqual((await ok(OUTROS.estagiario, 'GET', `/api/whatsapp/inbox/${id}/card`)).sugestao, { fluxo_id: ctx.trabalhista.id, fase_id: ctx.trabalhista.fases[0] });
  assert.equal((await OUTROS.estagiario('POST', `/api/whatsapp/inbox/${id}/card`, { fase_id: ctx.trabalhista.fases[1] })).status, 403);
  const r = await ok(OUTROS.estagiario, 'POST', `/api/whatsapp/inbox/${id}/card`, { transcrever_audios: true }, 201);
  assert.equal(r.audios, null);
  assert.equal((await um('SELECT fase_id FROM cards WHERE id = $1', [r.card_id])).fase_id, ctx.trabalhista.fases[0]);
});

test('no cartão de um número do escritório, o áudio aparece com a transcrição', async () => {
  const fone = '5592988880007';
  await chegarAudio(ids.org, fone);
  await transcricao.aguardarTranscricoes();
  const [card] = (await ok(ANA, 'GET', `/api/whatsapp/inbox/${(await conversa(ids.org, fone)).id}/card`)).cards;
  const [m] = (await ok(ANA, 'GET', `/api/cards/${card.id}/conversa`)).mensagens;
  assert.deepEqual([m.midia?.tipo, m.midia?.transcricao?.situacao, m.midia?.transcricao?.texto], ['audio', 'pronta', 'falado no audio reservado']);
  assert.equal((await BIA('GET', `/api/cards/${card.id}/conversa`)).status, 404, 'outro escritório');
});

test('responsável: quem pode trocar o responsável de um cartão escolhe outra pessoa; os demais ficam com o próprio nome', async () => {
  const nova = async (fone) => { await chegar(ids.extra, fone); return (await conversa(ids.extra, fone)).id; };
  const id = await nova('5592988880002');
  const post = (s, corpo, c = id) => s('POST', `/api/whatsapp/inbox/${c}/card`, corpo);
  assert.equal((await ok(OUTROS.lia, 'GET', `/api/whatsapp/inbox/${id}/card`)).pode_responsavel, false);
  assert.equal((await post(OUTROS.lia, { responsavel_id: ids.advogado })).status, 403);
  assert.equal((await post(ANA, { responsavel_id: ids.bia })).status, 400, 'pessoa de outro escritório');
  await sql('UPDATE usuarios SET ativo = false WHERE id = $1', [ids.advogado]);
  assert.equal((await post(ANA, { responsavel_id: ids.advogado })).status, 400, 'pessoa desativada');
  await sql('UPDATE usuarios SET ativo = true WHERE id = $1', [ids.advogado]);
  assert.deepEqual(await cartoes('5592988880002'), [], 'recusa não deixa cartão');
  const meu = (await post(OUTROS.lia, { responsavel_id: ids.lia })).corpo;
  assert.equal((await um('SELECT responsavel_id FROM cards WHERE id = $1', [meu.card_id])).responsavel_id, ids.lia);
  const dela = (await post(ANA, { responsavel_id: ids.lia }, await nova('5592988880003'))).corpo;
  assert.equal((await um('SELECT responsavel_id FROM cards WHERE id = $1', [dela.card_id])).responsavel_id, ids.lia);
  const semDizer = (await post(ANA, {}, await nova('5592988880004'))).corpo;
  assert.equal((await um('SELECT responsavel_id FROM cards WHERE id = $1', [semDizer.card_id])).responsavel_id, ids.dona);
});

test('quadro restrito: não vira sugestão nem tem o nome mostrado para quem não o vê', async () => {
  await sql('UPDATE fluxos SET config = $2 WHERE id = $1', [ctx.trabalhista.id, JSON.stringify({ cargos: [999999] })]);
  await chegar(ids.extra, '5592988880009');
  const id = (await conversa(ids.extra, '5592988880009')).id;
  assert.deepEqual((await ok(OUTROS.gil, 'GET', `/api/whatsapp/inbox/${id}/card`)).sugestao, { fluxo_id: ctx.comercial.id, fase_id: ctx.comercial.fases[0] });
  assert.equal((await numeroNaTela(OUTROS.gil, ids.extra)).destino.onde, 'um quadro que você não vê');
  assert.equal((await OUTROS.gil('POST', `/api/whatsapp/inbox/${id}/card`, { fluxo_id: ctx.trabalhista.id })).status, 404);
  assert.equal((await numeroNaTela(ANA, ids.extra)).destino.onde, 'Trabalhista › Análise');
  await sql(`UPDATE fluxos SET config = '{}' WHERE id = $1`, [ctx.trabalhista.id]);
});

test('um número que vira pessoal perde o destino que a equipe tinha escolhido', async () => {
  const id = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Novo da dona', provedor: 'simulador' })).numero.id;
  await ok(ANA, 'PUT', `/api/whatsapp/numeros/${id}/destino`, { fluxo_id: ctx.comercial.id, auto: true });
  await ok(ANA, 'PATCH', `/api/whatsapp/numeros/${id}`, { funcao: 'pessoal' });
  assert.deepEqual(await um('SELECT destino_fluxo_id, destino_auto FROM wa_numeros WHERE id = $1', [id]), { destino_fluxo_id: null, destino_auto: null });
});

test('a migração 842 volta atrás e sobe de novo sem mexer em cartões, conversas nem números', async () => {
  await pglite.exec('RESET ROLE'); // último teste: daqui em diante só o dono das tabelas (as migrações rodam com ele)
  const colunas = async () => (await pglite.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'wa_numeros' AND column_name LIKE 'destino%' ORDER BY 1`)).rows.map((x) => x.column_name);
  const conta = async () => (await pglite.query('SELECT (SELECT count(*) FROM cards) AS c, (SELECT count(*) FROM wa_conversas) AS w, (SELECT count(*) FROM wa_numeros) AS n')).rows[0];
  const antes = await conta();
  for (const n of [845, 844, 843]) await pglite.exec(fs.readFileSync(path.join(AQUI, '..', 'scripts', `voltar-${n}.sql`), 'utf8')); // a mais nova primeiro
  const voltar = fs.readFileSync(path.join(AQUI, '..', 'scripts', 'voltar-842.sql'), 'utf8');
  await pglite.exec(voltar);
  assert.deepEqual(await colunas(), []);
  assert.deepEqual(await conta(), antes);
  await assert.rejects(pglite.exec(voltar), /não está aplicada/);
  await pglite.exec('ROLLBACK');
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  assert.deepEqual(await colunas(), ['destino_auto', 'destino_fase_id', 'destino_fluxo_id']);
});
