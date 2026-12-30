// WhatsApp, etapa 6 (partes 3 a 5): a caixa de conversas por número, as conversas fixadas e a busca no texto. Tudo inventado e
// sem WhatsApp: os números são do simulador e as conversas são gravadas direto no banco.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, raiz;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}
async function ok(s, metodo, caminho, corpo) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(r.status === 200 || r.status === 201, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
async function recusa(s, metodo, caminho, corpo, status, texto) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status, `${metodo} ${caminho}: ${JSON.stringify(r.corpo)}`);
  if (texto) assert.match(r.corpo.erro, texto);
}

const IN = '/api/whatsapp/inbox';
const ANA = sessao(); // a dona
const BIA = sessao(); // a dona de outro escritório
const P = { advogado: sessao(), so_meus: sessao(), vejo_tudo: sessao(), so_ver: sessao(), secretaria: sessao() };
const ctx = { ids: {}, c: {} };
const adm = async (t, v) => (await db.banco().query(t, v)).rows;
const sql = (t, v, conta = ctx.conta) => db.comConta(conta, () => db.linhas(t, v)); // como a rotina do servidor

let seq = 0;
/** uma conversa inventada; minutos: há quanto tempo foi a última mensagem */
async function conversa({ conta = ctx.conta, numero = ctx.org, nome, fone, minutos = ++seq, texto = 'Olá', direcao = 'entrada', autor = direcao === 'entrada' ? 'contato' : 'equipe',
  assistente = false, responsavel = null, resolvida = false, resumo = false }) {
  fone ??= `55929${String(70000000 + ++seq)}`;
  const quando = new Date(Date.now() - minutos * 60000).toISOString();
  const insta = numero === null; // conversa sem número de telefone: o Direct do Instagram
  const [c] = await sql(`INSERT INTO wa_conversas (conta_id, jid, numero, nome, numero_id, com_assistente, responsavel_id, status, ultima_entrada_em, ultima_saida_em, criado_em, canal)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
  [conta, insta ? `ig:${fone}` : `${fone}@s.whatsapp.net`, insta ? null : fone, nome, numero, assistente, responsavel, resolvida ? 'resolvida' : 'aberta',
    direcao === 'entrada' ? quando : null, direcao === 'saida' ? quando : null, quando, insta ? 'instagram' : 'whatsapp'], conta);
  await mensagem(c.id, { conta, texto, direcao, autor, minutos, resumo });
  return c.id;
}
async function mensagem(conversaId, { conta = ctx.conta, texto, direcao = 'entrada', autor = direcao === 'entrada' ? 'contato' : 'equipe', minutos = 1, resumo = false }) {
  const [m] = await sql('INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, texto, resumo_processo, criado_em) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
    [conta, conversaId, direcao, autor, texto, resumo, new Date(Date.now() - minutos * 60000).toISOString()], conta);
  return m.id;
}
const nomes = (r) => r.conversas.map((c) => c.nome).sort();
const porNumero = (r) => Object.fromEntries(r.por_numero.map((x) => [String(x.numero_id), x.aguardando]));

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-caixa-'));
  for (const p of ['sessoes', 'midia']) fs.mkdirSync(path.join(raiz, p));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    WA_PASTA: path.join(raiz, 'sessoes'), WA_MIDIA_PASTA: path.join(raiz, 'midia'), LIMITE_ESCRITA_MIN: '0', LIMITE_LOGIN_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY; delete process.env.WA_QR_PESSOAL;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(async () => {
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

const TUDO = ['ver', 'criar', 'editar', 'apagar'];
const CARGOS = {
  so_meus: { alcance: 'meus', especiais: ['atender_fila'], whatsapp: TUDO },
  vejo_tudo: { alcance: 'escritorio', especiais: [], whatsapp: TUDO },
  so_ver: { alcance: 'escritorio', especiais: [], whatsapp: ['ver'] },
};

test('preparação: dois escritórios, pessoas, números e conversas', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@c.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@c.test', senha: 'SenhaForte123' });
  [{ id: ctx.conta }] = await adm("SELECT id FROM contas WHERE nome = 'Alfa'");
  ctx.ids.ana = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  for (const [quem, s] of Object.entries(P)) {
    const cargo = CARGOS[quem];
    const r = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@c.test`, papel: quem === 'secretaria' ? 'secretaria' : 'advogado' });
    ctx.ids[quem] = r.usuario.id;
    if (cargo) {
      const c = await ok(ANA, 'POST', '/api/cargos', { nome: `Cargo ${quem}`, papel_base: 'advogado', nivel: 5, permissoes: { modulos: { whatsapp: cargo.whatsapp }, especiais: cargo.especiais, alcance: cargo.alcance } });
      await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: r.usuario.id, cargo_id: c.cargo.id });
    }
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@c.test`, senha: r.senha_provisoria });
  }
  // a Organização nasce com a primeira mensagem
  const { garantirPrincipal } = await import('../src/wa-principal.js');
  ctx.org = await db.comConta(ctx.conta, () => garantirPrincipal());
  ctx.recepcao = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Recepção', provedor: 'simulador' })).numero.id;
  ctx.pessoal = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Da Ana', provedor: 'simulador', funcao: 'pessoal' })).numero.id;

  await conversa({ nome: 'Org espera' });
  await conversa({ nome: 'Org respondida', direcao: 'saida' });
  await conversa({ nome: 'Org com o assistente', assistente: true });
  await conversa({ nome: 'Org fechada', resolvida: true });
  await conversa({ nome: 'Org de outra pessoa', responsavel: ctx.ids.advogado });
  await conversa({ nome: 'Org instagram', numero: null });
  await conversa({ nome: 'Recepção espera', numero: ctx.recepcao });
  await conversa({ nome: 'Ana particular', numero: ctx.pessoal });
});

test('um número só: a lista e os contadores passam a ser dele; por_numero conta quem espera em cada um', async () => {
  const todos = await ok(ANA, 'GET', IN);
  assert.deepEqual(porNumero(todos), { [ctx.org]: 2, null: 1, [ctx.recepcao]: 1, [ctx.pessoal]: 1 });
  assert.equal(todos.contadores.aguardando, 5);
  const r = await ok(ANA, 'GET', `${IN}?numero=${ctx.org}`);
  assert.deepEqual(nomes(r), ['Org com o assistente', 'Org de outra pessoa', 'Org espera', 'Org fechada', 'Org respondida']);
  assert.deepEqual(r.contadores, { abertas: 3, aguardando: 2, minhas: 0, assistente: 1, resolvidas: 1 });
  assert.deepEqual(porNumero(r), porNumero(todos), 'a contagem por número não muda com o filtro');
  assert.deepEqual(nomes(await ok(ANA, 'GET', `${IN}?numero=${ctx.pessoal}`)), ['Ana particular']);
  await recusa(ANA, 'GET', `${IN}?numero=abc`, undefined, 400);
});

test('cargo: contadores e por_numero só com o que a pessoa alcança; o assistente fica fora das outras filas', async () => {
  const r = await ok(P.so_meus, 'GET', IN);
  assert.deepEqual(nomes(r), ['Org com o assistente', 'Org espera', 'Org fechada', 'Org instagram', 'Org respondida']); // "só os meus" não alcança o número de outra fila
  assert.deepEqual(r.contadores, { abertas: 3, aguardando: 2, minhas: 0, assistente: 1, resolvidas: 1 });
  assert.deepEqual(porNumero(r), { [ctx.org]: 1, null: 1 });
  const um = await ok(P.so_meus, 'GET', `${IN}?numero=${ctx.org}`);
  assert.deepEqual(um.contadores, { abertas: 2, aguardando: 1, minhas: 0, assistente: 1, resolvidas: 1 });
});

test('privacidade: o pessoal não aparece na lista, nos contadores nem em por_numero de mais ninguém', async () => {
  for (const [quem, s] of Object.entries({ ...P, outro_escritorio: BIA })) {
    for (const caminho of [IN, `${IN}?numero=${ctx.pessoal}`]) {
      const r = await ok(s, 'GET', caminho);
      assert.ok(!nomes(r).includes('Ana particular'), `${quem}: lista`);
      assert.ok(!r.por_numero.some((x) => x.numero_id === ctx.pessoal), `${quem}: por_numero`);
    }
    const um = await ok(s, 'GET', `${IN}?numero=${ctx.pessoal}`);
    assert.deepEqual([um.conversas, um.contadores.abertas, um.contadores.aguardando], [[], 0, 0], quem);
  }
  assert.deepEqual((await ok(BIA, 'GET', IN)).por_numero, [], 'outro escritório não conta nada daqui');
});
