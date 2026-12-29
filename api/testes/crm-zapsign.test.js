// Testes da E10: funções dos números de WhatsApp (pessoal, campanhas, pós-venda), lead que vira cartão com rodízio,
// conversa dentro do cartão, ritmo de envio, modelo aprovado da Meta e ZapSign (simulado e com servidor falso).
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
let pglite, socket, servidor, base, db, motor, fecharBanco, pastaDocs, falso, urlFalso;
const pedidos = []; // o que o "ZapSign" e a "Meta" falsos receberam
let estadoDoc = 'pending';
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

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
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-crm-'));
  falso = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      pedidos.push({ metodo: req.method, url: req.url, auth: req.headers.authorization, corpo });
      const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/v1/models/create-doc/') return json({ token: 'doc-real-1', status: 'pending', signers: [{ token: 'sg-1', sign_url: 'https://app.zapsign.com.br/verificar/sg-1' }] });
      if (req.url === '/api/v1/docs/doc-real-1/') return json({ token: 'doc-real-1', status: estadoDoc, signed_file: estadoDoc === 'signed' ? `${urlFalso}/arquivo.pdf` : null });
      if (req.url === '/api/v1/templates/') return json({ results: [{ token: 'mod-1', name: 'Contrato de honorários' }] });
      if (req.url === '/arquivo.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end(PDF); }
      if (/\/messages$/.test(req.url)) return json({ messages: [{ id: 'wamid.TESTE' }] });
      res.writeHead(404); return res.end('{}');
    });
  });
  await new Promise((ok) => falso.listen(0, '127.0.0.1', ok));
  urlFalso = `http://127.0.0.1:${falso.address().port}`;
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs, WEBHOOK_PERMITIR_HTTP: '1', WEBHOOK_PERMITIR_LOCAL: '1', AUTOMACAO_WA_INTERVALO_S: '0', LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), WA_PROVEDORES_TESTE: '1', WA_META_URL: urlFalso,
    ZAPSIGN_URL_TESTE: `${urlFalso}/api/v1`, RITO_URL_PUBLICA: 'https://rito.exemplo.test',
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  motor = await import('../src/automacoes.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await new Promise((ok) => falso?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PROVEDORES_TESTE', 'WA_META_URL', 'ZAPSIGN_URL_TESTE', 'RITO_URL_PUBLICA']) delete process.env[k];
  if (pastaDocs) fs.rmSync(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const SEC = sessao();
const ctx = {};

async function ok(sessaoDe, metodo, caminho, corpo, status) {
  const r = await sessaoDe(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const rodar = () => motor.processar(ctx.conta);
const novoCard = async (corpo, fluxo = ctx.fluxo) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, corpo)).card;
const cartao = async (id) => (await ok(A, 'GET', `/api/cards/${id}`)).card;
const numero = async (corpo) => {
  const { numero: n } = await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', ...corpo });
  await sql('UPDATE wa_numeros SET conectado = true WHERE id = $1', [n.id]);
  return n;
};
async function chegar(numeroId, fone, texto = 'Olá, preciso de ajuda', nome = 'Contato') {
  const { receber } = await import('../src/atendimento.js');
  return receber(ctx.conta, { jid: `55${fone}@s.whatsapp.net`, numero: `55${fone}`, nome, texto }, { numeroId });
}

test('preparação: dois escritórios, equipe e quadro do CRM', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    ctx[papel] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.dona = (await ok(A, 'GET', '/api/eu')).usuario.id;
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'CRM Comercial' })).fluxo.id;
  const fase = async (corpo) => (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, corpo)).fase.id;
  ctx.novo = await fase({ nome: 'Novo lead' });
  ctx.assinatura = await fase({ nome: 'Aguardando assinatura' });
  ctx.fechado = await fase({ nome: 'Contrato fechado', conclusao: true });
  const campo = async (rotulo, tipo) => ok(A, 'POST', '/api/fluxo-campos', { rotulo, tipo });
  await campo('Whatsapp', 'telefone'); await campo('Origem', 'texto_curto'); await campo('Status contrato', 'texto_curto');
  await campo('Link zapsign', 'link'); await campo('Documento zapsign', 'texto_curto'); await campo('Contrato pdf', 'link'); await campo('Nome completo', 'texto_curto');
});

test('funções dos números: pessoal nunca é liberado para automação; só o responsável cadastra', async () => {
  const pessoal = await numero({ nome: 'Pessoal', funcao: 'pessoal' });
  assert.equal(pessoal.funcao, 'pessoal');
  assert.equal((await ADV('POST', '/api/whatsapp/numeros', { nome: 'X', funcao: 'posvenda' })).status, 403);
  assert.equal((await A('POST', '/api/whatsapp/numeros', { nome: 'Y', funcao: 'inventada' })).status, 400);
  const r = await A('PUT', `/api/automacoes/numeros/${pessoal.id}`, { envia_automacao: true });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /pessoal/);
  // liberado antes, depois virou pessoal: o envio automático se desliga
  const outro = await numero({ nome: 'Antes geral' });
  await ok(A, 'PUT', `/api/automacoes/numeros/${outro.id}`, { envia_automacao: true });
  await ok(A, 'PATCH', `/api/whatsapp/numeros/${outro.id}`, { funcao: 'pessoal' });
  assert.equal((await sql('SELECT envia_automacao FROM wa_numeros WHERE id = $1', [outro.id]))[0].envia_automacao, false);
  const acao = await A('POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Nao', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'whatsapp', numero_id: pessoal.id, telefone_campo: 'whatsapp', texto: 'Oi' }] });
  assert.equal(acao.status, 400);
  ctx.pessoal = pessoal.id;
});

