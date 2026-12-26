// Testes de tipos de atividade/despesa e de Despesas (Issue #58): listas padrão, quem edita, tipo no lançamento
// de horas, despesa com escopo e revisão iguais às horas, despesa reembolsável na fatura, reembolso ao profissional.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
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
  pastaDocs = await fs.mkdtemp(path.join(os.tmpdir(), 'rito-despesas-'));
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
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
  await fs.rm(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); // dono
const ADV = sessao(); // advogado
const REV = sessao(); // aprovar_horas, responsável pelo caso
const FAT = sessao(); // faturar
const B = sessao(); // outro escritório
const ctx = {};

test('preparação', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, chave] of [[ADV, 'adv'], [REV, 'rev'], [FAT, 'fat']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@alfa.test`, papel: 'advogado' });
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@alfa.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }
  await A('PATCH', `/api/equipe/${ctx.rev}/faturamento`, { permissoes_extras: ['aprovar_horas'] });
  await A('PATCH', `/api/equipe/${ctx.fat}/faturamento`, { permissoes_extras: ['faturar'] });
  ctx.cli = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.caso = (await A('POST', '/api/casos', { cliente_id: ctx.cli, titulo: 'Contencioso', responsavel_id: ctx.rev })).corpo.caso.id;
  // fixo: sem horas faturáveis, o total da fatura vem do fixo + despesas
  assert.equal((await A('PUT', `/api/casos/${ctx.caso}/cobranca`, { regime: 'fixo', valor_fixo_centavos: 100000, periodicidade: 'unico' })).status, 200);
});

test('tipos de atividade e de despesa: padrões, quem edita, isolamento', async () => {
  let r = await ADV('GET', '/api/tipos-atividade');
  assert.equal(r.status, 200);
  assert.ok(r.corpo.tipos.length >= 10, 'lista nasce com os padrões');
  const reuniao = r.corpo.tipos.find((t) => t.nome === 'Reunião com cliente');
  assert.ok(reuniao?.modelo, 'tipo padrão tem texto modelo');
  ctx.tipoReuniao = reuniao.id;
  assert.equal((await A('GET', '/api/tipos-atividade')).corpo.tipos.length, r.corpo.tipos.length, 'segunda leitura não duplica');
  assert.ok((await ADV('GET', '/api/tipos-despesa')).corpo.tipos.some((t) => t.nome === 'Custas judiciais'));

  assert.equal((await ADV('POST', '/api/tipos-atividade', { nome: 'Novo' })).status, 403, 'sem gerir_cobranca');
  r = await A('POST', '/api/tipos-atividade', { nome: 'Due diligence', modelo: 'Análise de due diligence: ' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.tipoDD = r.corpo.tipo.id;
  assert.equal((await A('POST', '/api/tipos-atividade', { nome: 'due DILIGENCE' })).status, 409, 'nome repetido');
  r = await A('PATCH', `/api/tipos-atividade/${ctx.tipoDD}`, { modelo: 'Due diligence societária: ', ativo: false });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.tipo.ativo, false);
  assert.ok(!(await ADV('GET', '/api/tipos-atividade')).corpo.tipos.some((t) => t.id === ctx.tipoDD), 'inativo some da lista');
  assert.ok((await A('GET', '/api/tipos-atividade?todos=1')).corpo.tipos.some((t) => t.id === ctx.tipoDD));
  r = await A('POST', '/api/tipos-despesa', { nome: 'Motoboy' });
  assert.equal(r.status, 201);
  ctx.tipoMotoboy = r.corpo.tipo.id;

  assert.ok(!(await B('GET', '/api/tipos-atividade')).corpo.tipos.some((t) => t.id === ctx.tipoDD), 'outro escritório não vê');
  assert.equal((await B('PATCH', `/api/tipos-atividade/${ctx.tipoReuniao}`, { nome: 'x' })).status, 404);
});

test('horas: tipo de atividade opcional no lançamento', async () => {
  let r = await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 30, descricao: 'Reunião', tipo_atividade_id: ctx.tipoReuniao });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.apontamento.tipo_atividade_id, r.corpo.apontamento.tipo_atividade_nome], [ctx.tipoReuniao, 'Reunião com cliente']);
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 30, descricao: 'x', tipo_atividade_id: ctx.tipoDD })).status, 400, 'tipo desativado');
  r = await ADV('PATCH', `/api/apontamentos/${r.corpo.apontamento.id}`, { tipo_atividade_id: null });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.apontamento.tipo_atividade_id, null);
});

test('despesas: lançar, ver, editar, revisar', async () => {
  const lancar = async (s, corpo) => {
    const r = await s('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'Custas de distribuição', valor_centavos: 15000, ...corpo });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.despesa;
  };
  const d1 = await lancar(ADV, { data: '2026-09-10', tipo_despesa_id: ctx.tipoMotoboy });
  assert.deepEqual([d1.situacao, d1.reembolsavel, d1.pago_por, d1.reembolso_situacao, d1.tipo_despesa_nome], ['aberto', true, 'escritorio', null, 'Motoboy']);
  const d2 = await lancar(ADV, { data: '2026-09-11', valor_centavos: 8000, pago_por: 'profissional', descricao: 'Táxi ao fórum' });
  assert.equal(d2.reembolso_situacao, 'pendente');
  const d3 = await lancar(ADV, { data: '2026-09-12', valor_centavos: 5000, reembolsavel: false, descricao: 'Café da reunião' });
  const d4 = await lancar(ADV, { data: '2026-09-13', valor_centavos: 7000, descricao: 'Cópias' });
  const dRev = await lancar(REV, { data: '2026-09-13', valor_centavos: 1000, descricao: 'Própria do revisor' });
  Object.assign(ctx, { d1: d1.id, d2: d2.id, d3: d3.id, d4: d4.id });

  assert.equal((await ADV('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'x', valor_centavos: 0 })).status, 400, 'valor zero');
  assert.equal((await ADV('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'x', valor_centavos: 100, data: '2999-01-01' })).status, 400, 'futuro');

  // escopo: ADV vê as suas; FAT (faturar) vê todas; REV vê as do caso em que é responsável; B não vê
  assert.equal((await ADV('GET', '/api/despesas')).corpo.despesas.length, 4);
  assert.equal((await FAT('GET', '/api/despesas')).corpo.despesas.length, 5);
  assert.equal((await REV('GET', '/api/despesas')).corpo.despesas.length, 5);
  assert.equal((await B('GET', `/api/despesas/${ctx.d1}`)).status, 404);
  const tot = (await ADV('GET', '/api/despesas')).corpo.totais;
  assert.deepEqual([tot.valor_centavos, tot.reembolsavel_centavos], [35000, 30000]);

  assert.equal((await ADV('PATCH', `/api/despesas/${ctx.d4}`, { valor_centavos: 7500 })).status, 200);
  assert.equal((await ADV('POST', `/api/despesas/${ctx.d1}/aprovar`, {})).status, 403, 'sem permissão');
  assert.equal((await REV('POST', `/api/despesas/${dRev.id}/aprovar`, {})).status, 403, 'não revisa a própria');
  assert.equal((await REV('POST', `/api/despesas/${ctx.d3}/glosar`, {})).status, 400, 'glosa exige motivo');
  assert.equal((await REV('POST', `/api/despesas/${ctx.d3}/glosar`, { motivo: 'Despesa interna' })).status, 200);
  assert.equal((await REV('POST', '/api/despesas/aprovar-lote', { ids: [ctx.d1, ctx.d2, ctx.d4] })).corpo.aprovadas, 3);
  assert.equal((await ADV('PATCH', `/api/despesas/${ctx.d1}`, { valor_centavos: 1 })).status, 409, 'aprovada não altera valor');
  assert.equal((await ADV('DELETE', `/api/despesas/${ctx.d1}`, {})).status, 409);
});

test('reembolso ao profissional: só aprovada, só quem fatura', async () => {
  assert.equal((await ADV('POST', `/api/despesas/${ctx.d2}/reembolso`, { pago: true })).status, 403);
  assert.equal((await FAT('POST', `/api/despesas/${ctx.d1}/reembolso`, { pago: true })).status, 400, 'paga pelo escritório');
  let r = await FAT('GET', '/api/despesas?reembolso=pendente');
  assert.deepEqual(r.corpo.despesas.map((d) => d.id), [ctx.d2]);
  assert.equal(r.corpo.totais.a_reembolsar_centavos, 8000);
  r = await FAT('POST', `/api/despesas/${ctx.d2}/reembolso`, { pago: true });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.despesa.reembolso_situacao, 'pago');
  assert.equal((await FAT('POST', `/api/despesas/${ctx.d2}/reembolso`, { pago: true })).status, 409, 'já pago');
  assert.equal((await REV('POST', `/api/despesas/${ctx.d2}/reabrir`, {})).status, 409, 'reembolso pago trava reabrir');
});

test('fatura: despesas reembolsáveis aprovadas entram; cancelar devolve', async () => {
  let r = await FAT('GET', `/api/casos/${ctx.caso}/pre-fatura?de=2026-09-01&ate=2026-09-30`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const pf = r.corpo.pre_fatura;
  assert.deepEqual(pf.despesas.map((d) => d.despesa_id).sort(), [ctx.d1, ctx.d2, ctx.d4].sort(), 'glosada e não reembolsável ficam fora');
  assert.equal(pf.valores.despesas_centavos, 15000 + 8000 + 7500);
  assert.equal(pf.valores.total_centavos, 100000 + 30500);
  assert.equal(pf.pendencias.despesas_em_aberto, 1, 'a do revisor ainda em aberto');

  r = await FAT('POST', '/api/faturas', { caso_id: ctx.caso, de: '2026-09-01', ate: '2026-09-30' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const f = r.corpo.fatura;
  assert.equal(Number(f.valor_despesas_centavos), 30500);
  assert.equal((await ADV('GET', `/api/despesas/${ctx.d1}`)).corpo.despesa.situacao, 'faturado');
  assert.equal((await FAT('GET', `/api/faturas/${f.id}`)).corpo.despesas.length, 3);
  assert.equal((await REV('POST', `/api/despesas/${ctx.d1}/reabrir`, {})).status, 409, 'faturada não reabre');
  assert.equal((await FAT('GET', `/api/casos/${ctx.caso}/pre-fatura?de=2026-09-01&ate=2026-09-30`)).corpo.pre_fatura.despesas.length, 0, 'não cobra duas vezes');

  assert.equal((await FAT('POST', `/api/faturas/${f.id}/cancelar`, { motivo: 'Erro' })).status, 200);
  assert.equal((await ADV('GET', `/api/despesas/${ctx.d1}`)).corpo.despesa.situacao, 'aprovado');
  assert.equal((await FAT('GET', `/api/casos/${ctx.caso}/pre-fatura?de=2026-09-01&ate=2026-09-30`)).corpo.pre_fatura.despesas.length, 3);
});

// cargos que só podem ver e criar no Financeiro (Advogado associado) ou não enviam documentos (Financeiro)
test('quem lançou corrige, exclui e anexa a própria, em cargo que só cria', async () => {
  const PDF = { nome_arquivo: 'recibo.pdf', conteudo_base64: Buffer.from('%PDF-1.4 exemplo').toString('base64') };
  const arquivos = async () => (await fs.readdir(pastaDocs, { recursive: true })).filter((x) => x.endsWith('.bin')).length;
  const modelos = (await A('GET', '/api/cargos')).corpo.modelos;
  const comCargo = async (modelo, chave, mudar = (m) => m) => {
    const base = structuredClone(modelos.find((m) => m.nome === modelo));
    const cargo = (await A('POST', '/api/cargos', mudar({ ...base, nome: `${modelo} ${chave}` }))).corpo.cargo.id;
    const p = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@alfa.test`, papel: 'advogado' });
    assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: p.corpo.usuario.id, cargo_id: cargo })).status, 200);
    const s = sessao();
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@alfa.test`, senha: p.corpo.senha_provisoria })).status, 200);
    return { s, id: p.corpo.usuario.id };
  };
  const { s: ASSOC, id: assocId } = await comCargo('Advogado associado', 'assoc');
  const { s: FIN } = await comCargo('Financeiro', 'fin');
  const { s: SOVE } = await comCargo('Financeiro', 'sove', (m) => ({ ...m, permissoes: { ...m.permissoes, modulos: { ...m.permissoes.modulos, financeiro: ['ver'] } } }));
  // vê e pode aprovar as de todos, mas o cargo só cria: não alcança a dos outros
  await A('PATCH', `/api/equipe/${assocId}/faturamento`, { permissoes_extras: ['aprovar_horas_todos'] });
  const nova = async (s, x = {}) => {
    const r = await s('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'Diligência', valor_centavos: 5000, ...x });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.despesa;
  };

  // em aberto: corrige, anexa, troca e exclui a própria
  const d = await nova(ASSOC);
  assert.equal((await ASSOC('PATCH', `/api/despesas/${d.id}`, { valor_centavos: 5500 })).corpo.despesa.valor_centavos, 5500);
  let r = await ASSOC('PATCH', `/api/despesas/${d.id}`, { comprovante: PDF });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.despesa.comprovante_nome, 'recibo.pdf');
  r = await ASSOC('PATCH', `/api/despesas/${d.id}`, { comprovante: { ...PDF, nome_arquivo: 'certo.pdf' } });
  assert.equal(r.corpo.despesa.comprovante_nome, 'certo.pdf', 'em aberto ainda troca');
  const engano = await nova(ASSOC);
  assert.equal((await ASSOC('DELETE', `/api/despesas/${engano.id}`, {})).status, 200);

  // a de outra pessoa continua fora, mesmo vendo e aprovando; e a lançada por outra pessoa em nome dela também
  const alheia = await nova(ADV);
  const emNomeDela = await nova(A, { usuario_id: assocId });
  for (const id of [alheia.id, emNomeDela.id]) {
    assert.equal((await ASSOC('GET', `/api/despesas/${id}`)).status, 200);
    assert.equal((await ASSOC('PATCH', `/api/despesas/${id}`, { valor_centavos: 1 })).status, 403);
    assert.equal((await ASSOC('PATCH', `/api/despesas/${id}`, { comprovante: PDF })).status, 403);
    assert.equal((await ASSOC('DELETE', `/api/despesas/${id}`, {})).status, 403);
  }
  assert.equal((await SOVE('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'x', valor_centavos: 1 })).status, 403, 'quem só vê não lança');
  assert.equal((await SOVE('PATCH', `/api/despesas/${alheia.id}`, { valor_centavos: 1 })).status, 403);

  // depois da aprovação: nada de corrigir ou excluir; anexa o que faltou uma vez, sem trocar nem tirar
  const semRecibo = await nova(ASSOC);
  for (const id of [d.id, semRecibo.id]) assert.equal((await A('POST', `/api/despesas/${id}/aprovar`, {})).status, 200);
  assert.equal((await ASSOC('PATCH', `/api/despesas/${semRecibo.id}`, { valor_centavos: 1 })).status, 409);
  assert.equal((await ASSOC('PATCH', `/api/despesas/${semRecibo.id}`, { valor_centavos: 1, comprovante: PDF })).status, 409, 'o comprovante não abre caminho para o valor');
  assert.equal((await ASSOC('DELETE', `/api/despesas/${semRecibo.id}`, {})).status, 409);
  assert.equal((await ASSOC('PATCH', `/api/despesas/${semRecibo.id}`, { comprovante: PDF })).status, 200);
  const antes = await arquivos();
  for (const id of [d.id, semRecibo.id]) {
    assert.equal((await ASSOC('PATCH', `/api/despesas/${id}`, { comprovante: PDF })).status, 409, 'não troca');
    assert.equal((await ASSOC('PATCH', `/api/despesas/${id}`, { comprovante_id: null })).status, 409, 'não tira');
  }
  assert.equal(await arquivos(), antes, 'recusado não deixa arquivo');

  // cargo Financeiro não envia documentos, mas anexa o comprovante da despesa que lançou
  assert.equal((await FIN('POST', '/api/documentos', { cliente_id: ctx.cli, titulo: 'x', ...PDF })).status, 403);
  const doFin = await nova(FIN, { comprovante: PDF });
  assert.equal(doFin.comprovante_nome, 'recibo.pdf');
  const total = (await A('GET', '/api/despesas')).corpo.despesas.length;
  const n = await arquivos();
  r = await FIN('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'x', valor_centavos: 100, comprovante: { nome_arquivo: 'x.pdf', conteudo_base64: Buffer.from('nada').toString('base64') } });
  assert.equal(r.status, 400, 'arquivo que não é PDF nem imagem');
  assert.equal((await A('GET', '/api/despesas')).corpo.despesas.length, total, 'sem comprovante válido, a despesa não nasce');
  assert.equal(await arquivos(), n);

  // sem cargo, a mesma regra do comprovante
  const doAdv = await nova(ADV, { comprovante: PDF });
  await A('POST', `/api/despesas/${doAdv.id}/aprovar`, {});
  assert.equal((await ADV('PATCH', `/api/despesas/${doAdv.id}`, { comprovante: PDF })).status, 409);
});
