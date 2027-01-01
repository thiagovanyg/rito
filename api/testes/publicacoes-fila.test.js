// A fila da tela Publicações: contagem igual à do Painel, o mesmo vencimento na lista, no "Calcular" e ao salvar,
// texto sem código de página, "Desfazer", travas, limpeza da fila antiga, cargos e isolamento entre escritórios.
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
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-fila-'));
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
const quantosPrazos = async (id) => (await sql('SELECT count(*)::int AS n FROM prazos WHERE intimacao_id = $1', [id]))[0].n;

test('preparo: dois escritórios e a equipe', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.conta = a.corpo.conta.id;
  ctx.dono = a.corpo.usuario.id;
  await B('POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  for (const [quem, nome, papel] of [[SEC, 'Sara', 'secretaria'], [ADV, 'Caio', 'advogado'], [EST, 'Edu', 'estagiario']]) {
    const eq = await A('POST', '/api/equipe', { nome, email: `${nome.toLowerCase()}@exemplo.test`, papel, acesso_processos: 'todos' });
    assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
    assert.equal((await quem('POST', '/api/auth/entrar', { email: `${nome.toLowerCase()}@exemplo.test`, senha: eq.corpo.senha_provisoria })).status, 200);
    ctx[papel] = eq.corpo.usuario.id;
  }
});

test('texto para ler: sem código de página; a decisão de repetida não muda', () => {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{color:red}</style></head><body><!-- x --><p>Fica a parte intimada sobre a contesta&ccedil;&atilde;o.</p><script>alert(1)</script></body></html>';
  assert.equal(regras.textoParaLer(html), 'Fica a parte intimada sobre a contestação.');
  assert.equal(regras.textoParaLer('<style>.a{}'), '');
  assert.equal(regras.textoParaLer('Art. 5 < 10 e 20 > 3'), 'Art. 5 < 10 e 20 > 3');
  // normalizar e textoLimpo decidem o que é repetido: continuam iguais
  assert.equal(regras.textoLimpo('<style>a</style>oi'), 'a oi');
  assert.ok(regras.normalizar(html).includes('body{color:red}'));
});

test('lista: só o que falta resolver, de qualquer data, com cliente, sugestão e texto limpo', async () => {
  const cli = await A('POST', '/api/clientes', { nome: 'Maria Fictícia', tipo_pessoa: 'PF' });
  assert.equal(cli.status, 201, JSON.stringify(cli.corpo));
  const proc = await A('POST', '/api/processos', { numero_cnj: cnj(1), cliente_ids: [cli.corpo.cliente.id], polo: 'ativo' });
  assert.ok(proc.status < 300, JSON.stringify(proc.corpo));
  ctx.processo = proc.corpo.processo.id;
  ctx.a = await nova(1, { processo_id: ctx.processo, disp: dia(-200), destinatarios: JSON.stringify([{ nome: 'Maria Fictícia', polo: 'A' }, { nome: 'Banco Exemplo', polo: 'P' }]),
    texto: '<!DOCTYPE html><html><head><style>p{}</style></head><body><p>Sentença fictícia antiga.</p></body></html>' });
  ctx.b = await nova(2);
  await nova(3, { lida_em: new Date().toISOString() });
  await nova(4, { cancelada: true });
  const r = await fila();
  assert.equal(r.total, 2);
  const a = r.itens.find((i) => i.id === ctx.a);
  assert.deepEqual(a.clientes.map((c) => c.nome), ['Maria Fictícia']);
  assert.equal(a.contraria, 'Banco Exemplo');
  assert.equal(a.resumo, 'Sentença fictícia antiga.');
  assert.equal(a.situacao, null);
  assert.equal(a.prazo_sugerido.descricao, 'Apelação');
  assert.equal(a.prazo_sugerido.certeza, 'regra');
  assert.equal(r.itens.find((i) => i.id === ctx.b).situacao, 'processo');
  const detalhe = (await A('GET', `/api/intimacoes/${ctx.a}`)).corpo;
  assert.equal(detalhe.intimacao.texto, 'Sentença fictícia antiga.');
  assert.equal(detalhe.prazo_sugerido.vencimento, a.prazo_sugerido.vencimento);
  const antiga = (await A('GET', '/api/intimacoes?limite=500')).corpo.intimacoes.find((i) => i.id === ctx.a);
  assert.equal(antiga.resumo, 'Sentença fictícia antiga.');
  // o número do Painel é o mesmo da lista (a cancelada não conta em nenhum dos dois)
  const painel = (await A('GET', '/api/afazeres/numeros')).corpo;
  assert.equal(painel.novidades.publicacoes, r.total);
});

