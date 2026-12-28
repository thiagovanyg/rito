// Painéis da E12 (comercial, uso e Meu painel): números certos com dados inventados, valores escondidos sem perder contagem,
// permissão por papel, isolamento entre escritórios e preferências por pessoa.
// Testes dos quadros de trabalho (E03 do plano): configuração, cartões, formulário obrigatório, passagens restritas,
// envio para outro quadro, validação de CPF/moeda/data, filtros, duplicados, importação, papéis, cargos, anexos,
// tarefas, isolamento entre escritórios (RLS), processo restrito, LGPD e auditoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, pastaDocs;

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
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-paineis-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs,
  });
  delete process.env.DATAJUD_API_KEY;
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
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pastaDocs) fs.rmSync(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); // responsável do escritório A
const B = sessao(); // responsável do escritório B
const ADV = sessao();
const EST = sessao(); // estagiária que só vê processos liberados
const SEC = sessao();
const ctx = {};

// CPF e CNPJ fictícios com dígitos válidos

async function ok(sessaoDe, metodo, caminho, corpo, status) {
  const r = await sessaoDe(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}


test('preparação: dois escritórios, equipe e um quadro comercial com 3 cartões', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    ctx[papel] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.crm = (await ok(A, 'POST', '/api/fluxos', { nome: 'Comercial', setor: 'comercial' })).fluxo.id;
  ctx.outro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Produção', setor: 'juridico' })).fluxo.id;
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Valor previsto', tipo: 'moeda' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Origem', tipo: 'texto_curto' });
  const fase = async (fluxo, corpo) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, corpo)).fase.id;
  ctx.lead = await fase(ctx.crm, { nome: 'Lead' });
  ctx.ganho = await fase(ctx.crm, { nome: 'Fechou', conclusao: true });
  ctx.perda = await fase(ctx.crm, { nome: 'Perdido', conclusao: true });
  await fase(ctx.outro, { nome: 'Análise' });
  await ok(A, 'PATCH', `/api/fluxos/${ctx.crm}`, { config: { fases_ganho: [ctx.ganho], fases_perda: [ctx.perda], motivos_de_perda: ['Preço'], campo_valor: 'valor_previsto' } });
  const card = async (titulo, valor, origem) => (await ok(A, 'POST', `/api/fluxos/${ctx.crm}/cards`, { titulo, valores: { valor_previsto: valor, origem } })).card.id;
  ctx.c1 = await card('Lead Um', 'R$ 100,00', 'Instagram');
  ctx.c2 = await card('Lead Dois', 'R$ 200,00', 'Instagram');
  ctx.c3 = await card('Lead Três', 'R$ 300,00', 'Indicação');
  await ok(A, 'POST', `/api/cards/${ctx.c1}/mover`, { fase_id: ctx.ganho }, 200);
  await ok(A, 'POST', `/api/cards/${ctx.c2}/mover`, { fase_id: ctx.perda, motivo_perda: 'Preço' }, 200);
  // um cartão em outro escritório não pode aparecer
  const fb = (await ok(B, 'POST', '/api/fluxos', { nome: 'Comercial B', setor: 'comercial' })).fluxo.id;
  await ok(B, 'POST', `/api/fluxos/${fb}/fases`, { nome: 'Lead' });
  await ok(B, 'POST', `/api/fluxos/${fb}/cards`, { titulo: 'Lead de B' });
});

test('contas puras: conversão, meses e tempo por fase', async () => {
  const p = await import('../src/rotas-paineis.js');
  assert.equal(p.conversao(1, 1), 50);
  assert.equal(p.conversao(1, 2), 33.3);
  assert.equal(p.conversao(0, 0), null);
  assert.deepEqual(p.ultimosMeses('2026-02', 3), ['2025-12', '2026-01', '2026-02']);
  const dia = (n) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString();
  const t = p.tempoPorFase([
    { card_id: 1, tipo: 'criado', criado_em: dia(0), fase_id: 10 },
    { card_id: 1, tipo: 'moveu', criado_em: dia(2), de_fase_id: 10, para_fase_id: 11 },
    { card_id: 2, tipo: 'criado', criado_em: dia(0), fase_id: 10 },
    { card_id: 2, tipo: 'moveu', criado_em: dia(4), de_fase_id: 10, para_fase_id: 11 },
    { card_id: 2, tipo: 'moveu', criado_em: dia(5), de_fase_id: 11, para_fase_id: 12 },
  ]);
  assert.deepEqual(t.get(10), { n: 2, dias: 3 });
  assert.deepEqual(t.get(11), { n: 1, dias: 1 });
  assert.equal(t.has(12), false, 'fase ainda aberta não entra');
});

