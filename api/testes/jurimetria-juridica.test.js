// Jurimetria jurídica (E07c): números certos com dados inventados, isolamento entre escritórios, processos que a
// pessoa não vê, segredo de justiça (nenhum nome) e cargo sem permissão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { hoje as hojeLocal } from '../src/datas.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, jur, fecharBanco, pasta;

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
const A = sessao(), B = sessao(), ADV = sessao(), EST = sessao(), SEC = sessao();
const ctx = {};

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-jurimetria-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', IA_PROVEDOR: 'nenhum', DOCS_PASTA: pasta, LIMITE_ESCRITA_MIN: '0',
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  jur = await import('../src/jurimetria-juridica.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pasta) fs.rmSync(pasta, { recursive: true, force: true });
});

// mesmo "hoje" do sistema (horário do Brasil); em UTC o teste quebrava entre 21h e meia-noite
const dia = (n) => hojeLocal(new Date(Date.now() + n * 86400000));
const sql = async (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const um = async (texto, vals) => (await sql(texto, vals))[0].id;

test('contas puras: meses e nomes repetidos', () => {
  assert.equal(jur.somarMeses('2026-01', -1), '2025-12');
  assert.equal(jur.somarMeses('2026-12', 2), '2027-02');
  assert.deepEqual(jur.maisFrequentes([
    { nome: 'José  Exemplo', processo_id: 1 }, { nome: 'JOSE EXEMPLO', processo_id: 1 }, { nome: 'jose exemplo', processo_id: 2 },
    { nome: 'Outra Parte', processo_id: 3 }, { nome: ' ', processo_id: 4 },
  ]), [{ nome: 'José Exemplo', n: 2 }, { nome: 'Outra Parte', n: 1 }]);
});

test('preparo: dois escritórios e dados inventados', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.conta = a.corpo.conta.id;
  await B('POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'davi@exemplo.test'], [EST, 'estagiario', 'eva@exemplo.test'], [SEC, 'secretaria', 'sara@exemplo.test']]) {
    const eq = await A('POST', '/api/equipe', { nome: email.split('@')[0], email, papel });
    assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
    await s('POST', '/api/auth/entrar', { email, senha: eq.corpo.senha_provisoria });
  }
  [ctx.adv] = (await sql("SELECT id FROM usuarios WHERE email = 'davi@exemplo.test'")).map((l) => l.id);
  ctx.oab = await um("INSERT INTO oabs_monitoradas (numero, uf, usuario_id) VALUES ('111', 'SP', $1) RETURNING id", [ctx.adv]);

  const processo = (n, extra = {}) => um(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, classe, orgao_julgador, nivel_sigilo, responsavel_id)
    VALUES ($1, $1, $2, 8, $3, '1ª Vara Exemplo', $4, $5) RETURNING id`,
  [String(n).padStart(20, '0'), extra.tribunal || 'tjam', 'Procedimento Comum', extra.sigilo || 0, extra.responsavel || null]);
  const p1 = await processo(1, { responsavel: ctx.adv });
  const p2 = await processo(2, { tribunal: 'trt11' });
  const sigiloso = await processo(3, { sigilo: 2 });
  const parte = (p, polo, nome) => sql('INSERT INTO processo_partes (processo_id, polo, nome) VALUES ($1, $2, $3)', [p, polo, nome]);
  await parte(p1, 'AT', 'Autora Visível'); await parte(p1, 'PA', 'Banco Exemplo');
  await parte(p2, 'PA', 'Banco Exemplo');
  await parte(sigiloso, 'AT', 'Nome Sigiloso'); await parte(sigiloso, 'PA', 'Réu Sigiloso');
  const cliente = await um("INSERT INTO clientes (nome) VALUES ('Cliente Sigiloso') RETURNING id");
  await sql("INSERT INTO processo_clientes (processo_id, cliente_id, polo) VALUES ($1, $2, 'ativo')", [sigiloso, cliente]);

  let n = 0;
  const intimacao = (processoId, extra = {}) => um(`INSERT INTO intimacoes (djen_id, numero_limpo, processo_id, oab_id, tipo_comunicacao,
      data_disponibilizacao, destinatarios, ia_sugestao, lida_em)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
  [++n, String(n).padStart(20, '0'), processoId, extra.oab ?? null, extra.tipo || 'Intimação', extra.data || dia(-2),
    JSON.stringify(extra.destinatarios || []), extra.ia ? JSON.stringify(extra.ia) : null, extra.lida ? new Date() : null]);
  const i1 = await intimacao(p1, { oab: ctx.oab, ia: { dias: 15 } });
  await intimacao(p2, { tipo: 'Pauta', lida: true, destinatarios: [{ nome: 'Autora Visível', polo: 'A' }] });
  await intimacao(sigiloso, { destinatarios: [{ nome: 'Outro Sigiloso', polo: 'P' }] });
  await intimacao(null, { destinatarios: [{ nome: 'Sem Processo', polo: 'A' }] });

  const prazo = (p, venc, extra = {}) => sql(`INSERT INTO prazos (processo_id, intimacao_id, descricao, dias, dias_uteis, vencimento, responsavel_id, situacao)
    VALUES ($1, $2, 'Prazo exemplo', $3, $4, $5, $6, $7)`,
  [p, extra.intimacao ?? null, extra.dias ?? null, extra.uteis ?? true, venc, extra.responsavel ?? null, extra.situacao || 'aberto']);
  await prazo(p1, dia(-3), { dias: 15, responsavel: ctx.adv });
  await prazo(p2, dia(1), { dias: 5, uteis: false });
  await prazo(p2, dia(4));
  await prazo(null, dia(30), { situacao: 'aberto' });
  await prazo(p2, dia(-9), { situacao: 'cumprido' });
  ctx.i1 = i1; ctx.p1 = p1;

  await sql("INSERT INTO compromissos (tipo, inicio) VALUES ('audiencia', now()), ('atendimento', now())");
  await sql("INSERT INTO compromissos (tipo, inicio, situacao) VALUES ('audiencia', now(), 'cancelado')");
});

