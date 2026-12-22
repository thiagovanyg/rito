// Testes da E14: o Claude consulta o Rito (MCP por HTTP, só leitura). Cobre: desligado por padrão e aceite do dono, quem pode
// criar acesso, token com escopo "mcp" (só aparece uma vez, só o hash no banco, 90 dias), recusa de token sem o escopo, de
// token revogado e de cookie, protocolo JSON-RPC, as ferramentas, "mesmo que o painel" (estagiário, secretaria, processo em
// sigilo, cartão restrito, R$ some sem "ver valores"), isolamento entre escritórios, auditoria sem conteúdo e limite de frequência.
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
let pglite, socket, servidor, base, db, fecharBanco, cnj, pastaDocs;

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
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-mcp-docs-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs, LIMITE_ESCRITA_MIN: '0', RITO_URL_PUBLICA: 'https://rito.exemplo.test', MCP_LIMITE_POR_MINUTO: '1000',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { digitoVerificador } = await import('../src/cnj.js');
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`;
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok2) => servidor.listen(0, '127.0.0.1', ok2));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok2) => servidor?.close(ok2));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['RITO_URL_PUBLICA', 'MCP_LIMITE_POR_MINUTO']) delete process.env[k];
  if (pastaDocs) fs.rmSync(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const EST = sessao(); const SEC = sessao(); const SEMV = sessao();
const ctx = {};
const sql = (conta, texto, vals) => db.comConta(conta, () => db.linhas(texto, vals));

async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

// chamada MCP crua (JSON-RPC) com um token
async function rpc(token, corpo, extras = {}) {
  const res = await fetch(`${base}/api/mcp`, {
    method: extras.metodo || 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extras.cabecalhos || {}) },
    body: (extras.metodo || 'POST') === 'POST' ? JSON.stringify(corpo) : undefined,
  });
  const texto = await res.text();
  let json = null; try { json = texto ? JSON.parse(texto) : null; } catch { /* sem corpo */ }
  return { status: res.status, corpo: json };
}
let seq = 1;
// chama uma ferramenta; devolve { erro, dados } já lidos do texto que o Claude receberia
async function ferramenta(token, nome, args = {}) {
  const r = await rpc(token, { jsonrpc: '2.0', id: seq++, method: 'tools/call', params: { name: nome, arguments: args } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.ok(r.corpo.result, JSON.stringify(r.corpo));
  const texto = r.corpo.result.content[0].text;
  return { erro: r.corpo.result.isError === true, dados: JSON.parse(texto), texto };
}
const criarAcesso = async (s, nome = 'Claude') => (await ok(s, 'POST', '/api/conectar-claude/acessos', { nome })).token;

test('preparação: dois escritórios, equipe, cargo sem valores, clientes, processos, quadro e prazos', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email, chave] of [[ADV, 'advogado', 'adv@alfa.test', 'adv'], [EST, 'estagiario', 'est@alfa.test', 'est'],
    [SEC, 'secretaria', 'sec@alfa.test', 'sec'], [SEMV, 'advogado', 'semv@alfa.test', 'semv']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${chave}`, email, papel });
    ctx[chave] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.contaB = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Beta'")).rows[0].id;
  // cargo de advogado SEM "ver valores" (o painel esconde todo R$ dele)
  const cargo = await ok(A, 'POST', '/api/cargos', { nome: 'Advogado sem valores', papel_base: 'advogado',
    permissoes: { modulos: { clientes: ['ver'], processos: ['ver'], fluxos: ['ver'], relatorios: ['ver'] }, especiais: [], alcance: 'meus' } });
  ctx.cargoSemV = cargo.cargo.id;
  await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.semv, cargo_id: ctx.cargoSemV }, 200);

  ctx.cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', cpf_cnpj: '529.982.247-25', telefone: '92988887766', email: 'cliente@exemplo.test' })).cliente.id;
  await ok(A, 'POST', '/api/honorarios', { cliente_id: ctx.cliente, descricao: 'Contrato', valor_total_centavos: 500000, modalidade: 'fixo' });
  ctx.clienteB = (await ok(B, 'POST', '/api/clientes', { nome: 'Cliente Fictício do Beta', tipo_pessoa: 'PF' })).cliente.id;
  ctx.procAberto = (await ok(A, 'POST', '/api/processos', { numero_cnj: cnj('0000301'), cliente_ids: [ctx.cliente], polo: 'ativo' })).processo.id;
  ctx.procReservado = (await ok(A, 'POST', '/api/processos', { numero_cnj: cnj('0000302') })).processo.id;
  ctx.procB = (await ok(B, 'POST', '/api/processos', { numero_cnj: cnj('0000303') })).processo.id;
  // o estagiário só vê o processo que o responsável liberou; o "reservado" fica de fora
  await ok(A, 'PUT', `/api/equipe/${ctx.est}/processos`, { processo_ids: [ctx.procAberto] }, 200);
  await ok(A, 'POST', '/api/prazos', { descricao: 'Contestação aberta', vencimento: '2027-02-10', processo_id: ctx.procAberto });
  await ok(A, 'POST', '/api/prazos', { descricao: 'Réplica reservada', vencimento: '2027-02-11', processo_id: ctx.procReservado });
  await ok(B, 'POST', '/api/prazos', { descricao: 'Prazo do Beta', vencimento: '2027-02-12', processo_id: ctx.procB });

  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Comercial', setor: 'comercial' })).fluxo.id;
  ctx.fase = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Lead' })).fase.id;
  const valor = (await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Honorários previstos', tipo: 'moeda' })).campo;
  ctx.chaveValor = valor.chave;
  ctx.cardLivre = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Lead Fictício', fase_id: ctx.fase, valores: { [ctx.chaveValor]: 150000 } })).card.id;
  ctx.cardReservado = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão do processo reservado', fase_id: ctx.fase, processo_id: ctx.procReservado })).card.id;
});

