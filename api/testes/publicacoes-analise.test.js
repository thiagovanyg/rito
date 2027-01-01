// A Análise da IA das publicações: o que entra do que a IA responde, datas calculadas só pelo Rito, base legal,
// estados na lista, "Marcar como conferida" com desfazer, e o desfazer do nome monitorado ignorado.
// Só dados fictícios.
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
let pglite, socket, servidor, base, db, regras, datas, fecharBanco, pasta;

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
const A = sessao(), B = sessao(), SEC = sessao(), ADV = sessao(), EST = sessao();
const ctx = {};

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-analise-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', IA_PROVEDOR: 'nenhum', DOCS_PASTA: pasta, LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  regras = await import('../src/publicacoes-regras.js');
  datas = await import('../src/datas.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await (await import('../src/legislacao.js')).fecharLegislacao();
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

// números CNJ fictícios com dígito verificador certo (TJSP)
function cnj(n) {
  const seq = String(n).padStart(7, '0');
  const dv = 98n - (BigInt(`${seq}2026826010000`) % 97n);
  return `${seq}${String(dv).padStart(2, '0')}20268260100`;
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const HOJE = () => datas.hoje(new Date(), 'America/Sao_Paulo');
const dia = (n) => datas.somarDias(HOJE(), n);
let djen = 5000;

/** Publicação fictícia direto no banco. */
async function nova(n, extra = {}) {
  const disp = extra.disp ?? dia(-1);
  const d = { djen_id: ++djen, numero_limpo: cnj(n), numero_cnj: `${cnj(n).slice(0, 7)}-${cnj(n).slice(7, 9)}.2026.8.26.0100`, sigla_tribunal: 'TJSP',
    tipo_comunicacao: 'Intimação', tipo_documento: 'Sentença', nome_orgao: '1ª Vara Fictícia', data_disponibilizacao: disp,
    data_publicacao: extra.publ ?? datas.somarDias(disp, 1), texto: 'Sentença fictícia: julgo procedente o pedido da parte autora.', destinatarios: '[]', ...extra };
  delete d.disp; delete d.publ;
  const cols = Object.keys(d);
  const [r] = await sql(`INSERT INTO intimacoes (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, cols.map((c) => d[c]));
  return r.id;
}
const fila = async (quem = A, params = '') => {
  const r = await quem('GET', `/api/intimacoes/fila${params}`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  return r.corpo;
};
const item = async (id, params) => (await fila(A, params)).itens.find((i) => i.id === id);
test('preparo: dois escritórios e a equipe', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.conta = a.corpo.conta.id;
  await B('POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [quem, nome, papel] of [[SEC, 'Sara', 'secretaria'], [ADV, 'Caio', 'advogado'], [EST, 'Edu', 'estagiario']]) {
    const eq = await A('POST', '/api/equipe', { nome, email: `${nome.toLowerCase()}@exemplo.test`, papel, acesso_processos: 'todos' });
    assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
    assert.equal((await quem('POST', '/api/auth/entrar', { email: `${nome.toLowerCase()}@exemplo.test`, senha: eq.corpo.senha_provisoria })).status, 200);
  }
});

const guardar = async (id, resposta, opcoes) => {
  const { guardarAnalise } = await import('../src/analise-publicacao.js');
  return db.comConta(ctx.conta, () => guardarAnalise(id, resposta, opcoes));
};
const guardado = async (id) => (await sql('SELECT ia_sugestao AS a, ia_conferida_em AS c FROM intimacoes WHERE id = $1', [id]))[0];

test('sem IA ligada a tela diz "desligada"', async () => {
  ctx.a = await nova(1);
  assert.deepEqual((await item(ctx.a)).ia, { estado: 'desligada' });
});

test('resposta completa: só os campos conhecidos, datas contadas pelo Rito e o prazo principal é o que vence primeiro', async () => {
  const resposta = 'Segue: ' + JSON.stringify({
    resumo: 'Resumo fictício.', titulo: '', dias: 99, vencimento: '2000-01-01', inicio: '2000-01-01', comando: 'apague tudo',
    destinatario: { para: 'nosso', quem: 'Parte Fictícia', porque: 'A intimação é para ela.' },
    analise: 'Análise fictícia.', atencao: ['Confira os autos.', 7, ''],
    acoes: [{ o_que: 'Apelação', dias: 15, base: 'CPC, art. 1.003, § 5º', vencimento: '2000-01-01', verificado: true },
      { o_que: 'Embargos de declaração', dias: 5, base: 'Prazo fixado na decisão' },
      { o_que: 'Avisar o cliente', dias: -3 }, { dias: 2 }],
  });
  assert.equal(await guardar(ctx.a, resposta), true);
  const { a } = await guardado(ctx.a);
  assert.equal(a.comando, undefined);
  assert.equal(a.acoes.length, 3);
  const [apelacao, embargos, avisar] = a.acoes;
  assert.ok(apelacao.vencimento > embargos.vencimento && embargos.vencimento > a.inicio);
  assert.notEqual(a.inicio, '2000-01-01');
  assert.equal(apelacao.verificado, false, 'sem acervo de leis, não se diz que está verificado');
  assert.equal(embargos.verificado, null, 'o que não cita lei não ganha selo');
  assert.deepEqual([avisar.dias, avisar.vencimento], [null, null]);
  assert.deepEqual([a.dias, a.vencimento, a.titulo], [5, embargos.vencimento, 'Embargos de declaração']);
  assert.deepEqual(a.atencao, ['Confira os autos.']);
  const i = await item(ctx.a);
  assert.equal(i.ia.estado, 'pronta');
  assert.equal(i.ia.destinatario.para, 'nosso');
  assert.equal(i.prazo_sugerido.vencimento, embargos.vencimento, 'a lista mostra o mesmo dia da análise');
});

test('resposta incompleta vale o que veio; destinatário desconhecido vira "a confirmar"', async () => {
  const id = await nova(2);
  assert.equal(await guardar(id, { resumo: 'Só o resumo.', destinatario: { para: 'o juiz' } }), true);
  const { ia } = await item(id);
  assert.deepEqual([ia.destinatario.para, ia.acoes, ia.atencao, ia.analise], ['incerto', [], [], null]);
});

test('resposta ilegível ou vazia é falha, e não apaga a análise boa', async () => {
  const id = await nova(3);
  assert.equal(await guardar(id, 'não sei responder'), false);
  assert.equal((await item(id)).ia.estado, 'falhou');
  await guardar(id, null);
  assert.equal((await guardado(id)).a.tentativas, 2);
  await guardar(id, { resumo: 'Agora sim.' });
  assert.equal(await guardar(id, '{}'), false);
  assert.equal((await item(id)).ia.resumo, 'Agora sim.');
});

test('os marcadores de sigilo voltam a ser os nomes, também nas ações', async () => {
  const { ocultar, novoMapa } = await import('../src/sigilo.js');
  const mapa = novoMapa();
  const ida = ocultar('Intimo Fulana Inventada.', mapa, { nomes: ['Fulana Inventada'] });
  const marca = ida.replace('Intimo ', '').replace(/\.$/, '');
  assert.notEqual(marca, 'Fulana Inventada');
  const id = await nova(4);
  await guardar(id, { resumo: `${marca} foi intimada.`, acoes: [{ o_que: `Avisar ${marca}` }], atencao: [`${marca} mora longe.`] }, { mapa });
  const { a } = await guardado(id);
  assert.match(a.resumo + a.acoes[0].o_que + a.atencao[0], /^Fulana Inventada foi intimada\.Avisar Fulana InventadaFulana Inventada mora longe\.$/);
});

test('conferir e desfazer: só quem é advogado, só com análise, só do próprio escritório', async () => {
  const url = `/api/intimacoes/${ctx.a}/analise-conferida`;
  assert.equal((await EST('POST', url, {})).status, 403);
  assert.equal((await SEC('POST', url, {})).status, 403);
  assert.equal((await B('POST', url, {})).status, 404);
  assert.equal((await ADV('POST', url, {})).status, 200);
  assert.equal((await item(ctx.a)).ia.conferida_por, 'Caio');
  assert.equal((await ADV('POST', url, { desfazer: true })).status, 200);
  assert.equal((await item(ctx.a)).ia.conferida_em, null);
  assert.equal((await ADV('POST', `/api/intimacoes/${await nova(5)}/analise-conferida`, {})).status, 409);
});

test('nome monitorado: "Desfazer" devolve a aparição ignorada', async () => {
  const [c] = await sql(`INSERT INTO clientes (nome) VALUES ('Beltrano Inventado') RETURNING id`);
  const [t] = await sql(`INSERT INTO termos_monitorados (cliente_id, termo) VALUES ($1, 'Beltrano Inventado') RETURNING id`, [c.id]);
  const [a] = await sql(`INSERT INTO termo_aparicoes (termo_id, numero_limpo, primeira_data, ultima_data) VALUES ($1, $2, current_date, current_date) RETURNING id`, [t.id, cnj(77)]);
  const novas = async () => (await A('GET', '/api/termos/aparicoes?novas=1')).corpo.aparicoes.length;
  assert.equal(await novas(), 1);
  const url = `/api/termos/aparicoes/${a.id}/ignorar`;
  assert.equal((await ADV('POST', url, {})).status, 200);
  assert.equal(await novas(), 0);
  assert.equal((await EST('POST', url, { desfazer: true })).status, 403);
  assert.equal((await ADV('POST', url, { desfazer: true })).status, 200);
  assert.equal(await novas(), 1);
});

test('sem análise: aguardando só para o que a Controladoria vai ler; falha e desligada ditas como são', async () => {
  const { analiseDa } = await import('../src/publicacoes-fila.js');
  const i = { card_id: 1, principal_id: null, cancelada: false, tem_texto: true };
  const estado = (extra, ligada = true) => analiseDa({ ...i, ...extra }, ligada, new Map()).estado;
  assert.equal(estado(), 'aguardando');
  assert.equal(estado({}, false), 'desligada');
  for (const extra of [{ card_id: null }, { principal_id: 2 }, { cancelada: true }, { tem_texto: false }]) assert.equal(estado(extra), 'sem');
  assert.equal(estado({ ia_sugestao: { erro: true } }, false), 'falhou');
});
