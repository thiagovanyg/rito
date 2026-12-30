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

// ---------- Botões "Pasta no Drive" e "Enviar ao Drive" ----------
const novoDoc = async (sessaoDe, dados, nome = 'RG frente.pdf', status = 201) => {
  const r = await sessaoDe('POST', '/api/documentos', { titulo: nome, nome_arquivo: nome, conteudo_base64: PDF.toString('base64'), ...dados });
  assert.equal(r.status, status, `upload ${nome}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo?.documento;
};
const enviar = (sessaoDe, itens) => sessaoDe('POST', '/api/drive/documentos/enviar', { itens });
const novoCliente = async (nome) => (await ok(A, 'POST', '/api/clientes', { nome, tipo_pessoa: 'PF' })).cliente;
const pastaDeArquivo = async (idArquivo) => {
  const sim = await simulado();
  const arq = sim.arquivos.get(idArquivo);
  const sub = sim.pastas.get(arq.pai);
  const pasta = sim.pastas.get(sub.pai);
  return { sub: sub.nome, pasta: pasta.nome, paiDaPasta: pasta.pai, idPasta: sub.pai };
};

test('preparação do botão: escritório, equipe e Google simulado', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test'], [EST, 'estagiario', 'est@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'CRM Comercial' })).fluxo.id;
  await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Novo lead' });
  // sem Google ligado: o estado diz isso, e enviar não faz nada
  const est0 = await ok(A, 'GET', '/api/drive/estado');
  assert.equal(est0.ligado, false);
  assert.equal(JSON.stringify(est0).includes('@'), false, 'o estado não mostra e-mail nem credencial');
  const c0 = await novoCliente('Cliente Zero Fictício');
  const d0 = await novoDoc(A, { cliente_id: c0.id });
  assert.equal((await enviar(A, [{ documento_id: d0.id }])).corpo.resultado[0].ok, false, 'sem o Google ligado, nada é enviado');
  await ok(A, 'POST', '/api/google/conectar', {}, 200);
  const est = await ok(A, 'GET', '/api/drive/estado');
  assert.equal(est.ligado, true);
  assert.equal(est.simulado, true);
  assert.deepEqual(est.subpastas, ['Documentos', 'Protocolo', 'Peças']);
});

test('permissões por cargo: dono, advogado e secretaria enviam; estagiário não; a secretaria não envia documento de processo', async () => {
  const cliente = await novoCliente('Maria Permissões');
  const docCli = await novoDoc(A, { cliente_id: cliente.id }, 'CPF maria.pdf');
  const proc = (await ok(A, 'POST', '/api/processos', { numero_cnj: '0000832-35.2018.4.01.3202', cliente_ids: [cliente.id] })).processo;
  const docProc = await novoDoc(A, { processo_id: proc.id, cliente_id: cliente.id }, 'Sentença.pdf');
  ctx.permCliente = cliente.id; ctx.permProc = proc.id;

  assert.equal((await enviar(EST, [{ documento_id: docCli.id }])).status, 403, 'estagiário não envia');
  assert.equal((await EST('POST', '/api/drive/pastas', { cliente_id: cliente.id })).status, 403, 'estagiário não cria pasta');
  assert.equal((await EST('GET', '/api/drive/estado')).corpo.pode_enviar, false);
  assert.equal((await SEC('GET', '/api/drive/estado')).corpo.pode_enviar, true);

  const sec = (await enviar(SEC, [{ documento_id: docProc.id }, { documento_id: docCli.id }])).corpo.resultado;
  assert.equal(sec[0].ok, false, 'secretaria não envia documento de processo');
  assert.match(sec[0].erro, /processo/i);
  assert.equal(sec[1].ok, true, 'secretaria envia documento do cliente (sem processo)');
  assert.equal((await SEC('POST', '/api/drive/pastas', { processo_id: proc.id })).status, 403, 'nem cria a pasta de processo');

  const adv = (await enviar(ADV, [{ documento_id: docProc.id }])).corpo.resultado;
  assert.equal(adv[0].ok, true, 'advogado envia documento de processo');
  assert.equal((await enviar(A, [{ documento_id: docCli.id }])).corpo.resultado[0].ja_estava, true, 'o dono vê que já estava no Drive');
  // lista de documentos mostra o selo "No Drive" com o link
  const lista = (await ok(A, 'GET', `/api/documentos?cliente=${cliente.id}`)).documentos;
  assert.equal(lista.every((d) => d.no_drive === true && d.drive_link), true);
  // 1 a 20 itens
  assert.equal((await enviar(A, [])).status, 400);
  assert.equal((await enviar(A, Array.from({ length: 21 }, (_, i) => ({ documento_id: i + 1 })))).status, 400);
});

test('documento de quadro que a pessoa não vê: não envia, e outro escritório não enxerga nada', async () => {
  const cliente = await novoCliente('Cliente Quadro Restrito');
  const quadro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Quadro Restrito' })).fluxo.id;
  await ok(A, 'POST', `/api/fluxos/${quadro}/fases`, { nome: 'Única' });
  const card = (await ok(A, 'POST', `/api/fluxos/${quadro}/cards`, { titulo: 'Cartão restrito' })).card;
  await db.comConta(ctx.conta, () => db.query(`UPDATE cards SET cliente_id = $2 WHERE id = $1`, [card.id, cliente.id]));
  const doc = await novoDoc(A, { card_id: card.id }, 'RG restrito.pdf');
  await db.comConta(ctx.conta, () => db.query(`UPDATE fluxos SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{cargos}', '[99999]'::jsonb) WHERE id = $1`, [quadro]));
  const sec = (await enviar(SEC, [{ documento_id: doc.id }])).corpo.resultado[0];
  assert.equal(sec.ok, false, 'secretaria não vê esse quadro');
  assert.equal((await SEC('POST', `/api/drive/cartoes/${card.id}/enviar`, {})).status, 404);
  assert.equal((await enviar(A, [{ documento_id: doc.id }])).corpo.resultado[0].ok, true, 'o dono vê e envia');
  // outro escritório: o documento nem existe para ele
  await ok(B, 'POST', '/api/google/conectar', {}, 200);
  assert.equal((await enviar(B, [{ documento_id: doc.id }])).corpo.resultado[0].ok, false);
});