test('ordem: o que vence em até 3 dias, depois sem sugestão, depois o resto; o corte é depois de ordenar', async () => {
  const urgente = await nova(5, { disp: dia(-40), publ: dia(-39) }); // já venceu
  const generica = await nova(6, { tipo_documento: 'Certidão', tipo_comunicacao: 'Edital' });
  const r = await fila();
  const g = r.itens.find((i) => i.id === generica);
  assert.equal(g.prazo_sugerido.certeza, 'generica');
  const ids = r.itens.map((i) => i.id);
  assert.ok(ids.indexOf(urgente) < ids.indexOf(generica));
  assert.ok(ids.indexOf(generica) < ids.indexOf(ctx.b));
});

test('a mesma data na lista, no "Calcular" e ao salvar, com o calendário do tribunal', async () => {
  const id = await nova(7, { disp: '2026-07-06', publ: '2026-07-07' });
  const s = (await item(id)).prazo_sugerido;
  assert.equal(s.tribunal, 'tjsp');
  const calc = (await A('POST', '/api/prazos/calcular', { inicio: s.inicio, dias: s.dias, dias_uteis: s.dias_uteis, tribunal: s.tribunal })).corpo;
  assert.equal(calc.vencimento, s.vencimento);
  // 09/07 é feriado no TJSP: sem o calendário do tribunal daria outro dia
  assert.notEqual(s.vencimento, datas.calcularVencimento(s.inicio, s.dias, { diasUteis: true }));
  const p = await A('POST', `/api/intimacoes/${id}/prazo`, { dias: s.dias, dias_uteis: s.dias_uteis, inicio: s.inicio, descricao: s.descricao });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  assert.equal(p.corpo.prazo.vencimento, s.vencimento);
  assert.equal(await item(id), undefined, 'com prazo, sai das pendentes');
  const resolvida = (await fila(A, '?situacao=resolvidas')).itens.find((i) => i.id === id);
  assert.equal(resolvida.prazos[0].vencimento, s.vencimento);
  assert.equal(resolvida.prazos[0].responsavel_nome, 'Ana');
  const [aud] = await sql(`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'prazo.criar'`);
  assert.ok(aud.n >= 1);
});

test('republicada conta da primeira publicação', async () => {
  const principal = await nova(8, { disp: dia(-3), publ: dia(-2) });
  await nova(8, { disp: dia(-10), publ: dia(-9), principal_id: principal });
  const x = await item(principal);
  assert.equal(x.republicada.primeira_publicacao, dia(-9));
  assert.equal(x.prazo_sugerido.inicio, dia(-9));
  const p = await A('POST', `/api/intimacoes/${principal}/prazo`, {});
  assert.equal(p.corpo.prazo.vencimento, x.prazo_sugerido.vencimento);
});

test('a sugestão da IA com dias vale sobre a regra', async () => {
  const id = await nova(9, { ia_sugestao: JSON.stringify({ titulo: 'Embargos', resumo: 'Fictício.', dias: 5, dias_uteis: true, tem_prazo: true }) });
  const x = await item(id);
  assert.equal(x.prazo_sugerido.dias, 5);
  assert.equal(x.prazo_sugerido.certeza, 'regra');
  assert.equal(x.ia.titulo, 'Embargos');
  ctx.comIa = id;
});

