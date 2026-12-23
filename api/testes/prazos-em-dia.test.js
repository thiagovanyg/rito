// E14b parte 1: uma só conta de "prazos em dia" (Radar, Jurimetria e Relatórios) e a recusa à secretaria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, dia;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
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
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { hoje, somarDias } = await import('../src/datas.js');
  dia = (n) => somarDias(hoje(), n);
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao(); // dono do escritório A
const B = sessao(); // dono do escritório B
const SEC = sessao(); // secretaria do A
const EST = sessao(); // estagiária do A
const ctx = {};

async function prazo(descricao, vencimento) {
  const r = await A('POST', '/api/prazos', { descricao, vencimento });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.prazo.id;
}
// direto no banco, por fora das regras de isolamento (só para o teste)
async function comoDono(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}
// cumprido num dia escolhido (a rota só grava "agora")
async function cumpridoEm(id, quando) {
  await comoDono(`UPDATE prazos SET situacao = 'cumprido', cumprido_em = ($2::date + time '12:00') WHERE id = $1`, [id, quando]);
}
async function tresTelas() {
  const radar = await A('GET', '/api/prazos/em-dia');
  const juri = await A('GET', '/api/jurimetria');
  const rel = await A('GET', `/api/relatorios?de=${dia(-300)}&ate=${dia(-200)}`); // período que não tem nada: a conta não muda
  assert.deepEqual([radar.status, juri.status, rel.status], [200, 200, 200], JSON.stringify([radar.corpo, juri.corpo, rel.corpo]));
  const n = radar.corpo.em_dia.percentual;
  assert.equal(juri.corpo.prazos.pct_no_prazo, n, 'Jurimetria mostra o mesmo número do Radar');
  assert.equal(rel.corpo.prazos.taxa_no_prazo, n, 'Relatórios mostra o mesmo número do Radar');
  return radar.corpo.em_dia;
}

test('preparação: dois escritórios, secretaria e estagiária', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, papel, email] of [[SEC, 'secretaria', 'sec@alfa.test'], [EST, 'estagiario', 'est@alfa.test']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await s('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
});

test('sem prazo para contar, o número é vazio (nunca 100%)', async () => {
  await prazo('Ainda vai vencer', dia(5));
  await prazo('Vence hoje, em aberto', dia(0));
  const d = await tresTelas();
  assert.equal(d.percentual, null);
  assert.equal(d.total, 0);
  assert.equal(d.abaixo_da_meta, false);
});

test('8 no prazo, 1 com atraso e 1 vencido aberto = 80%, abaixo da meta de 90%', async () => {
  for (let i = 1; i <= 8; i++) await cumpridoEm(await prazo(`No prazo ${i}`, dia(-i)), dia(-i));
  await cumpridoEm(await prazo('Com atraso', dia(-10)), dia(-8));
  ctx.esquecido = await prazo('Vencido há 60 dias, em aberto', dia(-60));
  await cumpridoEm(await prazo('Cumprido e antigo, fora dos 30 dias', dia(-45)), dia(-45));

  const d = await tresTelas();
  assert.deepEqual([d.no_prazo, d.com_atraso, d.perdidos, d.vencidos_abertos, d.total], [8, 1, 0, 1, 10]);
  assert.equal(d.percentual, 80);
  assert.equal(d.meta, 90);
  assert.equal(d.abaixo_da_meta, true);
});

test('perdido conta contra; 90% já não está abaixo da meta', async () => {
  const perdido = await prazo('Perdido', dia(-3));
  assert.equal((await A('POST', `/api/prazos/${perdido}/perdido`, {})).status, 200);
  assert.equal((await tresTelas()).percentual, 72.7); // 8 de 11

  for (let i = 1; i <= 19; i++) await cumpridoEm(await prazo(`Mais um no prazo ${i}`, dia(-2)), dia(-2));
  const d = await tresTelas(); // 27 de 30
  assert.equal(d.percentual, 90);
  assert.equal(d.abaixo_da_meta, false);
});

test('cumprir e desfazer (reabrir) ficam na auditoria', async () => {
  const antes = (await tresTelas()).percentual;
  assert.equal((await A('POST', `/api/prazos/${ctx.esquecido}/cumprir`, {})).status, 200);
  const r = await A('POST', `/api/prazos/${ctx.esquecido}/reabrir`, {});
  assert.equal(r.status, 200);
  assert.equal(r.corpo.prazo.situacao, 'aberto');
  assert.equal((await tresTelas()).percentual, antes);
  const acoes = (await comoDono(`SELECT acao FROM auditoria WHERE acao IN ('prazo.cumprir', 'prazo.reabrir') ORDER BY id`)).map((x) => x.acao);
  assert.deepEqual(acoes.slice(-2), ['prazo.cumprir', 'prazo.reabrir']);
});