test('anexos do cartão: "enviar todos" pula quem a pessoa não pode baixar', async () => {
  const cliente = await novoCliente('Cliente Cartão Misto');
  const card = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão misto' })).card;
  await db.comConta(ctx.conta, () => db.query(`UPDATE cards SET cliente_id = $2 WHERE id = $1`, [card.id, cliente.id]));
  await novoDoc(A, { card_id: card.id }, 'Contrato misto.pdf');
  const proc = (await ok(A, 'POST', '/api/processos', { numero_cnj: '0000833-20.2018.4.01.3202', cliente_ids: [cliente.id] })).processo;
  await novoDoc(A, { card_id: card.id, processo_id: proc.id }, 'Peça do processo.pdf');
  const r = (await ok(SEC, 'POST', `/api/drive/cartoes/${card.id}/enviar`, {}, 200)).resultado;
  assert.equal(r.enviados, 1);
  assert.equal(r.sem_acesso, 1, 'o documento de processo não saiu pela secretaria');
  const r2 = (await ok(A, 'POST', `/api/drive/cartoes/${card.id}/enviar`, {}, 200)).resultado;
  assert.equal(r2.enviados, 1);
  assert.equal(r2.ja_enviados, 1);
});

test('nomes iguais: dois clientes (e dois casos) com o mesmo nome ficam em pastas separadas', async () => {
  const c1 = await novoCliente('João da Silva Homônimo');
  const c2 = await novoCliente('João da Silva Homônimo');
  const d1 = await novoDoc(A, { cliente_id: c1.id }, 'RG joão um.pdf');
  const d2 = await novoDoc(A, { cliente_id: c2.id }, 'RG joão dois.pdf');
  const r = (await enviar(A, [{ documento_id: d1.id }, { documento_id: d2.id }])).corpo.resultado;
  assert.equal(r.every((x) => x.ok), true);
  const arqs = [...(await simulado()).arquivos.entries()].filter(([, a]) => /RG joão/.test(a.nome));
  const pastas = [];
  for (const [id] of arqs) pastas.push((await pastaDeArquivo(id)).idPasta);
  assert.equal(arqs.length, 2);
  assert.notEqual(pastas[0], pastas[1], 'cada cliente tem a própria pasta');
  const sim = await simulado();
  const nomes = pastas.map((p) => sim.pastas.get(p).nome).sort();
  assert.ok(nomes.some((n) => /\(cliente \d+\)$/.test(n)), `o segundo ganha o código: ${nomes}`);
  // casos com o mesmo título no mesmo cliente
  const k1 = (await ok(A, 'POST', '/api/casos', { cliente_id: c1.id, titulo: 'Rescisão Igual' })).caso;
  const k2 = (await ok(A, 'POST', '/api/casos', { cliente_id: c1.id, titulo: 'Rescisão Igual' })).caso;
  const p1 = (await ok(A, 'POST', '/api/drive/pastas', { caso_id: k1.id }, 200)).pasta;
  const p2 = (await ok(A, 'POST', '/api/drive/pastas', { caso_id: k2.id }, 200)).pasta;
  assert.notEqual(p1.pasta_id, p2.pasta_id, 'casos de título igual não dividem a pasta');
  // a pasta do cliente foi guardada quando nasceu por causa do caso, e o cliente reaproveita a mesma
  const pc = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c1.id }, 200)).pasta;
  assert.equal((await simulado()).pastas.get(p1.pasta_id).pai, pc.pasta_id);
});

