// Testes da E13: Google Drive e Google Agenda (modo simulado e modo "real" contra um Google falso), fila de documentos
// recebidos, exceção do número pessoal, agenda, registro das integrações, permissões e isolamento entre escritórios.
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
let pglite, socket, servidor, base, db, motor, fecharBanco, pastaDocs, pastaMidia, falso, urlFalso;
const pedidos = []; // o que o "Google" falso recebeu
let modoFalso = 'normal'; // normal | api_desligada | revogado
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const SEGREDO_DO_CLIENTE = 'segredo-do-cliente-fictício-123';
const TOKEN_DE_RENOVACAO = 'refresh-fictício-abc';

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo, opcoes = {}) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo, redirect: 'manual',
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined, ...opcoes,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null), local: res.headers.get('location') };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-goo-docs-'));
  pastaMidia = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-goo-midia-'));
  falso = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (p) => partes.push(p));
    req.on('end', () => {
      const corpo = Buffer.concat(partes);
      pedidos.push({ metodo: req.method, url: req.url, auth: req.headers.authorization, corpo: corpo.toString('utf8') });
      const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/token') {
        const f = new URLSearchParams(corpo.toString());
        if (f.get('grant_type') === 'authorization_code') return json({ access_token: 'acesso-1', refresh_token: TOKEN_DE_RENOVACAO, expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly' });
        if (modoFalso === 'revogado') return json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
        return json({ access_token: `acesso-${pedidos.length}`, expires_in: 3600 });
      }
      if (req.url === '/revoke') return json({});
      if (modoFalso === 'api_desligada' && req.url.startsWith('/drive/')) return json({ error: { code: 403, message: 'Google Drive API has not been used in project 1 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] } }, 403);
      if (req.url.startsWith('/drive/v3/about')) return json({ user: { emailAddress: 'escritorio@exemplo.test' } });
      if (req.method === 'GET' && req.url.startsWith('/drive/v3/files/')) return json({ id: decodeURIComponent(req.url.split('/drive/v3/files/')[1].split('?')[0]), trashed: false, mimeType: 'application/vnd.google-apps.folder' });
      if (req.method === 'GET' && req.url.startsWith('/drive/v3/files?q=')) return json({ files: [] });
      if (req.method === 'POST' && req.url.startsWith('/drive/v3/files?fields')) return json({ id: `pasta-${pedidos.length}`, webViewLink: `https://drive.exemplo.test/folders/${pedidos.length}` });
      if (req.url.startsWith('/upload/drive/v3/files')) return json({ id: 'arq-real-1', webViewLink: 'https://drive.exemplo.test/file/arq-real-1' });
      if (req.url.startsWith('/calendar/v3/users/me/calendarList')) return json({ items: [{ id: 'cal-1', summary: 'Escritório', primary: true }] });
      if (req.method === 'POST' && /\/calendar\/v3\/calendars\/[^/]+\/events$/.test(req.url)) return json({ id: 'ev-real-1' });
      res.writeHead(404); return res.end('{}');
    });
  });
  await new Promise((ok2) => falso.listen(0, '127.0.0.1', ok2));
  urlFalso = `http://127.0.0.1:${falso.address().port}`;
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs, WA_MIDIA_PASTA: pastaMidia, WEBHOOK_PERMITIR_HTTP: '1', WEBHOOK_PERMITIR_LOCAL: '1', AUTOMACAO_WA_INTERVALO_S: '0', LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), GOOGLE_API_TESTE: urlFalso, RITO_URL_PUBLICA: 'https://rito.exemplo.test',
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
  await new Promise((ok2) => servidor.listen(0, '127.0.0.1', ok2));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok2) => servidor?.close(ok2));
  await new Promise((ok2) => falso?.close(ok2));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['GOOGLE_API_TESTE', 'RITO_URL_PUBLICA', 'WA_MIDIA_PASTA']) delete process.env[k];
  for (const p of [pastaDocs, pastaMidia]) if (p) fs.rmSync(p, { recursive: true, force: true });
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const SEC = sessao(); const EST = sessao();
const ctx = {};

async function ok(sessaoDe, metodo, caminho, corpo, status) {
  const r = await sessaoDe(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const sqlB = (texto, vals) => db.comConta(ctx.contaB, () => db.linhas(texto, vals));
const novoCard = async (corpo) => (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, corpo)).card;
async function chegar(numeroId, fone, texto, anexo) {
  const { receber } = await import('../src/atendimento.js');
  return receber(ctx.conta, { jid: `55${fone}@s.whatsapp.net`, numero: `55${fone}`, nome: 'Contato', texto, ...(anexo ? { anexo } : {}) }, { numeroId });
}
const numero = async (corpo) => {
  const { numero: n } = await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', ...corpo });
  await sql('UPDATE wa_numeros SET conectado = true WHERE id = $1', [n.id]);
  return n;
};
const simulado = async () => (await import('../src/google.js'))._simulado(ctx.conta);
const nomesDePastas = async () => [...(await simulado()).pastas.values()].map((p) => p.nome);

test('preparação: dois escritórios, equipe e quadro', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test'], [EST, 'estagiario', 'est@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.contaB = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Beta'")).rows[0].id;
  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'CRM Comercial' })).fluxo.id;
  ctx.fase = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Novo lead' })).fase.id;
});