test('desligado por padrão; só o dono liga, com aceite; escolhe quem pode criar acesso', async () => {
  const c0 = await ok(A, 'GET', '/api/conectar-claude');
  assert.equal(c0.ligado, false);
  assert.equal(c0.pode_criar, false);
  assert.match(c0.endereco, /^https:\/\/rito\.exemplo\.test\/api\/mcp$/);
  assert.equal(c0.dias_de_validade, 90);
  assert.ok(c0.texto_do_aceite.includes('NÃO é aplicado'));
  // desligado: ninguém cria acesso, nem o dono
  assert.equal((await A('POST', '/api/conectar-claude/acessos', { nome: 'x' })).status, 409);
  // só o dono configura
  for (const s of [ADV, EST, SEC, SEMV]) assert.equal((await s('PUT', '/api/conectar-claude', { ligado: true, aceite: true })).status, 403);
  // ligar exige o aceite
  assert.equal((await A('PUT', '/api/conectar-claude', { ligado: true })).status, 400);
  assert.equal((await A('PUT', '/api/conectar-claude', { ligado: true, aceite: false })).status, 400);
  const l = await ok(A, 'PUT', '/api/conectar-claude', { ligado: true, aceite: true, papeis: ['advogado', 'estagiario', 'secretaria'], cargos: [] });
  assert.equal(l.ligado, true);
  const c1 = await ok(A, 'GET', '/api/conectar-claude');
  assert.equal(c1.ligado, true);
  assert.ok(c1.aceite_em && c1.aceite_por === 'Ana Dona');
  assert.deepEqual(c1.papeis.sort(), ['advogado', 'estagiario', 'secretaria']);
  assert.ok(c1.cargos_do_escritorio.some((c) => c.id === ctx.cargoSemV));
  // papéis e cargos inventados ou de outro escritório são recusados
  assert.equal((await A('PUT', '/api/conectar-claude', { papeis: ['dono'] })).status, 400);
  assert.equal((await A('PUT', '/api/conectar-claude', { papeis: ['root'] })).status, 400);
  assert.equal((await A('PUT', '/api/conectar-claude', { cargos: [999999] })).status, 400);
  const cargoDeB = (await ok(B, 'POST', '/api/cargos', { nome: 'Cargo do Beta', papel_base: 'advogado' })).cargo.id;
  assert.equal((await A('PUT', '/api/conectar-claude', { cargos: [cargoDeB] })).status, 400, 'cargo de outro escritório');
  // o outro escritório continua desligado
  assert.equal((await ok(B, 'GET', '/api/conectar-claude')).ligado, false);
  // quem tem cargo próprio vale pelo CARGO (o cargo "sem valores" ainda não foi liberado); sem cargo, pelo papel
  assert.equal((await ok(SEMV, 'GET', '/api/conectar-claude')).pode_criar, false);
  assert.equal((await SEMV('POST', '/api/conectar-claude/acessos', { nome: 'x' })).status, 403);
  assert.equal((await ok(ADV, 'GET', '/api/conectar-claude')).pode_criar, true);
  await ok(A, 'PUT', '/api/conectar-claude', { cargos: [ctx.cargoSemV] }, 200);
  assert.equal((await ok(SEMV, 'GET', '/api/conectar-claude')).pode_criar, true);
});