test('processo sem cartão: o arquivo vai para a pasta do processo, não a do cliente', async () => {
  const cliente = await novoCliente('Cliente do Processo Solto');
  const proc = (await ok(A, 'POST', '/api/processos', { numero_cnj: '0000834-05.2018.4.01.3202', cliente_ids: [cliente.id] })).processo;
  const doc = await novoDoc(A, { processo_id: proc.id, cliente_id: cliente.id }, 'Petição solta.pdf');
  const r = (await enviar(A, [{ documento_id: doc.id }])).corpo.resultado[0];
  assert.equal(r.ok, true);
  const id = [...(await simulado()).arquivos.entries()].find(([, a]) => /Petição solta/.test(a.nome))[0];
  const onde = await pastaDeArquivo(id);
  assert.equal(onde.pasta, '0000834-05.2018.4.01.3202');
  // processo sem nenhum cliente ligado: pasta própria em "Sem cliente cadastrado"
  const solto = (await ok(A, 'POST', '/api/processos', { numero_cnj: '0000835-87.2018.4.01.3202' })).processo;
  const doc2 = await novoDoc(A, { processo_id: solto.id }, 'Sem dono.pdf');
  assert.equal((await enviar(A, [{ documento_id: doc2.id }])).corpo.resultado[0].ok, true);
  const id2 = [...(await simulado()).arquivos.entries()].find(([, a]) => /Sem dono/.test(a.nome))[0];
  assert.equal((await pastaDeArquivo(id2)).pasta, '0000835-87.2018.4.01.3202');
});