test('permissões: só o dono mexe no Google e vê a tela Integrações', async () => {
  for (const [quem, s] of [['advogado', ADV], ['secretaria', SEC], ['estagiário', EST]]) {
    for (const [metodo, rota, corpo] of [['GET', '/api/google'], ['PUT', '/api/google/cliente', { client_id: 'x', client_secret: 'y' }], ['PUT', '/api/google/modo', { modo: 'real' }],
      ['PUT', '/api/google/opcoes', { envio_automatico: true }], ['POST', '/api/google/conectar', {}], ['POST', '/api/google/desconectar', {}], ['GET', '/api/google/agendas'],
      ['POST', '/api/google/agenda/enviar-agora', {}], ['GET', '/api/integracao-status'], ['GET', '/api/integracao-logs']]) {
      const r = await s(metodo, rota, corpo);
      assert.equal(r.status, 403, `${quem}: ${metodo} ${rota} deveria ser barrado (veio ${r.status})`);
    }
  }
  assert.equal((await EST('GET', '/api/drive/fila')).status, 403, 'estagiário não mexe na fila do Drive');
  assert.equal((await A('GET', '/api/google')).status, 200);
});

test('Google simulado: conectar, pasta do cliente com a estrutura, sem repetir pasta', async () => {
  const antes = await ok(A, 'GET', '/api/google');
  assert.equal(antes.google.modo, 'simulado');
  assert.equal(antes.google.conectado, false);
  assert.equal((await A('POST', '/api/drive/pastas', { cliente_id: 1 })).status, 409, 'sem conectar, não cria pasta');
  assert.equal((await ok(A, 'POST', '/api/google/conectar', {}, 200)).simulado, true);
  assert.equal((await ok(A, 'GET', '/api/google')).google.conectado, true);

  const cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', telefone: '92922220000' })).cliente;
  ctx.cliente = cliente.id;
  const card = await novoCard({ titulo: 'Caso do Cliente' });
  await db.comConta(ctx.conta, () => db.query('UPDATE cards SET cliente_id = $2 WHERE id = $1', [card.id, cliente.id]));
  ctx.card = card.id;
  const p = (await ok(A, 'POST', '/api/drive/pastas', { card_id: card.id }, 200)).pasta;
  assert.equal(p.nova, true);
  const nomes = await nomesDePastas();
  for (const esperado of ['Clientes', 'Cliente Fictício', 'Documentos', 'Protocolo', 'Peças']) assert.ok(nomes.includes(esperado), `faltou a pasta ${esperado}: ${nomes}`);
  const total = nomes.length;
  assert.equal((await ok(A, 'POST', '/api/drive/pastas', { card_id: card.id }, 200)).pasta.nova, false, 'segunda vez reaproveita');
  assert.equal((await nomesDePastas()).length, total, 'nenhuma pasta repetida');
  assert.equal((await ok(A, 'GET', `/api/drive/pastas?entidade=cliente&id=${cliente.id}`)).pasta.link.startsWith('https://simulado.exemplo.test/'), true);
  assert.equal((await ADV('POST', '/api/drive/pastas', { card_id: card.id })).status, 200, 'advogado pode pedir a pasta de um cartão que vê');
});