test('números do dono', async () => {
  const r = await A('GET', '/api/jurimetria/juridica');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const c = r.corpo;
  assert.deepEqual(c.atencao, { prazos_abertos: 4, vencem_2_dias: 1, vencidos: 1, conferidos: 4, so_ia: 1, nao_lidas: 3 });
  assert.equal(c.processos.n, 3);
  assert.equal(c.processos.sigilosos, 1);
  assert.deepEqual(c.processos.por_tribunal, [{ nome: 'TJAM', n: 2 }, { nome: 'TRT11', n: 1 }]);
  assert.deepEqual(c.publicacoes.por_tipo, [{ nome: 'Intimação', n: 3 }, { nome: 'Pauta', n: 1 }]);
  assert.equal(c.publicacoes.por_mes.length, 12);
  assert.equal(c.publicacoes.por_mes.reduce((s, m) => s + m.publicacoes, 0), 4);
  assert.equal(c.publicacoes.por_mes.reduce((s, m) => s + m.intimacoes, 0), 3);
  assert.deepEqual(c.prazos.urgencia, { vencidos: 1, hoje: 0, amanha: 1, ate_3: 0, mais_de_3: 2, sem_data: 0 });
  assert.deepEqual(c.prazos.contagem, { uteis: 1, corridos: 1 });
  assert.deepEqual(c.prazos.origem, { ia_conferida: 0, publicacao: 0, andamento: 0, manual: 5, cartao: 0, so_ia: 1 });
  assert.equal(c.audiencias.length, 13);
  assert.equal(c.audiencias[6].n, 1);
  assert.deepEqual(c.autores, [{ nome: 'Autora Visível', n: 2 }]);
  assert.deepEqual(c.reus, [{ nome: 'Banco Exemplo', n: 2 }]);
  assert.doesNotMatch(JSON.stringify(c), /Sigiloso|Sem Processo/);
});