test('comercial: funil, conversão, motivos, origem e ganhos por mês', async () => {
  const r = await ok(A, 'GET', '/api/paineis/comercial', undefined, 200);
  assert.deepEqual(r.quadros, [{ id: ctx.crm, nome: 'Comercial' }], 'só quadros comerciais');
  assert.deepEqual(r.resumo, { em_andamento: 1, ganhos: 1, perdas: 1, conversao: 50 });
  assert.deepEqual(r.funil.map((f) => [f.nome, f.tipo, f.n, f.valor]), [['Lead', 'andamento', 1, 30000], ['Fechou', 'ganho', 1, 10000], ['Perdido', 'perda', 1, 20000]]);
  assert.equal(r.funil[0].passagens, 2, 'dois cartões saíram de Lead');
  assert.equal(typeof r.funil[0].dias_medios, 'number');
  assert.deepEqual(r.motivos_perda, [{ nome: 'Preço', n: 1 }]);
  assert.deepEqual(r.origem_leads, [{ nome: 'Instagram', n: 2 }, { nome: 'Indicação', n: 1 }]);
  assert.equal(r.ganhos_por_mes.length, 6);
  const mes = r.ganhos_por_mes.at(-1);
  assert.deepEqual([mes.n, mes.valor], [1, 10000]);
  assert.equal((await A('GET', '/api/paineis/comercial?quadro=999999')).status, 404);
  assert.equal((await A('GET', `/api/paineis/comercial?quadro=${ctx.outro}`)).status, 404, 'quadro não comercial não é deste painel');
  assert.equal((await A('GET', '/api/paineis/comercial?meses=99')).status, 400);
});

test('comercial: quem não vê valores recebe as contagens e os valores vazios', async () => {
  // advogado sem cargo não tem faturar nem gerir cobrança: não vê valores em R$
  const r = await ok(ADV, 'GET', '/api/paineis/comercial', undefined, 200);
  assert.equal(r.quadro.valores_ocultos, true);
  assert.deepEqual(r.funil.map((f) => [f.n, f.valor]), [[1, null], [1, null], [1, null]]);
  assert.equal(r.resumo.ganhos, 1);
  assert.equal(r.ganhos_por_mes.at(-1).n, 1);
  assert.equal(r.ganhos_por_mes.at(-1).valor, null);
});

test('comercial e uso: estagiário e secretaria não abrem', async () => {
  for (const s of [EST, SEC]) for (const c of ['comercial', 'uso']) assert.equal((await s('GET', `/api/paineis/${c}`)).status, 403, c);
});

test('isolamento: o outro escritório só vê o dele', async () => {
  const r = await ok(B, 'GET', '/api/paineis/comercial', undefined, 200);
  assert.equal(r.quadros.length, 1);
  assert.equal(r.quadros[0].nome, 'Comercial B');
  assert.equal(r.funil[0].n, 1);
  assert.equal(r.resumo.ganhos, 0);
  const u = await ok(B, 'GET', '/api/paineis/uso', undefined, 200);
  assert.deepEqual(u.por_quadro.map((q) => [q.nome, q.criados, q.movidos]), [['Comercial B', 1, 0]]);
});

test('uso: cartões por quadro, automações e equipe', async () => {
  const r = await ok(A, 'GET', '/api/paineis/uso', undefined, 200);
  const com = r.por_quadro.find((q) => q.nome === 'Comercial');
  assert.deepEqual([com.criados, com.movidos], [3, 2]);
  assert.deepEqual(r.por_quadro.find((q) => q.nome === 'Produção'), { fluxo_id: ctx.outro, nome: 'Produção', criados: 0, movidos: 0 });
  assert.deepEqual([r.automacoes.n, r.automacoes.erros], [0, 0]);
  assert.equal(r.equipe[0].nome, 'Ana Dona');
  assert.deepEqual([r.equipe[0].criados, r.equipe[0].movidos], [3, 2]);
  assert.equal((await A('GET', '/api/paineis/uso?dias=0')).status, 400);
});

