// Testes da E11 (pedido do usuário): cada agente escolhe a IA (Claude, ChatGPT, Gemini, DeepSeek, Grok, Ollama ou
// compatível). Nenhuma chamada real: um servidor falso responde no formato de cada provedor. Cobre chave por provedor
// (só o dono), aceite POR provedor, sigilo antes de qualquer IA, Jusratio + "não verificado" com todos os provedores,
// recusa e corte, endereço da "compatível" (https, sem rede interna, sem redirecionamento) e auditoria sem a chave.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, fecharBanco, llm, jusSrv, urlLlm;
const pedidos = []; // { caminho, cab, corpo } que a "IA" falsa recebeu
const jusPedidos = [];
const CHAVE_JUS = 'jusmcp_TESTE_0123456789abcdef';
const CPF = '111.444.777-35';
const NOME = 'Marina Souza Teste';
const CHAVES = { claude: 'sk-ant-TESTE-claude-0001', openai: 'sk-TESTE-openai-0002', gemini: 'AIza-TESTE-gemini-0003', deepseek: 'sk-TESTE-deepseek-0004',
  grok: 'xai-TESTE-grok-0005', compativel: 'cc-TESTE-compat-0006' };

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}
const lerCorpo = (req) => new Promise((ok) => { let c = ''; req.on('data', (p) => { c += p; }); req.on('end', () => ok(c)); });

// texto que a IA "escreve", igual para todos os provedores
function textoDaIa(sys, usr) {
  if (/TESE JURÍDICA genérica/.test(sys)) return 'cobrança indevida de tarifa bancária e dano moral';
  if (/redator\(a\) jurídico/.test(sys)) {
    const nome = usr.match(/\[NOME_\d+\]/)?.[0] || 'o autor'; const cpf = usr.match(/\[CPF_\d+\]/)?.[0] || '';
    return `# Dos fatos\n${nome}, CPF ${cpf}, relata a cobrança.\n\n# Do direito\nO entendimento é pacífico. Conforme [[J1]]. Veja [[J9]] e a Súmula 999 do STJ.`;
  }
  if (/^Classifique/.test(sys)) return 'petição inicial';
  return 'ok';
}
// resposta no formato de cada provedor (o caminho diz qual)
function responder(caminho, b, res, cab) {
  const sys = String(b.system ?? b.systemInstruction?.parts?.[0]?.text ?? b.messages?.find((m) => m.role === 'system')?.content ?? '');
  const usr = String(b.messages?.find((m) => m.role === 'user')?.content ?? b.contents?.[0]?.parts?.[0]?.text ?? b.messages?.[0]?.content ?? '');
  const texto = textoDaIa(sys, usr);
  const recusar = /RECUSAR/.test(usr); const cortar = /CORTAR/.test(usr);
  const out = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (caminho.startsWith('/claude')) return out(recusar ? { stop_reason: 'refusal', content: [] } : { stop_reason: cortar ? 'max_tokens' : 'end_turn', content: [{ type: 'text', text: texto }] });
  if (caminho.startsWith('/gemini')) {
    if (recusar) return out({ promptFeedback: { blockReason: 'SAFETY' } });
    return out({ candidates: [{ content: { parts: [{ text: texto }] }, finishReason: cortar ? 'MAX_TOKENS' : 'STOP' }] });
  }
  if (caminho.startsWith('/ollama')) return out({ message: { content: texto }, done_reason: cortar ? 'length' : 'stop' });
  if (caminho.startsWith('/redir')) { res.writeHead(302, { Location: `${urlLlm}/compativel/chat/completions` }); return res.end(); }
  if (caminho.startsWith('/erro')) return out({ error: { message: 'chave errada' } }, 401);
  // formato ChatGPT (openai, deepseek, grok, compativel)
  if (recusar) return out({ choices: [{ message: { content: '', refusal: 'não posso' }, finish_reason: 'stop' }] });
  return out({ choices: [{ message: { content: texto }, finish_reason: cortar ? 'length' : 'stop' }] });
}