test('filtro por OAB vale para o "Atenção agora"; OAB de fora não existe', async () => {
  const r = await A('GET', `/api/jurimetria/juridica?oab=${ctx.oab}`);
  // o prazo do(a) advogado(a) da OAB e a publicação que chegou por ela
  assert.deepEqual(r.corpo.atencao, { prazos_abertos: 1, vencem_2_dias: 0, vencidos: 1, conferidos: 1, so_ia: 1, nao_lidas: 1 });
  assert.equal(r.corpo.processos.n, 3);
  assert.equal((await B('GET', `/api/jurimetria/juridica?oab=${ctx.oab}`)).status, 404);
});

test('sugestão da IA conferida vira "conferido", não "só da IA"', async () => {
  await sql(`INSERT INTO prazos (processo_id, intimacao_id, descricao, vencimento) VALUES ($1, $2, 'Da publicação', $3)`, [ctx.p1, ctx.i1, dia(20)]);
  await sql('UPDATE intimacoes SET ia_conferida_em = now() WHERE id = $1', [ctx.i1]);
  const c = (await A('GET', `/api/jurimetria/juridica?oab=${ctx.oab}`)).corpo;
  assert.equal(c.atencao.so_ia, 0);
  assert.equal(c.prazos.origem.ia_conferida, 1);
  assert.equal(c.prazos.origem.so_ia, 0);
});

test('outro escritório não vê nada deste', async () => {
  const c = (await B('GET', '/api/jurimetria/juridica')).corpo;
  assert.equal(c.processos.n, 0);
  assert.equal(c.atencao.prazos_abertos, 0);
  assert.equal(c.atencao.nao_lidas, 0);
  assert.deepEqual([c.autores, c.reus, c.oabs, c.publicacoes.por_tipo], [[], [], [], []]);
});

test('quem só vê processos selecionados conta e lê nomes só dos seus', async () => {
  await sql("UPDATE usuarios SET acesso_processos = 'selecionados' WHERE id = $1", [ctx.adv]);
  const c = (await ADV('GET', '/api/jurimetria/juridica')).corpo;
  assert.equal(c.processos.n, 1);
  assert.deepEqual(c.autores, [{ nome: 'Autora Visível', n: 1 }]);
  assert.deepEqual(c.reus, [{ nome: 'Banco Exemplo', n: 1 }]);
});

test('só advogado: estagiária e secretária não veem', async () => {
  assert.equal((await EST('GET', '/api/jurimetria/juridica')).status, 403);
  assert.equal((await SEC('GET', '/api/jurimetria/juridica')).status, 403);
});

test('cargo sem Relatórios (ou sem Processos) não vê', async () => {
  const criar = async (nome, modulos) => {
    const r = await A('POST', '/api/cargos', { nome, papel_base: 'advogado', permissoes: { modulos, alcance: 'escritorio' } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.cargo.id;
  };
  const usar = async (cargo) => assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.adv, cargo_id: cargo })).status, 200);
  const pedir = () => ADV('GET', '/api/jurimetria/juridica');
  await usar(await criar('Sem relatórios', { processos: ['ver'], intimacoes: ['ver'] }));
  assert.equal((await pedir()).status, 403);
  await usar(await criar('Só relatórios', { relatorios: ['ver'] }));
  assert.equal((await pedir()).status, 403);
  await usar(await criar('Completo', { relatorios: ['ver'], processos: ['ver'], intimacoes: ['ver'] }));
  const r = await pedir();
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(typeof r.corpo.processos.n, 'number'); // cargo sem "ver valores" não pode apagar as quantidades
  assert.equal(typeof r.corpo.processos.por_tribunal[0]?.n, 'number');
});

test('urgência separa hoje, amanhã, 2 a 3 dias e mais de 3 dias, como a régua de cores do painel', async () => {
  const antes = (await A('GET', '/api/jurimetria/juridica')).corpo.prazos.urgencia;
  for (const n of [0, 2, 3, 4]) await sql(`INSERT INTO prazos (descricao, vencimento) VALUES ('Faixa', $1)`, [dia(n)]);
  const depois = (await A('GET', '/api/jurimetria/juridica')).corpo.prazos.urgencia;
  assert.deepEqual(depois, { ...antes, hoje: antes.hoje + 1, ate_3: antes.ate_3 + 2, mais_de_3: antes.mais_de_3 + 1 });
});
