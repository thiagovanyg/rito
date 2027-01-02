// Saudação automática ao contato novo (sem IA): texto padrão, desligar, texto próprio com variáveis, só o dono altera,
// auditoria e isolamento entre escritórios. Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
  });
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
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});


async function escritorio(nome, email) {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: nome, nome: 'Dora Dona', email, senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  await req('POST', '/api/whatsapp/qr/iniciar', { cookie: dona, corpo: {} });
  await req('POST', '/api/whatsapp/qr/consultar', { cookie: dona, corpo: {} });
  // sempre em horário de atendimento: fora dele a saudação ganha uma frase, e o teste falhava à noite e no fim de semana
  await req('PATCH', '/api/whatsapp/config', { cookie: dona, corpo: { expediente: { dias: [0, 1, 2, 3, 4, 5, 6], ini: '00:00', fim: '23:59' } } });
  const eq = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sara Secretária', email: `sara.${email}`, papel: 'secretaria' } });
  const sara = (await req('POST', '/api/auth/entrar', { corpo: { email: `sara.${email}`, senha: eq.dados.senha_provisoria } })).cookie;
  return { dona, sara, zap: (numero, texto, nome) => req('POST', '/api/whatsapp/simulador/mensagem', { cookie: dona, corpo: { numero, texto, nome } }) };
}
const PADRAO = (e) => `Olá! Recebemos sua mensagem no ${e}. Uma pessoa da equipe vai responder por aqui assim que possível.`;

test('saudação do contato novo: padrão, texto próprio, desligada, permissão, auditoria e isolamento', async () => {
  const A = await escritorio('Escritório Saudação A', 'dora@saudacao-a.test');
  const B = await escritorio('Escritório Saudação B', 'dora@saudacao-b.test');

  // nada configurado: sai o texto de sempre
  let r = await A.zap('21933330001', 'Oi, preciso de um advogado', 'Ana Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.equal(r.dados.resposta.texto, PADRAO('Escritório Saudação A'));
  let cfg = await req('GET', '/api/whatsapp/config', { cookie: A.sara });
  assert.equal(cfg.dados.config.saudacao_lead.ativo, true);
  assert.equal(cfg.dados.config.modelos.saudacao_lead, PADRAO('{escritorio}'));

  // só o dono altera (a secretaria vê, mas leva 403)
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: A.sara, corpo: { saudacao_lead: { ativo: false } } })).status, 403);
  // validação: vazio, grande demais e variável desconhecida
  for (const t of ['', '   ', 'x'.repeat(501), 'Oi {cpf}']) {
    assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: A.dona, corpo: { modelos: { saudacao_lead: t } } })).status, 400, `rejeita: ${t.slice(0, 10)}`);
  }

  // texto próprio com as duas variáveis (as duas formas de chaves valem)
  const novo = { modelos: { saudacao_lead: 'Oi, {nome}! Você falou com o {{escritorio}}. Já já respondemos.' } };
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: A.dona, corpo: novo })).status, 200);
  r = await A.zap('21933330002', 'Bom dia', 'Beto Souza');
  assert.equal(r.dados.resposta.texto, 'Oi, Beto! Você falou com o Escritório Saudação A. Já já respondemos.');
  // o outro escritório não muda
  r = await B.zap('21933330003', 'Bom dia', 'Carla Exemplo');
  assert.equal(r.dados.resposta.texto, PADRAO('Escritório Saudação B'));

  // desligada: nada sai sozinho, mas a conversa continua esperando a equipe
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: A.dona, corpo: { saudacao_lead: { ativo: false } } })).status, 200);
  r = await A.zap('21933330004', 'Boa tarde', 'Duda Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.equal(r.dados.resposta, undefined);
  const inbox = (await req('GET', '/api/whatsapp/inbox', { cookie: A.dona })).dados;
  const duda = inbox.conversas.find((c) => c.nome === 'Duda Exemplo');
  assert.ok(duda.aguardando_equipe_desde, 'segue na fila da equipe');
  r = await B.zap('21933330005', 'Boa tarde', 'Edu Exemplo');
  assert.ok(r.dados.resposta.texto.startsWith('Olá! Recebemos'), 'o outro escritório continua ligado');

  // restaurar o padrão (null) e religar
  await req('PATCH', '/api/whatsapp/config', { cookie: A.dona, corpo: { saudacao_lead: { ativo: true }, modelos: { saudacao_lead: null } } });
  r = await A.zap('21933330006', 'Oi', 'Fábio Exemplo');
  assert.equal(r.dados.resposta.texto, PADRAO('Escritório Saudação A'));

  // auditoria: quem alterou
  const aud = (await req('GET', '/api/auditoria?acao=whatsapp.config', { cookie: A.dona })).dados;
  const lista = aud.registros || aud.auditoria || aud.itens || [];
  assert.ok(lista.some((a) => a.acao === 'whatsapp.config' && a.usuario_nome === 'Dora Dona'), JSON.stringify(aud).slice(0, 300));
});

