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

const fixar = (s, id, fixada = true) => ok(s, 'PUT', `${IN}/${id}/fixar`, { fixada });
const fixadas = (r) => r.conversas.filter((c) => c.fixada).map((c) => c.nome);
const idDe = async (nome) => (await sql('SELECT id FROM wa_conversas WHERE nome = $1', [nome]))[0].id;

test('fixar: vale só para quem fixou, vem no alto, até 10, e quem só vê também fixa', async () => {
  const resp = await idDe('Org respondida');
  await fixar(ANA, resp);
  await fixar(ANA, resp); // de novo não duplica
  const r = await ok(ANA, 'GET', IN);
  assert.equal(r.conversas[0].nome, 'Org respondida');
  assert.deepEqual(fixadas(r), ['Org respondida']);
  assert.equal(r.conversas.filter((c) => c.id === resp).length, 1);
  for (const s of [...Object.values(P), BIA]) assert.deepEqual(fixadas(await ok(s, 'GET', IN)), []);
  // cargo que só vê: fixa (é preferência), mas continua sem poder mudar a conversa
  await fixar(P.so_ver, resp);
  assert.deepEqual(fixadas(await ok(P.so_ver, 'GET', IN)), ['Org respondida']);
  await recusa(P.so_ver, 'PATCH', `${IN}/${resp}`, { status: 'resolvida' }, 403);
  await fixar(P.so_ver, resp, false);
  assert.deepEqual(fixadas(await ok(ANA, 'GET', IN)), ['Org respondida'], 'desafixar o de um não mexe no do outro');
  // fora do alcance do cargo, do pessoal de outra pessoa ou de outro escritório: não existe
  await recusa(P.so_meus, 'PUT', `${IN}/${await idDe('Org de outra pessoa')}/fixar`, { fixada: true }, 404);
  for (const s of [...Object.values(P), BIA]) await recusa(s, 'PUT', `${IN}/${await idDe('Ana particular')}/fixar`, { fixada: true }, 404);
  // direto no banco: ninguém lê nem grava a fixada de outra pessoa
  const comoAdvogado = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v), { usuarioId: ctx.ids.advogado, veTodos: false });
  assert.deepEqual(await comoAdvogado('SELECT * FROM wa_fixadas'), []);
  await assert.rejects(comoAdvogado('INSERT INTO wa_fixadas (conversa_id, usuario_id) VALUES ($1, $2)', [resp, ctx.ids.ana]), /row-level security/);
  const semAuditoria = await sql("SELECT count(*)::int AS n FROM auditoria WHERE acao ILIKE '%fix%'");
  assert.equal(semAuditoria[0].n, 0);
});

test('fixar: a 11ª é recusada; fixada antiga aparece mesmo fora das 200 mais recentes, no número e na aba dela', async () => {
  const antiga = await conversa({ nome: 'Antiga', minutos: 100000 });
  for (let i = 0; i < 201; i++) await conversa({ nome: `Volume ${i}`, numero: ctx.recepcao, minutos: 500 + i, direcao: 'saida' });
  assert.ok(!nomes(await ok(ANA, 'GET', IN)).includes('Antiga'));
  await fixar(ANA, antiga);
  const r = await ok(ANA, 'GET', IN);
  assert.equal(r.conversas.filter((c) => c.nome === 'Antiga').length, 1);
  assert.equal(r.conversas.length, 201, 'as 200 mais a fixada');
  assert.ok(nomes(await ok(ANA, 'GET', `${IN}?numero=${ctx.org}`)).includes('Antiga'));
  assert.ok(!nomes(await ok(ANA, 'GET', `${IN}?numero=${ctx.recepcao}`)).includes('Antiga'), 'fixada de outro número não entra');
  const volume = (await sql("SELECT id FROM wa_conversas WHERE nome LIKE 'Volume %' ORDER BY id LIMIT 9"));
  for (const { id } of volume.slice(0, 8)) await fixar(ANA, id);
  await recusa(ANA, 'PUT', `${IN}/${volume[8].id}/fixar`, { fixada: true }, 409, /10 conversas fixadas/);
  await fixar(ANA, antiga); // fixar de novo a que já está não conta duas vezes
  await fixar(ANA, antiga, false);
  await fixar(ANA, volume[8].id);
});

