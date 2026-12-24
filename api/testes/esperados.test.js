// Honorários esperados e valor das causas (GET /api/financeiro/resumo, bloco `esperados`) e o valor da causa na tela do
// processo: quem vê, o que entra na conta e o que fica de fora, nunca como zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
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
const esperados = async (quem = DONO) => (await ok(quem, 'GET', '/api/financeiro/resumo')).esperados;

test('preparação: equipe, cargos, três processos e contratos de êxito', async () => {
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

test('sem nada preenchido: contagens completas e valores nulos, nunca zero', async () => {
  const e = await esperados();
  assert.deepEqual(e.causas, { processos: 3, com_valor: 0, sem_valor: 3, valor_causa_centavos: null });
  assert.equal(e.exito.contratos, 0);
  assert.equal(e.exito.valor_centavos, null);
});

test('valor da causa: advogado grava e apaga; quem não pode, não vê nem grava; auditoria registra', async () => {
  const id = ctx.proc[0];
  const r = await ok(pessoas.advogado, 'PATCH', `/api/processos/${id}`, { valor_causa_centavos: 5000000 });
  assert.equal(r.processo.valor_causa_centavos, 5000000);
  assert.equal((await ok(pessoas.assistente, 'GET', `/api/processos/${id}`)).processo.valor_causa_centavos, 5000000);
  assert.equal((await pessoas.estagiario('PATCH', `/api/processos/${id}`, { valor_causa_centavos: 1 })).status, 403);
  assert.equal((await pessoas.secretaria('PATCH', `/api/processos/${id}`, { valor_causa_centavos: 1 })).status, 403);
  assert.ok(!('valor_causa_centavos' in (await ok(pessoas.secretaria, 'GET', `/api/processos/${id}`)).processo));
  assert.equal((await OUTRO('PATCH', `/api/processos/${id}`, { valor_causa_centavos: 1 })).status, 404);
  assert.equal((await DONO('PATCH', `/api/processos/${id}`, { valor_causa_centavos: -5 })).status, 400);
  await ok(DONO, 'PATCH', `/api/processos/${ctx.proc[1]}`, { valor_causa_centavos: 100 });
  await ok(DONO, 'PATCH', `/api/processos/${ctx.proc[1]}`, { valor_causa_centavos: null });
  const { registros } = await ok(DONO, 'GET', '/api/auditoria?limite=50');
  assert.equal(registros.filter((a) => a.acao === 'processo.valor_causa').length, 3);
});

test('cargo sem "ver valores" não lê nem sobrescreve o valor da causa', async () => {
  const cargo = (await ok(DONO, 'POST', '/api/cargos', { nome: 'Advogado sem valores', papel_base: 'advogado',
    permissoes: { modulos: { processos: ['ver', 'editar'], financeiro: ['ver'] }, especiais: [] } })).cargo;
  const sem = sessao();
  const m = await ok(DONO, 'POST', '/api/equipe', { nome: 'Sem valor', email: 'cego@exemplo.test', papel: 'advogado', acesso_processos: 'todos' });
  await ok(sem, 'POST', '/api/auth/entrar', { email: 'cego@exemplo.test', senha: m.senha_provisoria });
  const id = (await ok(DONO, 'GET', '/api/equipe')).equipe.find((p) => p.email === 'cego@exemplo.test').id;
  await ok(DONO, 'POST', '/api/cargos/atribuir', { usuario_id: id, cargo_id: cargo.id });
  const p = (await ok(sem, 'GET', `/api/processos/${ctx.proc[0]}`)).processo;
  assert.ok(!('valor_causa_centavos' in p));
  assert.equal((await sem('PATCH', `/api/processos/${ctx.proc[0]}`, { valor_causa_centavos: 1 })).status, 403);
});

test('êxito: percentual × valor da causa, à parte do "a receber"; o que falta é contado, com o motivo', async () => {
  const contrato = (extra) => ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Êxito', modalidade: 'exito', valor_total_centavos: 0, ...extra });
  await contrato({ processo_id: ctx.proc[0], percentual_exito: 30 }); // 30% de R$ 50.000 = R$ 15.000
  await contrato({ processo_id: ctx.proc[1], percentual_exito: 20 }); // processo sem valor
  await contrato({ percentual_exito: 10 }); // sem processo
  await contrato({ processo_id: ctx.proc[0] }); // sem percentual
  await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Parcelado', modalidade: 'parcelado', valor_total_centavos: 400000, parcelas: 2 });
  const e = await esperados();
  assert.deepEqual(e.exito, { contratos: 4, estimados: 1, valor_centavos: 1500000, sem_percentual: 1, sem_processo: 1, sem_valor_causa: 1, processo_arquivado: 0 });
  assert.deepEqual(e.causas, { processos: 3, com_valor: 1, sem_valor: 2, valor_causa_centavos: 5000000 });
  assert.equal((await ok(DONO, 'GET', '/api/financeiro/resumo')).totais.a_receber_centavos, 400000);
});

test('êxito com parte fixa já paga continua por receber; cancelado sai', async () => {
  const h = (await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Entrada e êxito', modalidade: 'exito',
    valor_total_centavos: 200000, percentual_exito: 10, processo_id: ctx.proc[0] })).honorario;
  await ok(DONO, 'POST', `/api/honorarios/${h.id}/pagamentos`, { valor_centavos: 200000, forma: 'pix' });
  assert.equal((await esperados()).exito.valor_centavos, 1500000 + 500000);
  const outro = (await ok(DONO, 'POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Desistido', modalidade: 'exito',
    valor_total_centavos: 0, percentual_exito: 50, processo_id: ctx.proc[0] })).honorario;
  await ok(DONO, 'PATCH', `/api/honorarios/${outro.id}`, { situacao: 'cancelado' });
  assert.equal((await esperados()).exito.valor_centavos, 2000000);
});

test('processo arquivado sai do valor das causas e do êxito, e é contado como arquivado', async () => {
  await ok(DONO, 'DELETE', `/api/processos/${ctx.proc[2]}`, {});
  const antes = await esperados();
  assert.equal(antes.causas.processos, 2);
  await ok(DONO, 'DELETE', `/api/processos/${ctx.proc[0]}`, {});
  const e = await esperados();
  assert.deepEqual(e.causas, { processos: 1, com_valor: 0, sem_valor: 1, valor_causa_centavos: null });
  assert.equal(e.exito.valor_centavos, null);
  assert.equal(e.exito.processo_arquivado, 2);
});

test('por cargo: só quem fatura vê o painel; sem "ver valores", as quantias vêm nulas; outro escritório não entra', async () => {
  const dono = await esperados();
  assert.deepEqual(await esperados(pessoas.financeiro), dono); // secretaria com o cargo Financeiro vê o mesmo total do dono
  for (const chave of ['advogado', 'assistente', 'estagiario', 'secretaria']) {
    assert.equal((await pessoas[chave]('GET', '/api/financeiro/resumo')).status, 403, chave);
  }
  await ok(DONO, 'PATCH', `/api/processos/${ctx.proc[1]}`, { valor_causa_centavos: 7000000 });
  const cego = await esperados(pessoas.semValores);
  assert.equal(cego.causas.valor_causa_centavos, null);
  assert.equal(cego.exito.valor_centavos, null);
  assert.equal(cego.causas.com_valor, 1);
  const beta = await esperados(OUTRO);
  assert.equal(beta.causas.processos, 0);
  assert.equal(beta.exito.contratos, 0);
});