// ---------- Jusratio falso (compacto) ----------
const FERRAMENTAS = [
  { name: 'pesquisar_documentos', inputSchema: { type: 'object', properties: { pergunta: { type: 'string' } }, required: ['pergunta'] } },
  { name: 'obter_resultado_pesquisa', inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, wait_seconds: { type: 'number' } }, required: ['job_id'] } },
  { name: 'listar_overruling_por_tema', inputSchema: { type: 'object', properties: { assunto: { type: 'string' } }, required: ['assunto'] } },
  { name: 'minha_conta', inputSchema: { type: 'object', properties: {} } },
];
const JULGADOS = [{ tribunal: 'STJ', numero: 'REsp 1.111.111/SP', data: '2023-05-10', ementa: 'Cobrança indevida de tarifa bancária gera dever de indenizar.', link: 'https://exemplo.test/d1', id: 'd1' }];
async function jusratio(req, res) {
  const c = JSON.parse((await lerCorpo(req)) || '{}');
  jusPedidos.push({ nome: c.params?.name, args: c.params?.arguments });
  const json = (r, cab = {}) => { res.writeHead(200, { 'Content-Type': 'application/json', ...cab }); res.end(JSON.stringify({ jsonrpc: '2.0', id: c.id, result: r })); };
  if (c.method === 'initialize') return json({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'falso' } }, { 'Mcp-Session-Id': 's1' });
  if (c.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
  if (c.method === 'tools/list') return json({ tools: FERRAMENTAS });
  const t = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });
  const n = c.params.name;
  return json(n === 'pesquisar_documentos' ? t({ job_id: 'j1' }) : n === 'obter_resultado_pesquisa' ? t({ status: 'done', resultados: JULGADOS }) : t({ superados: [] }));
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  llm = http.createServer(async (req, res) => {
    const b = JSON.parse((await lerCorpo(req)) || '{}');
    pedidos.push({ caminho: req.url, cab: req.headers, corpo: b });
    responder(req.url, b, res, req.headers);
  });
  jusSrv = http.createServer((req, res) => { jusratio(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  await Promise.all([llm, jusSrv].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
  urlLlm = `http://127.0.0.1:${llm.address().port}`;
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    LIMITE_ESCRITA_MIN: '0', RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), WA_PROVEDORES_TESTE: '1', IA_COMPATIVEL_TESTE: '1',
    ANTHROPIC_URL_TESTE: `${urlLlm}/claude/v1/messages`, IA_URL_TESTE_OPENAI: `${urlLlm}/openai`, IA_URL_TESTE_DEEPSEEK: `${urlLlm}/deepseek`,
    IA_URL_TESTE_GROK: `${urlLlm}/grok`, IA_URL_TESTE_GEMINI: `${urlLlm}/gemini/models`, IA_URL_TESTE_OLLAMA: `${urlLlm}/ollama`,
    JUSRATIO_URL_TESTE: `http://127.0.0.1:${jusSrv.address().port}/mcp`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await (await import('../src/legislacao.js')).fecharLegislacao().catch(() => {});
  for (const s of [servidor, llm, jusSrv]) { s?.closeAllConnections?.(); await new Promise((ok) => s?.close(ok)); }
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['ANTHROPIC_URL_TESTE', 'JUSRATIO_URL_TESTE', 'IA_COMPATIVEL_TESTE', 'WA_PROVEDORES_TESTE']) delete process.env[k];
});

const A = sessao(); const ADV = sessao(); const B = sessao();
const ctx = { ag: {} };
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
const peticao = (provedor, extra = {}) => ({ tipo: 'peticionamento', nome: `Inicial ${provedor}`, config: { provedor, modulo: 'inaugurais', modelo_estilo_texto: 'Frases curtas.', ...extra } });
const texto = `A cliente ${NOME}, CPF ${CPF}, foi cobrada indevidamente de tarifa bancária.`;
const PROVEDORES_NUVEM = ['claude', 'openai', 'gemini', 'deepseek', 'grok'];