test('fixar e excluir: a excluída some das fixadas e não conta no limite; restaurada, volta fixada', async () => {
  const resp = await idDe('Org respondida');
  await ok(ANA, 'POST', '/api/whatsapp/lixeira', { ids: [resp] });
  assert.ok(!nomes(await ok(ANA, 'GET', IN)).includes('Org respondida'));
  const outra = await idDe('Org espera');
  await fixar(ANA, outra); // eram 10 com a excluída
  await fixar(ANA, outra, false);
  const na = (await ok(ANA, 'GET', '/api/whatsapp/lixeira')).conversas.find((c) => c.id === resp);
  await ok(ANA, 'POST', `/api/whatsapp/lixeira/${na.id}/restaurar`);
  assert.ok(fixadas(await ok(ANA, 'GET', IN)).includes('Org respondida'));
});

const buscar = (s, t, numero) => ok(s, 'GET', `${IN}?busca=${encodeURIComponent(t)}${numero ? `&numero=${numero}` : ''}`);

test('trecho: ~120 letras em volta do achado, sem partir emoji nem perder a posição por causa de acento', async () => {
  const { trechoDe } = await import('../src/wa-busca.js');
  assert.equal(trechoDe('A certidão\nchegou', 'CERTIDAO'), 'A certidão chegou');
  const longo = `${'é '.repeat(100)}procuração assinada ${'ó '.repeat(100)}`;
  const t = trechoDe(longo, 'procuracao');
  assert.ok(t.startsWith('…') && t.endsWith('…') && t.includes('procuração assinada') && t.length <= 123, t);
  for (let n = 30; n < 50; n++) assert.doesNotMatch(trechoDe(`${'😀'.repeat(n)}x alvará ${'😀'.repeat(100)}`, 'alvara'), /\p{Surrogate}/u);
});