test('pasta na lixeira do Drive: não é reaproveitada; avisa e só refaz quando a pessoa pede', async () => {
  const cliente = await novoCliente('Cliente Lixeira');
  const d1 = await novoDoc(A, { cliente_id: cliente.id }, 'RG lixeira um.pdf');
  assert.equal((await enviar(A, [{ documento_id: d1.id }])).corpo.resultado[0].ok, true);
  const velha = (await ok(A, 'GET', `/api/drive/pastas?entidade=cliente&id=${cliente.id}`)).pasta.pasta_id;
  (await simulado()).pastas.get(velha).lixeira = true;
  const d2 = await novoDoc(A, { cliente_id: cliente.id }, 'RG lixeira dois.pdf');
  const antes = (await simulado()).arquivos.size;
  const r = (await enviar(A, [{ documento_id: d2.id }])).corpo.resultado[0];
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'pasta_apagada');
  assert.deepEqual(r.alvo.cliente_id, cliente.id, 'o painel recebe o que precisa para oferecer "Criar de novo"');
  assert.equal((await simulado()).arquivos.size, antes, 'nada foi para a pasta da lixeira');
  const nova = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: cliente.id, refazer: true }, 200)).pasta;
  assert.notEqual(nova.pasta_id, velha);
  assert.equal((await enviar(A, [{ documento_id: d2.id }])).corpo.resultado[0].ok, true, 'depois de refazer, o envio segue');
  assert.ok((await sql(`SELECT 1 FROM auditoria WHERE acao = 'drive.pasta'`)).length >= 1, 'criação de pasta fica na auditoria');
});

test('clique duplo e duas pessoas ao mesmo tempo: o arquivo vai uma vez só', async () => {
  const cliente = await novoCliente('Cliente Clique Duplo');
  const doc = await novoDoc(A, { cliente_id: cliente.id }, 'RG clique duplo.pdf');
  const [a, b] = await Promise.all([enviar(A, [{ documento_id: doc.id }]), enviar(ADV, [{ documento_id: doc.id }])]);
  const feitos = [a, b].map((x) => x.corpo.resultado[0]);
  assert.ok(feitos.some((x) => x.ok), 'um deles enviou');
  const naPasta = [...(await simulado()).arquivos.values()].filter((x) => /clique duplo/.test(x.nome));
  assert.equal(naPasta.length, 1, 'um arquivo só no Drive');
  // e repetir depois não duplica
  await enviar(A, [{ documento_id: doc.id }]);
  assert.equal([...(await simulado()).arquivos.values()].filter((x) => /clique duplo/.test(x.nome)).length, 1);
  // pasta também: duas chamadas ao mesmo tempo não criam duas pastas
  const c2 = await novoCliente('Cliente Pasta Dupla');
  await Promise.all([A('POST', '/api/drive/pastas', { cliente_id: c2.id }), ADV('POST', '/api/drive/pastas', { cliente_id: c2.id })]);
  assert.equal([...(await simulado()).pastas.values()].filter((p) => p.nome === 'Cliente Pasta Dupla').length, 1);
});

test('documento descartado na fila: a automação não envia; pelo botão, a pessoa pode trazer de volta', async () => {
  const cliente = await novoCliente('Cliente Descartado');
  const card = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão descartado' })).card;
  await db.comConta(ctx.conta, () => db.query(`UPDATE cards SET cliente_id = $2 WHERE id = $1`, [card.id, cliente.id]));
  const doc = await novoDoc(A, { card_id: card.id }, 'RG descartado.pdf');
  const g = await import('../src/google.js');
  await db.comConta(ctx.conta, async () => {
    await db.query(`INSERT INTO drive_fila (fonte, fonte_id, card_id, cliente_id, nome_original, situacao) VALUES ('arquivo', $1, $2, $3, 'RG descartado.pdf', 'descartado')`, [doc.id, card.id, cliente.id]);
    const filaId = (await db.linha(`SELECT id FROM drive_fila WHERE fonte_id = $1`, [doc.id])).id;
    await assert.rejects(() => g.enviarDaFila(filaId, { usuario: null, automatico: true }), /descartado/);
  });
  assert.equal((await simulado()).arquivos.size === 0 || ![...(await simulado()).arquivos.values()].some((x) => /RG descartado/.test(x.nome)), true);
  const r = (await enviar(A, [{ documento_id: doc.id }])).corpo.resultado[0];
  assert.equal(r.ok, true, 'pelo botão, uma pessoa traz de volta');
  assert.equal((await sql(`SELECT situacao FROM drive_fila WHERE fonte_id = $1`, [doc.id]))[0].situacao, 'enviado');
});

