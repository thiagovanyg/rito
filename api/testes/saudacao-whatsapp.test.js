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