test('busca: acento, maiúscula, % e _ como letras, telefone, nome e áudio transcrito; sem contadores', async () => {
  const a = await conversa({ nome: 'Célia Ficticia', fone: '5592981112222', texto: 'Segue a CERTIDÃO de óbito' });
  await conversa({ nome: 'Desconto', texto: 'desconto de 50% no sinal_1' });
  await conversa({ nome: 'Sem desconto', texto: 'desconto de 500 no sinal 1' });
  const audio = await conversa({ nome: 'Audio', texto: '🎤 Áudio', numero: ctx.recepcao });
  const [md] = await sql(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, caminho, sha256, transcricao_situacao, transcricao_texto)
    VALUES ($1, 'audio', 'audio/ogg', 'a.ogg', 10, 'x/a.ogg', 'h', 'pronta', 'preciso da averbação do imóvel') RETURNING id`, [audio]);
  await sql('UPDATE wa_mensagens SET midia_id = $2 WHERE conversa_id = $1', [audio, md.id]);
  const r = await buscar(ANA, 'certidao de obito');
  assert.deepEqual([nomes(r), r.mais], [['Célia Ficticia'], false]);
  assert.equal(r.conversas[0].trecho, 'Segue a CERTIDÃO de óbito');
  assert.ok(r.conversas[0].trecho_em && r.conversas[0].trecho_mensagem_id);
  assert.deepEqual(Object.keys(r).sort(), ['conversas', 'mais'], 'sem contadores nem por_numero');
  assert.deepEqual(nomes(await buscar(ANA, 'celia')), ['Célia Ficticia']);
  assert.deepEqual(nomes(await buscar(ANA, '(92) 98111-2222')), ['Célia Ficticia']);
  assert.deepEqual(nomes(await buscar(ANA, '92 98111')), ['Célia Ficticia']);
  assert.deepEqual(nomes(await buscar(ANA, '50%')), ['Desconto']);
  assert.deepEqual(nomes(await buscar(ANA, 'sinal_1')), ['Desconto']);
  assert.deepEqual(nomes(await buscar(ANA, 'AVERBACAO')), ['Audio']);
  assert.match((await buscar(ANA, 'averbacao')).conversas[0].trecho, /averbação do imóvel/);
  assert.deepEqual(nomes(await buscar(ANA, 'averbacao', ctx.org)), []);
  assert.deepEqual(nomes(await buscar(ANA, 'averbacao', ctx.recepcao)), ['Audio']);
  // o que é comando num padrão vale como letra
  await conversa({ nome: 'Sinais', texto: 'total (R$ 10,00) [ok] a+b? c*d ^e$ {f}|g\\h .i' });
  for (const t of ['(r$ 10', '[ok]', 'a+b?', 'c*d', '^e$', '{f}|g\\h', 'h .i']) assert.deepEqual(nomes(await buscar(ANA, t)), ['Sinais'], t);
  for (const t of ['.*.', 'a.b', '[a-z]', 'x|total', '(?i)']) assert.deepEqual(nomes(await buscar(ANA, t)), [], t);
  await recusa(ANA, 'GET', `${IN}?busca=ab`, undefined, 400);
  await recusa(ANA, 'GET', `${IN}?busca=`, undefined, 400);
  await recusa(ANA, 'GET', `${IN}?busca=${'a'.repeat(101)}`, undefined, 400);
  // excluída: fora da busca
  await ok(ANA, 'POST', '/api/whatsapp/lixeira', { ids: [a] });
  assert.deepEqual(nomes(await buscar(ANA, 'certidao')), []);
  const tudo = JSON.stringify(await sql('SELECT * FROM auditoria'));
  assert.doesNotMatch(tudo, /certidao|averbacao/i, 'o que foi digitado não vai para a auditoria');
});

test('busca: o pessoal é só da pessoa; o cargo só acha no alcance dele', async () => {
  await conversa({ nome: 'Sigilo pessoal', numero: ctx.pessoal, texto: 'palavra girassol no pessoal' });
  await conversa({ nome: 'Girassol da fila', texto: 'girassol na organização' });
  await conversa({ nome: 'Girassol de outra pessoa', texto: 'girassol', responsavel: ctx.ids.advogado });
  assert.deepEqual(nomes(await buscar(ANA, 'girassol')), ['Girassol da fila', 'Girassol de outra pessoa', 'Sigilo pessoal']);
  assert.deepEqual(nomes(await buscar(P.so_meus, 'girassol')), ['Girassol da fila']);
  for (const [quem, s] of Object.entries(P)) {
    assert.ok(!nomes(await buscar(s, 'girassol')).includes('Sigilo pessoal'), quem);
    assert.deepEqual(nomes(await buscar(s, 'girassol', ctx.pessoal)), [], quem);
  }
  assert.deepEqual(nomes(await buscar(BIA, 'girassol')), [], 'outro escritório');
});

test('busca: quem não lê resumo de processo não acha a conversa pelo texto do resumo', async () => {
  await conversa({ nome: 'Resumo pela IA', direcao: 'saida', autor: 'ia', texto: 'No processo houve sentença homologatória' });
  await conversa({ nome: 'Resumo marcado', direcao: 'saida', autor: 'equipe', resumo: true, texto: 'sentença homologatória no seu caso' });
  await conversa({ nome: 'Contato falou', texto: 'saiu a sentença homologatória?' });
  assert.deepEqual(nomes(await buscar(ANA, 'homologatoria')), ['Contato falou', 'Resumo marcado', 'Resumo pela IA']);
  assert.deepEqual(nomes(await buscar(P.secretaria, 'homologatoria')), ['Contato falou']);
  // pelo nome ela continua achando, com a prévia escondida e sem trecho
  const r = await buscar(P.secretaria, 'resumo pela');
  assert.deepEqual([r.conversas[0].ultima_mensagem, r.conversas[0].trecho], ['[resumo do processo]', null]);
});

test('busca: passa das 200 e avisa que há mais', async () => {
  const r = await buscar(ANA, 'volume');
  assert.deepEqual([r.conversas.length, r.mais], [200, true]);
});

// o corte das 200 vem DEPOIS do alcance do cargo: conversas de outra pessoa não empurram para fora a que se pode ver
test('busca: as 200 são contadas só entre as que o cargo alcança', async () => {
  await conversa({ nome: 'Alcance antiga', texto: 'escondidinha', minutos: 100000 });
  for (let i = 0; i < 201; i++) await conversa({ nome: `Alheia ${i}`, texto: 'escondidinha', responsavel: ctx.ids.advogado });
  const r = await buscar(P.so_meus, 'escondidinha');
  assert.deepEqual([nomes(r), r.mais], [['Alcance antiga'], false]);
});