test('Meu painel: padrão, salvar, ordem, por pessoa e validação', async () => {
  let r = await ok(A, 'GET', '/api/paineis/preferencias', undefined, 200);
  assert.equal(r.blocos.length, r.todos.length);
  assert.ok(r.blocos.every((b) => b.visivel));
  const novo = [{ id: 'equipe', visivel: true }, { id: 'funil', visivel: false }, { id: 'atencao' }, { id: 'equipe' }];
  r = await ok(A, 'PUT', '/api/paineis/preferencias', { blocos: novo }, 200);
  assert.deepEqual(r.blocos.slice(0, 3), [{ id: 'equipe', visivel: true }, { id: 'funil', visivel: false }, { id: 'atencao', visivel: true }]);
  assert.ok(r.blocos.slice(3).every((b) => b.visivel === false), 'o que não foi citado entra no fim, desligado');
  assert.equal(r.blocos.length, r.todos?.length ?? 9);
  assert.deepEqual((await ok(A, 'GET', '/api/paineis/preferencias', undefined, 200)).blocos, r.blocos, 'ficou guardado');
  assert.equal((await ok(ADV, 'GET', '/api/paineis/preferencias', undefined, 200)).blocos[0].id, 'atencao', 'outra pessoa não é afetada');
  assert.equal((await ok(B, 'GET', '/api/paineis/preferencias', undefined, 200)).blocos[0].id, 'atencao');
  assert.equal((await A('PUT', '/api/paineis/preferencias', { blocos: [{ id: 'inventado' }] })).status, 400);
  assert.equal((await A('PUT', '/api/paineis/preferencias', { blocos: 'x' })).status, 400);
});

test('uso: a atividade de cada pessoa só vai para o dono', async () => {
  assert.ok(Array.isArray((await ok(A, 'GET', '/api/paineis/uso', undefined, 200)).equipe), 'dono vê');
  const adv = await ok(ADV, 'GET', '/api/paineis/uso', undefined, 200);
  assert.equal(adv.equipe, null, 'advogado não vê quem fez o quê');
  assert.ok(adv.por_quadro.length > 0, 'mas vê os totais por quadro');
});

test('jurimetria da Gestão: cargo sem "ver valores" continua vendo as contagens', async () => {
  const cargo = await ok(A, 'POST', '/api/cargos', { nome: 'Advogado sem valores', papel_base: 'advogado',
    permissoes: { modulos: { relatorios: ['ver'], processos: ['ver'], fluxos: ['ver'] }, especiais: [], alcance: 'todos' } });
  await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.advogado, cargo_id: cargo.cargo.id }, 200);
  await ok(ADV, 'POST', '/api/auth/entrar', { email: 'adv@alfa.test', senha: 'SenhaForte123' }, 200).catch(() => null);
  const r = await ADV('GET', '/api/jurimetria');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const j = r.corpo;
  assert.equal(typeof j.volume.n, 'number', 'contagem de processos aparece');
  assert.equal(typeof j.parados.n, 'number');
  assert.equal(typeof j.prazos.n, 'number');
  assert.equal(typeof j.clientes.por_processos.n, 'number');
  assert.equal(j.valor_causa.total, null, 'valor em R$ fica vazio');
  assert.equal(j.valor_causa.valor_mediana, null, 'mediana em R$ também');
  assert.equal(j.clientes.por_valor.total, null);
  // o painel comercial deste cargo também mantém as contagens
  const c = await ok(ADV, 'GET', '/api/paineis/comercial', undefined, 200);
  assert.deepEqual(c.funil.map((f) => f.n), [1, 1, 1]);
  assert.ok(c.funil.every((f) => f.valor === null));
});