test('travas: data a conferir e possível repetida não viram prazo', async () => {
  const duvida = await nova(10, { data_a_conferir: true });
  const um = await nova(11);
  const dois = await nova(11, { possivel_repetida_de: um });
  assert.equal((await item(duvida)).situacao, 'data');
  assert.equal((await item(dois)).situacao, 'repetida');
  for (const id of [duvida, dois]) {
    const r = await A('POST', `/api/intimacoes/${id}/prazo`, {});
    assert.equal(r.status, 409, JSON.stringify(r.corpo));
    assert.equal(await quantosPrazos(id), 0);
  }
  // "não é repetida" e o desfazer
  assert.equal((await A('POST', `/api/intimacoes/${dois}/nao-repetida`)).status, 200);
  assert.equal((await item(dois)).situacao, 'processo');
  assert.equal((await A('POST', `/api/intimacoes/${dois}/nao-repetida`, { desfazer: true, com: um })).status, 200);
  assert.equal((await item(dois)).possivel_repetida_de, um);
  assert.equal((await A('POST', `/api/intimacoes/${dois}/nao-repetida`, { desfazer: true, com: ctx.a })).status, 409);
  ctx.duvida = duvida; ctx.repetida = dois;
});

test('data a conferir: a fila mostra as duas leituras, e dá para informar o dia da publicação', async () => {
  const id = await nova(13, { data_a_conferir: true });
  const x = await item(id);
  assert.equal(x.leituras.disponibilizacao.publicacao, x.data_publicacao);
  assert.equal(x.leituras.disponibilizacao.vencimento, x.prazo_sugerido.vencimento);
  if (x.leituras.publicacao) {
    assert.equal(x.leituras.publicacao.publicacao, x.data_disponibilizacao);
    assert.equal((await A('POST', `/api/intimacoes/${id}/data-conferida`, { publicacao: x.data_disponibilizacao })).status, 200);
    const depois = await item(id);
    assert.equal(depois.data_publicacao, x.data_disponibilizacao);
    assert.equal(depois.prazo_sugerido.vencimento, x.leituras.publicacao.vencimento);
  }
  // sábado não tem publicação
  const outra = await nova(14, { data_a_conferir: true });
  assert.equal((await A('POST', `/api/intimacoes/${outra}/data-conferida`, { publicacao: '2026-09-12' })).status, 400);
});

test('marcar como lida e desfazer', async () => {
  const id = await nova(12);
  assert.equal((await EST('POST', `/api/intimacoes/${id}/lida`)).status, 200);
  assert.equal(await item(id), undefined);
  assert.equal((await SEC('POST', `/api/intimacoes/${id}/nao-lida`)).status, 403);
  assert.equal((await B('POST', `/api/intimacoes/${id}/nao-lida`)).status, 404);
  assert.equal((await EST('POST', `/api/intimacoes/${id}/nao-lida`)).status, 200, 'quem marcou desfaz');
  assert.ok(await item(id));
  assert.equal((await A('POST', `/api/intimacoes/${id}/lida`)).status, 200);
  assert.equal((await EST('POST', `/api/intimacoes/${id}/nao-lida`)).status, 403, 'estagiário não desfaz o que outro marcou');
  assert.equal((await ADV('POST', `/api/intimacoes/${id}/nao-lida`)).status, 200);
  const [{ n }] = await sql(`SELECT count(*)::int AS n FROM auditoria WHERE acao IN ('publicacao.lida', 'publicacao.nao_lida') AND entidade_id = $1`, [String(id)]);
  assert.equal(n, 4);
  assert.equal((await A('POST', `/api/intimacoes/${id}/prazo`, {})).status, 201);
  assert.equal((await A('POST', `/api/intimacoes/${id}/nao-lida`)).status, 409, 'com prazo, não volta');
});