test('preparação: escritório, advogado e cliente fictícios; Jusratio ligado', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  const m = await ok(A, 'POST', '/api/equipe', { nome: 'Pessoa advogado', email: 'adv@alfa.test', papel: 'advogado' });
  await ok(ADV, 'POST', '/api/auth/entrar', { email: 'adv@alfa.test', senha: m.senha_provisoria }, 200);
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.cliente = (await ok(A, 'POST', '/api/clientes', { nome: NOME, tipo_pessoa: 'PF', telefone: '92988887766' })).cliente.id;
  await ok(A, 'PUT', '/api/jusratio', { token: CHAVE_JUS, ativo: true, teto_por_peca: 5 }, 200);
});

test('lista de provedores: os 7, sem chave à mostra; só o dono cola a chave e dá o aceite', async () => {
  const { provedores } = await ok(ADV, 'GET', '/api/agentes/provedores');
  assert.deepEqual(provedores.map((p) => p.id), ['claude', 'openai', 'gemini', 'deepseek', 'grok', 'ollama', 'compativel']);
  assert.ok(provedores.find((p) => p.id === 'deepseek').aviso.includes('China'));
  assert.equal(provedores.find((p) => p.id === 'ollama').pronto, true, 'o Ollama roda no servidor: sem chave e sem aceite');
  assert.ok(provedores.filter((p) => PROVEDORES_NUVEM.includes(p.id)).every((p) => !p.pronto && !p.chave));
  // advogado não cola nem troca chave, nem dá o aceite (a API recusa)
  for (const corpo of [{ token: CHAVES.openai }, { aceite_nuvem: true }, { apagar_token: true }]) assert.equal((await ADV('PUT', '/api/agentes/provedores/openai', corpo)).status, 403);
  assert.equal((await ADV('POST', '/api/agentes/provedores/openai/testar', {})).status, 403);
  // dono: aceite sem chave não vale; chave curta é recusada
  assert.equal((await A('PUT', '/api/agentes/provedores/openai', { aceite_nuvem: true })).status, 400);
  assert.equal((await A('PUT', '/api/agentes/provedores/openai', { token: 'x y' })).status, 400);
  assert.equal((await A('PUT', '/api/agentes/provedores/inexistente', { token: CHAVES.openai })).status, 404);
  assert.equal((await A('PUT', '/api/agentes/provedores/ollama', { token: CHAVES.openai })).status, 400);
  for (const p of PROVEDORES_NUVEM) {
    const r = await ok(A, 'PUT', `/api/agentes/provedores/${p}`, { token: CHAVES[p] }, 200);
    assert.equal(r.provedor.chave, `••••${CHAVES[p].slice(-4)}`);
    assert.equal(r.provedor.pronto, false, 'chave sem aceite não basta');
    assert.ok(!JSON.stringify(r).includes(CHAVES[p]), 'a chave nunca volta');
  }
  assert.ok(!JSON.stringify((await ok(ADV, 'GET', '/api/agentes/opcoes'))).includes('TESTE-'), 'nem nas opções da tela');
  // isolamento: o outro escritório não vê chave nenhuma
  assert.ok((await ok(B, 'GET', '/api/agentes/provedores')).provedores.every((p) => !p.chave));
});