test('número pessoal: ignora quem não é cliente nem lead, grava quem é, e nunca responde sozinho', async () => {
  const antes = (await sql('SELECT count(*)::int AS n FROM wa_conversas'))[0].n;
  const r = await chegar(ctx.pessoal, '92911110000', 'Oi, tudo bem?');
  assert.equal(r.ignorada, true);
  assert.equal((await sql('SELECT count(*)::int AS n FROM wa_conversas'))[0].n, antes, 'nada gravado');
  assert.equal((await sql('SELECT count(*)::int AS n FROM leads'))[0].n, 0, 'nenhum lead novo');

  await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', telefone: '92922220000' });
  const c = await chegar(ctx.pessoal, '92922220000', 'Bom dia, doutora');
  assert.equal(c.acao, 'pessoal');
  const [conv] = await sql("SELECT id, cliente_id FROM wa_conversas WHERE numero = '5592922220000'");
  assert.ok(conv.cliente_id);
  assert.equal((await sql("SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'", [conv.id]))[0].n, 0, 'nenhuma resposta automática');

  // nem a automação, nem o assistente: o guarda do envio recusa
  const { responder } = await import('../src/atendimento.js');
  const conversa = (await sql('SELECT * FROM wa_conversas WHERE id = $1', [conv.id]))[0];
  await assert.rejects(() => db.comConta(ctx.conta, () => responder(ctx.conta, conversa, 'texto automático', { autor: 'sistema' })), /pessoal/);
  // uma pessoa da equipe pode responder
  const m = await ok(A, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'Bom dia!' });
  assert.ok(m.mensagem.id);

  // lead que já existe (formulário do site, por exemplo): a conversa do número pessoal é gravada
  await sql("INSERT INTO leads (nome, telefone, mensagem, origem) VALUES ('Lead Fictício', '(92) 93333-0000', 'quero consulta', 'site')");
  assert.equal((await chegar(ctx.pessoal, '92933330000', 'Vi o site')).acao, 'pessoal');
  assert.equal((await sql("SELECT count(*)::int AS n FROM leads WHERE nome = 'Lead Fictício' OR telefone LIKE '5592933330000%'"))[0].n, 1, 'não duplica o lead');
});