test('pasta principal do Drive: guarda o id, aceita mover e renomear sem duplicar, e avisa quando some', async () => {
  const sim = await simulado();
  const raizDe = async () => (await sql('SELECT raiz_id FROM google_config'))[0].raiz_id;
  const raiz = await raizDe();
  assert.ok(raiz, 'o id da pasta principal foi guardado na primeira criação');
  assert.equal(sim.pastas.get(raiz).nome, 'Clientes');
  const quantasPrincipais = () => [...sim.pastas.values()].filter((p) => p.pai === 'raiz').length;
  const antes = quantasPrincipais();
  // a pessoa move a pasta para dentro de outra e muda o nome, direto no Drive
  sim.pastas.set('pasta_destino', { nome: 'ESCRITÓRIO', pai: 'raiz' });
  sim.pastas.get(raiz).pai = 'pasta_destino';
  sim.pastas.get(raiz).nome = 'Clientes do escritório';
  const c2 = (await ok(A, 'POST', '/api/clientes', { nome: 'Segundo Cliente Fictício', tipo_pessoa: 'PF', telefone: '92913130001' })).cliente;
  const p2 = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c2.id }, 200)).pasta;
  assert.equal(await raizDe(), raiz, 'continua usando a mesma pasta principal');
  assert.equal(sim.pastas.get(p2.pasta_id).pai, raiz, 'a pasta do cliente novo nasce dentro da pasta movida');
  assert.equal([...sim.pastas.values()].filter((p) => p.nome === 'Clientes').length, 0, 'não criou outra pasta “Clientes”');
  assert.equal(quantasPrincipais(), antes, 'nada novo na raiz do Meu Drive');
  assert.equal((await ok(A, 'GET', '/api/google')).google.raiz_fixada, true);
  // mudar o nome na tela não cria pasta nova
  await ok(A, 'PUT', '/api/google/opcoes', { raiz_nome: 'Outro nome' }, 200);
  const c3 = (await ok(A, 'POST', '/api/clientes', { nome: 'Terceiro Cliente Fictício', tipo_pessoa: 'PF', telefone: '92913130002' })).cliente;
  const p3 = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c3.id }, 200)).pasta;
  assert.equal(sim.pastas.get(p3.pasta_id).pai, raiz);
  await ok(A, 'PUT', '/api/google/opcoes', { raiz_nome: 'Clientes' }, 200);
  // pastas de clientes já criadas não mudam
  assert.equal((await sql('SELECT pasta_id FROM drive_pastas WHERE entidade = $1 AND entidade_id = $2', ['cliente', ctx.cliente]))[0]?.pasta_id !== undefined, true);
  // isolamento: o outro escritório não enxerga o id
  assert.equal((await sqlB('SELECT raiz_id FROM google_config'))[0]?.raiz_id ?? null, null);
  // a pasta vai para a lixeira: nova pasta, novo id, aviso em português
  sim.pastas.get(raiz).lixeira = true;
  const c4 = (await ok(A, 'POST', '/api/clientes', { nome: 'Quarto Cliente Fictício', tipo_pessoa: 'PF', telefone: '92913130003' })).cliente;
  const p4 = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c4.id }, 200)).pasta;
  const nova = await raizDe();
  assert.notEqual(nova, raiz);
  assert.equal(sim.pastas.get(p4.pasta_id).pai, nova);
  const avisos = (await ok(A, 'GET', '/api/integracao-logs')).logs.filter((l) => l.integracao === 'google_drive' && l.nivel === 'aviso');
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].mensagem, /pasta principal/);
  // apagada de vez: mesma coisa
  sim.pastas.delete(nova);
  const c5 = (await ok(A, 'POST', '/api/clientes', { nome: 'Quinto Cliente Fictício', tipo_pessoa: 'PF', telefone: '92913130004' })).cliente;
  await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c5.id }, 200);
  assert.notEqual(await raizDe(), nova);
});

test('opções: nomes de subpasta validados e só o dono liga o envio automático', async () => {
  assert.equal((await A('PUT', '/api/google/opcoes', { subpastas: ['Boa', '../fora'] })).status, 400);
  assert.equal((await A('PUT', '/api/google/opcoes', { subpastas: [] })).status, 400);
  assert.equal((await A('PUT', '/api/google/opcoes', { agenda_ativa: true })).status, 409, 'agenda antes de escolher');
  assert.equal((await A('PUT', '/api/google/opcoes', { ia_classificar: true })).status, 400, 'IA sem provedor');
  assert.equal((await A('PUT', '/api/google/opcoes', { ia_provedor: 'inventado' })).status, 400);
  const g = (await ok(A, 'GET', '/api/google')).google;
  assert.equal(g.envio_automatico, false, 'o padrão é uma pessoa confirmar');
});

test('fila: documento recebido no WhatsApp espera confirmação em lote e vai para a pasta certa', async () => {
  const n = await numero({ nome: 'Pós-venda', funcao: 'posvenda' });
  ctx.posvenda = n.id;
  const r = await chegar(n.id, '92922220000', 'segue o documento', { buf: PDF, nome: 'RG frente.pdf' });
  assert.ok(!r.erro);
  const fila = (await ok(A, 'GET', '/api/drive/fila')).itens;
  assert.equal(fila.length, 1);
  assert.equal(fila[0].situacao, 'pendente');
  assert.equal(fila[0].tipo_sugerido, 'RG', 'o tipo sugerido vem do nome do arquivo');
  assert.equal(fila[0].sugerido_por, 'nome');
  assert.equal((await simulado()).arquivos.size, 0, 'nada vai ao Drive sem confirmar');

  assert.equal((await SEC('GET', '/api/drive/fila')).status, 200, 'secretaria vê a fila');
  assert.equal((await ADV('POST', '/api/drive/fila/confirmar', { itens: [{ id: fila[0].id, tipo: 'Inventado' }] })).corpo.resultado[0].ok, false, 'tipo inválido não passa');
  const c = (await ok(A, 'POST', '/api/drive/fila/confirmar', { itens: [{ id: fila[0].id, tipo: 'RG', subpasta: 'Documentos' }] }, 200)).resultado;
  assert.equal(c[0].ok, true);
  const arq = [...(await simulado()).arquivos.values()];
  assert.equal(arq.length, 1);
  assert.equal(arq[0].nome, 'RG - RG frente.pdf');
  const pastaDoc = (await simulado()).pastas.get(arq[0].pai);
  assert.equal(pastaDoc.nome, 'Documentos');
  assert.equal((await ok(A, 'GET', '/api/drive/fila')).itens.length, 0);
  assert.equal((await sql("SELECT situacao FROM drive_fila"))[0].situacao, 'enviado');
  assert.ok((await sql("SELECT 1 FROM auditoria WHERE acao = 'drive.enviar'")).length, 'auditoria de quem confirmou');
  // confirmar de novo não envia outra vez
  assert.equal((await ok(A, 'POST', '/api/drive/fila/confirmar', { itens: [{ id: fila[0].id }] }, 200)).resultado[0].ok, false);
  assert.equal((await simulado()).arquivos.size, 1);
});