test('um erro em um item não derruba os outros, e a auditoria não guarda conteúdo', async () => {
  const cliente = await novoCliente('Cliente Lote');
  const d1 = await novoDoc(A, { cliente_id: cliente.id }, 'Lote um.pdf');
  const d2 = await novoDoc(A, { cliente_id: cliente.id }, 'Lote dois.pdf');
  const r = (await enviar(A, [{ documento_id: d1.id, tipo: 'Inventado' }, { documento_id: 999999 }, { documento_id: d2.id, tipo: 'Contrato', subpasta: 'Documentos', nome_final: 'Contrato assinado' }])).corpo.resultado;
  assert.equal(r[0].ok, false);
  assert.equal(r[1].ok, false);
  assert.equal(r[2].ok, true);
  const arq = [...(await simulado()).arquivos.values()].find((x) => /Contrato assinado/.test(x.nome));
  assert.equal(arq.nome, 'Contrato assinado.pdf');
  const audit = await sql(`SELECT depois::text AS d FROM auditoria WHERE acao = 'drive.enviar' ORDER BY id DESC LIMIT 5`);
  assert.ok(audit.length);
  assert.equal(audit.some((a) => a.d.includes('%PDF')), false);
  assert.ok(audit.some((a) => a.d.includes('"lote": true') || a.d.includes('"lote":true')), 'registra que foi em lote');
});

// ---------- Revisão: pasta renomeada/movida no Drive e cliente trocado depois de uma falha ----------
const pastasComNome = async (nome) => [...(await simulado()).pastas.entries()].filter(([, p]) => p.nome === nome);

test('pasta do cliente renomeada ou movida no Drive: o caso dele entra nela, sem segunda pasta', async () => {
  const c = await novoCliente('Cliente Renomeado');
  const pc = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta;
  const sim = await simulado();
  sim.pastas.get(pc.pasta_id).nome = 'Nome que a pessoa deu';
  sim.pastas.get(pc.pasta_id).pai = 'outra-pasta-qualquer'; // e ainda movida
  const total = sim.pastas.size;
  const k = (await ok(A, 'POST', '/api/casos', { cliente_id: c.id, titulo: 'Caso do Renomeado' })).caso;
  const pk = (await ok(A, 'POST', '/api/drive/pastas', { caso_id: k.id }, 200)).pasta;
  assert.equal(sim.pastas.get(pk.pasta_id).pai, pc.pasta_id, 'o caso foi para dentro da pasta renomeada');
  assert.equal((await pastasComNome('Cliente Renomeado')).length, 0, 'nenhuma segunda pasta do cliente');
  assert.equal(sim.pastas.size - total, 1 + 3, 'só nasceram a do caso e as 3 subpastas dela');
});

test('pasta do cliente que nasceu junto com a do caso e foi renomeada: "Criar pasta" no cliente usa a mesma', async () => {
  const c = await novoCliente('Cliente Nascido Pelo Caso');
  const k = (await ok(A, 'POST', '/api/casos', { cliente_id: c.id, titulo: 'Caso que nasceu primeiro' })).caso;
  await ok(A, 'POST', '/api/drive/pastas', { caso_id: k.id }, 200);
  const sim = await simulado();
  const registro = (await sql(`SELECT pasta_id, subpastas FROM drive_pastas WHERE entidade = 'cliente' AND entidade_id = $1`, [c.id]))[0];
  assert.ok(registro, 'a pasta do cliente ficou registrada');
  assert.deepEqual(registro.subpastas, {});
  sim.pastas.get(registro.pasta_id).nome = 'Renomeada depois';
  const total = sim.pastas.size;
  const pc = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta;
  assert.equal(pc.pasta_id, registro.pasta_id, 'usa a mesma pasta');
  assert.equal((await pastasComNome('Cliente Nascido Pelo Caso')).length, 0);
  assert.equal(sim.pastas.size - total, 3, 'só as subpastas que faltavam');
  for (const id of Object.values(pc.subpastas)) assert.equal(sim.pastas.get(id).pai, registro.pasta_id);
});