test('contratos: contam pelo histórico, mesmo depois de o cartão seguir para outro quadro', async () => {
  const { agrupar, celula } = await import('../src/contratos-protocolos.js');
  assert.equal(celula('=SOMA(A1)'), '"\'=SOMA(A1)"');
  assert.equal(celula('Diz "oi"; ok'), '"Diz ""oi""; ok"');
  assert.deepEqual(agrupar([{ tipo: 'A' }, { tipo: null }], [{ tipo: 'A', acao_nova: true }, { tipo: 'A', acao_nova: false }], 'tipo'),
    [{ nome: 'A', contratos: 1, novas: 1, outras: 1 }, { nome: 'Não informado', contratos: 1, novas: 0, outras: 0 }]);

  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Tipo', chave: 'tipo_acao', tipo: 'texto_curto' });
  const analise = (await ok(A, 'GET', `/api/fluxos/${ctx.outro}`)).fases[0].id;
  await ok(A, 'PATCH', `/api/cards/${ctx.c1}`, { valores: { tipo_acao: 'Consumidor - Aéreo' } });
  await ok(A, 'POST', `/api/cards/${ctx.c1}/enviar`, { fluxo_id: ctx.outro }, 200);
  const novo = async (titulo) => (await ok(A, 'POST', `/api/fluxos/${ctx.crm}/cards`, { titulo, valores: { origem: 'Indicação' } })).card.id;
  // fechou por engano e voltou: não é contrato; fechou e foi arquivado no outro quadro: é, mas não espera mais protocolo
  const engano = await novo('Engano');
  await ok(A, 'POST', `/api/cards/${engano}/mover`, { fase_id: ctx.ganho }, 200);
  await ok(A, 'POST', `/api/cards/${engano}/mover`, { fase_id: ctx.lead }, 200);
  const encerrado = await novo('Encerrado');
  await ok(A, 'POST', `/api/cards/${encerrado}/mover`, { fase_id: ctx.ganho }, 200);
  await ok(A, 'POST', `/api/cards/${encerrado}/enviar`, { fluxo_id: ctx.outro }, 200);
  await ok(A, 'POST', `/api/cards/${encerrado}/arquivar`, {}, 200);

  const r = await ok(A, 'GET', '/api/paineis/contratos');
  assert.deepEqual(r.contratos.map((c) => c.titulo).sort(), ['Encerrado', 'Lead Um']);
  assert.deepEqual([r.resumo.mes_atual.contratos, r.resumo.periodo.contratos, r.resumo.periodo.novas], [2, 2, 0]);
  assert.equal(r.por_mes.length, 12);
  assert.equal(r.por_mes.reduce((s, m) => s + m.contratos, 0), 2);
  assert.deepEqual(r.por.tipo.map((x) => [x.nome, x.contratos]), [['Consumidor - Aéreo', 1], ['Não informado', 1]]);
  assert.deepEqual(r.por.canal.map((x) => [x.nome, x.contratos]).sort(), [['Indicação', 1], ['Instagram', 1]]);
  assert.deepEqual(r.esperando.map((c) => [c.titulo, c.dias]), [['Lead Um', 0]]);

  // o painel Comercial também deixa de zerar
  const c = await ok(A, 'GET', `/api/paineis/comercial?quadro=${ctx.crm}`);
  assert.equal(c.resumo.ganhos, 2);
  assert.deepEqual([c.ganhos_por_mes.at(-1).n, c.ganhos_por_mes.at(-1).valor], [2, 10000]);
  assert.equal(c.funil.find((f) => f.fase_id === ctx.ganho).n, 2);
  assert.ok(analise);
});