test('fila: descartar, e o conteúdo do arquivo nunca aparece no registro', async () => {
  await chegar(ctx.posvenda, '92922220000', 'foto', { buf: PDF, nome: 'comprovante de residência.pdf' });
  const [item] = (await ok(A, 'GET', '/api/drive/fila')).itens;
  assert.equal(item.tipo_sugerido, 'Comprovante de residência');
  assert.equal((await EST('POST', `/api/drive/fila/${item.id}/descartar`, {})).status, 403);
  assert.equal((await B('POST', `/api/drive/fila/${item.id}/descartar`, {})).status, 404, 'outro escritório não vê');
  assert.equal((await ok(A, 'POST', `/api/drive/fila/${item.id}/descartar`, {}, 200)).ok, true);
  assert.equal((await ok(A, 'GET', '/api/drive/fila')).itens.length, 0);
  assert.equal((await simulado()).arquivos.size, 1);
});

test('número pessoal: só entra na fila depois que a conversa vira cartão no CRM; envio automático só se o dono ligar', async () => {
  await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Pessoal Fictício', tipo_pessoa: 'PF', telefone: '92977770000' });
  const pessoal = await numero({ nome: 'Pessoal', funcao: 'pessoal' });
  await chegar(pessoal.id, '92977770000', 'bom dia'); // contato conhecido: a conversa é gravada
  const [conv] = await sql("SELECT id FROM wa_conversas WHERE numero_id = $1", [pessoal.id]);
  // 1) sem cartão: o documento do número pessoal NÃO entra na fila
  await chegar(pessoal.id, '92977770000', 'documento', { buf: PDF, nome: 'CNH.pdf' });
  assert.equal((await sql('SELECT count(*)::int AS n FROM drive_fila WHERE numero_pessoal'))[0].n, 0, 'sem cartão, nada entra');
  assert.equal((await sql('SELECT count(*)::int AS n FROM wa_midias WHERE conversa_id = $1 AND criado_por IS NULL', [conv.id]))[0].n, 0, 'e o arquivo nem é guardado no servidor');
  // 2) a pessoa manda a conversa para o CRM: agora os documentos entram (esperando confirmação)
  await ok(A, 'POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo }, 201);
  await chegar(pessoal.id, '92977770000', 'documento', { buf: PDF, nome: 'CNH.pdf' });
  const fila = (await ok(A, 'GET', '/api/drive/fila')).itens;
  assert.equal(fila.length, 1);
  assert.equal(fila[0].numero_pessoal, true);
  assert.equal(fila[0].situacao, 'pendente');
  assert.equal(fila[0].tipo_sugerido, 'CNH');
  // 3) com o envio automático ligado pelo dono, o seguinte vai sozinho
  assert.equal((await ADV('PUT', '/api/google/opcoes', { envio_automatico: true })).status, 403);
  await ok(A, 'PUT', '/api/google/opcoes', { envio_automatico: true }, 200);
  await chegar(pessoal.id, '92977770000', 'outro', { buf: PDF, nome: 'CTPS.pdf' });
  const auto = await sql("SELECT situacao, automatico FROM drive_fila WHERE nome_original = 'CTPS.pdf'");
  assert.deepEqual([auto[0].situacao, auto[0].automatico], ['enviado', true]);
  assert.ok((await sql("SELECT 1 FROM auditoria WHERE acao = 'drive.enviar.automatico'")).length);
  // 4) a exceção é só para guardar: nenhuma mensagem automática saiu pelo número pessoal
  assert.equal((await sql("SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'", [conv.id]))[0].n, 0);
  await ok(A, 'PUT', '/api/google/opcoes', { envio_automatico: false }, 200);
});

test('IA ao classificar: sem o aceite do dono para aquele provedor, nada sai e o nome do arquivo decide', async () => {
  await ok(A, 'PUT', '/api/google/opcoes', { ia_provedor: 'claude', ia_classificar: true }, 200);
  await chegar(ctx.posvenda, '92922220000', 'sem tipo no nome', { buf: PDF, nome: 'scan0001.pdf' });
  const item = (await sql("SELECT tipo_sugerido, sugerido_por FROM drive_fila WHERE nome_original = 'scan0001.pdf'"))[0];
  assert.equal(item.tipo_sugerido, null);
  assert.equal(item.sugerido_por, 'nome');
  const logs = (await ok(A, 'GET', '/api/integracao-logs?integracao=ia')).logs;
  assert.ok(logs.some((l) => l.nivel === 'aviso' && /IA não classificou/.test(l.mensagem)), 'o motivo fica no registro');
  assert.ok(logs.every((l) => !/sk-|Bearer/.test(JSON.stringify(l))));
  await ok(A, 'PUT', '/api/google/opcoes', { ia_classificar: false }, 200);
});

test('automações do Drive e da Agenda: validam e rodam', async () => {
  await ok(A, 'PUT', '/api/google/agenda', { id: 'primaria-simulada' }, 200);
  const auto = (await ok(A, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Pasta e evento', ativa: true, gatilho: { tipo: 'entrou_fase', fase_id: ctx.fase },
    acoes: [{ tipo: 'drive_pasta' }, { tipo: 'google_evento', titulo: 'Reunião com {{card.titulo}}', hora: '14:00', em_dias_uteis: 2 }, { tipo: 'drive_enviar' }] })).automacao;
  assert.ok(auto.id);
  assert.equal((await A('POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'ruim', gatilho: { tipo: 'entrou_fase', fase_id: ctx.fase }, acoes: [{ tipo: 'google_evento', titulo: 'x', hora: '25:00' }] })).status, 400);
  const card = await novoCard({ titulo: 'Maria Automática' });
  const outra = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Outra' })).fase.id;
  await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: outra }, 200);
  await ok(A, 'POST', `/api/cards/${card.id}/mover`, { fase_id: ctx.fase }, 200);
  await motor.processar(ctx.conta);
  const exec = await sql('SELECT situacao, erro, passos FROM automacao_execucoes WHERE card_id = $1', [card.id]);
  assert.equal(exec[0].situacao, 'ok', JSON.stringify(exec[0]));
  assert.ok((await nomesDePastas()).includes('Sem cliente cadastrado'), 'sem cliente, a pasta fica em "Sem cliente cadastrado/<título>"');
  assert.equal([...(await simulado()).eventos.values()].some((e) => /Reunião com Maria Automática/.test(e.summary)), true);
  await ok(A, 'PATCH', `/api/automacoes/${auto.id}`, { ativa: false });
});

test('agenda: manda compromissos e prazos para o Google, reenvia só o que mudou e retira o cancelado', async () => {
  await ok(A, 'PUT', '/api/google/opcoes', { agenda_ativa: true }, 200);
  await sql("INSERT INTO compromissos (tipo, titulo, inicio) VALUES ('audiencia', 'Audiência fictícia', now() + interval '3 days')");
  await sql("INSERT INTO prazos (descricao, vencimento) VALUES ('Contestação fictícia', current_date + 10)");
  const antes = (await simulado()).eventos.size;
  const r1 = (await ok(A, 'POST', '/api/google/agenda/enviar-agora', {}, 200)).resultado;
  assert.equal(r1.criados, 2);
  assert.equal((await simulado()).eventos.size, antes + 2);
  const r2 = (await ok(A, 'POST', '/api/google/agenda/enviar-agora', {}, 200)).resultado;
  assert.deepEqual([r2.criados, r2.atualizados, r2.removidos], [0, 0, 0], 'nada mudou, nada reenviado');
  await sql("UPDATE compromissos SET titulo = 'Audiência remarcada' WHERE titulo = 'Audiência fictícia'");
  const r3 = (await ok(A, 'POST', '/api/google/agenda/enviar-agora', {}, 200)).resultado;
  assert.equal(r3.atualizados, 1);
  assert.ok([...(await simulado()).eventos.values()].some((e) => /Audiência remarcada/.test(e.summary)));
  await sql("UPDATE compromissos SET situacao = 'cancelado' WHERE titulo = 'Audiência remarcada'");
  const r4 = (await ok(A, 'POST', '/api/google/agenda/enviar-agora', {}, 200)).resultado;
  assert.equal(r4.removidos, 1);
  assert.equal((await simulado()).eventos.size, antes + 1);
});

test('isolamento: o outro escritório não vê configuração, fila, pastas nem registros', async () => {
  const gB = (await ok(B, 'GET', '/api/google')).google;
  assert.equal(gB.conectado, false);
  assert.equal(gB.agenda, null);
  assert.equal((await ok(B, 'GET', '/api/drive/fila')).itens.length, 0);
  assert.equal((await ok(B, 'GET', '/api/integracao-logs')).logs.length, 0);
  assert.equal((await B('POST', '/api/drive/pastas', { card_id: ctx.card })).status, 404, 'cartão do outro escritório não existe para B');
  assert.equal((await B('POST', '/api/drive/pastas', { cliente_id: ctx.cliente })).status, 409, 'B não está conectado');
  assert.equal((await sqlB('SELECT count(*)::int AS n FROM drive_pastas'))[0].n, 0);
  assert.equal((await sqlB('SELECT count(*)::int AS n FROM agenda_envios'))[0].n, 0);
  assert.equal((await B('POST', '/api/drive/cartoes/' + ctx.card + '/enviar', {})).status, 404, 'o cartão do outro escritório não existe para B');
});

test('modo real (Google falso): o cliente fica cifrado, o retorno confere o state e o token fica cifrado', async () => {
  // trocar o modo derruba a conexão simulada
  const trocado = (await ok(A, 'PUT', '/api/google/modo', { modo: 'real' }, 200)).google;
  assert.equal(trocado.modo, 'real');
  assert.equal(trocado.conectado, false);
  assert.equal((await A('POST', '/api/google/conectar', {})).status, 409, 'sem o cliente OAuth, avisa o que fazer');
  await ok(A, 'PUT', '/api/google/cliente', { client_id: 'cliente-fictício.apps.test', client_secret: SEGREDO_DO_CLIENTE }, 200);
  const cru = (await sql('SELECT cliente_cifrado, cliente_fim FROM google_config'))[0];
  assert.ok(cru.cliente_cifrado && !cru.cliente_cifrado.includes(SEGREDO_DO_CLIENTE) && !cru.cliente_cifrado.includes('cliente-fictício'), 'cifrado no banco');
  const tela = JSON.stringify(await ok(A, 'GET', '/api/google'));
  assert.ok(!tela.includes(SEGREDO_DO_CLIENTE), 'o segredo nunca volta para a tela');
  assert.ok(tela.includes('https://rito.exemplo.test/api/google/retorno'), 'mostra o endereço de retorno para colar no Google Cloud');

  const { url } = await ok(A, 'POST', '/api/google/conectar', {}, 200);
  const u = new URL(url);
  assert.equal(u.searchParams.get('redirect_uri'), 'https://rito.exemplo.test/api/google/retorno');
  const escopos = u.searchParams.get('scope').split(' ');
  assert.deepEqual(escopos.sort(), ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/drive.file'], 'só os escopos mínimos');
  const estado = u.searchParams.get('state');

  // retorno com state errado ou de outra pessoa: recusado
  assert.match((await A('GET', '/api/google/retorno?code=x&state=errado')).local, /google=erro/);
  assert.equal((await ADV('GET', `/api/google/retorno?code=x&state=${estado}`)).status, 403, 'só o dono volta do Google');
  // retorno certo
  const volta = await A('GET', `/api/google/retorno?code=codigo-fictício&state=${estado}`);
  assert.equal(volta.status, 302);
  assert.match(volta.local, /^\/#integracoes\?google=ok$/);
  // o state vale uma vez só
  assert.match((await A('GET', `/api/google/retorno?code=codigo-fictício&state=${estado}`)).local, /google=erro/);

  const g = (await ok(A, 'GET', '/api/google')).google;
  assert.equal(g.conectado, true);
  assert.equal(g.conta_google, 'escritorio@exemplo.test');
  const t = (await sql('SELECT token_cifrado FROM google_config'))[0].token_cifrado;
  assert.ok(t && !t.includes(TOKEN_DE_RENOVACAO), 'o token de renovação fica cifrado');
  assert.ok(!JSON.stringify(await ok(A, 'GET', '/api/integracao-logs')).includes(TOKEN_DE_RENOVACAO), 'o registro nunca leva o token');
});

test('modo real: cria pasta, envia arquivo e evento no Google falso, sempre com o token certo', async () => {
  const cli = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Real Fictício', tipo_pessoa: 'PF', telefone: '92955550000' })).cliente;
  const antes = pedidos.length;
  await ok(A, 'POST', '/api/drive/pastas', { cliente_id: cli.id }, 200);
  assert.ok(pedidos.slice(antes).some((p) => p.metodo === 'POST' && p.url.startsWith('/drive/v3/files')), 'criou pasta no Drive falso');
  assert.ok(pedidos.slice(antes).filter((p) => p.url.startsWith('/drive/')).every((p) => /^Bearer acesso-/.test(p.auth)), 'todas as chamadas levam o token de acesso');
  // documento do cartão enviado de verdade (multipart) para o Drive falso
  const card = await novoCard({ titulo: 'Cartão real' });
  await db.comConta(ctx.conta, () => db.query('UPDATE cards SET cliente_id = $2 WHERE id = $1', [card.id, cli.id]));
  fs.writeFileSync(path.join(pastaDocs, 'doc-real.pdf'), PDF);
  await sql(`INSERT INTO documentos_arquivos (titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, card_id) VALUES ('Doc', 'procuracao.pdf', 'application/pdf', $1, 'abc', 'doc-real.pdf', $2)`, [PDF.length, card.id]);
  const r = (await ok(A, 'POST', `/api/drive/cartoes/${card.id}/enviar`, {}, 200)).resultado;
  assert.equal(r.enviados, 1, JSON.stringify(r));
  const up = pedidos.find((p) => p.url.startsWith('/upload/drive/v3/files'));
  assert.ok(up && up.corpo.includes('%PDF-1.4'), 'o arquivo vai no corpo e o nome nos metadados');
  assert.ok(up.corpo.includes('"name":"Procuração - procuracao.pdf"'));
  assert.equal((await ok(A, 'POST', `/api/drive/cartoes/${card.id}/enviar`, {}, 200)).resultado.enviados, 0, 'não envia duas vezes');
  const ag = (await ok(A, 'GET', '/api/google/agendas')).agendas;
  assert.equal(ag[0].id, 'cal-1');
  await ok(A, 'PUT', '/api/google/agenda', { id: 'cal-1' }, 200);
});

test('erros do Google viram texto simples com o que fazer, e ficam no registro', async () => {
  modoFalso = 'api_desligada';
  const cli = (await ok(A, 'POST', '/api/clientes', { nome: 'Outro Fictício', tipo_pessoa: 'PF', telefone: '92966660000' })).cliente;
  const r = await A('POST', '/api/drive/pastas', { cliente_id: cli.id });
  assert.equal(r.status, 502);
  assert.match(r.corpo.erro, /ligue a API do Google Drive/);
  const logs = (await ok(A, 'GET', '/api/integracao-logs?integracao=google_drive&nivel=erro')).logs;
  assert.ok(logs.length >= 1);
  assert.match(logs[0].dica, /Biblioteca/);
  assert.equal(logs[0].detalhe.codigo, 'api_desligada');

  // o Google cancelou a autorização: a mensagem diz para conectar de novo
  const g = await import('../src/google.js');
  g._limparAcessos();
  modoFalso = 'revogado';
  const rev = await A('GET', '/api/google/agendas');
  assert.equal(rev.status, 502);
  assert.match(rev.corpo.erro, /Conectar com o Google/);
  assert.equal((await ok(A, 'GET', '/api/integracao-logs?integracao=google_agenda&nivel=erro')).logs[0].detalhe.codigo, 'autorizacao_revogada');
  modoFalso = 'normal';
  g._limparAcessos();
});

test('status das integrações e registros (só o dono) sem nenhum segredo', async () => {
  const st = await ok(A, 'GET', '/api/integracao-status');
  const ids = st.integracoes.map((i) => i.id);
  assert.deepEqual(ids, ['google_drive', 'google_agenda', 'zapsign', 'whatsapp', 'ia']);
  assert.ok(st.automacoes.total >= 1);
  const tudo = JSON.stringify(st) + JSON.stringify(await ok(A, 'GET', '/api/integracao-logs?limite=300'));
  for (const segredo of [SEGREDO_DO_CLIENTE, TOKEN_DE_RENOVACAO, 'acesso-']) assert.ok(!tudo.includes(segredo), `vazou ${segredo}`);
  assert.equal((await A('GET', '/api/integracao-logs?integracao=inventada')).status, 400);
});

test('desconectar apaga o token e as credenciais ficam como estão; só o dono', async () => {
  assert.equal((await ADV('POST', '/api/google/desconectar', {})).status, 403);
  const antes = pedidos.length;
  await ok(A, 'POST', '/api/google/desconectar', {}, 200);
  assert.ok(pedidos.slice(antes).some((p) => p.url === '/revoke'), 'avisou o Google para cancelar o token');
  const c = (await sql('SELECT token_cifrado, conectado_em, agenda_id, envio_automatico FROM google_config'))[0];
  assert.deepEqual([c.token_cifrado, c.conectado_em, c.agenda_id, c.envio_automatico], [null, null, null, false]);
  assert.equal((await A('POST', '/api/drive/pastas', { cliente_id: ctx.cliente })).status, 409, 'depois de desconectar, nada vai ao Drive');
  assert.ok((await sql("SELECT 1 FROM auditoria WHERE acao = 'google.desconectar'")).length);
});

test('ZapSign também aparece no registro: sucesso do contrato e erro de chave com a dica', async () => {
  await ok(A, 'PUT', '/api/zapsign', { modo: 'simulado', modelo_id: 'modelo-simulado' }, 200);
  const card = await novoCard({ titulo: 'Contrato Fictício' });
  await ok(A, 'POST', `/api/cards/${card.id}/contrato`, {}, 201).catch(async () => ok(A, 'POST', `/api/cards/${card.id}/contrato`, {}, 200));
  const bom = (await ok(A, 'GET', '/api/integracao-logs?integracao=zapsign')).logs;
  assert.ok(bom.some((l) => l.nivel === 'info' && /Contrato gerado/.test(l.mensagem)));
  await ok(A, 'PUT', '/api/zapsign', { modo: 'sandbox' }, 200);
  const r = await A('POST', '/api/zapsign/modelos', {});
  assert.equal(r.status, 409);
  const ruim = (await ok(A, 'GET', '/api/integracao-logs?integracao=zapsign&nivel=erro')).logs;
  assert.ok(ruim.length && /Cadastre a chave/.test(ruim[0].dica), 'o registro diz o que fazer');
  assert.ok(!JSON.stringify(ruim).includes('Bearer'));
});

test('troca da chave dos segredos: Google, ZapSign, Jusratio, IA por provedor, números de WhatsApp e chat são regravados e abrem com a chave nova', async () => {
  const { trocarChaveSegredos } = await import('../src/trocar-chave.js');
  const { cifrar, decifrar, CONTEXTO } = await import('../src/segredos.js');
  const c = ctx.conta;
  await ok(A, 'PUT', '/api/google/cliente', { client_id: 'id-de-rotacao', client_secret: 'segredo-de-rotacao' }, 200);
  await sql('UPDATE google_config SET token_cifrado = $1', [cifrar('token-de-rotacao', CONTEXTO.google(c, 'token'))]);
  await sql('INSERT INTO zapsign_config (modo, token_cifrado) VALUES ($1, $2) ON CONFLICT (conta_id) DO UPDATE SET token_cifrado = EXCLUDED.token_cifrado', ['simulado', cifrar('zap-rotacao', CONTEXTO.zapsign(c))]);
  await sql('INSERT INTO jusratio_config (token_cifrado) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET token_cifrado = EXCLUDED.token_cifrado', [cifrar('jusmcp_rotacao-123', CONTEXTO.jusratio(c))]);
  await sql('INSERT INTO ia_provedores (provedor, chave_cifrada) VALUES ($1, $2) ON CONFLICT (conta_id, provedor) DO UPDATE SET chave_cifrada = EXCLUDED.chave_cifrada', ['claude', cifrar('chave-ia-rotacao', CONTEXTO.iaProvedor(c, 'claude'))]);
  const [num] = await sql("INSERT INTO wa_numeros (nome, provedor) VALUES ('Número de rotação', 'zapi') RETURNING id");
  const ctxNum = `wa:numero:${c}:${num.id}:zapi`;
  await sql('UPDATE wa_numeros SET config = $1::jsonb WHERE id = $2', [JSON.stringify({ token_cifrado: cifrar('token-numero-rotacao', ctxNum), instancia: 'aberta' }), num.id]);
  const [usuario] = await sql('SELECT id FROM usuarios ORDER BY id LIMIT 1');
  const ctxChat = `chat:conta:${c}:escritorio`;
  const [msg] = await sql("INSERT INTO chat_mensagens (sala, autor_id, texto) VALUES ('escritorio', $1, $2) RETURNING id", [usuario.id, cifrar('mensagem de rotação', ctxChat)]);
  const atual = process.env.RITO_CHAVE_SEGREDOS;
  try {
    process.env.RITO_CHAVE_SEGREDOS_ANTIGA = atual;
    process.env.RITO_CHAVE_SEGREDOS = 'chave-mestra-NOVA-completa-0987654321';
    const r = await trocarChaveSegredos({ aplicar: true });
    assert.equal(r.ilegiveis.length, 0, JSON.stringify(r.ilegiveis));
    delete process.env.RITO_CHAVE_SEGREDOS_ANTIGA; // só a chave nova: tudo precisa abrir
    const um = async (consulta, vals) => (await sql(consulta, vals))[0];
    const g = await um('SELECT cliente_cifrado, token_cifrado FROM google_config');
    assert.equal(decifrar(g.token_cifrado, CONTEXTO.google(c, 'token')), 'token-de-rotacao');
    assert.equal(JSON.parse(decifrar(g.cliente_cifrado, CONTEXTO.google(c))).segredo, 'segredo-de-rotacao');
    assert.equal(decifrar((await um('SELECT token_cifrado FROM zapsign_config')).token_cifrado, CONTEXTO.zapsign(c)), 'zap-rotacao');
    assert.equal(decifrar((await um('SELECT token_cifrado FROM jusratio_config')).token_cifrado, CONTEXTO.jusratio(c)), 'jusmcp_rotacao-123');
    assert.equal(decifrar((await um("SELECT chave_cifrada FROM ia_provedores WHERE provedor = 'claude'")).chave_cifrada, CONTEXTO.iaProvedor(c, 'claude')), 'chave-ia-rotacao');
    const n = await um('SELECT config FROM wa_numeros WHERE id = $1', [num.id]);
    assert.equal(decifrar(n.config.token_cifrado, ctxNum), 'token-numero-rotacao');
    assert.equal(n.config.instancia, 'aberta', 'campos sem segredo ficam como estavam');
    assert.equal(decifrar((await um('SELECT texto FROM chat_mensagens WHERE id = $1', [msg.id])).texto, ctxChat), 'mensagem de rotação');
    // rodar de novo não tem mais nada a regravar
    assert.equal((await trocarChaveSegredos()).regravados, 0);
  } finally {
    process.env.RITO_CHAVE_SEGREDOS = atual;
    delete process.env.RITO_CHAVE_SEGREDOS_ANTIGA;
  }
});