test('sem aceite do dono, nada sai: o aceite do Claude não vale para o DeepSeek', async () => {
  for (const p of [...PROVEDORES_NUVEM, 'ollama']) ctx.ag[p] = (await ok(ADV, 'POST', '/api/agentes', peticao(p))).agente.id;
  pedidos.length = 0;
  await ok(A, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: true }, 200);
  assert.equal((await ADV('POST', `/api/agentes/${ctx.ag.claude}/testar`, { texto })).status, 200);
  const r = await ADV('POST', `/api/agentes/${ctx.ag.deepseek}/testar`, { texto });
  assert.equal(r.status, 403);
  assert.match(r.corpo.erro, /DeepSeek/);
  assert.ok(!pedidos.some((p) => p.caminho.startsWith('/deepseek')), 'nada foi enviado ao DeepSeek');
  // retirar o aceite do Claude volta a bloquear
  await ok(A, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: false }, 200);
  assert.equal((await ADV('POST', `/api/agentes/${ctx.ag.claude}/testar`, { texto })).status, 403);
  await ok(A, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: true }, 200);
});

test('provedor sem chave: avisa para pedir ao responsável (409) e não envia nada', async () => {
  ctx.ag.compativel = (await ok(ADV, 'POST', '/api/agentes', peticao('compativel', { modelo_ia: 'meu-modelo' }))).agente.id;
  const r = await ADV('POST', `/api/agentes/${ctx.ag.compativel}/testar`, { texto });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /responsável pelo escritório/);
});

test('peça com QUALQUER provedor: sigilo, Jusratio, julgado inventado "NÃO VERIFICADO" e sempre rascunho', async () => {
  for (const p of PROVEDORES_NUVEM.filter((x) => x !== 'claude')) await ok(A, 'PUT', `/api/agentes/provedores/${p}`, { aceite_nuvem: true }, 200);
  for (const p of [...PROVEDORES_NUVEM, 'ollama']) {
    pedidos.length = 0; jusPedidos.length = 0;
    const r = await ok(ADV, 'POST', `/api/agentes/${ctx.ag[p]}/testar`, { cliente_id: ctx.cliente, texto }, 200);
    assert.equal(r.saidaTipo, 'peca', p);
    // 1. nada de dado pessoal chegou ao provedor nem ao Jusratio
    const saiu = JSON.stringify([pedidos.map((x) => x.corpo), jusPedidos]);
    for (const dado of [CPF, '11144477735', NOME, 'Marina']) assert.ok(!saiu.includes(dado), `${p}: saiu ${dado}`);
    assert.ok(pedidos.length >= 1, `${p}: foi chamado`);
    // 2. a chave certa, no cabeçalho certo
    const c = pedidos[0].cab;
    if (p === 'claude') assert.equal(c['x-api-key'], CHAVES.claude);
    else if (p === 'gemini') assert.equal(c['x-goog-api-key'], CHAVES.gemini);
    else if (p !== 'ollama') assert.equal(c.authorization, `Bearer ${CHAVES[p]}`);
    // 3. Jusratio pesquisou uma vez; o julgado da pesquisa entrou e o inventado ficou marcado
    assert.equal(jusPedidos.filter((x) => x.nome === 'pesquisar_documentos').length, 1, p);
    assert.ok(r.resultado.nao_verificadas.some((n) => /J9/.test(n.trecho)), `${p}: J9 inventado`);
    assert.ok(r.resultado.nao_verificadas.some((n) => /Súmula 999/.test(n.trecho)), `${p}: súmula fora da pesquisa`);
    const [peca] = await sql('SELECT situacao, conteudo FROM pecas WHERE id = $1', [r.pecaId]);
    assert.equal(peca.situacao, 'rascunho', `${p}: só rascunho`);
    assert.match(JSON.stringify(peca.conteudo), /REsp 1\.111\.111/, `${p}: julgado da pesquisa`);
    assert.match(JSON.stringify(peca.conteudo), /NÃO VERIFICADO/, p);
    assert.match(JSON.stringify(peca.conteudo), /Marina/, `${p}: o nome volta na peça`);
  }
  // formato próprio de cada API
  assert.ok(pedidos.length);
  const o = await ADV('POST', `/api/agentes/${ctx.ag.openai}/testar`, { texto }); assert.equal(o.status, 200);
  const corpoOpenai = pedidos.at(-2).corpo;
  assert.ok('max_completion_tokens' in corpoOpenai && !('thinking' in corpoOpenai), 'ChatGPT não leva pensamento do Claude');
  assert.equal(pedidos.at(-2).caminho, '/openai');
  const d = await ADV('POST', `/api/agentes/${ctx.ag.deepseek}/testar`, { texto }); assert.equal(d.status, 200);
  assert.ok('max_tokens' in pedidos.at(-2).corpo && !('output_config' in pedidos.at(-2).corpo));
});