test('subpasta nova na configuração, com a pasta do cliente renomeada: entra na mesma pasta', async () => {
  const c = await novoCliente('Cliente Subpasta Nova');
  const p1 = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta;
  const sim = await simulado();
  sim.pastas.get(p1.pasta_id).nome = 'Renomeada para a subpasta';
  const documentos = p1.subpastas.Documentos;
  sim.pastas.get(documentos).nome = 'Docs (renomeada)';
  await ok(A, 'PUT', '/api/google/opcoes', { subpastas: ['Documentos', 'Protocolo', 'Peças', 'Extras'] }, 200);
  const p2 = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta;
  assert.equal(p2.pasta_id, p1.pasta_id, 'mesma pasta do cliente');
  assert.equal(sim.pastas.get(p2.subpastas.Extras).pai, p1.pasta_id);
  assert.equal(p2.subpastas.Documentos, documentos, 'a subpasta renomeada continua a mesma');
  assert.equal((await pastasComNome('Cliente Subpasta Nova')).length, 0);
  await ok(A, 'PUT', '/api/google/opcoes', { subpastas: ['Documentos', 'Protocolo', 'Peças'] }, 200);
});

test('pasta do cliente na lixeira e depois um caso dele: nasce pasta nova e o registro do cliente é atualizado', async () => {
  const c = await novoCliente('Cliente Lixeira Com Caso');
  const velha = (await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta;
  const sim = await simulado();
  sim.pastas.get(velha.pasta_id).lixeira = true;
  const k = (await ok(A, 'POST', '/api/casos', { cliente_id: c.id, titulo: 'Caso depois da lixeira' })).caso;
  const pk = (await ok(A, 'POST', '/api/drive/pastas', { caso_id: k.id }, 200)).pasta;
  const reg = (await sql(`SELECT pasta_id, subpastas FROM drive_pastas WHERE entidade = 'cliente' AND entidade_id = $1`, [c.id]))[0];
  assert.notEqual(reg.pasta_id, velha.pasta_id, 'o registro deixou de apontar para a pasta apagada');
  assert.equal(sim.pastas.get(pk.pasta_id).pai, reg.pasta_id);
  assert.deepEqual(reg.subpastas, {}, 'as subpastas antigas foram limpas');
  // e "Criar pasta" no cliente agora usa a nova
  assert.equal((await ok(A, 'POST', '/api/drive/pastas', { cliente_id: c.id }, 200)).pasta.pasta_id, reg.pasta_id);
});

test('cliente do cartão corrigido depois de uma falha: o reenvio vai para a pasta do cliente certo', async () => {
  const antigo = await novoCliente('Cliente Antigo Errado');
  const novo = await novoCliente('Cliente Novo Certo');
  const card = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão com cliente trocado' })).card;
  await db.comConta(ctx.conta, () => db.query('UPDATE cards SET cliente_id = $2 WHERE id = $1', [card.id, antigo.id]));
  const doc = await novoDoc(A, { card_id: card.id }, 'RG troca.pdf');
  // a primeira tentativa falhou e ficou na fila com o cliente antigo
  await db.comConta(ctx.conta, () => db.query(`INSERT INTO drive_fila (fonte, fonte_id, card_id, cliente_id, nome_original, situacao, erro) VALUES ('arquivo', $1, $2, $3, 'RG troca.pdf', 'erro', 'falhou')`, [doc.id, card.id, antigo.id]));
  await db.comConta(ctx.conta, () => db.query('UPDATE cards SET cliente_id = $2 WHERE id = $1', [card.id, novo.id]));
  assert.equal((await enviar(A, [{ documento_id: doc.id }])).corpo.resultado[0].ok, true);
  const id = [...(await simulado()).arquivos.entries()].find(([, a]) => /RG troca/.test(a.nome))[0];
  assert.equal((await pastaDeArquivo(id)).pasta, 'Cliente Novo Certo');
  assert.equal((await sql(`SELECT cliente_id FROM drive_fila WHERE fonte_id = $1`, [doc.id]))[0].cliente_id, novo.id, 'a fila guarda o cliente atual');
});
