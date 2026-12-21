// Testes das bases de clientes e processos (E09): campos personalizados, importação e busca por OAB.
// Cobre: campos por alvo, valores com permissão por cargo, RLS entre escritórios, importação (prévia sem gravar,
// idempotente, só o dono) e busca por OAB com DJEN simulado. Só dados inventados.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import http from 'node:http';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, cnj, djen, itensDjen = [], pedidosDjen = [];
let hojeBr;
const cpfDe = (b) => { // CPF válido a partir de 9 dígitos
  const d = String(b).padStart(9, '0').split('').map(Number);
  for (let n = 9; n <= 10; n++) { const s = d.reduce((a, x, i) => a + x * (n + 1 - i), 0); d.push((s * 10) % 11 % 10); }
  return d.join('');
};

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
  djen = http.createServer((req, res) => {
    pedidosDjen.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: 'success', count: itensDjen.length, items: itensDjen }));
  });
  await new Promise((ok) => djen.listen(0, '127.0.0.1', ok));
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
    DJEN_URL: `http://127.0.0.1:${djen.address().port}`,
    DJEN_INTERVALO_MS: '0',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { digitoVerificador } = await import('../src/cnj.js');
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`;
  hojeBr = (await import('../src/datas.js')).hoje;
  const { criarServidor } = await import('../server.js');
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
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const EST = sessao(); const SEC = sessao();
const ctx = {};

test('preparação: dois escritórios e equipe', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[papel] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
});

test('campos por alvo: criar, listar separado dos cartões, alvo não muda, isolamento entre escritórios', async () => {
  const novo = async (s, corpo) => s('POST', '/api/fluxo-campos', corpo);
  assert.equal((await novo(EST, { rotulo: 'X', tipo: 'texto_curto', alvo: 'cliente' })).status, 403, 'só advogado cria campo');
  assert.equal((await novo(A, { rotulo: 'X', tipo: 'texto_curto', alvo: 'qualquer' })).status, 400);
  const origem = await novo(A, { chave: 'cli_origem', rotulo: 'Origem do contato', tipo: 'selecao', opcoes: { lista: ['Indicação', 'Site'] }, alvo: 'cliente' });
  assert.equal(origem.status, 201, JSON.stringify(origem.corpo));
  assert.equal(origem.corpo.campo.alvo, 'cliente');
  ctx.campoOrigem = origem.corpo.campo.id;
  assert.equal((await novo(A, { chave: 'cli_nascimento', rotulo: 'Nascimento', tipo: 'data', alvo: 'cliente' })).status, 201);
  assert.equal((await novo(A, { chave: 'proc_fase', rotulo: 'Fase', tipo: 'texto_curto', alvo: 'processo' })).status, 201);
  assert.equal((await novo(A, { chave: 'proc_honorarios', rotulo: 'Honorários', tipo: 'moeda', alvo: 'processo' })).status, 201);
  assert.equal((await novo(A, { chave: 'campo_de_cartao', rotulo: 'Do cartão', tipo: 'texto_curto' })).status, 201);
  const chaves = async (s, q) => (await s('GET', `/api/fluxo-campos${q}`)).corpo.campos.map((c) => c.chave).sort();
  assert.deepEqual(await chaves(A, ''), ['campo_de_cartao'], 'sem alvo: só campos de cartão (como antes)');
  assert.deepEqual(await chaves(A, '?alvo=cliente'), ['cli_nascimento', 'cli_origem']);
  assert.deepEqual(await chaves(B, '?alvo=cliente'), [], 'outro escritório não vê');
  assert.equal((await A('PATCH', `/api/fluxo-campos/${ctx.campoOrigem}`, { alvo: 'processo' })).status, 400);
  const lista = await SEC('GET', '/api/bases/campos?alvo=cliente');
  assert.equal(lista.status, 200);
  assert.equal(lista.corpo.campos.length, 2);
  assert.equal((await SEC('GET', '/api/bases/campos?alvo=x')).status, 400);
});

test('valores em cliente e processo: validação, permissão por cargo, valores em R$ escondidos, RLS', async () => {
  ctx.c1 = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PF' })).corpo.cliente.id;
  ctx.cB = (await B('POST', '/api/clientes', { nome: 'Cliente do Beta', tipo_pessoa: 'PF' })).corpo.cliente.id;
  ctx.p1 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000101'), cliente_ids: [ctx.c1] })).corpo.processo.id;
  const put = (s, alvo, id, valores) => s('PATCH', `/api/${alvo}/${id}/valores`, { valores });
  assert.equal((await put(SEC, 'clientes', ctx.c1, { cli_origem: 'Site' })).status, 200, 'secretaria edita dados do cliente');
  assert.equal((await put(A, 'clientes', ctx.c1, { cli_origem: 'Outra coisa' })).status, 400, 'fora da lista');
  assert.equal((await put(A, 'clientes', ctx.c1, { nao_existe: 'x' })).status, 400);
  assert.equal((await put(A, 'clientes', ctx.c1, { cli_nascimento: '1990-02-30' })).status, 400, 'data impossível');
  assert.equal((await put(B, 'clientes', ctx.c1, { cli_origem: 'Site' })).status, 404, 'cliente de outro escritório');
  assert.equal((await put(B, 'clientes', ctx.cB, { cli_origem: 'Site' })).status, 400, 'campo do outro escritório não existe aqui');
  assert.equal((await put(A, 'clientes', ctx.c1, { cli_nascimento: '1990-05-17' })).status, 200);
  const lido = await A('GET', `/api/clientes/${ctx.c1}`);
  assert.deepEqual(lido.corpo.cliente.valores, { cli_origem: 'Site', cli_nascimento: '1990-05-17' });
  const apagou = await put(A, 'clientes', ctx.c1, { cli_origem: '' });
  assert.deepEqual(apagou.corpo.valores, { cli_nascimento: '1990-05-17' }, 'vazio apaga o valor');

  assert.equal((await put(EST, 'processos', ctx.p1, { proc_fase: 'Conhecimento' })).status, 403, 'estagiário não edita processo');
  assert.equal((await put(SEC, 'processos', ctx.p1, { proc_fase: 'Conhecimento' })).status, 403);
  assert.equal((await put(ADV, 'processos', ctx.p1, { proc_fase: 'Conhecimento' })).status, 200);
  { const t = await put(A, 'processos', ctx.p1, { proc_honorarios: '1.500,50' }); assert.equal(t.status, 200, JSON.stringify(t.corpo)); }
  const dono = await A('GET', `/api/processos/${ctx.p1}`);
  assert.equal(dono.corpo.processo.valores.proc_honorarios, 150050);
  // advogado sem a permissão de ver valores em R$: não recebe nem grava o campo de moeda
  const adv = await ADV('GET', `/api/processos/${ctx.p1}`);
  assert.equal(adv.corpo.processo.valores.proc_fase, 'Conhecimento');
  assert.equal('proc_honorarios' in adv.corpo.processo.valores, false);
  assert.equal((await put(ADV, 'processos', ctx.p1, { proc_honorarios: 1 })).status, 403);
  assert.equal((await ADV('GET', '/api/bases/campos?alvo=processo')).corpo.campos.some((c) => c.tipo === 'moeda'), false);
  const aud = await A('GET', '/api/auditoria');
  assert.ok(JSON.stringify(aud.corpo).includes('processo.valores'), 'ficou na auditoria');
  assert.equal((await B('GET', `/api/processos/${ctx.p1}`)).status, 404);
});

const arquivoDe = (extra = {}) => ({
  formato: 'rito-importacao', versao: 1,
  clientes: [
    { origem_id: 'c-1', nome: 'Cliente Inventado Um', cpf_cnpj: cpfDe(123456789), telefone: '92999990001', valores: { cli_origem: 'Site' } },
    { origem_id: 'c-2', nome: 'Cliente Inventado Dois', cpf_cnpj: '111.111.111-11', valores: { cli_nascimento: '1985-03-02' } },
    { origem_id: 'c-3', nome: 'Cliente Inventado Três', valores: {} },
    { origem_id: 'c-4', nome: '' },
  ],
  processos: [
    { origem_id: 'p-1', numero_cnj: cnj('0000201'), cliente_origem_ids: ['c-1', 'c-3'], responsavel_email: 'adv@alfa.test', valor_causa: 12000, valores: { proc_fase: 'Execução' } },
    { origem_id: 'p-2', numero_cnj: cnj('0000202').replace(/\D/g, '').replace(/^0+/, ''), cliente_origem_ids: ['c-2'], valores: {} },
    { origem_id: 'p-3', numero_cnj: '', cliente_origem_ids: ['c-1'], valores: {} },
    { origem_id: 'p-4', numero_cnj: '1234', valores: {} },
  ],
  ...extra,
});
const contar = async () => ({
  c: (await A('GET', '/api/clientes?limite=500&situacao=todos')).corpo.clientes.length,
  p: (await A('GET', '/api/processos?limite=200')).corpo.processos?.length,
});

test('importação: só o dono; arquivo errado; campos que faltam bloqueiam; prévia não grava', async () => {
  for (const s of [ADV, EST, SEC]) {
    assert.equal((await s('POST', '/api/bases/importar-infinitum/previa', { arquivo: arquivoDe() })).status, 403);
    assert.equal((await s('POST', '/api/bases/importar-infinitum', { arquivo: arquivoDe(), confirmar: true })).status, 403);
  }
  assert.equal((await A('POST', '/api/bases/importar-infinitum/previa', { arquivo: { formato: 'outro' } })).status, 400);
  ctx.antes = await contar();
  const campoFalta = arquivoDe(); campoFalta.clientes[0].valores = { campo_que_nao_existe: 'x' };
  const bloqueada = await A('POST', '/api/bases/importar-infinitum/previa', { arquivo: campoFalta });
  assert.equal(bloqueada.status, 200);
  assert.equal(bloqueada.corpo.previa.pode_gravar, false);
  assert.deepEqual(bloqueada.corpo.previa.campos_faltando.cliente, ['campo_que_nao_existe']);
  assert.equal((await A('POST', '/api/bases/importar-infinitum', { arquivo: campoFalta, confirmar: true })).status, 409);

  const previa = await A('POST', '/api/bases/importar-infinitum/previa', { arquivo: arquivoDe() });
  const pv = previa.corpo.previa;
  assert.equal(pv.pode_gravar, true);
  assert.equal(pv.clientes.no_arquivo, 4);
  assert.equal(pv.clientes.novos, 3);
  assert.equal(pv.clientes.com_aviso, 1, 'CPF inválido entra sem o documento, com aviso');
  assert.equal(pv.clientes.com_problema, 1, 'sem nome');
  assert.equal(pv.processos.no_arquivo, 4);
  assert.equal(pv.processos.novos, 2);
  assert.equal(pv.processos.com_problema, 2, 'sem número e número inválido');
  assert.equal(pv.processos.numero_recomposto, 1, 'zeros da esquerda recompostos');
  assert.equal(pv.processos.ja_existem, 0);
  assert.deepEqual(await contar(), ctx.antes, 'a prévia não grava nada');
  assert.equal((await A('POST', '/api/bases/importar-infinitum', { arquivo: arquivoDe() })).status, 400, 'sem confirmar não grava');
  assert.deepEqual(await contar(), ctx.antes);
});

test('importação: grava com confirmação, liga clientes, e rodar de novo não duplica', async () => {
  const r = await A('POST', '/api/bases/importar-infinitum', { arquivo: arquivoDe(), confirmar: true });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.importado, { clientes: 3, processos: 2 });
  const depois = await contar();
  assert.equal(depois.c, ctx.antes.c + 3);
  const lista = (await A('GET', '/api/clientes?limite=500&busca=Inventado')).corpo.clientes;
  const um = lista.find((c) => c.nome === 'Cliente Inventado Um');
  assert.equal((await A('GET', `/api/clientes/${um.id}`)).corpo.cliente.valores.cli_origem, 'Site');
  assert.equal(lista.find((c) => c.nome === 'Cliente Inventado Dois').cpf_cnpj, null);
  const proc = (await A('GET', '/api/processos?limite=200')).corpo.processos.find((p) => p.numero_cnj === cnj('0000201'));
  const det = (await A('GET', `/api/processos/${proc.id}`)).corpo.processo;
  assert.equal(det.clientes.length, 2, 'ligado aos dois clientes');
  assert.equal(det.responsavel.id, ctx.advogado);
  assert.equal(det.valores.proc_fase, 'Execução');
  assert.equal(det.origem_id, 'p-1');
  assert.ok((await A('GET', '/api/processos?limite=200')).corpo.processos.some((p) => p.numero_cnj === cnj('0000202')), 'número recomposto');

  const de_novo = await A('POST', '/api/bases/importar-infinitum/previa', { arquivo: arquivoDe() });
  assert.equal(de_novo.corpo.previa.clientes.novos, 0);
  assert.equal(de_novo.corpo.previa.clientes.ja_existem, 3);
  assert.equal(de_novo.corpo.previa.processos.ja_existem, 2);
  assert.equal(de_novo.corpo.previa.pode_gravar, false);
  assert.equal((await A('POST', '/api/bases/importar-infinitum', { arquivo: arquivoDe(), confirmar: true })).status, 409);
  assert.deepEqual(await contar(), depois, 'segunda vez não duplicou');
  assert.ok(JSON.stringify((await A('GET', '/api/auditoria')).corpo).includes('importacao.infinitum'));
  assert.equal((await B('GET', '/api/clientes?busca=Inventado')).corpo.clientes.length, 0, 'o outro escritório não recebe nada');
});

test('importação: cliente que já existe pelo CPF não é duplicado e recebe o processo', async () => {
  const cpf = cpfDe(987654321);
  const existente = (await A('POST', '/api/clientes', { nome: 'Cadastro Antigo', tipo_pessoa: 'PF', cpf_cnpj: cpf })).corpo.cliente.id;
  const arq = { formato: 'rito-importacao', versao: 1,
    clientes: [{ origem_id: 'c-9', nome: 'Mesmo CPF outro nome', cpf_cnpj: cpf }],
    processos: [{ origem_id: 'p-9', numero_cnj: cnj('0000209'), cliente_origem_ids: ['c-9'] }] };
  const r = await A('POST', '/api/bases/importar-infinitum', { arquivo: arq, confirmar: true });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.importado, { clientes: 0, processos: 1 });
  assert.equal((await A('GET', `/api/clientes/${existente}`)).corpo.processos.length, 1);
  assert.equal((await A('GET', `/api/clientes/${existente}`)).corpo.cliente.nome, 'Cadastro Antigo', 'não altera o que já existe');
});

const comunicacao = (id, n, dia, extra = {}) => ({
  id, numero_processo: n, numeroprocessocommascara: n, siglaTribunal: 'TJSP', nomeOrgao: `${id}ª Vara Inventada`, nomeClasse: 'Procedimento Comum',
  data_disponibilizacao: dia, tipoComunicacao: 'Intimação', destinatarios: [], destinatarioadvogados: [], ...extra,
});
const aguardar = async (s) => {
  for (let i = 0; i < 100; i++) {
    const r = await s('GET', '/api/bases/oab/busca');
    if (r.corpo.busca && r.corpo.busca.estado !== 'buscando') return r.corpo.busca;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('a busca não terminou');
};

test('busca por OAB: validações, só advogado, só o DJEN, agrupa por processo e marca os já cadastrados', async () => {
  const hojeIso = hojeBr();
  const ano = (n) => `${Number(hojeIso.slice(0, 4)) - n}${hojeIso.slice(4)}`;
  for (const s of [EST, SEC]) assert.equal((await s('POST', '/api/bases/oab/buscar', { numero: '1', uf: 'AM', inicio: ano(1), fim: hojeIso })).status, 403);
  assert.equal((await ADV('POST', '/api/bases/oab/buscar', { numero: '12345', uf: 'AMA', inicio: ano(1), fim: hojeIso })).status, 400);
  assert.equal((await ADV('POST', '/api/bases/oab/buscar', { numero: '12345', uf: 'AM', inicio: ano(2), fim: hojeIso })).status, 400, 'mais de 12 meses de uma vez');
  assert.equal((await ADV('POST', '/api/bases/oab/buscar', { numero: '12345', uf: 'AM', inicio: hojeIso, fim: ano(1) })).status, 400);
  const jaTemos = cnj('0000101').replace(/\D/g, '');
  itensDjen = [comunicacao(1, cnj('0000301'), '2026-03-10'), comunicacao(2, cnj('0000301'), '2026-05-02'), comunicacao(3, cnj('0000302'), '2026-04-01'), comunicacao(4, cnj('0000101'), '2026-04-05')];
  pedidosDjen = [];
  const ini = await ADV('POST', '/api/bases/oab/buscar', { numero: '012345', uf: 'am', inicio: ano(1), fim: hojeIso });
  assert.equal(ini.status, 202, JSON.stringify(ini.corpo));
  const b = await aguardar(ADV);
  assert.equal(b.estado, 'pronta');
  assert.ok(pedidosDjen.every((u) => u.includes('numeroOab=12345') && u.includes('ufOab=AM')), 'só pergunta ao DJEN, com a OAB limpa');
  assert.equal(b.processos.length, 3);
  const p301 = b.processos.find((p) => p.numero_cnj === cnj('0000301'));
  assert.equal(p301.publicacoes, 2);
  assert.equal(p301.ultima, '2026-05-02');
  assert.equal(b.processos.find((p) => p.numero_limpo === jaTemos).ja_cadastrado, true);
  assert.equal(b.processos.find((p) => p.numero_cnj === cnj('0000302')).ja_cadastrado, false);
  assert.equal(b.oab_monitorada, false);
  assert.equal(b.anterior.fim < b.periodo.inicio, true, 'sugere o ano anterior');
  assert.equal((await B('GET', '/api/bases/oab/busca')).corpo.busca, null, 'outro escritório não vê a busca');
  assert.equal((await ADV('POST', '/api/bases/oab/cadastrar', { numeros: [] })).status, 400);
  assert.equal((await EST('POST', '/api/bases/oab/cadastrar', { numeros: [cnj('0000301')] })).status, 403);
  ctx.busca = b;
});

test('busca por OAB: cadastra em lote só o que veio da busca, sem duplicar, com auditoria', async () => {
  const n301 = cnj('0000301').replace(/\D/g, ''); const n302 = cnj('0000302').replace(/\D/g, ''); const n101 = cnj('0000101').replace(/\D/g, '');
  const r = await ADV('POST', '/api/bases/oab/cadastrar', { numeros: [n301, n101, '99999999999999999999'] });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.cadastrados.length, 1);
  assert.deepEqual(r.corpo.repetidos, [n101]);
  assert.deepEqual(r.corpo.fora_da_busca, ['99999999999999999999']);
  const p = (await A('GET', '/api/processos?limite=200')).corpo.processos.find((x) => x.numero_cnj === cnj('0000301'));
  assert.equal(p.responsavel.id, ctx.advogado);
  const de_novo = await aguardar(ADV);
  assert.equal(de_novo.processos.find((x) => x.numero_cnj === cnj('0000301')).ja_cadastrado, true);
  assert.equal((await ADV('POST', '/api/bases/oab/cadastrar', { numeros: [n302], responsavel_id: 999999 })).status, 400);
  assert.ok(JSON.stringify((await A('GET', '/api/auditoria')).corpo).includes('processo.cadastro_por_oab'));
  assert.equal((await B('POST', '/api/bases/oab/cadastrar', { numeros: [n302] })).status, 409, 'o outro escritório não tem busca pronta');
});

test('busca por OAB: o ano anterior sem publicações devolve lista vazia', async () => {
  const hojeIso = hojeBr();
  const velho = `${Number(hojeIso.slice(0, 4)) - 1}-01-01`;
  const ant = await ADV('GET', '/api/bases/oab/busca');
  const seguinte = ant.corpo.busca.anterior;
  itensDjen = [];
  const r = await ADV('POST', '/api/bases/oab/buscar', { numero: '12345', uf: 'AM', inicio: seguinte.inicio, fim: seguinte.fim });
  assert.equal(r.status, 202, velho);
  const b = await aguardar(ADV);
  assert.equal(b.estado, 'pronta');
  assert.equal(b.processos.length, 0, 'ano sem publicação: lista vazia');
});

test('modelo só com campos de cliente e de processo: prévia não grava, importa, e reaproveitar não duplica', async () => {
  const modelo = { formato: 'rito-modelo-quadros', versao: 1, campos: [
    { chave: 'cli_indicado_por', rotulo: 'Indicado por', tipo: 'selecao', alvo: 'cliente', opcoes: ['Amigo Inventado', 'Parceiro Inventado'] },
    { chave: 'proc_prognostico', rotulo: 'Prognóstico', tipo: 'selecao', alvo: 'processo', opcoes: ['Provável', 'Possível', 'Remoto'] },
  ] };
  const importar = (s, simular) => s('POST', '/api/fluxos/modelo', { modelo, simular });
  assert.equal((await importar(ADV, false)).status, 403, 'só o dono');
  const previa = await importar(A, true);
  assert.equal(previa.status, 200, JSON.stringify(previa.corpo));
  assert.equal((await A('GET', '/api/fluxo-campos?alvo=cliente')).corpo.campos.some((c) => c.chave === 'cli_indicado_por'), false, 'prévia não grava');
  const r = await importar(A, false);
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.deepEqual((await A('GET', '/api/fluxo-campos?alvo=processo')).corpo.campos.filter((c) => c.chave === 'proc_prognostico').map((c) => c.alvo), ['processo']);
  const de_novo = await importar(A, false);
  assert.equal(JSON.stringify(de_novo.corpo).includes('"campos_novos":0'), true, 'segunda vez reaproveita');
  const conflito = { ...modelo, campos: [{ chave: 'cli_indicado_por', rotulo: 'Indicado por', tipo: 'selecao', alvo: 'processo', opcoes: ['X'] }] };
  assert.equal((await A('POST', '/api/fluxos/modelo', { modelo: conflito })).status >= 400, true, 'mesma chave para outro uso é recusada');
});