test('recusa e corte: cada provedor trata do seu jeito, com mensagem clara e sem virar peça', async () => {
  const antes = (await sql('SELECT count(*)::int AS n FROM pecas'))[0].n;
  for (const p of [...PROVEDORES_NUVEM, 'ollama']) {
    if (p === 'ollama') continue; // o Ollama local não tem recusa própria
    const r = await ADV('POST', `/api/agentes/${ctx.ag[p]}/testar`, { texto: `${texto} RECUSAR` });
    assert.equal(r.status, 422, p);
    assert.match(r.corpo.erro, /recusou/, p);
  }
  assert.equal((await sql('SELECT count(*)::int AS n FROM pecas'))[0].n, antes, 'nenhuma peça nasceu');
  for (const p of [...PROVEDORES_NUVEM, 'ollama']) {
    const r = await ok(ADV, 'POST', `/api/agentes/${ctx.ag[p]}/testar`, { texto: `${texto} CORTAR` }, 200);
    assert.equal(r.resultado.cortado, true, `${p}: avisa que o texto foi cortado`);
  }
});

test('troca de provedor e de modelo; agente antigo (sem provedor) continua no Claude', async () => {
  // modelo do Claude é da lista; nos outros é texto livre
  assert.equal((await ADV('POST', '/api/agentes', peticao('claude', { modelo_ia: 'gpt-5' }))).status, 400);
  assert.equal((await ADV('POST', '/api/agentes', peticao('openai', { modelo_ia: 'modelo com espaço' }))).status, 400);
  assert.equal((await ADV('POST', '/api/agentes', peticao('inventado'))).status, 400);
  const novo = (await ok(ADV, 'POST', '/api/agentes', peticao('grok', { modelo_ia: 'grok-3-mini' }))).agente;
  assert.equal(novo.config.modelo_ia, 'grok-3-mini');
  const v2 = (await ok(ADV, 'PATCH', `/api/agentes/${novo.id}`, { config: { provedor: 'gemini' } }, 200)).agente;
  assert.equal(v2.versao, 2);
  assert.equal(v2.config.provedor, 'gemini');
  assert.equal(v2.config.modelo_ia, 'gemini-2.5-flash', 'trocou de provedor sem escolher modelo: vale o padrão do novo');
  // agente da versão 1 do E11 (sem o campo provedor)
  const [ag] = await sql(`INSERT INTO agentes (tipo, nome) VALUES ('analise', 'Antigo') RETURNING id`);
  await sql(`INSERT INTO agentes_versoes (agente_id, versao, config) VALUES ($1, 1, $2)`, [ag.id, JSON.stringify({ modelo_ia: 'claude-opus-5-5', esforco: 'low', tarefa: 'classificar_documento', instrucoes: '', campos_saida: [] })]);
  pedidos.length = 0;
  const r = await ok(ADV, 'POST', `/api/agentes/${ag.id}/testar`, { texto: 'Contrato de financiamento.' }, 200);
  assert.equal(r.agente.id, ag.id);
  assert.ok(pedidos[0].caminho.startsWith('/claude'), 'continua no Claude');
  const igual = await ok(ADV, 'PATCH', `/api/agentes/${ag.id}`, { nome: 'Antigo 2', config: { tarefa: 'classificar_documento' } }, 200);
  assert.equal(igual.agente.versao, 1, 'editar sem mudar nada não cria versão por causa do campo novo');
});

