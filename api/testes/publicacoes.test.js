// Conferência dupla de publicações (E07): juntar só o que é igual, marcar o parecido, nada some, cartão na
// Controladoria, IA desligada ou ligada (simulada), relatório das 7h, permissões e isolamento entre escritórios.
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
let pglite, socket, servidor, base, db, regras, ctrl, intim, fecharBanco, pasta, djen;
let itensDjen = [];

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
const A = sessao(), B = sessao(), SEC = sessao();
const ctx = {};

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-publicacoes-'));
  djen = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const pagina = Number(new URL(req.url, 'http://x').searchParams.get('pagina') || 1);
    res.end(JSON.stringify({ status: 'success', count: itensDjen.length, items: pagina === 1 ? itensDjen : [] }));
  });
  await new Promise((ok) => djen.listen(0, '127.0.0.1', ok));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', MONITOR: '0', IA_PROVEDOR: 'nenhum', DOCS_PASTA: pasta, LIMITE_ESCRITA_MIN: '0',
    DJEN_URL: `http://127.0.0.1:${djen.address().port}`, DJEN_INTERVALO_MS: '0',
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
  ctrl = await import('../src/controladoria.js');
  intim = await import('../src/intimacoes.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await new Promise((ok) => djen?.close(ok));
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
const HOJE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const dia = (n) => new Date(Date.parse(`${HOJE}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const TEXTO = (x) => `Intimação fictícia ${x}: fica a parte autora intimada para se manifestar sobre a contestação no prazo legal.`;

async function enviar(endereco, corpo) {
  const res = await fetch(endereco.replace(/^https?:\/\/[^/]+/, base), { method: 'POST', body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });
  return { status: res.status, corpo: await res.json().catch(() => null) };
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const doProcesso = (n) => sql('SELECT *, data_disponibilizacao::text AS data FROM intimacoes WHERE numero_limpo = $1 ORDER BY id', [cnj(n)]);
let proximoId = 1000;
const itemDjen = (n, data, texto) => ({ id: ++proximoId, numero_processo: cnj(n), data_disponibilizacao: data, texto, siglaTribunal: 'TJSP',
  tipoComunicacao: 'Intimação', tipoDocumento: 'Despacho', nomeOrgao: '1ª Vara Fictícia', destinatarios: [], destinatarioadvogados: [] });
const consultarDjen = async (itens) => {
  itensDjen = itens;
  await db.comConta(ctx.conta, () => db.query('UPDATE oabs_monitoradas SET proxima_consulta = now(), ultima_data = $1', [dia(-20)]));
  const r = await intim.consultarOab(ctx.conta, ctx.oab, { manual: true });
  assert.equal(r.ok, true, JSON.stringify(r));
};

test('regras: igual junta, parecido não, texto curto nunca', () => {
  assert.ok(regras.mesmoTexto(`<p>${TEXTO('um')}</p>`, TEXTO('um').toUpperCase().replace(/ /g, '  ')));
  assert.ok(!regras.mesmoTexto('Vistos.', 'Vistos.'));
  assert.ok(!regras.mesmoTexto(TEXTO('um'), TEXTO('dois')));
  const longo = `${TEXTO('um')} Publique-se. Cumpra-se. Intimem-se as partes por seus advogados constituídos nos autos, observadas as cautelas de praxe e as formalidades legais cabíveis.`;
  assert.ok(regras.semelhanca(longo, `${longo} Fim.`) > 0.9);
});

test('tradutor: nomes comuns, envelope, data brasileira e o que não dá para ler', () => {
  const [i] = regras.listarItens({ data: { publicacoes: [{ Processo: { numero: cnj(1) }, dataDisponibilizacao: '05/03/2026', Teor: '<b>Oi</b>&nbsp;mundo' }] } });
  const t = regras.traduzirItem(i).item;
  assert.equal(t.numero_limpo, cnj(1));
  assert.equal(t.data_disponibilizacao, '2026-03-05');
  assert.equal(t.texto, 'Oi mundo');
  assert.match(regras.traduzirItem({ texto: 'sem número' }).problema, /número/);
  assert.match(regras.traduzirItem({ processo: cnj(1) }).problema, /data/);
  assert.equal(regras.traduzirItem({ x: { y: cnj(2) }, quando: '2026-01-02' }, { numero: 'x.y', data_disponibilizacao: 'quando' }).item.numero_limpo, cnj(2));
});

test('preparo: dois escritórios, OAB, quadro da Controladoria e fonte', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  assert.equal(a.status, 201, JSON.stringify(a.corpo));
  ctx.conta = a.corpo.conta.id;
  await B('POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  const eq = await A('POST', '/api/equipe', { nome: 'Sara', email: 'sara@exemplo.test', papel: 'secretaria' });
  assert.equal(eq.status, 201, JSON.stringify(eq.corpo));
  await SEC('POST', '/api/auth/entrar', { email: 'sara@exemplo.test', senha: eq.corpo.senha_provisoria });
  const [oab] = await sql(`INSERT INTO oabs_monitoradas (numero, uf, usuario_id) VALUES ('123456', 'SP', $1) RETURNING id`, [a.corpo.usuario.id]);
  ctx.oab = oab.id;
  const modelo = JSON.parse(fs.readFileSync(path.join(AQUI, '..', 'modelos', 'exemplo-quadros.json'), 'utf8'));
  assert.equal((await A('POST', '/api/fluxos/modelo', { modelo, confirmar: true })).status < 300, true);
  const [campo] = await sql(`SELECT 1 AS x FROM fluxo_campos WHERE chave = 'numero_processo'`);
  if (!campo) {
    for (const [rotulo, tipo] of [['Número processo', 'texto_curto'], ['Teor publicação', 'texto_longo'], ['Data prazo IA', 'data'], ['Análise IA', 'texto_longo'], ['Resumo do texto', 'texto_longo']]) {
      await A('POST', '/api/fluxo-campos', { rotulo, tipo });
    }
  }
  const q = await A('POST', '/api/fluxos', { nome: 'Controladoria fictícia', setor: 'controladoria' });
  assert.equal(q.status, 201, JSON.stringify(q.corpo));
  ctx.quadro = (q.corpo.fluxo || q.corpo).id;
  const fase = await A('POST', `/api/fluxos/${ctx.quadro}/fases`, { nome: 'CAIXA DE ENTRADA' });
  assert.equal(fase.status, 201, JSON.stringify(fase.corpo));
  const c = await A('PUT', '/api/controladoria', { fluxo_id: ctx.quadro });
  assert.equal(c.status, 200, JSON.stringify(c.corpo));
  const f = await A('POST', '/api/publicacoes/fontes', { nome: 'Captador Teste' });
  assert.equal(f.status, 201, JSON.stringify(f.corpo));
  ctx.endereco = f.corpo.endereco;
});

test('mesma publicação pelas duas fontes vira uma só, em qualquer ordem, com um cartão', async () => {
  await consultarDjen([itemDjen(10, dia(-1), TEXTO('dez'))]);
  assert.equal((await enviar(ctx.endereco, { numeroProcesso: cnj(10), dataDisponibilizacao: dia(-1), texto: `<p>${TEXTO('dez')}</p>` })).status, 200);
  let l = await doProcesso(10);
  assert.equal(l.length, 1);
  assert.deepEqual(l[0].fontes, ['djen', 'captador_teste']);
  assert.ok(l[0].card_id && l[0].processo_id);

  await enviar(ctx.endereco, [{ processo: cnj(11), data: dia(-1), teor: TEXTO('onze') }]);
  await consultarDjen([itemDjen(11, dia(-1), TEXTO('onze'))]);
  l = await doProcesso(11);
  assert.equal(l.length, 1);
  assert.deepEqual(l[0].fontes, ['djen', 'captador_teste']);
  assert.ok(l[0].djen_id);
  assert.equal((await sql('SELECT count(*)::int AS n FROM cards WHERE fluxo_id = $1 AND processo_id = $2', [ctx.quadro, l[0].processo_id]))[0].n, 1);
});

test('reenvio não duplica; parecida, texto curto e data diferente ficam em dobro e marcadas', async () => {
  const item = { processo: cnj(12), data: dia(-1), texto: 'Vistos.' };
  await enviar(ctx.endereco, item);
  await enviar(ctx.endereco, item);
  assert.equal((await doProcesso(12)).length, 1);
  await consultarDjen([itemDjen(12, dia(-1), 'Vistos.')]);
  let l = await doProcesso(12);
  assert.equal(l.length, 2);
  assert.ok(l.some((x) => x.possivel_repetida_de));

  await consultarDjen([itemDjen(13, dia(-2), TEXTO('treze'))]);
  await enviar(ctx.endereco, { processo: cnj(13), data: dia(-1), texto: TEXTO('treze') });
  l = await doProcesso(13);
  assert.equal(l.length, 2);
  assert.equal(l[1].possivel_repetida_de, l[0].id);
  const lista = (await A('GET', '/api/intimacoes')).corpo.intimacoes.filter((i) => i.processo_id === l[0].processo_id);
  assert.equal(lista.length, 2, 'as duas aparecem');

  // juntar com um clique e desfazer
  assert.equal((await SEC('POST', `/api/intimacoes/${l[1].id}/juntar`, { com: l[0].id })).status, 403);
  assert.equal((await B('POST', `/api/intimacoes/${l[1].id}/juntar`, { com: l[0].id })).status, 404);
  const j = await A('POST', `/api/intimacoes/${l[1].id}/juntar`, { com: l[0].id });
  assert.equal(j.status, 200, JSON.stringify(j.corpo));
  let d = await doProcesso(13);
  assert.equal(d.length, 2, 'nada é apagado');
  assert.deepEqual(d[0].fontes, ['djen', 'captador_teste']);
  await consultarDjen([itemDjen(13, dia(-2), TEXTO('treze'))]);
  assert.equal((await doProcesso(13)).find((x) => x.id === l[1].id).principal_id, l[0].id, 'a rotina não desfaz a junção');
  assert.equal((await A('POST', `/api/intimacoes/${l[1].id}/separar`)).status, 200);
  d = await doProcesso(13);
  assert.equal(d.find((x) => x.id === l[1].id).principal_id, null);
});

test('o que não dá para ler fica guardado e aparece na tela', async () => {
  for (const corpo of ['isto não é JSON', { publicacoes: [{ texto: 'sem nada' }, { processo: cnj(14), data: dia(-1), texto: TEXTO('catorze') }] }]) {
    assert.equal((await enviar(ctx.endereco, corpo)).status, 200);
  }
  const r = (await A('GET', '/api/publicacoes/recebidas')).corpo.recebidas;
  assert.equal(r.length, 2);
  assert.ok(r.some((x) => x.corpo === 'isto não é JSON'));
  assert.equal((await doProcesso(14)).length, 1, 'o item bom entrou mesmo com outro ruim no mesmo envio');
  assert.equal((await A('POST', `/api/publicacoes/recebidas/${r[0].id}/reprocessar`)).status, 200);
  assert.equal((await doProcesso(14)).length, 1);
  assert.equal((await B('GET', '/api/publicacoes/recebidas')).corpo.recebidas.length, 0);
  assert.equal((await SEC('GET', '/api/publicacoes/conferencia')).status, 403);
  assert.equal((await enviar(`${base}/api/entrada/publicacoes/pub_${'x'.repeat(43)}`, {})).status, 404);
});

test('conferência conta o que cada fonte perdeu e o relatório das 7h vira cartão uma vez por dia', async () => {
  await sql(`UPDATE publicacoes_recebidas SET recebido_em = now() - interval '10 days'`);
  await consultarDjen([itemDjen(20, dia(-1), TEXTO('vinte'))]);
  const [c] = (await A('GET', '/api/publicacoes/conferencia')).corpo.fontes;
  assert.ok(c.so_djen.some((p) => p.numero_cnj.replace(/\D/g, '') === cnj(20)));
  assert.ok(c.so_fonte.some((p) => p.numero_cnj.replace(/\D/g, '') === cnj(14)));
  assert.ok(c.ambas >= 2);
  assert.ok(c.meses.length);
  const tarde = new Date(`${HOJE}T15:00:00Z`);
  const rel = await ctrl.relatorioDiario(ctx.conta, tarde);
  assert.ok(rel.card_id, JSON.stringify(rel));
  assert.equal(await ctrl.relatorioDiario(ctx.conta, tarde), null);
});

test('IA: desligada não faz nada; ligada, sugere com sigilo e o Rito calcula a data', async () => {
  assert.equal(await ctrl.analisarPendentes(ctx.conta), 0);
  await A('PUT', '/api/controladoria', { usar_ia: true });
  assert.equal(await ctrl.analisarPendentes(ctx.conta), 0, 'sem IA configurada não quebra');
  process.env.IA_PROVEDOR = 'ollama';
  await enviar(ctx.endereco, { processo: cnj(30), data: '2026-12-01', texto: `${TEXTO('trinta')} CPF 111.444.777-35.` });
  let pedido = '';
  const fetchFn = async (_url, opcoes) => {
    pedido += opcoes.body;
    const r = JSON.stringify({ titulo: 'Manifestar', resumo: 'Manifestar sobre contestação.', tipo_ato: 'Despacho', tem_prazo: true, dias: 15, dias_uteis: true, fase: 'PARA PETICIONAMENTO' });
    return { ok: true, status: 200, json: async () => ({ message: { content: r } }), text: async () => r };
  };
  assert.ok(await ctrl.analisarPendentes(ctx.conta, { fetchFn, maximo: 50 }) > 0);
  process.env.IA_PROVEDOR = 'nenhum';
  assert.ok(!pedido.includes('111.444.777-35') && pedido.includes('[CPF_1]'));
  const [i] = await doProcesso(30);
  assert.equal(i.ia_sugestao.dias, 15);
  assert.ok(i.ia_sugestao.vencimento > '2026-12-23', 'o recesso/feriados empurram o prazo');
  const [{ n }] = await sql('SELECT count(*)::int AS n FROM prazos');
  assert.equal(n, 0, 'sugestão não vai para a agenda sozinha');
});

test('outro escritório não vê nada', async () => {
  assert.equal((await B('GET', '/api/publicacoes/fontes')).corpo.fontes.length, 0);
  assert.equal((await B('GET', '/api/intimacoes')).corpo.intimacoes.length, 0);
});

test('tarefa das fases: vence antes da data do fatal e sempre tem responsável', async () => {
  const campo = await A('POST', '/api/fluxo-campos', { rotulo: 'Fatal fictício', tipo: 'data' });
  assert.ok(campo.status < 300, JSON.stringify(campo.corpo));
  const [c] = await sql(`SELECT chave FROM fluxo_campos WHERE rotulo = 'Fatal fictício'`);
  const fase = await A('POST', `/api/fluxos/${ctx.quadro}/fases`, { nome: 'PARA PETICIONAMENTO' });
  const faseId = (fase.corpo.fase || fase.corpo).id;
  const a = await A('POST', '/api/automacoes', { fluxo_id: ctx.quadro, nome: 'Tarefa antes do fatal', ativa: true,
    gatilho: { tipo: 'entrou_fase', fase_id: faseId },
    acoes: [{ tipo: 'criar_tarefa', titulo: 'Peticionar', data_do_campo: c.chave, dias_antes: 3, sempre_com_responsavel: true }] });
  assert.ok(a.status < 300, JSON.stringify(a.corpo));
  const [card] = await sql('SELECT id FROM cards WHERE fluxo_id = $1 AND NOT arquivado ORDER BY id LIMIT 1', [ctx.quadro]);
  await sql(`UPDATE cards SET valores = valores || jsonb_build_object($2::text, '2027-03-19') WHERE id = $1`, [card.id, c.chave]);
  assert.ok((await A('POST', `/api/cards/${card.id}/mover`, { fase_id: faseId })).status < 300);
  const motor = await import('../src/automacoes.js');
  await motor.processar(ctx.conta);
  const [t] = await sql(`SELECT vencimento::text AS v, responsavel_id FROM tarefas WHERE card_id = $1`, [card.id]);
  assert.equal(t?.v, '2027-03-16');
  assert.ok(t.responsavel_id);
  // "só se não houver tarefa aberta": quem criou a tarefa ao confirmar o prazo não ganha outra igual
  const so = (await A('PATCH', `/api/automacoes/${(a.corpo.automacao || a.corpo).id}`, { acoes: [{ tipo: 'criar_tarefa', titulo: 'Peticionar', data_do_campo: c.chave, dias_antes: 3, so_sem_tarefa: true }] }));
  assert.ok(so.status < 300, JSON.stringify(so.corpo));
  const outra = (await A('POST', `/api/fluxos/${ctx.quadro}/fases`, { nome: 'Outra fase' })).corpo;
  const ir = async (id) => { const r = await A('POST', `/api/cards/${card.id}/mover`, { fase_id: id }); assert.ok(r.status < 300, JSON.stringify(r.corpo)); await motor.processar(ctx.conta); };
  await ir((outra.fase || outra).id);
  await ir(faseId);
  assert.equal((await sql('SELECT id FROM tarefas WHERE card_id = $1', [card.id])).length, 1);
});

test('revisão: nada some ao juntar ao contrário, com cópias do DJEN ou com bloco "dados" dentro do item', async () => {
  assert.equal(regras.listarItens({ processo: cnj(40), data: '2026-03-02', texto: 'Teor', dados: { x: 1 } })[0].processo, cnj(40));
  await enviar(ctx.endereco, { processo: cnj(41), data: dia(-1), texto: TEXTO('41') });
  await consultarDjen([itemDjen(41, dia(-1), TEXTO('41')), itemDjen(41, dia(-1), TEXTO('41'))]);
  let l = await doProcesso(41);
  assert.equal(l.length, 2);
  assert.ok(l.every((x) => x.fontes.includes('djen') && x.fontes.includes('captador_teste')), JSON.stringify(l.map((x) => x.fontes)));
  assert.equal(new Set(l.map((x) => x.card_id)).size, 1);
  const principal = l.find((x) => !x.principal_id), copia = l.find((x) => x.principal_id);
  assert.equal((await A('POST', `/api/intimacoes/${principal.id}/juntar`, { com: copia.id })).status, 409);
  l = await doProcesso(41);
  assert.ok(l.some((x) => !x.principal_id), 'continua visível');
  // caractere inválido no meio não derruba o envio
  await enviar(ctx.endereco, [{ processo: cnj(42), data: dia(-1), texto: 'a\u0000b &#0; texto' }]);
  assert.equal((await doProcesso(42)).length, 1);
});

test('ajuste: data duvidosa fica marcada no cartão e na tela até alguém conferir ou corrigir', async () => {
  const d = regras.lerDataComAviso;
  assert.deepEqual(d('2026-12-19T02:00:00Z'), { data: '2026-12-18', aConferir: true });
  assert.deepEqual(d('2026-12-19T15:00:00Z'), { data: '2026-12-19', aConferir: false });
  assert.deepEqual(d('2026-12-19T00:00:00-03:00'), { data: '2026-12-19', aConferir: false });
  assert.deepEqual(d('2026-12-19 10:00:00'), { data: '2026-12-19', aConferir: false });
  assert.equal(regras.traduzirItem({ processo: cnj(50), dataDisponibilizacao: dia(-1), texto: TEXTO('50') }).item.dataAConferir, false);
  assert.equal(regras.traduzirItem({ processo: cnj(50), data: dia(-1), texto: TEXTO('50') }).item.dataAConferir, true);

  await enviar(ctx.endereco, { processo: cnj(50), data: dia(-1), texto: TEXTO('50') });
  let [p] = await doProcesso(50);
  assert.equal(p.data_a_conferir, true);
  let [card] = await sql('SELECT titulo, valores FROM cards WHERE id = $1', [p.card_id]);
  assert.match(card.titulo, /^\[Data a conferir\] /);
  assert.equal((await sql('SELECT count(*)::int AS n FROM card_comentarios WHERE card_id = $1', [p.card_id]))[0].n, 1);
  assert.equal((await A('GET', '/api/intimacoes')).corpo.intimacoes.find((i) => i.id === p.id).data_a_conferir, true);
  assert.ok((await A('GET', '/api/publicacoes/conferencia')).corpo.datas_a_conferir.some((x) => x.id === p.id));
  assert.equal((await SEC('POST', `/api/intimacoes/${p.id}/data-conferida`, {})).status, 403);
  assert.equal((await B('POST', `/api/intimacoes/${p.id}/data-conferida`, {})).status, 404);

  const certa = dia(-2);
  const r = await A('POST', `/api/intimacoes/${p.id}/data-conferida`, { data: certa });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  [p] = await doProcesso(50);
  assert.equal(p.data, certa);
  assert.equal(p.data_a_conferir, false);
  [card] = await sql('SELECT titulo, valores FROM cards WHERE id = $1', [p.card_id]);
  assert.doesNotMatch(card.titulo, /Data a conferir/);
  assert.equal((await A('POST', `/api/intimacoes/${p.id}/data-conferida`, {})).status, 409);
  await enviar(ctx.endereco, { processo: cnj(50), data: dia(-1), texto: TEXTO('50') });
  assert.equal((await doProcesso(50)).length, 1, 'reenvio depois de corrigir não duplica');

  // a data oficial do DJEN dispensa a conferência
  await enviar(ctx.endereco, { processo: cnj(51), data: dia(-1), texto: TEXTO('51') });
  await consultarDjen([itemDjen(51, dia(-1), TEXTO('51'))]);
  const l = await doProcesso(51);
  assert.equal(l.length, 1);
  assert.equal(l[0].data_a_conferir, false);
  assert.doesNotMatch((await sql('SELECT titulo FROM cards WHERE id = $1', [l[0].card_id]))[0].titulo, /Data a conferir/);
});

test('ajuste: um envio com defeito não para a rotina e sai da fila depois de 5 tentativas', async () => {
  await db.comConta(ctx.conta, () => db.query(`UPDATE controladoria SET relatorio_em = NULL`));
  // o banco de teste tem uma sessão só: volta a ser o administrador para criar o defeito e depois devolve o papel
  const comoAdmin = async (comando) => {
    const papel = (await pglite.query('SELECT current_user AS u')).rows[0].u;
    await pglite.exec(`RESET ROLE; ${comando}; SET ROLE "${papel}"`);
  };
  await comoAdmin(`CREATE FUNCTION quebra_envio() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.situacao = 'lida' AND NEW.corpo LIKE '%ENVIO-QUEBRADO%' THEN RAISE EXCEPTION 'defeito proposital'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER quebra_envio BEFORE UPDATE ON publicacoes_recebidas FOR EACH ROW EXECUTE FUNCTION quebra_envio(); GRANT EXECUTE ON FUNCTION quebra_envio() TO rito_app`);
  try {
    await enviar(ctx.endereco, { processo: cnj(60), dataDisponibilizacao: dia(-1), texto: `${TEXTO('60')} ENVIO-QUEBRADO` });
    const [ruim] = await sql(`SELECT id, situacao FROM publicacoes_recebidas WHERE corpo LIKE '%ENVIO-QUEBRADO%'`);
    assert.equal(ruim.situacao, 'pendente');
    // uma publicação ainda sem cartão e o relatório do dia têm de sair mesmo assim
    await enviar(ctx.endereco, { processo: cnj(61), dataDisponibilizacao: dia(-1), texto: TEXTO('61') });
    await sql('UPDATE intimacoes SET card_id = NULL WHERE numero_limpo = $1', [cnj(61)]);
    const tarde = new Date(`${HOJE}T15:00:00Z`);
    await ctrl.rodadaControladoria({ agora: tarde });
    assert.ok((await doProcesso(61))[0].card_id);
    assert.equal((await sql('SELECT relatorio_em::text AS d FROM controladoria'))[0].d, HOJE);
    for (let i = 0; i < 4; i++) await ctrl.rodadaControladoria({ agora: tarde });
    const [x] = await sql('SELECT situacao, tentativas FROM publicacoes_recebidas WHERE id = $1', [ruim.id]);
    assert.deepEqual(x, { situacao: 'com_falhas', tentativas: 5 });
  } finally {
    await comoAdmin('DROP TRIGGER quebra_envio ON publicacoes_recebidas; DROP FUNCTION quebra_envio()');
  }
});

test('ajuste: lote grande entra; acima do teto é recusado e a recusa fica visível', async () => {
  const grande = { publicacoes: [{ processo: cnj(70), dataDisponibilizacao: dia(-1), texto: TEXTO('70') }], enchimento: 'x'.repeat(5 * 1024 * 1024) };
  assert.equal((await enviar(ctx.endereco, grande)).status, 200);
  assert.equal((await doProcesso(70)).length, 1);
  assert.equal((await enviar(ctx.endereco, 'x'.repeat(17 * 1024 * 1024))).status, 413);
  const r = (await A('GET', '/api/publicacoes/recebidas')).corpo.recebidas.find((x) => /RECUSADO/.test(x.problemas[0]?.motivo));
  assert.ok(r, 'aparece na tela');
  assert.equal(r.corpo, '');
  assert.equal((await A('POST', `/api/publicacoes/recebidas/${r.id}/reprocessar`)).status, 409);
});