// ---- regra de quando a saudação sai: primeiro contato; de novo só após 30 dias parada; nunca se a equipe escreveu antes ----
async function comoDonoSql(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}
const envelhecer = (jid, dias) => comoDonoSql(`UPDATE wa_mensagens SET criado_em = criado_em - ($2 || ' days')::interval
  WHERE conversa_id = (SELECT id FROM wa_conversas WHERE jid = $1)`, [jid, String(dias)]);
const jidDe = (n) => `55${n}@s.whatsapp.net`;

test('saudação: não repete em 24 h nem com a equipe conversando; volta depois de 30 dias parada; não sai se a equipe escreveu primeiro; duas juntas = uma', async () => {
  const A = await escritorio('Escritório Regra Saudação', 'dora@saudacao-regra.test');
  const aguardando = async (nome) => (await req('GET', '/api/whatsapp/inbox', { cookie: A.dona })).dados.conversas.find((c) => c.nome === nome);

  // primeiro contato: sai. A equipe responde (sai da fila). Dois dias depois o contato volta: sem saudação, mas volta à fila da equipe
  let r = await A.zap('21933340001', 'Oi, preciso de ajuda', 'Gabi Exemplo');
  assert.match(r.dados.resposta.texto, /Recebemos sua mensagem/);
  const conv = await aguardando('Gabi Exemplo');
  assert.equal((await req('POST', `/api/whatsapp/conversas/${conv.id}/responder`, { cookie: A.dona, corpo: { texto: 'Bom dia, Gabi!' } })).status, 201);
  assert.equal((await aguardando('Gabi Exemplo')).aguardando_equipe_desde, null);
  await envelhecer(jidDe('21933340001'), 2);
  r = await A.zap('21933340001', 'Mandei o documento', 'Gabi Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.equal(r.dados.resposta, undefined, 'a equipe já conversa: nada de nova saudação');
  assert.ok((await aguardando('Gabi Exemplo')).aguardando_equipe_desde, 'volta a esperar a equipe');

  // conversa parada há mais de 30 dias: a saudação sai de novo
  await envelhecer(jidDe('21933340001'), 40);
  r = await A.zap('21933340001', 'Voltei, tudo bem?', 'Gabi Exemplo');
  assert.match(r.dados.resposta.texto, /Recebemos sua mensagem/);

  // a equipe escreveu primeiro (conversa criada por ela): quando o contato responde, não sai saudação, mesmo depois de 40 dias
  const [{ id: contaId }] = await comoDonoSql("SELECT id FROM contas WHERE nome = 'Escritório Regra Saudação'");
  const [{ id: convId }] = await comoDonoSql("INSERT INTO wa_conversas (conta_id, jid, numero, nome, numero_id) SELECT $1, $2, '5521933340002', 'Hugo Exemplo', id FROM wa_numeros WHERE conta_id = $1 AND principal RETURNING id", [contaId, jidDe('21933340002')]);
  await comoDonoSql("INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, texto) VALUES ($1, $2, 'saida', 'equipe', 'Olá, Hugo, aqui é do escritório.')", [contaId, convId]);
  await envelhecer(jidDe('21933340002'), 40);
  r = await A.zap('21933340002', 'Oi, pode falar', 'Hugo Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.equal(r.dados.resposta, undefined);
  assert.ok((await aguardando('Hugo Exemplo')).aguardando_equipe_desde);

  // duas primeiras mensagens ao mesmo tempo: uma saudação só
  const [x, y] = await Promise.all([A.zap('21933340003', 'Oi', 'Iara Exemplo'), A.zap('21933340003', 'Oi, tem alguém?', 'Iara Exemplo')]);
  assert.equal([x, y].filter((q) => q.dados.resposta).length, 1, JSON.stringify([x.dados, y.dados]));
});