test('protocolos: data informada, ação nova separada, petição sem cartão, arquivo e permissões', async () => {
  // dados inventados, direto no banco: o caminho pela tela é testado em peticionamento-fluxos.test.js
  const dono = async (sql, p) => { await pglite.exec('RESET ROLE'); try { return (await pglite.query(sql, p)).rows; } finally { await pglite.exec('SET ROLE rito_app'); } };
  const [{ conta_id: conta }] = await dono('SELECT conta_id FROM cards WHERE id = $1', [ctx.c1]);
  const ano = Number((await ok(A, 'GET', '/api/paineis/contratos')).ano);
  await dono(`INSERT INTO card_protocolos (conta_id, card_id, origem, numero, data_protocolo, acao_nova) VALUES ($1, $2, 'fora', 'P-1', $3, true), ($1, $2, 'fora', 'P-2', $4, false)`,
    [conta, ctx.c1, `${ano - 1}-03-10`, `${ano - 1}-04-02`]);
  const [{ id: proc }] = await dono(`INSERT INTO processos (conta_id, numero_cnj, numero_limpo, segmento, tribunal) VALUES ($1, '0000832-35.2018.4.01.3202', '00008323520184013202', 4, 'trf1') RETURNING id`, [conta]);
  await dono(`INSERT INTO peticoes (conta_id, processo_id, titulo, situacao, protocolo, data_protocolo) VALUES ($1, $2, 'Réplica', 'protocolada', '=1+1', $3)`, [conta, proc, `${ano - 1}-03-20T15:00:00Z`]);

  const r = await ok(A, 'GET', `/api/paineis/contratos?ano=${ano - 1}`);
  assert.deepEqual(r.resumo.periodo, { contratos: 0, novas: 1, outras: 2 });
  assert.deepEqual([r.por_mes[2].novas, r.por_mes[2].outras, r.por_mes[3].outras], [1, 1, 1]);
  assert.deepEqual(r.por.tribunal.map((x) => x.nome).sort(), ['Não informado', 'TRF1']);
  assert.ok(r.anos.includes(ano) && r.anos.includes(ano - 1));
  assert.equal(r.esperando.length, 0, 'já tem protocolo');
  assert.deepEqual((await ok(A, 'GET', `/api/paineis/contratos?ano=${ano - 1}&mes=4`)).protocolos.map((p) => p.numero), ['P-2']);

  const { status } = await A('GET', `/api/paineis/contratos/planilha?lista=protocolos&ano=${ano - 1}`);
  assert.equal(status, 200);
  assert.ok((await dono("SELECT 1 FROM auditoria WHERE acao = 'painel.exportar'")).length, 'quem baixou fica registrado');
  assert.equal((await A('GET', '/api/paineis/contratos?mes=13')).status, 400);
  for (const s of [EST, SEC]) for (const c of ['contratos', 'contratos/planilha']) assert.equal((await s('GET', `/api/paineis/${c}`)).status, 403, c);
  const b = await ok(B, 'GET', `/api/paineis/contratos?ano=${ano - 1}`);
  assert.deepEqual([b.contratos.length, b.protocolos.length, b.configurado], [0, 0, false], 'o outro escritório não vê nada');
});

test('histórico de antes do Rito: prévia não grava, não duplica, conta no painel e respeita quem vê', async () => {
  const rota = '/api/paineis/contratos/historico';
  const antes = await ok(A, 'GET', '/api/paineis/contratos?ano=2020');
  const itens = [
    { origem_id: 'C1/P1', cliente: 'Zeca Fictício', tipo: 'Consumidor - Aéreo', canal: 'Tráfego', contrato_em: '2020-01-24', protocolo_em: '2020-01-30', processo: '0000832-35.2018.4.01.3202', tribunal: 'TRF1', acao_nova: false },
    { origem_id: 'C2', cliente: 'Lia Fictícia', contrato_em: '2020-02-03', desistiu: true },
    { origem_id: 'C3', cliente: 'Rui Fictício', contrato_em: '2020-02-04' },
    { origem_id: 'P9', cliente: 'Nina Fictícia', protocolo_em: '2020-02-05' },
  ];
  assert.equal((await ADV('POST', rota, { origem: 'x', itens })).status, 403, 'só o responsável');
  assert.deepEqual(await ok(A, 'POST', rota, { origem: 'planilha', itens }, 200), { simulado: true, novos: 4, ja_existiam: 0 });
  assert.deepEqual((await ok(A, 'GET', '/api/paineis/contratos?ano=2020')).resumo.periodo, antes.resumo.periodo, 'a prévia não grava');
  for (const ruim of [{ cliente: 'X', contrato_em: '2020-01-01' }, { origem_id: 'a', cliente: 'X' }, { origem_id: 'a', cliente: 'X', contrato_em: '2999-01-01' }, { origem_id: 'a', cliente: 'X', contrato_em: '2020-01-01', processo: '123' }]) {
    assert.equal((await A('POST', rota, { origem: 'planilha', simular: false, itens: [itens[0], ruim] })).status, 400, JSON.stringify(ruim));
  }
  assert.deepEqual(await ok(A, 'POST', rota, { origem: 'planilha', simular: false, itens }), { simulado: false, novos: 4, ja_existiam: 0 });
  assert.equal((await ok(A, 'POST', rota, { origem: 'planilha', simular: false, itens })).novos, 0, 'de novo não duplica');
  assert.equal((await ok(A, 'POST', rota, { origem: 'outra', simular: false, itens: [{ ...itens[0], origem_id: 'z' }] })).novos, 0, 'nem o mesmo processo por outra origem');

  const r = await ok(A, 'GET', '/api/paineis/contratos?ano=2020');
  assert.deepEqual(r.resumo.periodo, { contratos: 3, novas: 1, outras: 1 });
  assert.equal(r.resumo.dias_ate_protocolo, 6);
  assert.deepEqual(r.contratos.map((c) => [c.cliente, c.onde, c.protocolado_em]), [['Zeca Fictício', 'Anterior ao Rito', '2020-01-30'], ['Lia Fictícia', 'Desistiu', null], ['Rui Fictício', 'Anterior ao Rito', null]]);
  const espera = r.esperando.map((c) => c.cliente);
  assert.ok(espera.includes('Rui Fictício') && !espera.includes('Lia Fictícia') && !espera.includes('Zeca Fictício'));

  // outro escritório não vê; quem só vê os próprios processos também não
  assert.equal((await ok(B, 'GET', '/api/paineis/contratos?ano=2020')).contratos.length, 0);
  const { comConta, linhas } = await import('../src/db.js');
  const [{ conta_id: conta }] = await comConta(1, () => linhas('SELECT conta_id FROM cards WHERE id = $1', [ctx.c1]));
  assert.equal((await comConta(conta, () => linhas('SELECT 1 FROM contratos_historico'), { usuarioId: ctx.advogado, veTodos: false })).length, 0);

  // LGPD: anonimizar o cliente de mesmo nome limpa a linha
  const cli = (await ok(A, 'POST', '/api/clientes', { nome: 'Zeca Fictício' })).cliente.id;
  assert.equal((await ok(A, 'GET', `/api/clientes/${cli}/exportar`)).contratos_anteriores.length, 1);
  await ok(A, 'POST', `/api/clientes/${cli}/anonimizar`, { confirmar: true }, 200);
  assert.ok(!JSON.stringify((await ok(A, 'GET', '/api/paineis/contratos?ano=2020'))).includes('Zeca'));

  assert.deepEqual(await ok(A, 'DELETE', `${rota}?origem=planilha`, {}), { apagados: 4 });
  assert.equal((await ok(A, 'GET', '/api/paineis/contratos?ano=2020')).contratos.length, 0);
});