test('criar e desfazer: a publicação volta como estava', async () => {
  const id = ctx.comIa;
  const p = await ADV('POST', `/api/intimacoes/${id}/prazo`, { dias: 5, descricao: 'Embargos' });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  let [i] = await sql('SELECT lida_em, ia_conferida_em FROM intimacoes WHERE id = $1', [id]);
  assert.ok(i.lida_em && i.ia_conferida_em);
  assert.equal((await A('POST', `/api/prazos/${p.corpo.prazo.id}/desfazer-criacao`)).status, 409, 'outra pessoa não desfaz');
  assert.equal((await EST('POST', `/api/prazos/${p.corpo.prazo.id}/desfazer-criacao`)).status, 403);
  const r = await ADV('POST', `/api/prazos/${p.corpo.prazo.id}/desfazer-criacao`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  [i] = await sql('SELECT lida_em, lida_por, ia_conferida_em, ia_conferida_por FROM intimacoes WHERE id = $1', [id]);
  assert.deepEqual(Object.values(i), [null, null, null, null]);
  assert.equal(await quantosPrazos(id), 0);
  assert.ok(await item(id));
  // já lida antes: continua lida
  const b = await nova(13);
  await A('POST', `/api/intimacoes/${b}/lida`);
  const q = await A('POST', `/api/intimacoes/${b}/prazo`, {});
  await A('POST', `/api/prazos/${q.corpo.prazo.id}/desfazer-criacao`);
  assert.ok((await sql('SELECT lida_em FROM intimacoes WHERE id = $1', [b]))[0].lida_em);
});

test('desfazer recusado: depois de 10 minutos, cumprido, adiado, com petição ou documento, e prazo avulso', async () => {
  const criar = async (n) => (await A('POST', `/api/intimacoes/${await nova(n)}/prazo`, {})).corpo.prazo.id;
  const recusa = async (id, motivo) => {
    const r = await A('POST', `/api/prazos/${id}/desfazer-criacao`);
    assert.equal(r.status, 409, `${motivo}: ${JSON.stringify(r.corpo)}`);
    assert.match(r.corpo.erro, motivo);
  };
  let id = await criar(20);
  await sql(`UPDATE prazos SET criado_em = now() - interval '11 minutes' WHERE id = $1`, [id]);
  await recusa(id, /10 minutos/);
  id = await criar(21);
  await A('POST', `/api/prazos/${id}/cumprir`);
  await recusa(id, /cumprido/);
  id = await criar(22);
  assert.equal((await A('POST', `/api/prazos/${id}/adiar`, { vencimento: dia(60), motivo: 'Fictício' })).status, 200);
  await recusa(id, /adiado/);
  id = await criar(23);
  const [cli] = await sql('SELECT id FROM clientes LIMIT 1');
  await sql('INSERT INTO documentos_pendentes (cliente_id, prazo_id, descricao) VALUES ($1, $2, \'RG\')', [cli.id, id]);
  await recusa(id, /documento/);
  id = await criar(24);
  await sql(`INSERT INTO peticoes (processo_id, prazo_id, titulo) VALUES ($1, $2, 'Peça fictícia')`, [ctx.processo, id]);
  await recusa(id, /petição/);
  const avulso = await A('POST', '/api/prazos', { descricao: 'Avulso', vencimento: dia(10) });
  await recusa(avulso.corpo.prazo.id, /não veio de uma publicação/);
  assert.equal((await B('POST', `/api/prazos/${avulso.corpo.prazo.id}/desfazer-criacao`)).status, 404);
});

test('cartão da Controladoria: depois de desfazer, volta a pedir conferência', async () => {
  const modelo = JSON.parse(fs.readFileSync(path.join(AQUI, '..', 'modelos', 'exemplo-quadros.json'), 'utf8'));
  await A('POST', '/api/fluxos/modelo', { modelo, confirmar: true });
  for (const [rotulo, tipo] of [['Número processo', 'texto_curto'], ['Teor publicação', 'texto_longo'], ['Data prazo IA', 'data']]) await A('POST', '/api/fluxo-campos', { rotulo, tipo });
  const q = await A('POST', '/api/fluxos', { nome: 'Controladoria fictícia', setor: 'controladoria' });
  const quadro = (q.corpo.fluxo || q.corpo).id;
  await A('POST', `/api/fluxos/${quadro}/fases`, { nome: 'CAIXA DE ENTRADA' });
  assert.equal((await A('PUT', '/api/controladoria', { fluxo_id: quadro })).status, 200);
  const id = await nova(30);
  const ctrl = await import('../src/controladoria.js');
  await ctrl.criarCartoes(ctx.conta);
  const [{ card_id }] = await sql('SELECT card_id FROM intimacoes WHERE id = $1', [id]);
  assert.ok(card_id);
  const cartao = async () => (await A('GET', `/api/cards/${card_id}`)).corpo;
  const conferido = async () => { const c = await cartao(); return (c.card || c).prazo_conferido; };
  assert.equal(await conferido(), false);
  const p = await A('POST', `/api/intimacoes/${id}/prazo`, {});
  assert.equal(await conferido(), true);
  assert.equal((await A('POST', `/api/prazos/${p.corpo.prazo.id}/desfazer-criacao`)).status, 200);
  assert.equal(await conferido(), false);
});

test('fila antiga: só o dono, com prévia, e mantém o que precisa de atenção', async () => {
  const velha = await nova(40, { disp: dia(-100), publ: dia(-99) });
  const velhaGenerica = await nova(41, { disp: dia(-100), tipo_documento: 'Certidão', tipo_comunicacao: 'Edital' });
  const genericaRecente = await nova(42, { disp: dia(-10), tipo_documento: 'Certidão', tipo_comunicacao: 'Edital' });
  const duvida = await nova(43, { disp: dia(-100), data_a_conferir: true });
  const porVencer = await nova(44, { disp: dia(-3), publ: dia(-2) });
  const antes = dia(0);
  for (const q of [ADV, EST, SEC]) {
    assert.equal((await q('GET', `/api/intimacoes/fila-antiga?antes=${antes}`)).status, 403);
    assert.equal((await q('POST', '/api/intimacoes/fila-antiga', { antes })).status, 403);
  }
  assert.equal((await A('POST', '/api/intimacoes/fila-antiga', { antes: dia(3) })).status, 400);
  const previa = (await A('GET', `/api/intimacoes/fila-antiga?antes=${antes}`)).corpo;
  assert.ok(previa.total >= 2);
  assert.ok(previa.mantidas.data_a_conferir >= 1 && previa.mantidas.sem_sugestao_recente >= 1 && previa.mantidas.vence_de_hoje_em_diante >= 1 && previa.mantidas.repetida >= 1);
  assert.equal(previa.ids, undefined);
  const r = await A('POST', '/api/intimacoes/fila-antiga', { antes });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.marcadas, previa.total);
  const pendentes = (await fila()).itens.map((i) => i.id);
  for (const id of [genericaRecente, duvida, porVencer, ctx.duvida, ctx.repetida]) assert.ok(pendentes.includes(id), `fica ${id}`);
  for (const id of [velha, velhaGenerica]) assert.ok(!pendentes.includes(id), `sai ${id}`);
});