test('"compatível com ChatGPT": só https, sem rede interna, sem redirecionamento; chave e endereço só do dono; auditoria sem a chave', async () => {
  process.env.IA_COMPATIVEL_TESTE = '0';
  try {
    for (const url of ['http://api.exemplo.com/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.0.0.5/v1', 'https://192.168.1.10/v1', 'https://169.254.169.254/latest',
      'https://[::1]/v1', 'https://usuario:senha@api.exemplo.com/v1', 'ftp://api.exemplo.com', 'isto não é endereço', 'https://meu.servidor.internal/v1']) {
      const r = await A('PUT', '/api/agentes/provedores/compativel', { url });
      assert.equal(r.status, 400, `deveria recusar ${url}: ${r.status}`);
    }
  } finally { process.env.IA_COMPATIVEL_TESTE = '1'; }
  assert.equal((await ADV('PUT', '/api/agentes/provedores/compativel', { url: `${urlLlm}/compativel` })).status, 403);
  // endereço bom (aqui o servidor falso, liberado só no teste)
  await ok(A, 'PUT', '/api/agentes/provedores/compativel', { url: `${urlLlm}/compativel`, token: CHAVES.compativel }, 200);
  assert.equal((await A('PUT', '/api/agentes/provedores/compativel', { aceite_nuvem: true })).status, 200);
  pedidos.length = 0;
  const r = await ok(ADV, 'POST', `/api/agentes/${ctx.ag.compativel}/testar`, { texto }, 200);
  assert.equal(r.saidaTipo, 'peca');
  assert.equal(pedidos[0].caminho, '/compativel/chat/completions');
  assert.equal(pedidos[0].cab.authorization, `Bearer ${CHAVES.compativel}`);
  assert.equal(pedidos[0].corpo.model, 'meu-modelo');
  // trocar o endereço tira o aceite: o novo destino precisa ser autorizado de novo
  await ok(A, 'PUT', '/api/agentes/provedores/compativel', { url: `${urlLlm}/redir` }, 200);
  const sem = await ADV('POST', `/api/agentes/${ctx.ag.compativel}/testar`, { texto });
  assert.equal(sem.status, 403, 'endereço novo, aceite novo');
  await ok(A, 'PUT', '/api/agentes/provedores/compativel', { aceite_nuvem: true }, 200);
  // redirecionamento não é seguido (nem para dentro, nem para fora)
  pedidos.length = 0;
  const red = await ADV('POST', `/api/agentes/${ctx.ag.compativel}/testar`, { texto });
  assert.notEqual(red.status, 200, 'redirecionamento não deve funcionar');
  assert.ok(pedidos.every((p) => !p.caminho.startsWith('/compativel')), 'o destino do redirecionamento nunca foi chamado');
  // auditoria: o que mudou, nunca a chave
  const aud = JSON.stringify(await sql(`SELECT acao, depois FROM auditoria WHERE acao = 'ia.provedor.alterar'`));
  assert.match(aud, /endereco/);
  assert.match(aud, /chave/);
  assert.match(aud, /aceite/);
  for (const k of Object.values(CHAVES)) assert.ok(!aud.includes(k), 'a chave não vai para a auditoria');
});

test('testar conexão do provedor (dono) e Ollama sem chave nem aceite', async () => {
  const t = await ok(A, 'POST', '/api/agentes/provedores/openai/testar', {}, 200);
  assert.equal(t.ok, true);
  const o = await ok(A, 'POST', '/api/agentes/provedores/ollama/testar', {}, 200);
  assert.equal(o.ok, true);
  await ok(A, 'PUT', '/api/agentes/provedores/openai', { apagar_token: true }, 200);
  const sem = await ADV('POST', `/api/agentes/${ctx.ag.openai}/testar`, { texto });
  assert.equal(sem.status, 409, 'sem a chave, o agente para');
});