test('número pessoal: pela tela, só o dono escreve (advogado e assistente leem, mas levam 403)', async () => {
  const ASS = sessao();
  const m = await ok(A, 'POST', '/api/equipe', { nome: 'Pessoa assistente', email: 'ass@alfa.test', papel: 'assistente' });
  await ok(ASS, 'POST', '/api/auth/entrar', { email: 'ass@alfa.test', senha: m.senha_provisoria }, 200);
  const [conv] = await sql("SELECT id FROM wa_conversas WHERE numero = '5592922220000'");
  const card = (await ok(A, 'POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo }, 201)).card_id;
  const antes = (await sql("SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'", [conv.id]))[0].n;
  for (const [quem, sessaoDe] of [['advogado', ADV], ['assistente', ASS]]) {
    const r = await sessaoDe('POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'Posso ajudar?' });
    assert.equal(r.status, 403, `${quem} pela conversa`);
    assert.match(r.corpo.erro, /Só o dono responde pelo número pessoal/);
    assert.equal((await sessaoDe('POST', `/api/cards/${card}/conversa/mensagens`, { texto: 'Posso ajudar?' })).status, 403, `${quem} pelo cartão`);
    assert.equal((await sessaoDe('GET', `/api/cards/${card}/conversa`)).status, 200, `${quem} continua lendo`);
  }
  assert.equal((await sql("SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'", [conv.id]))[0].n, antes, 'nada foi enviado');
  // o dono envia pelas duas portas
  assert.ok((await ok(A, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'Aqui é a doutora.' })).mensagem.id);
  assert.equal((await A('POST', `/api/cards/${card}/conversa/mensagens`, { texto: 'Pelo cartão também.' })).status, 201);
});

test('CRM: só o responsável configura; lead novo vira cartão com rodízio e sem duplicar', async () => {
  const cfg = { ativo: true, fluxo_id: ctx.fluxo, fase_id: ctx.novo, rodizio_ids: [ctx.dona, ctx.advogado], campo_telefone: 'whatsapp', campo_origem: 'origem' };
  assert.equal((await ADV('PUT', '/api/crm/config', cfg)).status, 403);
  assert.equal((await A('PUT', '/api/crm/config', { ...cfg, rodizio_ids: [999999] })).status, 400);
  assert.equal((await A('PUT', '/api/crm/config', { ...cfg, campo_telefone: 'nao_existe' })).status, 400);
  assert.equal((await A('PUT', '/api/crm/config', { ativo: true, fluxo_id: null })).status, 400);
  await ok(A, 'PUT', '/api/crm/config', cfg, 200);
  assert.deepEqual((await ok(A, 'GET', '/api/crm/config')).config.rodizio_ids, [ctx.dona, ctx.advogado]);
  assert.equal((await B('GET', '/api/crm/config')).corpo.config.ativo, false, 'outro escritório não vê');

  ctx.campanhas = await numero({ nome: 'Campanhas', funcao: 'campanhas' });
  await chegar(ctx.campanhas.id, '92944440001', 'Vi o anúncio', 'Lead Um');
  await chegar(ctx.campanhas.id, '92944440002', 'Vi o anúncio', 'Lead Dois');
  await chegar(ctx.campanhas.id, '92944440001', 'Alguém aí?', 'Lead Um');
  const cards = await sql("SELECT id, titulo, responsavel_id, fase_id, valores, conversa_id, lead_id FROM cards WHERE titulo LIKE 'Lead %' ORDER BY id");
  assert.equal(cards.length, 2, 'a segunda mensagem não cria outro cartão');
  assert.deepEqual(cards.map((c) => c.responsavel_id), [ctx.dona, ctx.advogado], 'rodízio');
  assert.equal(cards[0].fase_id, ctx.novo);
  assert.equal(cards[0].valores.whatsapp, '5592944440001');
  assert.equal(cards[0].valores.origem, 'WhatsApp');
  assert.ok(cards[0].conversa_id && cards[0].lead_id);
  ctx.cartaoLead = cards[0].id; ctx.conversaLead = cards[0].conversa_id;

  // desligado: lead novo não vira cartão
  await ok(A, 'PUT', '/api/crm/config', { ativo: false });
  await chegar(ctx.campanhas.id, '92944440003', 'Oi', 'Lead Três');
  assert.equal((await sql("SELECT count(*)::int AS n FROM cards WHERE titulo = 'Lead Três'"))[0].n, 0);
  await ok(A, 'PUT', '/api/crm/config', { ativo: true });
});

test('conversa e cartão: criar cartão pela conversa, ver o cartão, ler e responder dentro do cartão', async () => {
  // conversa que ficou sem cartão (CRM desligado): "Criar cartão"
  const [conv] = await sql("SELECT id FROM wa_conversas WHERE numero = '5592944440003'");
  const sem = await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}/card`);
  assert.deepEqual(sem.cards, []);
  assert.equal((await B('POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo })).status, 404, 'outro escritório');
  const criado = await ok(A, 'POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo });
  assert.equal(criado.criado, true);
  const de_novo = await ok(A, 'POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo }, 200);
  assert.equal(de_novo.card_id, criado.card_id, 'não duplica');
  assert.equal((await cartao(criado.card_id)).responsavel_id, ctx.dona, 'quem criou fica com o cartão');
  assert.equal((await ok(A, 'GET', `/api/whatsapp/inbox/${conv.id}/card`)).cards.length, 1);

  // aba "Conversa" do cartão
  const v = await ok(A, 'GET', `/api/cards/${ctx.cartaoLead}/conversa`);
  assert.equal(v.conversa.id, ctx.conversaLead);
  assert.ok(v.mensagens.some((m) => m.texto === 'Vi o anúncio' && m.direcao === 'entrada'));
  assert.equal((await B('GET', `/api/cards/${ctx.cartaoLead}/conversa`)).status, 404);
  const env = await ok(A, 'POST', `/api/cards/${ctx.cartaoLead}/conversa/mensagens`, { texto: 'Olá, aqui é do escritório.' });
  assert.equal(env.mensagem.direcao, 'saida');
  assert.equal(env.mensagem.autor, 'equipe');
  assert.equal((await A('POST', `/api/cards/${ctx.cartaoLead}/conversa/mensagens`, { texto: '' })).status, 400);
  // cartão sem conversa
  const solto = await novoCard({ titulo: 'Sem WhatsApp' });
  assert.equal((await ok(A, 'GET', `/api/cards/${solto.id}/conversa`)).conversa, null);
  assert.equal((await A('POST', `/api/cards/${solto.id}/conversa/mensagens`, { texto: 'Oi' })).status, 404);
  assert.ok((await sql("SELECT 1 FROM auditoria WHERE acao = 'crm.cartao.criar'")).length);
});

test('ritmo do número de pós-venda: teto por hora e o mesmo texto não vai para muita gente', async () => {
  const pos = await numero({ nome: 'Pós-venda', funcao: 'posvenda', limite_hora: 3, max_textos_iguais: 1 });
  assert.equal(pos.limite_hora_efetivo, 3);
  const padrao = await numero({ nome: 'Pós-venda padrão', funcao: 'posvenda' });
  assert.equal(padrao.limite_hora_efetivo, 20);
  await ok(A, 'PUT', `/api/automacoes/numeros/${pos.id}`, { envia_automacao: true });
  const auto = async (texto) => (await ok(A, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: texto, ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: ctx.assinatura },
    acoes: [{ tipo: 'whatsapp', numero_id: pos.id, telefone_campo: 'whatsapp', texto }] })).automacao;
  const cliente = async (fone, nome) => {
    await chegar(pos.id, fone, 'Bom dia', nome);
    const c = await novoCard({ titulo: nome, valores: { whatsapp: `55${fone}` } });
    await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.assinatura }, 200);
    await rodar();
    return c;
  };
  const a1 = await auto('Seu processo andou, {{card.titulo}}.');
  const c1 = await cliente('92955550001', 'Pessoa Um');
  const c2 = await cliente('92955550002', 'Pessoa Dois');
  const exec = async (cardId) => (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${a1.id}`)).execucoes.find((x) => x.card_id === cardId);
  assert.equal((await exec(c1.id)).situacao, 'ok');
  const segunda = await exec(c2.id);
  assert.equal(segunda.situacao, 'aguardando', 'passou do teto por hora: espera');
  await ok(A, 'PATCH', `/api/automacoes/${a1.id}`, { ativa: false });

  // mesmo texto exato para outra pessoa (sem nome na mensagem)
  await sql('UPDATE wa_numeros SET limite_hora = 100 WHERE id = $1', [pos.id]);
  const a2 = await auto('Lembrete de documentos pendentes.');
  const c3 = await cliente('92955550003', 'Pessoa Três');
  const c4 = await cliente('92955550004', 'Pessoa Quatro');
  const ex2 = async (cardId) => (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${a2.id}`)).execucoes.find((x) => x.card_id === cardId);
  assert.equal((await ex2(c3.id)).situacao, 'ok');
  assert.equal((await ex2(c4.id)).situacao, 'erro');
  assert.match((await ex2(c4.id)).erro, /mesmo texto/);
  await ok(A, 'PATCH', `/api/automacoes/${a2.id}`, { ativa: false });
});

test('API oficial da Meta: fora das 24 h só vai modelo aprovado', async () => {
  const meta = await ok(A, 'POST', '/api/whatsapp/numeros', { nome: 'Meta', provedor: 'meta', funcao: 'campanhas',
    campos: { phoneNumberId: '123456', token: 'EAAtokenfalso', verifyToken: 'verifica', appSecret: 'segredo-do-app' } });
  await ok(A, 'PUT', `/api/automacoes/numeros/${meta.numero.id}`, { envia_automacao: true });
  await chegar(meta.numero.id, '92966660001', 'Quero saber mais', 'Lead Meta');
  const [conv] = await sql("SELECT id FROM wa_conversas WHERE numero = '5592966660001'");
  await sql("UPDATE wa_conversas SET ultima_entrada_em = now() - interval '3 days' WHERE id = $1", [conv.id]);
  const corpo = (extra = {}) => ({ fluxo_id: ctx.fluxo, nome: 'Follow-up', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: ctx.fechado },
    acoes: [{ tipo: 'whatsapp', numero_id: meta.numero.id, telefone_campo: 'whatsapp', texto: 'Olá {{card.titulo}}, podemos retomar?', ...extra }] });
  const invalida = await A('POST', '/api/automacoes', corpo({ modelo_meta: { nome: 'Nome Inválido', idioma: 'pt_BR' } }));
  assert.equal(invalida.status, 400);
  const sem = (await ok(A, 'POST', '/api/automacoes', corpo())).automacao;
  const card = await novoCard({ titulo: 'Lead Meta', valores: { whatsapp: '5592966660001' } });
  await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: ctx.fechado }, 200);
  await rodar();
  const e1 = (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${sem.id}`)).execucoes.find((x) => x.card_id === card.id);
  assert.equal(e1.situacao, 'erro');
  assert.match(e1.erro, /modelos aprovados/);
  await ok(A, 'PATCH', `/api/automacoes/${sem.id}`, { ativa: false });

  const com = (await ok(A, 'POST', '/api/automacoes', { ...corpo({ modelo_meta: { nome: 'retorno_contato', idioma: 'pt_BR', variaveis: ['{{card.titulo}}'] } }), nome: 'Com modelo' })).automacao;
  const card2 = await novoCard({ titulo: 'Lead Meta', valores: { whatsapp: '5592966660001' } });
  await ok(A, 'POST', `/api/cards/${card2.id}/mover`, { fase_id: ctx.fechado }, 200);
  await rodar();
  const e2 = (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${com.id}`)).execucoes.find((x) => x.card_id === card2.id);
  assert.equal(e2.situacao, 'ok', e2.erro);
  const envio = pedidos.filter((p) => /\/messages$/.test(p.url)).map((p) => JSON.parse(p.corpo)).find((c) => c.type === 'template');
  assert.equal(envio.template.name, 'retorno_contato');
  assert.equal(envio.template.language.code, 'pt_BR');
  assert.equal(envio.template.components[0].parameters[0].text, 'Lead Meta');
  await ok(A, 'PATCH', `/api/automacoes/${com.id}`, { ativa: false });
});

test('ZapSign simulado: configurar, gerar contrato, assinar e disparar o gatilho', async () => {
  assert.equal((await ADV('PUT', '/api/zapsign', { modo: 'simulado' })).status, 403);
  assert.equal((await A('PUT', '/api/zapsign', { token: 'curta' })).status, 400);
  const r = await ok(A, 'PUT', '/api/zapsign', { modo: 'simulado', modelo_id: 'modelo-1',
    variaveis: [{ de: '{{NOME COMPLETO}}', valor: '{{card.titulo}}' }],
    campos: { status: 'status_contrato', link: 'link_zapsign', documento: 'documento_zapsign', assinado: 'contrato_pdf', telefone: 'whatsapp' } }, 200);
  assert.equal(r.config.pronto, true);
  assert.match(r.config.webhook, /^https:\/\/rito\.exemplo\.test\/api\/zapsign\/webhook\/zap_/);
  ctx.webhook = r.config.webhook.replace(/^https:\/\/rito\.exemplo\.test/, '');
  assert.equal((await ADV('GET', '/api/zapsign')).corpo.config.webhook, null, 'só o responsável vê o endereço');

  const auto = (await ok(A, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Assinou', ativa: true, gatilho: { tipo: 'documento_assinado' },
    acoes: [{ tipo: 'comentar', texto: 'Contrato de {{card.titulo}} assinado.' }, { tipo: 'mover', fase_id: ctx.fechado }] })).automacao;

  const card = await novoCard({ titulo: 'Maria Contratante', valores: { whatsapp: '5592988887777' } });
  const gerado = await ok(A, 'POST', `/api/cards/${card.id}/contrato`, {});
  assert.equal(gerado.simulado, true);
  assert.equal((await A('POST', `/api/cards/${card.id}/contrato`, {})).status, 409, 'não gera dois links');
  let c = await cartao(card.id);
  assert.equal(c.valores.status_contrato, 'Link enviado');
  assert.match(c.valores.link_zapsign, /^https:\/\/simulado\./);
  assert.match(c.valores.documento_zapsign, /^sim_/);
  const lista = await ok(A, 'GET', `/api/cards/${card.id}/contrato`);
  assert.equal(lista.contratos[0].situacao, 'enviado');
  assert.ok(!JSON.stringify(lista).includes('simulado.exemplo'), 'o link não vai na lista de contratos');
  assert.equal((await B('GET', `/api/cards/${card.id}/contrato`)).status, 404);

  await ok(A, 'POST', `/api/cards/${card.id}/contrato/simular`, { acao: 'assinar' }, 200);
  await rodar();
  c = await cartao(card.id);
  assert.equal(c.valores.status_contrato, 'Contrato assinado');
  assert.match(c.valores.contrato_pdf, /^https:\/\/rito\.exemplo\.test\/api\/documentos\/\d+\/download$/);
  assert.equal(c.fase_id, ctx.fechado, 'a automação do gatilho moveu o cartão');
  const docs = await sql('SELECT id, assinado, mime FROM documentos_arquivos WHERE card_id = $1', [card.id]);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].mime, 'application/pdf');
  const baixado = await fetch(`${base}/api/documentos/${docs[0].id}/download`, { headers: { Cookie: '' } });
  assert.equal(baixado.status, 401, 'o PDF só baixa com login');
  assert.equal((await sql("SELECT situacao FROM contratos_zapsign WHERE card_id = $1", [card.id]))[0].situacao, 'assinado');
  assert.equal((await A('POST', `/api/cards/${card.id}/contrato`, {})).status, 409, 'já assinado');
  await ok(A, 'PATCH', `/api/automacoes/${auto.id}`, { ativa: false });

  // webhook público do modo simulado + recusa
  const card2 = await novoCard({ titulo: 'João Recusou', valores: { whatsapp: '5592977776666' } });
  await ok(A, 'POST', `/api/cards/${card2.id}/contrato`, {});
  const doc2 = (await cartao(card2.id)).valores.documento_zapsign;
  const semToken = await fetch(`${base}/api/zapsign/webhook/zap_${'x'.repeat(43)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(semToken.status, 404);
  const hook = (corpo) => fetch(`${base}${ctx.webhook}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  assert.equal((await hook({ event_type: 'doc_signed', token: 'documento-de-outro' })).status, 200);
  assert.equal((await hook({ event_type: 'doc_refused', token: doc2 })).status, 200);
  assert.equal((await sql('SELECT situacao FROM contratos_zapsign WHERE card_id = $1', [card2.id]))[0].situacao, 'recusado');
  const gerado2 = await ok(A, 'POST', `/api/cards/${card2.id}/contrato`, {});
  assert.equal(gerado2.simulado, true, 'depois de recusado, pode gerar outro');

  // trocar o endereço invalida o antigo
  await ok(A, 'POST', '/api/zapsign/trocar-endereco', {}, 200);
  assert.equal((await hook({ event_type: 'doc_signed', token: doc2 })).status, 404);
  assert.equal((await ADV('POST', '/api/zapsign/trocar-endereco', {})).status, 403);
});

test('ZapSign de verdade (servidor falso): chave cifrada, modelo, variáveis e assinatura só vale se o ZapSign confirma', async () => {
  const salvo = await ok(A, 'PUT', '/api/zapsign', { modo: 'sandbox', token: 'chave-zapsign-de-teste-1234', modelo_id: 'mod-1' }, 200);
  assert.deepEqual(salvo.config.token, { definido: true, fim: '1234' });
  assert.ok(!JSON.stringify(salvo).includes('chave-zapsign-de-teste'), 'a chave não volta');
  const [guardado] = await sql('SELECT token_cifrado FROM zapsign_config');
  assert.ok(!guardado.token_cifrado.includes('chave-zapsign'), 'cifrada no banco');
  ctx.webhook = salvo.config.webhook.replace(/^https:\/\/rito\.exemplo\.test/, '');

  const modelos = await ok(A, 'POST', '/api/zapsign/modelos', {}, 200);
  assert.equal(modelos.modelos[0].token, 'mod-1');

  const card = await novoCard({ titulo: 'Pedro Real', valores: { whatsapp: '5592966665555' } });
  await ok(A, 'POST', `/api/cards/${card.id}/contrato`, {});
  const criar = pedidos.find((p) => p.url === '/api/v1/models/create-doc/');
  assert.equal(criar.auth, 'Bearer chave-zapsign-de-teste-1234');
  const enviado = JSON.parse(criar.corpo);
  assert.equal(enviado.template_id, 'mod-1');
  assert.equal(enviado.signer_name, 'Pedro Real');
  assert.equal(enviado.send_automatic_whatsapp, false);
  assert.equal(enviado.signer_phone_number, '92966665555');
  const c = await cartao(card.id);
  assert.equal(c.valores.link_zapsign, 'https://app.zapsign.com.br/verificar/sg-1');
  assert.equal(c.valores.documento_zapsign, 'doc-real-1');

  const hook = (corpo) => fetch(`${base}${ctx.webhook}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  // aviso falso: o ZapSign diz que ainda está pendente
  estadoDoc = 'pending';
  const falsoAviso = await (await hook({ event_type: 'doc_signed', token: 'doc-real-1' })).json();
  assert.equal(falsoAviso.aguardando, true);
  assert.equal((await cartao(card.id)).valores.status_contrato, 'Link enviado');
  // o ZapSign confirma
  estadoDoc = 'signed';
  assert.equal((await hook({ event_type: 'doc_signed', token: 'doc-real-1' })).status, 200);
  assert.equal((await cartao(card.id)).valores.status_contrato, 'Contrato assinado');
  const [doc] = await sql('SELECT id, sha256, tamanho_bytes FROM documentos_arquivos WHERE card_id = $1', [card.id]);
  assert.equal(doc.tamanho_bytes, PDF.length);
  // repetir o aviso não duplica o PDF
  await hook({ event_type: 'doc_signed', token: 'doc-real-1' });
  assert.equal((await sql('SELECT count(*)::int AS n FROM documentos_arquivos WHERE card_id = $1', [card.id]))[0].n, 1);
  // simular não existe fora do modo simulado
  assert.equal((await A('POST', `/api/cards/${card.id}/contrato/simular`, { acao: 'assinar' })).status, 409);
});

test('ZapSign: cada aviso recebido deixa uma linha no Registro de Integrações, sem segredo e sem lotar', async () => {
  const hook = (corpo) => fetch(`${base}${ctx.webhook}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const avisos = () => sql(`SELECT nivel, mensagem, detalhe FROM integracao_logs WHERE integracao = 'zapsign' AND etapa = 'Aviso do ZapSign' ORDER BY id`);
  const antes = (await avisos()).length;
  const ultimo = async () => { const l = await avisos(); assert.equal(l.length, antes + (ultimo.n = (ultimo.n || 0) + 1), 'uma linha por aviso'); return l.at(-1); };

  // 1) o ZapSign avisa, mas ainda não confirma: continua aguardando
  // (o contrato doc-real-1 vem do teste anterior; o ZapSign falso só conhece esse documento)
  await sql(`UPDATE contratos_zapsign SET situacao = 'enviado' WHERE doc_token = 'doc-real-1'`);
  estadoDoc = 'pending';
  await hook({ event_type: 'doc_signed', token: 'doc-real-1' });
  let l = await ultimo();
  assert.equal(l.detalhe.decisao, 'aguardando');
  assert.equal(l.detalhe.evento, 'doc_signed');
  assert.equal(l.nivel, 'info');

  // 2) evento que não interessa
  await hook({ event_type: 'doc_viewed', token: 'doc-real-1' });
  l = await ultimo();
  assert.equal(l.detalhe.decisao, 'ignorado_evento');
  assert.equal(l.detalhe.evento, 'outro');

  // 3) erro ao confirmar no ZapSign: documento que o servidor falso não conhece
  const [{ card_id }] = await sql('SELECT card_id FROM contratos_zapsign ORDER BY id DESC LIMIT 1');
  await sql(`INSERT INTO contratos_zapsign (card_id, doc_token, situacao, simulado) VALUES ($1, 'doc-sem-resposta-xyz', 'enviado', false)`, [card_id]);
  const r = await hook({ event_type: 'doc_signed', token: 'doc-sem-resposta-xyz' });
  assert.notEqual(r.status, 200);
  const erros = (await avisos()).filter((x) => x.detalhe.decisao === 'erro');
  assert.equal(erros.length, 1);
  assert.equal(erros[0].nivel, 'erro');
  ultimo.n++;

  // 4) assinado: o ZapSign confirma, cartão atualizado
  estadoDoc = 'signed';
  await hook({ event_type: 'doc_signed', token: 'doc-real-1' });
  l = await ultimo();
  assert.equal(l.detalhe.decisao, 'assinado');
  assert.match(l.mensagem, /assinado/);

  // 5) recusado e vencido
  await sql(`UPDATE contratos_zapsign SET situacao = 'enviado' WHERE doc_token = 'doc-real-1'`);
  await hook({ event_type: 'doc_refused', token: 'doc-real-1' });
  assert.equal((await ultimo()).detalhe.decisao, 'recusado');
  await sql(`UPDATE contratos_zapsign SET situacao = 'enviado' WHERE doc_token = 'doc-real-1'`);
  await hook({ event_type: 'doc_expired', token: 'doc-real-1' });
  l = await ultimo();
  assert.equal(l.detalhe.decisao, 'expirado');
  assert.match(l.mensagem, /vencido/);

  // 6) documento que não é nosso: sem revelar nada, e no máximo 5 por hora
  for (let i = 0; i < 8; i++) await hook({ event_type: 'doc_signed', token: `documento-alheio-${i}` });
  const alheios = (await avisos()).filter((x) => x.detalhe.decisao === 'desconhecido');
  assert.equal(alheios.length, 5, 'teto de 5 por hora');

  // nada de segredo no registro
  const tudo = JSON.stringify(await avisos());
  for (const proibido of ['doc-real-1', 'documento-alheio', 'doc-sem-resposta', 'chave-zapsign', 'zap_']) assert.ok(!tudo.includes(proibido), `não pode aparecer ${proibido}`);
  // o escritório B não enxerga nada disto
  const idB = (await db.banco().query("SELECT id FROM contas WHERE nome <> 'Alfa' ORDER BY id LIMIT 1")).rows[0].id;
  const doB = await db.comConta(idB, () => db.linhas(`SELECT id FROM integracao_logs WHERE etapa = 'Aviso do ZapSign'`));
  assert.equal(doB.length, 0);
});

test('ZapSign: ação de automação, escritório B sem configuração e auditoria', async () => {
  await ok(A, 'PUT', '/api/zapsign', { modo: 'simulado' }, 200);
  const auto = (await ok(A, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Gerar contrato', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: ctx.assinatura },
    acoes: [{ tipo: 'zapsign_contrato' }] })).automacao;
  const card = await novoCard({ titulo: 'Ana Automática', valores: { whatsapp: '5592955554444' } });
  await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: ctx.assinatura }, 200);
  await rodar();
  const c = await cartao(card.id);
  assert.equal(c.valores.status_contrato, 'Link enviado');
  assert.ok((await sql("SELECT 1 FROM contratos_zapsign WHERE card_id = $1 AND simulado", [card.id])).length);
  await ok(A, 'PATCH', `/api/automacoes/${auto.id}`, { ativa: false });
  assert.equal((await B('GET', '/api/zapsign')).corpo.config.pronto, false);
  assert.equal((await B('PUT', '/api/zapsign', { modo: 'simulado', modelo_id: 'x' })).status, 200, 'o dono do B configura o dele');
  assert.equal((await A('GET', '/api/zapsign')).corpo.config.modelo_id, 'mod-1', 'sem vazar para o outro escritório');
  const acoes = (await sql("SELECT acao FROM auditoria WHERE acao LIKE 'zapsign.%' OR acao LIKE 'crm.%'")).map((x) => x.acao);
  for (const a of ['zapsign.config', 'zapsign.contrato.gerar', 'zapsign.contrato.simular', 'crm.config', 'crm.cartao.criar']) assert.ok(acoes.includes(a), `auditoria: ${a}`);
});

test('Ativação: contrato assinado leva o cartão, cadastra cliente e caso sem duplicar CPF e pede os documentos certos', async () => {
  // quadro da Ativação e campos que a Ativação lê do cartão
  const ativ = (await ok(A, 'POST', '/api/fluxos', { nome: 'Ativação do cliente' })).fluxo.id;
  const faseDocs = (await ok(A, 'POST', `/api/fluxos/${ativ}/fases`, { nome: 'Documentos pendentes' })).fase.id;
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Cpf', tipo: 'cpf' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Tipo de acao', tipo: 'texto_curto' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Documentos pendentes', tipo: 'texto_longo' });

  // só o responsável configura; campo que não existe é recusado
  assert.equal((await ADV('PUT', '/api/ativacao/config', { listas: {} })).status, 403);
  assert.equal((await A('PUT', '/api/ativacao/config', { campo_cpf: 'nao_existe' })).status, 400);
  const cfg = (await ok(A, 'PUT', '/api/ativacao/config', { campo_cpf: 'cpf', campo_telefone: 'whatsapp', campo_tipo_acao: 'tipo_de_acao', campo_documentos: 'documentos_pendentes',
    listas: { '*': ['RG', 'Comprovante de residência'], Trabalhista: ['CTPS', 'RG'] } }, 200)).config;
  assert.deepEqual(cfg.listas.Trabalhista, ['CTPS', 'RG']);

  // o caminho todo é montado com automações: contrato assinado → enviar para a Ativação → cadastrar → pedir documentos
  await ok(A, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Assinou: ativar', ativa: true, gatilho: { tipo: 'documento_assinado' },
    acoes: [{ tipo: 'enviar', fluxo_id: ativ, fase_id: faseDocs }, { tipo: 'ativar_cliente' }, { tipo: 'pedir_documentos' }] });

  await ok(A, 'PUT', '/api/zapsign', { modo: 'simulado', modelo_id: 'modelo-1', campos: { status: 'status_contrato', link: 'link_zapsign', documento: 'documento_zapsign', assinado: 'contrato_pdf', telefone: 'whatsapp' } }, 200);
  const cpf = '52998224725'; // fictício, dígitos válidos
  const novoCliente = async (titulo, tipo) => {
    const card = await novoCard({ titulo, valores: { whatsapp: '5592911112222', cpf, tipo_de_acao: tipo } });
    await ok(A, 'POST', `/api/cards/${card.id}/contrato`, {});
    await ok(A, 'POST', `/api/cards/${card.id}/contrato/simular`, { acao: 'assinar' }, 200);
    await rodar();
    return card.id;
  };
  const id1 = await novoCliente('Joana Ativada', 'Trabalhista');
  let c = await cartao(id1);
  assert.equal(c.fluxo_id, ativ, 'o cartão saiu do CRM e foi para a Ativação');
  assert.ok(c.cliente_id && c.caso_id, 'cliente e caso ligados ao cartão');
  const [cliente] = await sql('SELECT id, nome, cpf_cnpj, telefone FROM clientes WHERE cpf_cnpj = $1', [cpf]);
  assert.equal(cliente.nome, 'Joana Ativada');
  assert.equal(cliente.telefone, '5592911112222');
  assert.match((await sql('SELECT titulo FROM casos WHERE id = $1', [c.caso_id]))[0].titulo, /Trabalhista/);
  // lista do tipo + lista geral, sem repetir o RG
  const pedidos = await ok(A, 'GET', `/api/cards/${id1}/documentos-pedidos`);
  assert.deepEqual(pedidos.documentos.map((d) => d.nome).sort(), ['CTPS', 'Comprovante de residência', 'RG']);
  assert.match(c.valores.documentos_pendentes, /• CTPS/);

  // mesmo CPF em outro contrato: reaproveita o cliente, não duplica
  const id2 = await novoCliente('Joana Ativada (segundo caso)', 'Cível');
  const c2 = await cartao(id2);
  assert.equal(c2.cliente_id, cliente.id);
  assert.equal((await sql('SELECT count(*)::int AS n FROM clientes WHERE cpf_cnpj = $1', [cpf]))[0].n, 1);
  assert.notEqual(c2.caso_id, c.caso_id, 'cada contrato abre o seu caso');

  // marcar recebido; o campo do cartão passa a listar só o que falta
  const doc = pedidos.documentos.find((d) => d.nome === 'RG');
  const dep = await ok(A, 'PATCH', `/api/cards/${id1}/documentos-pedidos/${doc.id}`, { recebido: true }, 200);
  assert.equal(dep.documentos.find((d) => d.id === doc.id).recebido, true);
  assert.equal((await B('GET', `/api/cards/${id1}/documentos-pedidos`)).status, 404, 'outro escritório não enxerga');
  assert.ok((await sql("SELECT 1 FROM auditoria WHERE acao = 'ativacao.documento'")).length);
});

test('Ativação: empresa entra com o CNPJ e o nome do campo; pessoa física segue com o CPF', async () => {
  const quadro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Ativação PF e PJ' })).fluxo.id;
  const inicio = (await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Fechado' })).fase.id;
  const destino = (await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Ativar' })).fase.id;
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Tipo de cliente', tipo: 'opcoes', opcoes: { lista: ['Pessoa Física', 'Pessoa Jurídica'] } });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Cnpj do lead', tipo: 'cnpj' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Nome do lead', tipo: 'texto_curto' });
  assert.equal((await A('PUT', '/api/ativacao/config', { campo_cnpj: 'nao_existe' })).status, 400);
  const cfg = (await ok(A, 'PUT', '/api/ativacao/config', { campo_nome: 'nome_do_lead', campo_tipo_cliente: 'tipo_de_cliente', campo_cnpj: 'cnpj_do_lead' }, 200)).config;
  assert.equal(cfg.campo_tipo_acao, 'tipo_de_acao', 'o que não foi enviado fica como estava');
  assert.deepEqual((await ok(A, 'GET', '/api/ativacao/config')).config, cfg);
  await ok(A, 'POST', '/api/automacoes', { fluxo_id: quadro, nome: 'Cadastrar', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: destino }, acoes: [{ tipo: 'ativar_cliente' }] });
  const ativar = async (titulo, valores, extra = {}) => {
    const { card } = await ok(A, 'POST', `/api/fluxos/${quadro}/cards`, { titulo, fase_id: inicio, valores, ...extra });
    await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: destino }, 200);
    await rodar();
    const c = await cartao(card.id);
    return c.cliente_id ? (await sql('SELECT id, nome, tipo_pessoa, cpf_cnpj FROM clientes WHERE id = $1', [c.cliente_id]))[0] : null;
  };
  const [cpf, cnpj] = ['11144477735', '11222333000181']; // fictícios, dígitos válidos

  // empresa: vale o CNPJ, mesmo com um CPF que sobrou de uma troca de escolha
  const pj = await ativar('Padaria - cobrança', { tipo_de_cliente: 'Pessoa Jurídica', cnpj_do_lead: cnpj, cpf, nome_do_lead: 'Padaria Fictícia Ltda' });
  assert.deepEqual([pj.nome, pj.tipo_pessoa, pj.cpf_cnpj], ['Padaria Fictícia Ltda', 'PJ', cnpj]);
  assert.equal((await ativar('Padaria - outro caso', { tipo_de_cliente: 'Pessoa Jurídica', cnpj_do_lead: cnpj })).id, pj.id, 'o mesmo CNPJ não duplica');

  // pessoa física: vale o CPF, mesmo com um CNPJ que sobrou; sem o campo do nome, usa o título
  const pf = await ativar('Maria Fictícia', { tipo_de_cliente: 'Pessoa Física', cnpj_do_lead: cnpj, cpf });
  assert.deepEqual([pf.nome, pf.tipo_pessoa, pf.cpf_cnpj], ['Maria Fictícia', 'PF', cpf]);

  // sem CNPJ não cadastra pela metade, e o motivo fica no registro da automação
  assert.equal(await ativar('Empresa sem CNPJ', { tipo_de_cliente: 'Pessoa Jurídica', cpf }), null);
  assert.equal((await sql("SELECT count(*)::int AS n FROM clientes WHERE nome = 'Empresa sem CNPJ'"))[0].n, 0);

  // sem a escolha, o documento preenchido decide
  const semEscolha = await ativar('Loja Fictícia', { cnpj_do_lead: '11444777000161' });
  assert.deepEqual([semEscolha.tipo_pessoa, semEscolha.cpf_cnpj], ['PJ', '11444777000161']);

  // ficha já ligada ao cartão e sem documento: completa o CNPJ e o tipo
  const [ficha] = await sql("INSERT INTO clientes (conta_id, nome, tipo_pessoa) SELECT conta_id, 'Oficina Fictícia', 'PF' FROM clientes WHERE id = $1 RETURNING id", [pj.id]);
  const oficina = await ativar('Oficina', { tipo_de_cliente: 'Pessoa Jurídica', cnpj_do_lead: '45723174000110' }, { cliente_id: ficha.id });
  assert.deepEqual([oficina.id, oficina.nome, oficina.tipo_pessoa, oficina.cpf_cnpj], [ficha.id, 'Oficina Fictícia', 'PJ', '45723174000110']);
});

test('Ativação: o campo "Cliente" do formulário é preenchido junto e não prende o cartão', async () => {
  const quadro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Ativação com campo Cliente' })).fluxo.id;
  const fase = async (nome) => (await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome })).fase.id;
  const [inicio, docs, pronto] = [await fase('Fechado'), await fase('Documentos'), await fase('Pronto')];
  const campo = async (rotulo, tipo) => (await ok(A, 'POST', '/api/fluxo-campos', { rotulo, tipo })).campo;
  const [cliente, caso] = [await campo('Cliente vinculado', 'vinculo_cliente'), await campo('Caso vinculado', 'vinculo_caso')];
  await ok(A, 'PUT', `/api/fluxos/${quadro}/formularios`, { fase_id: docs, itens: [{ campo_id: cliente.id, obrigatorio: true }, { campo_id: caso.id, obrigatorio: true }] });
  await ok(A, 'POST', '/api/automacoes', { fluxo_id: quadro, nome: 'Cadastrar', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: docs }, acoes: [{ tipo: 'ativar_cliente' }] });
  const ativar = async (valores) => {
    const { card } = await ok(A, 'POST', `/api/fluxos/${quadro}/cards`, { titulo: 'Joana Fictícia', fase_id: inicio, valores });
    await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: docs }, 200);
    await rodar();
    return (await sql('SELECT id, cliente_id, caso_id, valores FROM cards WHERE id = $1', [card.id]))[0];
  };

  const novo = await ativar({ tipo_de_cliente: 'Pessoa Física', cpf: '39053344705' });
  assert.ok(novo.cliente_id && novo.caso_id);
  assert.deepEqual([novo.valores[cliente.chave], novo.valores[caso.chave]], [novo.cliente_id, novo.caso_id]);
  await ok(A, 'POST', `/api/cards/${novo.id}/mover`, { fase_id: pronto }, 200); // sai da fase sem escolher o cliente de novo
  const historico = await sql("SELECT para, dados FROM card_eventos WHERE card_id = $1 AND dados->>'chave' = $2", [novo.id, cliente.chave]);
  assert.deepEqual([historico.length, historico[0].para, historico[0].dados.rotulo], [1, 'Joana Fictícia', 'Cliente vinculado']);

  // cliente escolhido por uma pessoa continua valendo, mesmo com outro CPF no cartão
  const [outro] = await sql("INSERT INTO clientes (conta_id, nome, tipo_pessoa) SELECT conta_id, 'Outra Fictícia', 'PF' FROM clientes WHERE id = $1 RETURNING id", [novo.cliente_id]);
  const escolhido = await ativar({ tipo_de_cliente: 'Pessoa Física', [cliente.chave]: outro.id });
  assert.deepEqual([escolhido.cliente_id, escolhido.valores[cliente.chave]], [outro.id, outro.id]);
});

test('Ativação: a qualificação do cartão completa a ficha, sem trocar o que já estava nem misturar pessoas', async () => {
  const quadro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Ativação com qualificação' })).fluxo.id;
  const inicio = (await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Fechado' })).fase.id;
  const destino = (await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Ativar' })).fase.id;
  for (const chave of ['nacionalidade', 'estado_civil', 'profissao', 'rg', 'cep', 'endereco', 'numero_complemento', 'bairro', 'cidade', 'uf']) {
    await ok(A, 'POST', '/api/fluxo-campos', { rotulo: chave, chave, tipo: 'texto_curto' });
  }
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Nascimento', chave: 'data_nascimento', tipo: 'data' });
  await ok(A, 'POST', '/api/automacoes', { fluxo_id: quadro, nome: 'Cadastrar', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: destino }, acoes: [{ tipo: 'ativar_cliente' }] });
  const ativar = async (valores, extra = {}) => {
    const { card } = await ok(A, 'POST', `/api/fluxos/${quadro}/cards`, { titulo: 'Qualificada Fictícia', fase_id: inicio, valores, ...extra });
    await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: destino }, 200);
    await rodar();
    return (await ok(A, 'GET', `/api/clientes/${(await cartao(card.id)).cliente_id}`)).cliente;
  };
  const dados = { nacionalidade: 'brasileira', estado_civil: 'solteira', profissao: 'aposentada', rg: '0000000-0 SSP/AM', data_nascimento: '1955-05-10',
    cep: '69005010', endereco: 'Rua do Exemplo', numero_complemento: '100, casa A', bairro: 'Centro', cidade: 'Manaus', uf: 'AM' };
  const c = await ativar({ tipo_de_cliente: 'Pessoa Física', cpf: '12345678909', ...dados });
  assert.deepEqual([c.nacionalidade, c.estado_civil, c.profissao, c.rg, c.data_nascimento], ['brasileira', 'solteira', 'aposentada', '0000000-0 SSP/AM', '1955-05-10']);
  assert.equal(c.endereco, 'Rua do Exemplo, 100, casa A, Centro, Manaus/AM, CEP 69005-010');

  // segundo caso da mesma pessoa: completa o que falta, não troca o que a equipe já tem na ficha
  await ok(A, 'PATCH', `/api/clientes/${c.id}`, { profissao: null, estado_civil: 'casada' }, 200);
  const de2 = await ativar({ tipo_de_cliente: 'Pessoa Física', cpf: '12345678909', ...dados, profissao: 'costureira', estado_civil: 'viúva' });
  assert.deepEqual([de2.id, de2.profissao, de2.estado_civil], [c.id, 'costureira', 'casada']);

  // cliente escolhido à mão com outro CPF não recebe a qualificação do cartão; empresa só recebe o endereço
  const outro = (await ok(A, 'POST', '/api/clientes', { nome: 'Outra Pessoa Fictícia', cpf_cnpj: '98765432100' })).cliente;
  assert.equal((await ativar({ tipo_de_cliente: 'Pessoa Física', cpf: '12345678909', ...dados }, { cliente_id: outro.id })).rg, null);
  const pj = await ativar({ tipo_de_cliente: 'Pessoa Jurídica', cnpj_do_lead: '19131243000197', ...dados });
  assert.deepEqual([pj.tipo_pessoa, pj.estado_civil, pj.endereco?.startsWith('Rua do Exemplo')], ['PJ', null, true]);

  // LGPD: a anonimização leva a qualificação junto
  await ok(A, 'POST', `/api/clientes/${c.id}/anonimizar`, { confirmar: true }, 200);
  const [anon] = await sql('SELECT nacionalidade, estado_civil, profissao, rg, data_nascimento, endereco FROM clientes WHERE id = $1', [c.id]);
  assert.ok(Object.values(anon).every((x) => x === null));
});