test('resolvidas: cancelada com prazo aberto aparece sinalizada, e o período filtra', async () => {
  const id = await nova(50, { disp: dia(-2) });
  await A('POST', `/api/intimacoes/${id}/prazo`, {});
  await sql('UPDATE intimacoes SET cancelada = true WHERE id = $1', [id]);
  const r = (await fila(A, '?situacao=resolvidas')).itens.find((i) => i.id === id);
  assert.ok(r.cancelada && r.prazos[0].situacao === 'aberto');
  assert.ok(!(await fila(A, `?situacao=resolvidas&desde=${dia(-1)}`)).itens.some((i) => i.id === id));
});

test('uma publicação só, pelo id, pendente ou resolvida, e só do próprio escritório', async () => {
  const id = await nova(51);
  let r = await fila(A, `?id=${id}`);
  assert.equal(r.itens[0].id, id);
  assert.equal(r.itens[0].resolvida_em, null);
  await A('POST', `/api/intimacoes/${id}/lida`);
  r = await fila(A, `?id=${id}`);
  assert.equal(r.itens[0].resolvida_em, HOJE());
  assert.deepEqual((await fila(B, `?id=${id}`)).itens, []);
});

test('cargos e outro escritório', async () => {
  assert.equal((await SEC('GET', '/api/intimacoes/fila')).status, 403);
  assert.equal((await EST('GET', '/api/intimacoes/fila')).status, 200);
  assert.equal((await EST('POST', `/api/intimacoes/${ctx.b}/prazo`, {})).status, 403);
  for (const s of ['pendentes', 'resolvidas']) assert.deepEqual((await fila(B, `?situacao=${s}`)).itens, []);
  assert.equal((await B('GET', `/api/intimacoes/fila-antiga?antes=${HOJE()}`)).corpo.total, 0);
  assert.equal((await B('POST', `/api/intimacoes/${ctx.a}/prazo`, {})).status, 404);
});

