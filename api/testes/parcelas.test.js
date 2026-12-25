// Contratos com parcelas (parcelado e mensal), honorários no processo e o que vem do cartão do CRM.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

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
async function ok(quem, metodo, caminho, corpo) {
  const r = await quem(metodo, caminho, corpo);
  assert.ok(r.status < 300, `${metodo} ${caminho} → ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok_) => servidor.listen(0, '127.0.0.1', ok_));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok_) => servidor?.close(ok_));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const DONO = sessao();
const OUTRO = sessao();
const pessoas = { advogado: sessao(), assistente: sessao(), estagiario: sessao(), secretaria: sessao(), financeiro: sessao(), semValores: sessao() };
const ids = {};
const ctx = {};

const cnj = (n) => {
  const seq = String(n).padStart(7, '0'); const ano = '2026'; const j = '8'; const tr = '04'; const oooo = '0001';
  const dv = String(98n - (BigInt(seq + ano + j + tr + oooo) * 100n) % 97n).padStart(2, '0');
  return `${seq}-${dv}.${ano}.${j}.${tr}.${oooo}`;
};
const contratos = async (filtro = '') => (await ok(DONO, 'GET', `/api/honorarios${filtro}`)).honorarios;
const contaDoDono = async () => (await ok(DONO, 'GET', '/api/eu')).conta.id;
const resumo = async () => ok(DONO, 'GET', '/api/financeiro/resumo');
const esperados = async (quem = DONO) => (await ok(quem, 'GET', '/api/financeiro/resumo')).esperados;

test('preparação: equipe, cargos, três processos e um cliente', async () => {
  await ok(DONO, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa Fictício', nome: 'Ana', email: 'ana@exemplo.test', senha: 'SenhaBoa123' });
  await ok(OUTRO, 'POST', '/api/auth/cadastro', { escritorio: 'Beta Fictício', nome: 'Bia', email: 'bia@exemplo.test', senha: 'SenhaBoa123' });
  const papeis = { advogado: 'advogado', assistente: 'assistente', estagiario: 'estagiario', secretaria: 'secretaria', financeiro: 'secretaria', semValores: 'secretaria' };
  for (const [chave, papel] of Object.entries(papeis)) {
    const email = `${chave.toLowerCase()}@exemplo.test`;
    const m = await ok(DONO, 'POST', '/api/equipe', { nome: `Pessoa ${chave}`, email, papel, acesso_processos: 'todos' });
    await ok(pessoas[chave], 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria });
    ids[chave] = m.membro?.id ?? m.id;
  }
  const equipe = (await ok(DONO, 'GET', '/api/equipe')).equipe;
  for (const chave of Object.keys(papeis)) ids[chave] = equipe.find((p) => p.email === `${chave.toLowerCase()}@exemplo.test`).id;

  const cargos = (await ok(DONO, 'GET', '/api/cargos')).cargos;
  const cargo = (nome) => cargos.find((c) => c.nome === nome);
  const financeiro = cargo('Financeiro') ?? (await ok(DONO, 'POST', '/api/cargos', { nome: 'Financeiro', papel_base: 'secretaria',
    permissoes: { modulos: { financeiro: ['ver', 'criar', 'editar'], clientes: ['ver'] }, especiais: ['ver_valores'] } })).cargo;
  await ok(DONO, 'POST', '/api/cargos/atribuir', { usuario_id: ids.financeiro, cargo_id: financeiro.id });
  const cego = (await ok(DONO, 'POST', '/api/cargos', { nome: 'Cobrança sem valores', papel_base: 'secretaria',
    permissoes: { modulos: { financeiro: ['ver', 'criar'] }, especiais: [] } })).cargo;
  await ok(DONO, 'POST', '/api/cargos/atribuir', { usuario_id: ids.semValores, cargo_id: cego.id });
  for (const chave of ['financeiro', 'semValores']) await ok(DONO, 'PATCH', `/api/equipe/${ids[chave]}/faturamento`, { permissoes_extras: ['faturar'] });

  ctx.cli = (await ok(DONO, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF' })).cliente.id;
  ctx.proc = [];
  for (let n = 1; n <= 3; n++) ctx.proc.push((await ok(DONO, 'POST', '/api/processos', { numero_cnj: cnj(n) })).processo.id);
});

test('contas puras: dia 31, centavos que sobram, pagamento sem parcela abate a mais antiga', async () => {
  const { mesesDepois, dividir, distribuir, resumir } = await import('../src/parcelas.js');
  assert.deepEqual([0, 1, 2, 3].map((i) => mesesDepois('2027-01-31', i)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.equal(mesesDepois('2027-02-28', 1, 31), '2027-03-31');
  assert.equal(mesesDepois('2026-12-15', 2), '2027-02-15');
  assert.deepEqual(dividir(1000, 3), [334, 333, 333]);
  const p = [1, 2, 3].map((n) => ({ id: n, numero: n, valor: 100, vencimento: `2026-0${n}-10` }));
  const d = distribuir(p, [{ parcela_id: 3, valor: 100 }, { parcela_id: null, valor: 130 }], { hoje: '2026-02-20' });
  assert.deepEqual(d.map((x) => [x.pago_centavos, x.situacao]), [[100, 'paga'], [30, 'atrasada'], [100, 'paga']]);
  assert.deepEqual(resumir(d), { atrasado_centavos: 70, proximo_vencimento: '2026-02-10' });
});

test('percentual do cartão: só quando é um número claro', async () => {
  const { lerPercentual } = await import('../src/honorarios-do-cartao.js');
  assert.equal(lerPercentual('30% (trinta por cento)'), 30);
  assert.equal(lerPercentual('12,5 %'), 12.5);
  for (const v of ['20% a 30%', 'a combinar', '', null, '0%', '150%']) assert.equal(lerPercentual(v), null, String(v));
});

test('mensal: 12 meses viram 12 cobranças; só a vencida está em atraso', async () => {
  const { hoje } = await import('../src/datas.js');
  const { mesesDepois } = await import('../src/parcelas.js');
  const primeiro = mesesDepois(hoje(new Date(), 'America/Manaus'), -1);
  assert.equal((await DONO('POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'x', modalidade: 'mensal', valor_parcela_centavos: 100000, parcelas: 12 })).status, 400, 'sem vencimento');
  assert.equal((await DONO('POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'x', modalidade: 'mensal', valor_parcela_centavos: 100000, vencimento: primeiro })).status, 400, 'sem meses');
  const h = (await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Consultoria', modalidade: 'mensal', valor_parcela_centavos: 150000, parcelas: 12, vencimento: primeiro })).honorario;
  ctx.mensal = h.id;
  assert.equal(h.valor_total_centavos, 1800000);
  assert.equal(h.cobrancas.length, 12);
  assert.deepEqual(h.cobrancas.map((p) => p.vencimento), Array.from({ length: 12 }, (_, i) => mesesDepois(primeiro, i)));
  assert.equal(h.atrasado_centavos, 150000);
  const { totais, a_receber } = await resumo();
  assert.deepEqual([totais.a_receber_centavos, totais.atrasado_centavos, totais.contratos_atrasados], [1800000, 150000, 1]);
  assert.equal(a_receber[0].vencimento, primeiro);
});

test('receber uma parcela escolhida, estornar, e o total nunca passa do combinado', async () => {
  const h = (await contratos()).find((x) => x.id === ctx.mensal);
  const terceira = h.cobrancas[2];
  const r = await ok(DONO, 'POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 150000, parcela_id: terceira.id });
  assert.deepEqual(r.honorario.cobrancas.map((p) => p.situacao).slice(0, 4), ['atrasada', 'aberta', 'paga', 'aberta']);
  assert.equal(r.honorario.atrasado_centavos, 150000, 'pagar a terceira não tira o atraso da primeira');
  const volta = await ok(DONO, 'DELETE', `/api/honorarios/${h.id}/pagamentos/${r.pagamento.id}`, {});
  assert.equal(volta.honorario.cobrancas[2].situacao, 'aberta');
  const pg = await ok(DONO, 'POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 150000 });
  assert.equal(pg.honorario.cobrancas[0].situacao, 'paga', 'sem dizer a parcela, abate a mais antiga');
  assert.equal(pg.honorario.atrasado, false);
  assert.equal((await DONO('POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 1, parcela_id: 999999 })).status, 400);
  assert.equal((await DONO('POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 1650001 })).status, 400);
});

test('mudar uma parcela, acrescentar meses e encerrar: o total acompanha e o recebido fica', async () => {
  const h = (await contratos()).find((x) => x.id === ctx.mensal);
  const [paga, segunda] = h.cobrancas;
  assert.equal((await DONO('PATCH', `/api/honorarios/${h.id}/parcelas/${paga.id}`, { valor_centavos: 5 })).status, 409);
  let r = (await ok(DONO, 'PATCH', `/api/honorarios/${h.id}/parcelas/${segunda.id}`, { valor_centavos: 200000, vencimento: '2099-01-10' })).honorario;
  assert.equal(r.valor_total_centavos, 1850000);
  assert.equal((await DONO('PATCH', `/api/honorarios/${h.id}`, { valor_total_centavos: 1 })).status, 400);
  assert.equal((await DONO('PATCH', `/api/honorarios/${h.id}`, { vencimento: '2027-01-01' })).status, 400);
  await ok(DONO, 'PATCH', `/api/honorarios/${h.id}/parcelas/${segunda.id}`, { valor_centavos: 150000, vencimento: segunda.vencimento });
  r = (await ok(DONO, 'POST', `/api/honorarios/${h.id}/parcelas`, { meses: 2, valor_centavos: 180000 })).honorario;
  assert.equal(r.parcelas, 14);
  assert.equal(r.valor_total_centavos, 1800000 + 360000);
  const { mesesDepois } = await import('../src/parcelas.js');
  assert.equal(r.cobrancas[13].vencimento, mesesDepois(h.vencimento, 13));
  r = (await ok(DONO, 'POST', `/api/honorarios/${h.id}/encerrar`, { a_partir_de: h.cobrancas[4].vencimento })).honorario;
  assert.deepEqual([r.parcelas, r.valor_total_centavos, r.recebido_centavos, r.situacao], [4, 600000, 150000, 'aberto']);
  r = (await ok(DONO, 'POST', `/api/honorarios/${h.id}/encerrar`, { a_partir_de: h.cobrancas[1].vencimento })).honorario;
  assert.deepEqual([r.parcelas, r.situacao, r.em_aberto_centavos], [1, 'quitado', 0], 'só restou o que foi pago');
  r = (await ok(DONO, 'POST', `/api/honorarios/${h.id}/parcelas`, { meses: 1 })).honorario;
  assert.deepEqual([r.parcelas, r.situacao], [2, 'aberto'], 'renovar reabre');
  // sem nada pago, encerrar tudo cancela o contrato e guarda as parcelas nele
  const novo = (await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Desistiu', modalidade: 'mensal', valor_parcela_centavos: 1000, parcelas: 3, vencimento: '2099-01-31' })).honorario;
  assert.deepEqual(novo.cobrancas.map((p) => p.vencimento), ['2099-01-31', '2099-02-28', '2099-03-31']);
  r = (await ok(DONO, 'POST', `/api/honorarios/${novo.id}/encerrar`, {})).honorario;
  assert.deepEqual([r.situacao, r.parcelas, r.em_aberto_centavos], ['cancelado', 3, 0]);
  const acoes = (await ok(DONO, 'GET', '/api/auditoria?limite=100')).registros.map((a) => a.acao);
  for (const a of ['honorario.parcela', 'honorario.acrescentar', 'honorario.encerrar']) assert.ok(acoes.includes(a), a);
});

test('contrato parcelado de antes da mudança ganha as parcelas, e o já recebido abate as mais antigas', async () => {
  const conta_id = await contaDoDono();
  const { comConta, linha, query } = await import('../src/db.js');
  const h = await comConta(conta_id, () => linha(`INSERT INTO honorarios (conta_id, cliente_id, descricao, modalidade, valor_total_centavos, parcelas, vencimento)
    VALUES ($1, $2, 'Antigo', 'parcelado', 1000, 3, current_date - 40) RETURNING id`, [conta_id, ctx.cli]));
  await comConta(conta_id, () => query('INSERT INTO honorarios_pagamentos (honorario_id, valor_centavos) VALUES ($1, 334)', [h.id]));
  const antes = (await contratos()).find((x) => x.id === h.id);
  assert.equal(antes.cobrancas, null);
  const sql = fs.readFileSync(path.join(AQUI, '..', 'migracoes', '822_honorarios_parcelas.sql'), 'utf8');
  await pglite.exec('RESET ROLE');
  try { await pglite.exec(sql); await pglite.exec(sql); } finally { await pglite.exec('SET ROLE rito_app'); } // rodar de novo não duplica
  const depois = (await contratos()).find((x) => x.id === h.id);
  assert.deepEqual(depois.cobrancas.map((p) => [p.valor_centavos, p.situacao]), [[334, 'paga'], [333, 'atrasada'], [333, 'aberta']]);
  assert.equal(depois.atrasado_centavos, 333);
  assert.equal((await contratos()).find((x) => x.id === ctx.mensal).cobrancas.length, 2, 'o mensal não foi mexido');
  await ok(DONO, 'PATCH', `/api/honorarios/${h.id}`, { situacao: 'cancelado' });
});

test('honorários do processo: o mesmo contrato do Financeiro, editável; estimado à parte e contado quando falta', async () => {
  const [p1, p2] = ctx.proc;
  await ok(DONO, 'PATCH', `/api/processos/${p1}`, { valor_causa_centavos: 10000000 });
  const h = (await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, processo_id: p1, descricao: 'Êxito', modalidade: 'exito', valor_total_centavos: 0, percentual_exito: 30 })).honorario;
  await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, processo_id: p2, descricao: 'Êxito 2', modalidade: 'exito', valor_total_centavos: 0, percentual_exito: 20 });
  assert.deepEqual((await contratos(`?processo=${p1}`)).map((x) => x.id), [h.id]);
  assert.deepEqual((await esperados()).estimado, { processos: 0, sem_estimativa: 2, valor_centavos: null });
  const receber = (await resumo()).totais.a_receber_centavos;
  const r = await ok(DONO, 'PATCH', `/api/processos/${p1}`, { honorarios_estimados_centavos: 900000 });
  assert.equal(r.processo.honorarios_estimados_centavos, 900000);
  let e = await esperados();
  assert.deepEqual(e.estimado, { processos: 1, sem_estimativa: 1, valor_centavos: 900000 });
  assert.equal(e.exito.valor_centavos, 3000000, 'o possível não muda');
  assert.equal((await resumo()).totais.a_receber_centavos, receber, 'o estimado não entra no a receber');
  await ok(DONO, 'PATCH', `/api/honorarios/${h.id}`, { percentual_exito: 20 });
  assert.equal((await esperados()).exito.valor_centavos, 2000000);
  assert.equal((await DONO('PATCH', `/api/honorarios/${h.id}`, { percentual_exito: null })).status, 400);
  await ok(DONO, 'POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 250000 });
  e = await esperados();
  assert.equal(e.estimado.valor_centavos, 650000, 'o êxito já recebido sai do que ainda se espera');
  await ok(DONO, 'PATCH', `/api/processos/${p1}`, { honorarios_estimados_centavos: null });
  assert.equal((await esperados()).estimado.valor_centavos, null);
});

test('quem não vê os honorários não vê, não grava e não mexe; outro escritório não alcança', async () => {
  const [p1] = ctx.proc;
  await ok(DONO, 'PATCH', `/api/processos/${p1}`, { honorarios_estimados_centavos: 900000 });
  for (const chave of ['advogado', 'assistente', 'estagiario', 'secretaria', 'financeiro', 'semValores']) {
    const r = await pessoas[chave]('GET', `/api/processos/${p1}`);
    if (r.status === 200) assert.ok(!('honorarios_estimados_centavos' in r.corpo.processo), chave);
    assert.equal((await pessoas[chave]('PATCH', `/api/processos/${p1}`, { honorarios_estimados_centavos: 1 })).status, 403, chave);
  }
  for (const chave of ['advogado', 'assistente', 'estagiario', 'secretaria']) {
    assert.equal((await pessoas[chave]('GET', `/api/honorarios?processo=${p1}`)).status, 403, chave);
    assert.equal((await pessoas[chave]('POST', `/api/honorarios/${ctx.mensal}/encerrar`, {})).status, 403, chave);
  }
  await ok(DONO, 'PATCH', `/api/equipe/${ids.advogado}/faturamento`, { permissoes_extras: ['faturar'] });
  assert.equal((await ok(pessoas.advogado, 'GET', `/api/processos/${p1}`)).processo.honorarios_estimados_centavos, 900000);
  const cego = (await ok(pessoas.semValores, 'GET', '/api/honorarios')).honorarios.find((x) => x.id === ctx.mensal);
  assert.ok(cego.cobrancas.every((p) => p.valor_centavos === null && p.falta_centavos === null && p.vencimento));
  assert.equal((await pessoas.semValores('POST', `/api/honorarios/${ctx.mensal}/encerrar`, {})).status, 403, 'encerrar é editar');
  const parcela = (await contratos()).find((x) => x.id === ctx.mensal).cobrancas[1].id;
  assert.equal((await OUTRO('PATCH', `/api/honorarios/${ctx.mensal}/parcelas/${parcela}`, { valor_centavos: 1 })).status, 404);
  assert.equal((await OUTRO('POST', `/api/honorarios/${ctx.mensal}/encerrar`, {})).status, 404);
});

test('do CRM para o processo: preenche o vazio, vem do cartão de origem, nunca troca o que já está lá', async () => {
  const campo = (corpo) => ok(DONO, 'POST', '/api/fluxo-campos', corpo);
  await campo({ rotulo: 'Honorários estimados', chave: 'honorarios_estimados', tipo: 'moeda' });
  await campo({ rotulo: 'Honorários percentual', chave: 'honorarios_percentual', tipo: 'selecao', opcoes: { lista: ['25% (vinte e cinco por cento)', '30% (trinta por cento)'] } });
  const f = (await ok(DONO, 'POST', '/api/fluxos', { nome: 'CRM' })).fluxo;
  await ok(DONO, 'POST', `/api/fluxos/${f.id}/fases`, { nome: 'Entrada' });
  const { gravar, inserirCard } = await import('../src/rotas-fluxos.js');
  const { levarHonorariosAoProcesso } = await import('../src/honorarios-do-cartao.js');
  const { comConta, linha, query } = await import('../src/db.js');
  const conta = await contaDoDono();
  const fase = await comConta(conta, async () => (await linha('SELECT id FROM fluxo_fases WHERE fluxo_id = $1 ORDER BY id LIMIT 1', [f.id])).id);
  const outroCli = (await ok(DONO, 'POST', '/api/clientes', { nome: 'Cliente do CRM', tipo_pessoa: 'PF' })).cliente.id;
  const proc = async (n) => (await ok(DONO, 'POST', '/api/processos', { numero_cnj: cnj(n) })).processo.id;
  const estimado = async (id) => (await ok(DONO, 'GET', `/api/processos/${id}`)).processo.honorarios_estimados_centavos;
  const [a, b, c] = [await proc(20), await proc(21), await proc(22)];
  await comConta(conta, async () => {
    const crm = await inserirCard({ fluxo_id: f.id, fase_id: fase, titulo: 'No CRM', cliente_id: outroCli, valores: { honorarios_estimados: 700000, honorarios_percentual: '30% (trinta por cento)' } });
    ctx.crm = crm.id;
    await gravar(crm.id, { processo_id: a });
    // o cartão seguinte nasceu do primeiro e não repete os campos
    const filho = await inserirCard({ fluxo_id: f.id, fase_id: fase, titulo: 'Protocolo', valores: {} });
    await query("INSERT INTO card_eventos (card_id, tipo, dados) VALUES ($1, 'criado', $2)", [filho.id, JSON.stringify({ origem_card_id: crm.id })]);
    ctx.filho = filho.id;
  });
  assert.equal(await estimado(a), 700000);
  const [h] = await contratos(`?processo=${a}`);
  assert.deepEqual([h.modalidade, h.percentual_exito, h.valor_total_centavos, h.cliente_id], ['exito', 30, 0, outroCli]);
  // mudar o cartão depois não troca o que já está no processo, nem cria outro contrato
  await ok(DONO, 'PATCH', `/api/processos/${a}`, { honorarios_estimados_centavos: 123400 });
  await comConta(conta, async () => {
    const { valores } = await linha('SELECT valores FROM cards WHERE id = $1', [ctx.crm]);
    await gravar(ctx.crm, { valores: { ...valores, honorarios_estimados: 999900, honorarios_percentual: '25% (vinte e cinco por cento)' } });
  });
  assert.equal(await estimado(a), 123400);
  assert.equal((await contratos(`?processo=${a}`)).length, 1);
  // a origem está ligada a OUTRO processo: não empresta
  await comConta(conta, () => gravar(ctx.filho, { processo_id: b }));
  assert.equal(await estimado(b), null);
  // solta a origem: agora o cartão nascido dela leva os honorários ao processo dele
  await comConta(conta, async () => { await gravar(ctx.crm, { processo_id: null }); await gravar(ctx.filho, { processo_id: c }); });
  assert.equal(await estimado(c), 999900);
  assert.deepEqual((await contratos(`?processo=${c}`)).map((x) => [x.percentual_exito, x.cliente_id]), [[25, outroCli]]);
  await comConta(conta, () => levarHonorariosAoProcesso(ctx.filho));
  assert.equal((await contratos(`?processo=${c}`)).length, 1, 'levar de novo não duplica');
  const reg = (await ok(DONO, 'GET', '/api/auditoria?limite=100')).registros;
  assert.ok(reg.some((x) => x.acao === 'processo.honorarios_do_cartao'));
});