test('acesso: aparece uma vez, só o hash no banco, vale 90 dias, escopo "mcp", limite por pessoa', async () => {
  const r = await ok(ADV, 'POST', '/api/conectar-claude/acessos', { nome: 'Meu Claude' });
  ctx.tAdv = r.token;
  assert.match(r.token, /^ritopat_\d+_[A-Za-z0-9_-]{20,}$/);
  const segredo = r.token.split('_').slice(2).join('_');
  assert.match(r.aviso, /Copie agora/);
  assert.equal(r.endereco, 'https://rito.exemplo.test/api/mcp');
  const dias = (new Date(r.acesso.expira_em) - Date.now()) / 86400000;
  assert.ok(dias > 89.9 && dias <= 90.01, `vence em ${dias} dias`);
  // no banco: só o hash (sha-256 do segredo), escopo mcp, nada do segredo em texto
  const [t] = await sql(ctx.conta, 'SELECT hash, fim, escopo, nome FROM tokens_api WHERE id = $1', [r.acesso.id]);
  assert.equal(t.escopo, 'mcp');
  assert.equal(t.hash, crypto.createHash('sha256').update(segredo).digest('hex'));
  assert.notEqual(t.hash, segredo);
  assert.equal(t.fim, segredo.slice(-4));
  // as listas nunca devolvem o valor: só nome, final e datas
  const lista = await ok(ADV, 'GET', '/api/conectar-claude');
  assert.equal(lista.meus_acessos.length, 1);
  assert.ok(!JSON.stringify(lista).includes(segredo));
  assert.equal(lista.todos_os_acessos, undefined, 'quem não é dono não vê os acessos dos outros');
  const doDono = await ok(A, 'GET', '/api/conectar-claude');
  assert.ok(doDono.todos_os_acessos.some((a) => a.id === r.acesso.id && a.pessoa === 'Pessoa adv'));
  assert.ok(!JSON.stringify(doDono).includes(segredo));
  // o acesso não é criado pelo caminho dos tokens comuns, e não aparece na lista deles
  assert.equal((await ADV('POST', '/api/tokens', { nome: 'x', escopo: 'mcp' })).status, 400);
  assert.ok(!(await ok(ADV, 'GET', '/api/tokens')).tokens.some((x) => x.escopo === 'mcp'));
  // um token não configura nem cria acesso
  assert.equal((await rpc(ctx.tAdv, {}, { metodo: 'GET' })).status, 405);
  for (const [metodo, caminho] of [['GET', '/api/conectar-claude'], ['POST', '/api/conectar-claude/acessos']]) {
    const res = await fetch(`${base}${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${ctx.tAdv}`, 'Content-Type': 'application/json' }, body: metodo === 'POST' ? '{}' : undefined });
    assert.equal(res.status, 403, `${metodo} ${caminho} com token`);
  }
  // limite de acessos por pessoa
  for (let i = 0; i < 4; i += 1) await criarAcesso(ADV, `Extra ${i}`);
  assert.equal((await ADV('POST', '/api/conectar-claude/acessos', { nome: 'passou' })).status, 409);
  // limpa os extras
  for (const a of (await ok(ADV, 'GET', '/api/conectar-claude')).meus_acessos) if (a.nome.startsWith('Extra')) await ok(ADV, 'DELETE', `/api/conectar-claude/acessos/${a.id}`, {}, 200);
});