test('histórico ligado ao cartão: conta uma vez, o protocolo do cartão vale e dá para desfazer', async () => {
  const rota = '/api/paineis/contratos/historico';
  const ligar = (ligacoes, simular = false, status = 200) => ok(A, 'POST', `${rota}/ligar`, { origem: 'infinitum', simular, ligacoes }, status);
  const painel = async (ano) => ok(A, 'GET', `/api/paineis/contratos?ano=${ano}`);
  const novo = async (fluxo, titulo, valores = {}) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, { titulo, valores })).card.id;
  const registrar = (id, numero, data, acao_nova = true) => dono(`INSERT INTO card_protocolos (conta_id, card_id, origem, numero, data_protocolo, acao_nova)
    SELECT conta_id, id, 'fora', $2, $3, $4 FROM cards WHERE id = $1`, [id, numero, data, acao_nova]);
  const dono = async (sql, p) => { await pglite.exec('RESET ROLE'); try { return (await pglite.query(sql, p)).rows; } finally { await pglite.exec('SET ROLE rito_app'); } };

  await ok(A, 'POST', rota, { origem: 'infinitum', simular: false, itens: [
    { origem_id: 'C1', cliente: 'Íris Fictícia', tipo: 'Da planilha', canal: 'Tráfego', contrato_em: '2021-03-01' },
    { origem_id: 'C2', cliente: 'Otto Fictício', contrato_em: '2021-03-02', protocolo_em: '2021-04-10', processo: '0000832-35.2018.4.01.3202' },
    { origem_id: 'C3', cliente: 'Davi Fictício', contrato_em: '2021-03-03' },
  ] });
  // C1 passou pelo comercial (contaria de novo); C2 já protocolado; C3 num quadro sem fase de ganho
  const c1 = await novo(ctx.crm, 'IRIS  ficticia', { tipo_acao: 'Do cartão' });
  await ok(A, 'POST', `/api/cards/${c1}/mover`, { fase_id: ctx.ganho }, 200);
  const c2 = await novo(ctx.outro, 'Otto Fictício');
  const c3 = await novo(ctx.outro, 'Outra Pessoa');
  const esteAno = new Date().getFullYear();
  const antes = (await painel(esteAno)).resumo.periodo;
  const ligacoes = [{ origem_id: 'C1', card_id: c1 }, { origem_id: 'C2', card_id: c2 }, { origem_id: 'C3', card_id: c3 }];

  // quem pode, prévia e erros: nada é gravado
  assert.equal((await ADV('POST', `${rota}/ligar`, { origem: 'infinitum', ligacoes })).status, 403);
  assert.equal((await B('POST', `${rota}/ligar`, { origem: 'infinitum', ligacoes })).status, 404, 'o outro escritório não alcança');
  assert.deepEqual(await ligar(ligacoes, true), { simulado: true, mudaram: 3, ja_estavam: 0, conferir: [{ origem_id: 'C3', historico: 'Davi Fictício', cartao: 'Outra Pessoa' }] });
  await ligar([ligacoes[0], { origem_id: 'C9', card_id: c2 }], false, 404);
  await ligar([ligacoes[0], { origem_id: 'C2', card_id: 999999 }], false, 404);
  await ligar([ligacoes[0], { origem_id: 'C2', card_id: c1 }], false, 400);
  await ligar([{ origem_id: 'C1', card_id: 'x' }], false, 400);
  assert.equal((await dono('SELECT 1 FROM contratos_historico WHERE card_id IS NOT NULL')).length, 0);

  assert.equal((await ligar(ligacoes)).mudaram, 3);
  assert.equal((await ligar(ligacoes)).ja_estavam, 3);
  await ligar([{ origem_id: 'C1', card_id: c2 }], false, 409);

  // sem protocolo ainda: espera, na data da planilha, com os dados do cartão completados pela planilha
  let r = await painel(2021);
  assert.deepEqual(r.resumo.periodo, { contratos: 3, novas: 1, outras: 0 });
  assert.equal((await painel(esteAno)).resumo.periodo.contratos, antes.contratos - 1, 'o contrato deixou de contar também pelo cartão');
  const iris = r.contratos.find((c) => c.card_id === c1);
  assert.deepEqual([iris.data, iris.tipo, iris.canal], ['2021-03-01', 'Do cartão', 'Tráfego']);
  assert.deepEqual(r.esperando.filter((c) => c.data.startsWith('2021')).map((c) => c.card_id), [c1, c3]);

  // o cartão registra o protocolo: sai da espera e mede o tempo; o de C2 é o mesmo que já veio da planilha
  await registrar(c1, 'P-10', '2021-03-11');
  await registrar(c2, 'P-20', '2021-05-20');
  await registrar(c2, 'P-21', '2021-06-01', false);
  r = await painel(2021);
  assert.deepEqual(r.resumo.periodo, { contratos: 3, novas: 2, outras: 1 });
  assert.deepEqual(r.contratos.map((c) => c.protocolado_em), ['2021-03-11', '2021-04-10', null]);
  assert.equal(r.resumo.dias_ate_protocolo, Math.round((10 + 39) / 2));
  assert.deepEqual(r.esperando.filter((c) => c.data.startsWith('2021')).map((c) => c.card_id), [c3]);

  // cartão arquivado não espera mais; trocar cartões entre linhas, desfazer e apagar o cartão
  await ok(A, 'POST', `/api/cards/${c3}/arquivar`, {}, 200);
  assert.ok(!(await painel(2021)).esperando.some((c) => c.card_id === c3));
  assert.equal((await ligar([{ origem_id: 'C1', card_id: c2 }, { origem_id: 'C2', card_id: c1 }])).mudaram, 2);
  assert.equal((await ligar([{ origem_id: 'C1', card_id: null }, { origem_id: 'C2', card_id: null }])).mudaram, 2);
  await dono('DELETE FROM cards WHERE id = $1', [c3]);
  assert.deepEqual((await dono("SELECT DISTINCT card_id FROM contratos_historico WHERE origem = 'infinitum'")), [{ card_id: null }]);
  assert.ok((await dono("SELECT 1 FROM auditoria WHERE acao = 'painel.ligar_historico'")).length);
  await ok(A, 'DELETE', `${rota}?origem=infinitum`, {});
});