test('desfazer a reabertura devolve a data original do cumprimento', async () => {
  const lerPrazo = async (id) => (await comoDono(`SELECT situacao, cumprido_em, cumprido_por, antes_de_reabrir FROM prazos WHERE id = ${id}`))[0];
  const id = await prazo('Reaberto sem querer', dia(-5));
  await cumpridoEm(id, dia(-6)); // no prazo; se o desfazer gravasse a data de hoje, viraria atraso
  await comoDono(`UPDATE prazos SET cumprido_por = (SELECT id FROM usuarios WHERE email = 'ana@alfa.test') WHERE id = ${id}`);
  const original = await lerPrazo(id);
  assert.ok(original.cumprido_por);
  const antes = await tresTelas();
  const ir = (s, acao, corpo = {}) => s('POST', `/api/prazos/${id}/${acao}`, corpo);

  assert.equal((await ir(A, 'reabrir')).corpo.prazo.situacao, 'aberto');
  assert.equal((await ir(A, 'reabrir')).status, 200, 'clique repetido não perde o que foi guardado');
  assert.equal((await ir(B, 'desfazer-reabertura')).status, 404, 'outro escritório não alcança');
  for (const s of [EST, SEC]) assert.equal((await ir(s, 'desfazer-reabertura')).status, 403, 'só advogado');
  const r = await ir(A, 'desfazer-reabertura', { cumprido_em: '2020-01-01' }); // data mandada pela tela é ignorada
  assert.equal(r.status, 200);
  const voltou = await lerPrazo(id);
  assert.equal(voltou.situacao, 'cumprido');
  assert.equal(new Date(voltou.cumprido_em).getTime(), new Date(original.cumprido_em).getTime());
  assert.equal(voltou.cumprido_por, original.cumprido_por);
  assert.equal((await tresTelas()).no_prazo, antes.no_prazo);
  assert.equal((await ir(A, 'desfazer-reabertura')).status, 409, 'só vale uma vez');

  // adiado depois de reaberto: o vencimento é outro, não dá mais para desfazer
  await ir(A, 'reabrir');
  assert.equal((await ir(A, 'adiar', { vencimento: dia(5), motivo: 'teste' })).status, 200);
  assert.equal((await ir(A, 'desfazer-reabertura')).status, 409);

  // marcado como perdido também volta como estava
  const p = await prazo('Perdido reaberto', dia(-3));
  for (const acao of ['perdido', 'reabrir', 'desfazer-reabertura']) assert.equal((await A('POST', `/api/prazos/${p}/${acao}`, {})).status, 200);
  assert.equal((await lerPrazo(p)).situacao, 'perdido');
  const acoes = await comoDono(`SELECT acao FROM auditoria WHERE acao = 'prazo.desfazer-reabertura' AND entidade_id = '${id}'`);
  assert.equal(acoes.length, 1);
});

test('o outro escritório não entra na conta', async () => {
  const r = await B('GET', '/api/prazos/em-dia');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.em_dia.total, 0);
  assert.equal(r.corpo.em_dia.percentual, null);
});

test('secretaria: a API recusa ver, contar, cumprir e reabrir prazo', async () => {
  for (const [metodo, caminho] of [
    ['GET', '/api/prazos'], ['GET', '/api/prazos/em-dia'],
    ['POST', `/api/prazos/${ctx.esquecido}/cumprir`], ['POST', `/api/prazos/${ctx.esquecido}/reabrir`],
  ]) {
    assert.equal((await SEC(metodo, caminho, metodo === 'POST' ? {} : undefined)).status, 403, `${metodo} ${caminho}`);
  }
  const [z] = await comoDono('SELECT situacao FROM prazos WHERE id = $1', [ctx.esquecido]);
  assert.equal(z.situacao, 'aberto', 'nada mudou');
  // o sino dela não fala de prazo
  const sino = await SEC('GET', '/api/notificacoes');
  assert.equal(sino.status, 200);
  assert.equal(sino.corpo.itens.filter((x) => x.tipo === 'prazo').length, 0);
  assert.ok((await A('GET', '/api/notificacoes')).corpo.itens.some((x) => x.tipo === 'prazo'), 'o do dono continua falando');
  // no Radar dela o prazo não traz conteúdo nem ação
  const radar = await SEC('GET', '/api/radar?de=todos');
  for (const i of (radar.corpo.itens || []).filter((x) => x.tipo === 'prazo')) {
    assert.equal(i.titulo, 'Prazo');
    assert.deepEqual(i.acoes, []);
  }
});

test('estagiária vê o número, mas não cumpre', async () => {
  assert.equal((await EST('GET', '/api/prazos/em-dia')).status, 200);
  assert.equal((await EST('POST', `/api/prazos/${ctx.esquecido}/cumprir`, {})).status, 403);
});

test('vigilância do DJEN: diz o período coberto por OAB; sem consulta que deu certo, nada é coberto', async () => {
  let r = await A('GET', '/api/publicacoes/vigilancia');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.vigilancia.oabs, []);
  assert.equal(r.corpo.vigilancia.automatica, false); // MONITOR=0 neste teste

  const [{ conta_id }] = await comoDono(`SELECT conta_id FROM usuarios WHERE email = 'ana@alfa.test'`);
  const [o] = await comoDono(`INSERT INTO oabs_monitoradas (conta_id, numero, uf, ultimo_erro) VALUES ($1, '12345', 'SP', 'HTTP 403') RETURNING id`, [conta_id]);
  r = await A('GET', '/api/publicacoes/vigilancia');
  assert.deepEqual([r.corpo.vigilancia.oabs[0].desde, r.corpo.vigilancia.oabs[0].ate, r.corpo.vigilancia.oabs[0].erro], [null, null, 'HTTP 403']);

  await comoDono(`UPDATE oabs_monitoradas SET ultima_data = $2, consultado_em = now(), ultimo_erro = NULL WHERE id = $1`, [o.id, dia(-2)]);
  await comoDono(`INSERT INTO consultas_publicacao (conta_id, tipo, alvo_id, rotulo, ok, novas) VALUES ($1, 'oab', $2, 'OAB 12345/SP', true, 0)`, [conta_id, o.id]);
  r = await A('GET', '/api/publicacoes/vigilancia');
  const v = r.corpo.vigilancia.oabs[0];
  assert.deepEqual([v.desde, v.ate], [dia(-30), dia(-2)]); // hoje e ontem ficam como "não consultado"

  assert.equal((await B('GET', '/api/publicacoes/vigilancia')).corpo.vigilancia.oabs.length, 0, 'outro escritório não vê');
  assert.equal((await SEC('GET', '/api/publicacoes/vigilancia')).status, 403);
});