test('500 publicações saem rápido', async () => {
  await db.comConta(ctx.conta, () => db.query(`INSERT INTO intimacoes (djen_id, numero_limpo, sigla_tribunal, tipo_documento, data_disponibilizacao, data_publicacao, texto)
    SELECT 100000 + g, $1, 'TJSP', 'Sentença', current_date - 30, current_date - 29, repeat('Texto fictício de publicação. ', 100) FROM generate_series(1, 700) g`, [cnj(60)]));
  const ini = Date.now();
  const r = await fila();
  const ms = Date.now() - ini;
  assert.equal(r.itens.length, 500);
  assert.ok(r.total > 500);
  console.log(`fila com ${r.total} pendentes: ${ms} ms, ${Math.round(JSON.stringify(r).length / 1024)} KB`);
  assert.ok(ms < 8000, `${ms} ms`);
});

// ---------- achados da revisão independente ----------
test('revisão: tira o volume do teste de velocidade', async () => {
  await sql('DELETE FROM intimacoes WHERE djen_id BETWEEN 100000 AND 101000');
});

test('juntar e desfazer devolve as cópias: a republicada continua contando da primeira publicação', async () => {
  const antiga = await nova(70, { disp: dia(-20) });
  const repub = await nova(70, { disp: dia(-6) });
  const outra = await nova(70, { disp: dia(-3) });
  await sql('UPDATE intimacoes SET principal_id = $2 WHERE id = $1', [antiga, repub]);
  const antes = await item(repub);
  assert.ok(antes.republicada);
  assert.equal((await A('POST', `/api/intimacoes/${repub}/juntar`, { com: outra })).status, 200);
  assert.equal((await A('POST', `/api/intimacoes/${repub}/separar`)).status, 200);
  const depois = await item(repub);
  assert.equal(depois.prazo_sugerido.vencimento, antes.prazo_sugerido.vencimento);
  assert.deepEqual(depois.republicada, antes.republicada);
  assert.equal((await item(outra)).republicada, null);
});

test('data a conferir: o vencimento prometido é o que vale depois, sem a IA e sem data no palpite genérico', async () => {
  const ia = JSON.stringify({ resumo: 'Fictício.', dias: 5, dias_uteis: true });
  const id = await nova(71, { disp: '2026-09-15', publ: '2026-09-16', data_a_conferir: true, ia_sugestao: ia });
  const x = await item(id);
  assert.equal(x.leituras.publicacao.refaz_ia, true);
  assert.equal((await A('POST', `/api/intimacoes/${id}/data-conferida`, { publicacao: x.data_disponibilizacao })).status, 200);
  assert.equal((await item(id)).prazo_sugerido.vencimento, x.leituras.publicacao.vencimento);
  const generica = await item(await nova(72, { disp: '2026-09-15', publ: '2026-09-16', data_a_conferir: true, tipo_documento: 'Outros' }));
  assert.equal(generica.leituras.disponibilizacao.vencimento, null);
  assert.equal(generica.leituras.publicacao.vencimento, null);
});

test('mais de 500 vencidas: as que ainda vão vencer aparecem, e a busca procura em todas, também por data', async () => {
  await db.comConta(ctx.conta, () => db.query(`INSERT INTO intimacoes (djen_id, numero_limpo, sigla_tribunal, tipo_documento, data_disponibilizacao, data_publicacao, texto)
    SELECT 200000 + g, $1, 'TJSP', 'Sentença', DATE '2025-03-10', DATE '2025-03-11', 'Texto fictício vencido.' FROM generate_series(1, 600) g`, [cnj(73)]));
  const futura = await nova(74, { texto: 'Sentença fictícia com a palavra abacaxi.' });
  assert.ok(await item(futura), 'a que ainda vai vencer tem de estar na lista');
  const escondida = await nova(75, { disp: '2024-02-06', publ: '2024-02-07', texto: 'Sentença fictícia com a palavra jabuticaba.' });
  assert.equal(await item(escondida), undefined);
  for (const q of ['jabuticaba', '07/02/2024', '7/2/2024']) {
    const r = await fila(A, `?busca=${encodeURIComponent(q)}`);
    assert.deepEqual(r.itens.map((i) => i.id), [escondida], q);
    assert.equal(r.total, 1);
  }
  assert.equal((await fila(A, '?busca=jabuticaba&busca=abacaxi')).total, 0);
});