test('token sem o escopo "mcp" é recusado; o token "mcp" só serve ao MCP', async () => {
  // token comum (leitura e escrita) no MCP
  for (const escopo of ['leitura', 'escrita']) {
    const t = (await ok(ADV, 'POST', '/api/tokens', { nome: escopo, escopo })).token;
    const r = await rpc(t, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(r.status, 403, `escopo ${escopo}`);
    assert.match(r.corpo.erro, /Conectar ao Claude/);
  }
  // sem token, token inventado, token do formato certo com segredo errado, cookie de login
  assert.equal((await rpc(null, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  assert.equal((await rpc('ritopat_1_naoexistenaoexistenaoexiste', { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  const id = ctx.tAdv.split('_')[1];
  assert.equal((await rpc(`ritopat_${id}_${'x'.repeat(43)}`, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  assert.equal((await ADV('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 403, 'login por cookie não vale no MCP');
  // pedido vindo de página de navegador
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 1, method: 'ping' }, { cabecalhos: { Origin: 'https://site.exemplo.test' } })).status, 403);
  // o token "mcp" não abre nenhuma outra rota da API
  for (const caminho of ['/api/clientes', '/api/eu', '/api/processos', '/api/tokens', '/api/auditoria', '/api/prazos']) {
    const res = await fetch(`${base}${caminho}`, { headers: { Authorization: `Bearer ${ctx.tAdv}` } });
    assert.equal(res.status, 403, caminho);
  }
  const res = await fetch(`${base}/api/clientes`, { method: 'POST', headers: { Authorization: `Bearer ${ctx.tAdv}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'x' }) });
  assert.equal(res.status, 403);
  // vencido: recusado
  const [{ id: idVenc }] = await sql(ctx.conta, "SELECT id FROM tokens_api WHERE escopo = 'mcp' ORDER BY id DESC LIMIT 1");
  const t2 = await criarAcesso(ADV, 'vai vencer');
  await sql(ctx.conta, "UPDATE tokens_api SET expira_em = now() - interval '1 minute' WHERE id = $1", [Number(t2.split('_')[1])]);
  assert.equal((await rpc(t2, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  void idVenc;
});

test('protocolo: initialize, ping, notificações, lista de ferramentas só de leitura, erros', async () => {
  const ini = await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'teste', version: '1' } } });
  assert.equal(ini.status, 200);
  assert.equal(ini.corpo.jsonrpc, '2.0');
  assert.equal(ini.corpo.id, 1);
  assert.equal(ini.corpo.result.protocolVersion, '2025-03-26');
  assert.equal(ini.corpo.result.serverInfo.name, 'rito');
  assert.deepEqual(Object.keys(ini.corpo.result.capabilities), ['tools']);
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).corpo.result.protocolVersion, '2025-06-18');
  const nota = await rpc(ctx.tAdv, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(nota.status, 202);
  assert.equal(nota.corpo, null);
  assert.deepEqual((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 3, method: 'ping' })).corpo.result, {});
  const lista = (await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 4, method: 'tools/list' })).corpo.result.tools;
  assert.deepEqual(lista.map((f) => f.name).sort(), ['buscar_cliente', 'listar_cartoes', 'listar_prazos', 'listar_quadros', 'movimentacoes_do_processo',
    'resumo_da_carteira', 'ver_cartao', 'ver_processo']);
  for (const f of lista) {
    assert.equal(f.annotations.readOnlyHint, true, f.name);
    assert.equal(f.inputSchema.type, 'object');
    // nada de escrita, documento ou conversa de WhatsApp
    assert.ok(!/criar|comentar|apagar|editar|enviar|mover|documento|arquivo|whatsapp|conversa|mensagem/i.test(f.name), f.name);
  }
  // erros do protocolo
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 5, method: 'resources/list' })).corpo.error.code, -32601);
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'apagar_tudo', arguments: {} } })).corpo.error.code, -32602);
  assert.equal((await rpc(ctx.tAdv, [{ jsonrpc: '2.0', id: 7, method: 'ping' }])).status, 400, 'sem lote');
  assert.equal((await rpc(ctx.tAdv, { id: 8, method: 'ping' })).corpo.error.code, -32600);
  // entrada ruim vira erro da ferramenta (o Claude lê e corrige), não queda
  const ruim = await ferramenta(ctx.tAdv, 'ver_processo', { id: 'abc' });
  assert.equal(ruim.erro, true);
  assert.equal((await ferramenta(ctx.tAdv, 'buscar_cliente', {})).erro, true);
  assert.equal((await ferramenta(ctx.tAdv, 'listar_prazos', { ate: '10/02/2027' })).erro, true);
  assert.equal((await ferramenta(ctx.tAdv, 'buscar_cliente', { busca: 'x'.repeat(500) })).erro, true);
});

test('ferramentas (responsável): cliente, processo, movimentações, prazos, quadros, cartões e resumo', async () => {
  const tA = await criarAcesso(A, 'Dono');
  ctx.tDono = tA;
  await sql(ctx.conta, `INSERT INTO movimentacoes (processo_id, grau, data_hora, codigo, nome, complementos, orgao, relevante, impressao)
    VALUES ($1, 'G1', '2026-12-10T12:00:00Z', 26, 'Distribuição', '[]', '1ª Vara Fictícia', true, 'imp-1')`, [ctx.procAberto]);
  const cli = await ferramenta(tA, 'buscar_cliente', { busca: 'Fictício' });
  assert.equal(cli.erro, false);
  assert.equal(cli.dados.clientes[0].nome, 'Cliente Fictício');
  assert.equal(cli.dados.clientes[0].a_receber_reais, 5000, 'o dono vê valores');
  assert.equal(cli.dados.clientes[0].documento_final, '•••725');
  assert.ok(!cli.texto.includes('529982247') && !cli.texto.includes('529.982'), 'CPF inteiro não sai');
  assert.equal(cli.dados.clientes[0].cpf_cnpj, undefined);
  // por CPF também acha
  assert.equal((await ferramenta(tA, 'buscar_cliente', { busca: '529.982.247-25' })).dados.clientes.length, 1);

  const porCnj = await ferramenta(tA, 'ver_processo', { numero_cnj: cnj('0000301') });
  assert.equal(porCnj.dados.processo.id, ctx.procAberto);
  assert.equal(porCnj.dados.processo.clientes[0].nome, 'Cliente Fictício');
  assert.deepEqual(porCnj.dados.prazos.map((p) => p.descricao), ['Contestação aberta']);
  assert.equal(porCnj.dados.movimentacoes[0].nome, 'Distribuição');
  assert.equal((await ferramenta(tA, 'ver_processo', { id: ctx.procAberto })).dados.processo.numero_cnj, cnj('0000301'));
  assert.equal(porCnj.dados.processo.monitoramento, undefined, 'campos fora da lista não saem');
  assert.equal((await ferramenta(tA, 'ver_processo', { numero_cnj: '123' })).erro, true);
  assert.equal((await ferramenta(tA, 'ver_processo', { id: 999999 })).erro, true);

  const mov = await ferramenta(tA, 'movimentacoes_do_processo', { processo_id: ctx.procAberto });
  assert.equal(mov.dados.movimentacoes.length, 1);
  assert.deepEqual(Object.keys(mov.dados.movimentacoes[0]).sort(), ['data_hora', 'grau', 'nome', 'orgao', 'complementos', 'relevante', 'tem_prazo', 'tipo'].sort());

  const prazos = await ferramenta(tA, 'listar_prazos', {});
  assert.deepEqual(prazos.dados.prazos.map((p) => p.descricao).sort(), ['Contestação aberta', 'Réplica reservada']);
  assert.equal((await ferramenta(tA, 'listar_prazos', { processo_id: ctx.procAberto })).dados.prazos.length, 1);
  assert.equal((await ferramenta(tA, 'listar_prazos', { ate: '2027-02-10' })).dados.prazos.length, 1);
  assert.equal((await ferramenta(tA, 'listar_prazos', { situacao: 'cumprido' })).dados.prazos.length, 0);
  assert.equal((await ferramenta(tA, 'listar_prazos', { limite: 1 })).dados.prazos.length, 1);

  const quadros = await ferramenta(tA, 'listar_quadros');
  assert.equal(quadros.dados.quadros[0].nome, 'Comercial');
  assert.equal(quadros.dados.quadros[0].fases[0].nome, 'Lead');
  const cards = await ferramenta(tA, 'listar_cartoes', { quadro_id: ctx.fluxo });
  assert.equal(cards.dados.cartoes.length, 2);
  assert.equal((await ferramenta(tA, 'listar_cartoes', { quadro_id: ctx.fluxo, texto: 'Fictício' })).dados.cartoes.length, 1);
  const card = await ferramenta(tA, 'ver_cartao', { id: ctx.cardLivre });
  assert.equal(card.dados.card.titulo, 'Lead Fictício');
  assert.equal(card.dados.card.valores[ctx.chaveValor], 150000);
  assert.equal(card.dados.anexos, undefined, 'sem arquivos');
  assert.equal(card.dados.card.conversa_id, undefined, 'sem conversa de WhatsApp');
  assert.ok(card.dados.eventos.length >= 1);

  const resumo = await ferramenta(tA, 'resumo_da_carteira');
  assert.equal(resumo.dados.processos.total, 2);
  assert.equal(resumo.dados.clientes.ativos, 1);
  assert.ok(resumo.dados.financeiro, 'o dono vê o financeiro');
  assert.ok(!/receita_por_cliente|por_pessoa|Cliente Fictício|Ana Dona/.test(resumo.texto), 'só totais, sem nomes');
});

test('mesmo que o painel: estagiário e secretaria veem só o que já veem (processo reservado, cartão restrito)', async () => {
  const tE = await criarAcesso(EST, 'Estagiário');
  ctx.tEst = tE;
  // o processo reservado não aparece de nenhum jeito
  assert.equal((await ferramenta(tE, 'ver_processo', { id: ctx.procReservado })).erro, true);
  assert.equal((await ferramenta(tE, 'ver_processo', { numero_cnj: cnj('0000302') })).erro, true);
  assert.equal((await ferramenta(tE, 'movimentacoes_do_processo', { processo_id: ctx.procReservado })).erro, true);
  assert.equal((await ferramenta(tE, 'ver_processo', { id: ctx.procAberto })).erro, false);
  // prazos: igual ao painel (id a id) e sem o prazo do processo reservado
  const painel = (await ok(EST, 'GET', '/api/prazos')).prazos.map((p) => p.id).sort();
  const mcp = (await ferramenta(tE, 'listar_prazos', {})).dados.prazos.map((p) => p.id).sort();
  assert.deepEqual(mcp, painel);
  assert.deepEqual((await ferramenta(tE, 'listar_prazos', {})).dados.prazos.map((p) => p.descricao), ['Contestação aberta']);
  assert.equal(JSON.stringify((await ferramenta(tE, 'resumo_da_carteira')).dados).includes('Réplica'), false);
  assert.equal((await ferramenta(tE, 'resumo_da_carteira')).dados.processos.total, 1, 'conta só o processo que ele vê');
  // cartão ligado ao processo reservado: some da lista e do "ver cartão"
  const painelCards = (await ok(EST, 'GET', `/api/fluxos/${ctx.fluxo}/cards`)).cards.map((c) => c.id).sort();
  const mcpCards = (await ferramenta(tE, 'listar_cartoes', { quadro_id: ctx.fluxo })).dados.cartoes.map((c) => c.id).sort();
  assert.deepEqual(mcpCards, painelCards);
  assert.ok(!mcpCards.includes(ctx.cardReservado));
  assert.equal((await ferramenta(tE, 'ver_cartao', { id: ctx.cardReservado })).erro, true);
  assert.equal((await ferramenta(tE, 'ver_cartao', { id: ctx.cardLivre })).erro, false);
  // sem permissão de faturar: não vê quanto o cliente deve (igual à lista de clientes do painel)
  assert.equal((await ok(EST, 'GET', '/api/clientes?busca=Fict')).clientes[0].a_receber_centavos, undefined);
  assert.equal((await ferramenta(tE, 'buscar_cliente', { busca: 'Fict' })).dados.clientes[0].a_receber_reais, undefined);

  // secretaria: lista de processos sim, conteúdo jurídico não (igual ao painel)
  const tS = await criarAcesso(SEC, 'Secretaria');
  const proc = await ferramenta(tS, 'ver_processo', { id: ctx.procAberto });
  assert.equal(proc.erro, false);
  assert.equal(proc.dados.prazos, undefined);
  assert.equal(proc.dados.movimentacoes, undefined);
  assert.equal(proc.dados.processo.anotacoes, undefined);
  assert.equal((await ferramenta(tS, 'movimentacoes_do_processo', { processo_id: ctx.procAberto })).erro, true);
  assert.equal((await ferramenta(tS, 'listar_prazos', {})).erro, true);
  assert.equal((await ferramenta(tS, 'ver_cartao', { id: ctx.cardReservado })).erro, true, 'cartão de processo: a secretaria não vê o conteúdo');
});

test('R$ some para quem não vê valores (cargo sem "ver valores"), e aparece para quem vê', async () => {
  const tV = await criarAcesso(SEMV, 'Sem valores');
  ctx.tSemV = tV;
  const cli = await ferramenta(tV, 'buscar_cliente', { busca: 'Fictício' });
  assert.equal(cli.erro, false);
  assert.equal(cli.dados.clientes[0].a_receber_reais, undefined);
  assert.ok(!cli.texto.includes('5000') && !/a_receber/.test(cli.texto));
  const card = await ferramenta(tV, 'ver_cartao', { id: ctx.cardLivre });
  assert.equal(card.dados.card.valores[ctx.chaveValor], undefined);
  assert.ok(!card.texto.includes('150000'));
  const lista = await ferramenta(tV, 'listar_cartoes', { quadro_id: ctx.fluxo });
  assert.ok(!lista.texto.includes('150000'));
  assert.ok(!(await ferramenta(tV, 'resumo_da_carteira')).texto.includes('financeiro'));
  // o histórico do cartão também não mostra o valor
  assert.ok(!JSON.stringify(card.dados.eventos).includes('150000'));
  // quem vê (o responsável) continua vendo
  assert.equal((await ferramenta(ctx.tDono, 'ver_cartao', { id: ctx.cardLivre })).dados.card.valores[ctx.chaveValor], 150000);
  assert.equal((await ferramenta(ctx.tDono, 'buscar_cliente', { busca: 'Fictício' })).dados.clientes[0].a_receber_reais, 5000);
});

test('um escritório não vê o outro', async () => {
  await ok(B, 'PUT', '/api/conectar-claude', { ligado: true, aceite: true, papeis: ['advogado'] }, 200);
  const tB = await criarAcesso(B, 'Dono do Beta');
  const cli = await ferramenta(tB, 'buscar_cliente', { busca: 'Fictício' });
  assert.deepEqual(cli.dados.clientes.map((c) => c.nome), ['Cliente Fictício do Beta']);
  assert.equal((await ferramenta(tB, 'ver_processo', { id: ctx.procAberto })).erro, true);
  assert.equal((await ferramenta(tB, 'ver_processo', { numero_cnj: cnj('0000301') })).erro, true);
  assert.equal((await ferramenta(tB, 'movimentacoes_do_processo', { processo_id: ctx.procAberto })).erro, true);
  assert.deepEqual((await ferramenta(tB, 'listar_prazos', {})).dados.prazos.map((p) => p.descricao), ['Prazo do Beta']);
  assert.equal((await ferramenta(tB, 'listar_cartoes', { quadro_id: ctx.fluxo })).erro, true);
  assert.equal((await ferramenta(tB, 'ver_cartao', { id: ctx.cardLivre })).erro, true);
  assert.equal((await ferramenta(tB, 'listar_quadros')).dados.quadros.length, 0);
  assert.equal((await ferramenta(tB, 'resumo_da_carteira')).dados.processos.total, 1);
  // e o inverso
  assert.equal((await ferramenta(ctx.tDono, 'ver_processo', { id: ctx.procB })).erro, true);
  assert.ok(!(await ferramenta(ctx.tDono, 'buscar_cliente', { busca: 'Beta' })).texto.includes('do Beta'));
  // acesso de um escritório não é revogado por outro
  const idB = Number(tB.split('_')[1]);
  assert.equal((await A('DELETE', `/api/conectar-claude/acessos/${idB}`, {})).status, 404);
  ctx.tB = tB;
});

test('olhar pelo Claude não apaga o aviso de "processo novo" da pessoa', async () => {
  await ok(A, 'POST', `/api/processos/${ctx.procAberto}/compartilhar`, { usuario_id: ctx.adv }, 201);
  const visto = () => sql(ctx.conta, 'SELECT visto_em FROM processo_acessos WHERE processo_id = $1 AND usuario_id = $2', [ctx.procAberto, ctx.adv]).then((r) => r[0].visto_em);
  assert.equal(await visto(), null);
  assert.equal((await ferramenta(ctx.tAdv, 'ver_processo', { id: ctx.procAberto })).erro, false);
  assert.equal(await visto(), null, 'o MCP só lê: não marca como visto');
  await ok(ADV, 'GET', `/api/processos/${ctx.procAberto}`);
  assert.notEqual(await visto(), null, 'abrindo no painel, marca');
});

test('auditoria: quem, qual ferramenta e quando; nunca o conteúdo nem o que foi buscado', async () => {
  const procurado = 'TermoSecretoDeBusca';
  await ferramenta(ctx.tDono, 'buscar_cliente', { busca: procurado });
  const r = await ok(A, 'GET', '/api/auditoria?entidade=mcp&limite=500');
  const chamadas = r.registros.filter((x) => x.acao === 'mcp.chamada');
  assert.ok(chamadas.length >= 10);
  const ultima = chamadas[0];
  assert.equal(ultima.usuario_nome, 'Ana Dona');
  assert.equal(ultima.depois.ferramenta, 'buscar_cliente');
  assert.equal(ultima.depois.ok, true);
  assert.deepEqual(ultima.depois.campos_usados, ['busca']);
  assert.ok(ultima.criado_em);
  // de outras pessoas e de outras ferramentas
  assert.ok(chamadas.some((x) => x.usuario_nome === 'Pessoa est' && x.depois.ferramenta === 'ver_processo' && x.depois.ok === false));
  assert.ok(chamadas.some((x) => x.depois.ferramenta === 'initialize'));
  for (const acao of ['mcp.configurar', 'mcp.acesso_criar']) assert.ok(r.registros.some((x) => x.acao === acao), acao);
  // nada do conteúdo devolvido, do que foi buscado nem de segredo
  const tudo = JSON.stringify(r.registros);
  for (const proibido of [procurado, 'Cliente Fictício', 'Contestação', '529982247', 'cliente@exemplo.test', '92988887766', ctx.tAdv.split('_').slice(2).join('_'), ctx.tDono.split('_').slice(2).join('_')]) {
    assert.ok(!tudo.includes(proibido), `a auditoria não pode conter "${proibido.slice(0, 12)}…"`);
  }
  // só o dono lê, e o outro escritório não vê estes registros
  assert.equal((await ADV('GET', '/api/auditoria?entidade=mcp')).status, 403);
  assert.equal((await ok(B, 'GET', '/api/auditoria?entidade=mcp&limite=500')).registros.filter((x) => x.usuario_nome === 'Ana Dona').length, 0);
});

test('revogar: cada um o seu, o dono o de qualquer pessoa; revogado é recusado', async () => {
  const t1 = await criarAcesso(ADV, 'para revogar');
  const id1 = Number(t1.split('_')[1]);
  assert.equal((await rpc(t1, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  // outra pessoa (mesmo escritório, sem ser dono) não revoga o acesso do colega
  assert.equal((await EST('DELETE', `/api/conectar-claude/acessos/${id1}`, {})).status, 404);
  assert.equal((await rpc(t1, { jsonrpc: '2.0', id: 2, method: 'ping' })).status, 200);
  // a própria pessoa revoga
  await ok(ADV, 'DELETE', `/api/conectar-claude/acessos/${id1}`, {}, 200);
  assert.equal((await rpc(t1, { jsonrpc: '2.0', id: 3, method: 'ping' })).status, 401);
  assert.equal((await ADV('DELETE', `/api/conectar-claude/acessos/${id1}`, {})).status, 404, 'já revogado');
  // o dono revoga o de qualquer pessoa
  const t2 = await criarAcesso(EST, 'do estagiário');
  assert.equal((await rpc(t2, { jsonrpc: '2.0', id: 4, method: 'ping' })).status, 200);
  await ok(A, 'DELETE', `/api/conectar-claude/acessos/${Number(t2.split('_')[1])}`, {}, 200);
  assert.equal((await rpc(t2, { jsonrpc: '2.0', id: 5, method: 'ping' })).status, 401);
  // a lista do dono não mostra mais os revogados
  assert.ok(!(await ok(A, 'GET', '/api/conectar-claude')).todos_os_acessos.some((a) => a.id === id1));
  const aud = (await ok(A, 'GET', '/api/auditoria?entidade=mcp&limite=500')).registros;
  assert.ok(aud.some((x) => x.acao === 'mcp.acesso_revogar' && x.usuario_nome === 'Ana Dona' && x.depois.de_usuario_id === ctx.est));
});

test('o dono desliga ou tira a liberação: os acessos de quem perdeu deixam de valer na hora', async () => {
  // tirar o papel "estagiario": o acesso do estagiário cai, o do advogado segue
  assert.equal((await rpc(ctx.tEst, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  const t = await ok(A, 'PUT', '/api/conectar-claude', { papeis: ['advogado', 'secretaria'] });
  assert.ok(t.acessos_revogados >= 1);
  assert.equal((await rpc(ctx.tEst, { jsonrpc: '2.0', id: 2, method: 'ping' })).status, 401);
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 3, method: 'ping' })).status, 200);
  assert.equal((await EST('POST', '/api/conectar-claude/acessos', { nome: 'de novo' })).status, 403);
  // tirar o cargo: cai o de quem tem esse cargo
  assert.equal((await rpc(ctx.tSemV, { jsonrpc: '2.0', id: 4, method: 'ping' })).status, 200);
  await ok(A, 'PUT', '/api/conectar-claude', { cargos: [] }, 200);
  assert.equal((await rpc(ctx.tSemV, { jsonrpc: '2.0', id: 5, method: 'ping' })).status, 401);
  // mesmo que a revogação falhe (alguém mexeu direto no banco), a chamada confere a liberação a cada vez
  const tS = await criarAcesso(SEC, 'Secretaria 2');
  await sql(ctx.conta, "UPDATE mcp_config SET papeis = ARRAY['advogado']::text[]");
  const barrado = await rpc(tS, { jsonrpc: '2.0', id: 6, method: 'tools/list' });
  assert.equal(barrado.status, 403);
  assert.match(barrado.corpo.erro, /não liberou/);
  // desligar: todos os acessos do escritório caem; o do outro escritório não
  await ok(A, 'PUT', '/api/conectar-claude', { ligado: false }, 200);
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 7, method: 'ping' })).status, 401);
  assert.equal((await rpc(ctx.tDono, { jsonrpc: '2.0', id: 8, method: 'ping' })).status, 401);
  assert.equal((await rpc(ctx.tB, { jsonrpc: '2.0', id: 9, method: 'ping' })).status, 200, 'o Beta segue ligado');
  assert.equal((await A('POST', '/api/conectar-claude/acessos', { nome: 'x' })).status, 409);
  // ligar de novo pede o aceite outra vez, e os acessos antigos não voltam
  assert.equal((await A('PUT', '/api/conectar-claude', { ligado: true })).status, 400);
  await ok(A, 'PUT', '/api/conectar-claude', { ligado: true, aceite: true, papeis: ['advogado', 'estagiario', 'secretaria'] }, 200);
  assert.equal((await rpc(ctx.tAdv, { jsonrpc: '2.0', id: 10, method: 'ping' })).status, 401);
  assert.equal((await rpc(await criarAcesso(A, 'novo'), { jsonrpc: '2.0', id: 11, method: 'ping' })).status, 200);
});

test('limite de frequência por acesso', async () => {
  process.env.MCP_LIMITE_POR_MINUTO = '5';
  try {
    const t = await criarAcesso(A, 'limite');
    const outro = await criarAcesso(A, 'outro');
    for (let i = 0; i < 5; i += 1) assert.equal((await rpc(t, { jsonrpc: '2.0', id: i + 1, method: 'ping' })).status, 200, `chamada ${i + 1}`);
    const res = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' }) });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '60');
    // o limite é de cada acesso: o outro acesso segue livre
    assert.equal((await rpc(outro, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 200);
  } finally {
    process.env.MCP_LIMITE_POR_MINUTO = '1000';
  }
});

test('o MCP não dá acesso a documentos nem a conversas de WhatsApp', async () => {
  const fonte = fs.readFileSync(path.join(AQUI, '..', 'src', 'mcp.js'), 'utf8');
  const caminhosUsados = [...fonte.matchAll(/ped\(\s*[`'](\/api\/[^`'?]*)/g)].map((m) => m[1].replace(/\$\{[^}]+\}/g, ':id'));
  assert.ok(caminhosUsados.length >= 8);
  for (const c of caminhosUsados) assert.ok(!/documento|acervo|whatsapp|drive|autos|pecas|peticoes|conexoes|google|auditoria|tokens|equipe|webhook/.test(c), `rota proibida no MCP: ${c}`);
  // cartão com conversa vinculada: o texto da conversa não vem
  // cartão com conversa de WhatsApp vinculada: o texto dos comentários automáticos (podem ter copiado mensagem) não sai
  const { receber } = await import('../src/atendimento.js');
  await receber(ctx.conta, { jid: '5592977776666@s.whatsapp.net', numero: '5592977776666', nome: 'Contato', texto: 'Mensagem sigilosa do WhatsApp' }, {});
  const [conv] = await sql(ctx.conta, 'SELECT id FROM wa_conversas ORDER BY id DESC LIMIT 1');
  const cardConv = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão com conversa', fase_id: ctx.fase, conversa_id: conv.id })).card.id;
  await sql(ctx.conta, "INSERT INTO card_comentarios (card_id, texto) VALUES ($1, 'Texto copiado da mensagem sigilosa do WhatsApp')", [cardConv]);
  await ok(A, 'POST', `/api/cards/${cardConv}/comentarios`, { texto: 'Anotação escrita pela Ana' });
  const tNovo = await criarAcesso(A, 'conferência');
  const comConv = await ferramenta(tNovo, 'ver_cartao', { id: cardConv });
  assert.equal(comConv.erro, false);
  assert.ok(!comConv.texto.includes('sigilosa'), 'nada de texto de mensagem');
  assert.ok(comConv.texto.includes('Anotação escrita pela Ana'), 'o que uma pessoa escreveu continua');
  assert.equal(comConv.dados.card.conversa_id, undefined);
  const card = await ferramenta(tNovo, 'ver_cartao', { id: ctx.cardLivre });
  assert.ok(!/conversa|mensagem|anexo|arquivo/i.test(Object.keys(card.dados).join(' ')));
});
