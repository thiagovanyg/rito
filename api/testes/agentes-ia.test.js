// Testes da E11: agentes de IA (Claude) e jurisprudência pelo Jusratio. Nenhuma chamada real: o "Claude" e o "Jusratio"
// (servidor MCP) são servidores falsos nesta máquina. Cobre sigilo antes da IA, aceite do dono, versões, citação fora da
// lista "não verificada", teto de consultas, peça só como rascunho, permissões, auditoria, automação, agente
// "Como está meu processo?" e o alerta de possível prescrição.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, motor, fecharBanco, claude, jusSrv;
const claudePedidos = []; // corpos que o "Claude" falso recebeu
const jusPedidos = []; // chamadas que o "Jusratio" falso recebeu
const FICHA = { creditos: true };
const CHAVE_JUS = 'jusmcp_TESTE_0123456789abcdef';
const CPF = '111.444.777-35'; // CPF de teste (válido, fictício)
const NOME = 'Marina Souza Teste';
const FONE = '(92) 98888-7766';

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

const lerCorpo = (req) => new Promise((ok) => { let c = ''; req.on('data', (p) => { c += p; }); req.on('end', () => ok(c)); });

// ---------- "Claude" falso ----------
function respostaClaude(b) {
  const sys = String(b.system || ''); const usr = String(b.messages?.[0]?.content || '');
  const texto = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }], usage: { input_tokens: 10, output_tokens: 10 } });
  if (/RECUSAR/.test(usr)) return { stop_reason: 'refusal', content: [] };
  if (/TESE JURÍDICA genérica/.test(sys)) return texto('cobrança indevida de tarifa bancária e dano moral');
  if (/classifica a mensagem/.test(sys)) {
    return texto(JSON.stringify({ intencao: /quando|andamento|como est|processo|aconteceu/i.test(usr) ? 'andamento' : /indeniza|direito|chance|ganhar/i.test(usr) ? 'duvida_juridica' : /pessim|absurdo/i.test(usr) ? 'reclamacao' : 'outro' }));
  }
  if (/redator\(a\) jurídico/.test(sys)) {
    const nome = usr.match(/\[NOME_\d+\]/)?.[0] || 'o autor'; const cpf = usr.match(/\[CPF_\d+\]/)?.[0] || '';
    const j1 = /J1:/.test(usr) ? ' Conforme [[J1]].' : '';
    return texto(`# Dos fatos\n${nome}, CPF ${cpf}, relata a cobrança. Contrato de {{data_do_contrato}}.\n\n# Do direito\nO entendimento é pacífico.${j1} Veja [[J9]], o REsp 9.999.999/SP e a Súmula 999 do STJ, além do art. 186 do Código Civil.\n\n# Dos pedidos\n- a condenação da ré;\n- a gratuidade da justiça.`);
  }
  if (/Responda SEMPRE em JSON/.test(sys)) return texto(JSON.stringify({ resposta: 'Olá! Posso ajudar.', acao: /AGENDAR/.test(usr) ? 'marcar_reuniao' : /advogado/.test(usr) ? 'passar_humano' : null }));
  if (/^Extraia/.test(sys)) return texto('{"valor_causa":"R$ 1.000,00","campo_proibido":"x"}');
  if (/^Classifique/.test(sys)) return texto('petição inicial');
  if (/^Resuma/.test(sys)) return texto('Resumo curto da publicação.');
  if (/Você reescreve/.test(sys)) return texto(usr.split('Texto:\n')[1] || usr);
  return texto('ok');
}

// ---------- "Jusratio" falso (servidor MCP, Streamable HTTP) ----------
const FERRAMENTAS = [
  { name: 'pesquisar_documentos', inputSchema: { type: 'object', properties: { pergunta: { type: 'string' } }, required: ['pergunta'] } },
  { name: 'obter_resultado_pesquisa', inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, wait_seconds: { type: 'number' } }, required: ['job_id'] } },
  { name: 'listar_overruling_por_tema', inputSchema: { type: 'object', properties: { assunto: { type: 'string' } }, required: ['assunto'] } },
  { name: 'minha_conta', inputSchema: { type: 'object', properties: {} } },
];
const JULGADOS_JUS = [
  { tribunal: 'STJ', numero: 'REsp 1.111.111/SP', data: '2023-05-10', ementa: 'Cobrança indevida de tarifa bancária gera dever de indenizar.', link: 'https://exemplo.test/d1', id: 'd1' },
  { tribunal: 'TJSP', numero: 'Apelação 2222222-22.2020.8.26.0100', data: '2021-03-02', ementa: 'Tarifa bancária indevida, restituição em dobro.', link: 'https://exemplo.test/d2', id: 'd2' },
];
async function jusratio(req, res) {
  const corpo = JSON.parse((await lerCorpo(req)) || '{}');
  const auth = req.headers.authorization;
  jusPedidos.push({ metodo: corpo.method, nome: corpo.params?.name, args: corpo.params?.arguments, auth, sessao: req.headers['mcp-session-id'] });
  if (auth !== `Bearer ${CHAVE_JUS}`) { res.writeHead(401); return res.end('{}'); }
  const json = (r, cab = {}) => { res.writeHead(200, { 'Content-Type': 'application/json', ...cab }); res.end(JSON.stringify({ jsonrpc: '2.0', id: corpo.id, result: r })); };
  if (corpo.method === 'initialize') return json({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'falso' } }, { 'Mcp-Session-Id': 'sess-1' });
  if (corpo.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
  if (req.headers['mcp-session-id'] !== 'sess-1') { res.writeHead(400); return res.end('{}'); }
  if (corpo.method === 'tools/list') return json({ tools: FERRAMENTAS });
  if (corpo.method === 'tools/call') {
    const nome = corpo.params.name; const a = corpo.params.arguments || {};
    const texto = (o) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] });
    let r;
    if (!FICHA.creditos && nome !== 'minha_conta') r = { isError: true, content: [{ type: 'text', text: 'monthly_quota_exceeded' }] };
    else if (nome === 'pesquisar_documentos') r = a.pergunta ? texto({ job_id: 'job-1', status: 'processing' }) : { isError: true, content: [{ type: 'text', text: 'falta a pergunta' }] };
    else if (nome === 'obter_resultado_pesquisa') r = a.job_id === 'job-1' ? texto({ status: 'done', resultados: JULGADOS_JUS }) : { isError: true, content: [{ type: 'text', text: 'job desconhecido' }] };
    else if (nome === 'listar_overruling_por_tema') r = texto({ superados: [{ numero: 'Apelação 2222222-22.2020.8.26.0100', motivo: 'superado pelo Tema 1' }] });
    else if (nome === 'minha_conta') r = texto({ plano: 'Free', creditos: { restantes: 5, mensal: 8 } });
    else r = { isError: true, content: [{ type: 'text', text: 'ferramenta desconhecida' }] };
    // as respostas das ferramentas vêm em SSE (o Rito aceita JSON e SSE)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: corpo.id, result: r })}\n\n`);
  }
  res.writeHead(404); return res.end('{}');
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  claude = http.createServer(async (req, res) => {
    const b = JSON.parse((await lerCorpo(req)) || '{}');
    claudePedidos.push({ cab: req.headers, corpo: b });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(respostaClaude(b)));
  });
  jusSrv = http.createServer((req, res) => { jusratio(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  await Promise.all([claude, jusSrv].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
    ANTHROPIC_URL_TESTE: `http://127.0.0.1:${claude.address().port}/v1/messages`,
    JUSRATIO_URL_TESTE: `http://127.0.0.1:${jusSrv.address().port}/mcp`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  motor = await import('../src/automacoes.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await (await import('../src/legislacao.js')).fecharLegislacao().catch(() => {});
  for (const s of [servidor, claude, jusSrv]) { s?.closeAllConnections?.(); await new Promise((ok) => s?.close(ok)); }
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['ANTHROPIC_URL_TESTE', 'JUSRATIO_URL_TESTE']) delete process.env[k];
});

const A = sessao(); const B = sessao(); const ADV = sessao(); const EST = sessao(); const SEC = sessao();
const ctx = {};

async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const tudoQueSaiu = () => JSON.stringify([...claudePedidos.map((p) => p.corpo), ...jusPedidos.map((p) => p.args)]);
const peticao = (config = {}) => ({ tipo: 'peticionamento', nome: 'Inicial bancária', config: { modulo: 'inaugurais', modelo_estilo_texto: 'Estilo do escritório: frases curtas.', instrucoes: 'Seja objetivo.', ...config } });

test('preparação: dois escritórios, equipe, cliente e processo fictícios', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    ctx[papel] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.cliente = (await ok(A, 'POST', '/api/clientes', { nome: NOME, tipo_pessoa: 'PF', telefone: '92988887766' })).cliente.id;
  const [p] = await sql(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, classe) VALUES ('0000009-00.2026.8.04.0001', '00000090020268040001', 'tjam', 8, 'Procedimento Comum') RETURNING id`);
  ctx.processo = p.id;
  await sql(`INSERT INTO processo_clientes (processo_id, cliente_id, polo, whatsapp_consulta) VALUES ($1, $2, 'ativo', true)`, [p.id, ctx.cliente]);
  await sql(`INSERT INTO movimentacoes (processo_id, data_hora, nome, impressao) VALUES ($1, now() - interval '3 days', 'Sentença', 'imp-e11-1')`, [p.id]);
});

test('criar e editar: só advogado cria; nasce desligado; editar o conteúdo cria versão nova', async () => {
  assert.equal((await EST('POST', '/api/agentes', peticao())).status, 403);
  assert.equal((await SEC('POST', '/api/agentes', peticao())).status, 403);
  assert.equal((await ADV('POST', '/api/agentes', { tipo: 'inventado', nome: 'X' })).status, 400);
  assert.equal((await ADV('POST', '/api/agentes', peticao({ modelo_ia: 'claude-3-velho' }))).status, 400, 'só os modelos da lista');
  const { agente } = await ok(ADV, 'POST', '/api/agentes', peticao());
  ctx.agente = agente.id;
  assert.equal(agente.ativo, false, 'nasce desligado');
  assert.equal(agente.versao, 1);
  assert.equal(agente.config.modelo_ia, 'claude-opus-5-5', 'o padrão é o Opus 5.5');
  // só o nome e ligar não criam versão; o conteúdo cria
  const nome = await ok(ADV, 'PATCH', `/api/agentes/${agente.id}`, { nome: 'Inicial bancária v2' }, 200);
  assert.equal(nome.agente.versao, 1);
  const nova = await ok(ADV, 'PATCH', `/api/agentes/${agente.id}`, { config: { instrucoes: 'Seja objetivo e use tópicos.' } }, 200);
  assert.equal(nova.agente.versao, 2);
  assert.equal(nova.agente.config.modelo_estilo_texto, 'Estilo do escritório: frases curtas.', 'o que não mudou continua');
  const sem = await ok(ADV, 'PATCH', `/api/agentes/${agente.id}`, { config: { instrucoes: 'Seja objetivo e use tópicos.' } }, 200);
  assert.equal(sem.agente.versao, 2, 'conteúdo igual não gera versão');
  const { versoes } = await ok(EST, 'GET', `/api/agentes/${agente.id}/versoes`);
  assert.deepEqual(versoes.map((v) => v.versao), [2, 1]);
  assert.equal(versoes[1].config.instrucoes, 'Seja objetivo.', 'a versão antiga continua guardada');
  assert.equal((await SEC('GET', '/api/agentes')).status, 403);
  assert.equal((await EST('PATCH', `/api/agentes/${agente.id}`, { ativo: true })).status, 403);
  // isolamento entre escritórios
  assert.equal((await B('GET', `/api/agentes/${agente.id}`)).status, 404);
  assert.deepEqual((await ok(B, 'GET', '/api/agentes')).agentes, []);
});

test('sem aceite do dono (ou sem a chave do Claude) nada sai para a nuvem', async () => {
  const antes = claudePedidos.length;
  const corpo = { texto: `Cliente ${NOME}, CPF ${CPF}, cobrança indevida.` };
  let r = await ADV('POST', `/api/agentes/${ctx.agente}/testar`, corpo);
  assert.equal(r.status, 409, 'IA ainda não escolhida');
  await ok(A, 'PATCH', '/api/whatsapp/ia', { provedor: 'claude' }, 200);
  r = await ADV('POST', `/api/agentes/${ctx.agente}/testar`, corpo);
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /chave/);
  await ok(A, 'PATCH', '/api/whatsapp/ia', { chave: 'sk-ant-chave-de-teste-0123456789' }, 200);
  r = await ADV('POST', `/api/agentes/${ctx.agente}/testar`, corpo);
  assert.equal(r.status, 403);
  assert.match(r.corpo.erro, /nuvem/);
  assert.equal(claudePedidos.length, antes, 'nenhuma chamada foi feita');
  await ok(A, 'PATCH', '/api/whatsapp/ia', { aceite_nuvem: true }, 200);
});

test('Jusratio: só o responsável configura; a chave nunca volta; ligar exige a chave', async () => {
  assert.equal((await ADV('PUT', '/api/jusratio', { token: CHAVE_JUS })).status, 403);
  assert.equal((await A('PUT', '/api/jusratio', { ativo: true })).status, 400, 'sem chave não liga');
  assert.equal((await A('PUT', '/api/jusratio', { token: 'curta' })).status, 400);
  assert.equal((await A('PUT', '/api/jusratio', { teto_por_peca: 99 })).status, 400);
  const r = await ok(A, 'PUT', '/api/jusratio', { token: CHAVE_JUS, ativo: true, teto_por_peca: 5 }, 200);
  assert.equal(r.config.ativo, true);
  assert.equal(r.config.chave, '••••cdef');
  assert.ok(!JSON.stringify(r).includes('jusmcp_'), 'a chave não volta');
  assert.ok(!JSON.stringify((await ok(ADV, 'GET', '/api/jusratio')).config).includes('jusmcp_'));
  const guardado = (await sql('SELECT token_cifrado FROM jusratio_config'))[0].token_cifrado;
  assert.ok(guardado && !guardado.includes('jusmcp_'), 'fica cifrada no banco');
  const aud = await sql(`SELECT depois FROM auditoria WHERE acao = 'jusratio.configurar' ORDER BY id DESC LIMIT 1`);
  assert.ok(!JSON.stringify(aud).includes('jusmcp_'), 'a auditoria não guarda a chave');
  const teste = await ok(A, 'POST', '/api/jusratio/testar', {}, 200);
  assert.equal(teste.ok, true);
  assert.equal(teste.ferramentas, FERRAMENTAS.length);
  assert.deepEqual(teste.saldo.map((x) => x.valor).sort(), [5, 8]);
  assert.equal((await ADV('POST', '/api/jusratio/testar', {})).status, 403);
});

test('peça: sigilo antes da IA, só julgados do Jusratio, o resto "não verificado", e sempre rascunho', async () => {
  claudePedidos.length = 0; jusPedidos.length = 0;
  const r = await ok(ADV, 'POST', `/api/agentes/${ctx.agente}/testar`, { cliente_id: ctx.cliente, processo_id: ctx.processo,
    texto: `A cliente ${NOME}, CPF ${CPF}, telefone ${FONE}, foi cobrada indevidamente de tarifa bancária em março de 2024.` }, 200);
  // 1. nada de dado pessoal saiu (nem para o Claude, nem para o Jusratio)
  const saiu = tudoQueSaiu();
  for (const dado of [CPF, '11144477735', NOME, 'Marina', '98888-7766']) assert.ok(!saiu.includes(dado), `saiu ${dado}`);
  assert.ok(claudePedidos.every((p) => /\[(CPF|NOME|TELEFONE)_\d+\]/.test(JSON.stringify(p.corpo)) || !/Marina/.test(JSON.stringify(p.corpo))));
  // 2. a chamada ao Claude segue a API atual
  const redacao = claudePedidos.find((p) => /redator/.test(p.corpo.system)).corpo;
  assert.equal(redacao.model, 'claude-opus-5-5');
  assert.deepEqual(redacao.thinking, { type: 'adaptive' });
  assert.equal(redacao.output_config.effort, 'medium');
  for (const proibido of ['temperature', 'top_p', 'top_k']) assert.ok(!(proibido in redacao), proibido);
  assert.ok(!('budget_tokens' in (redacao.thinking || {})));
  assert.equal(claudePedidos[0].cab['anthropic-version'], '2026-10-21');
  assert.equal(claudePedidos[0].cab['x-api-key'], 'sk-ant-chave-de-teste-0123456789');
  // 3. Jusratio: chave no cabeçalho, pergunta pelo nome que o schema diz, mesmo job_id sem refazer a pesquisa
  assert.ok(jusPedidos.every((p) => p.auth === `Bearer ${CHAVE_JUS}`));
  const pesquisas = jusPedidos.filter((p) => p.nome === 'pesquisar_documentos');
  assert.equal(pesquisas.length, 1, 'uma pesquisa só (1 crédito)');
  assert.match(pesquisas[0].args.pergunta, /tarifa banc/);
  const polls = jusPedidos.filter((p) => p.nome === 'obter_resultado_pesquisa');
  assert.equal(polls.length, 1);
  assert.deepEqual(polls[0].args, { job_id: 'job-1', wait_seconds: 25 });
  assert.equal(jusPedidos.filter((p) => p.nome === 'listar_overruling_por_tema').length, 1);
  // 4. a peça: rascunho, com o dado do cliente de volta e o julgado vindo do Jusratio
  const { resultado: res, pecaId } = r;
  const peca = (await ok(ADV, 'GET', `/api/pecas/${pecaId}`)).peca;
  assert.equal(peca.situacao, 'rascunho');
  const textoPeca = JSON.stringify(peca.conteudo);
  assert.ok(textoPeca.includes(NOME) && textoPeca.includes(CPF), 'os dados voltam para a peça');
  assert.ok(textoPeca.includes('STJ, REsp 1.111.111/SP'), 'o julgado J1 foi trocado pelo dado guardado');
  assert.ok(!textoPeca.includes('2222222'), 'o precedente superado (overruling) não foi usado');
  assert.deepEqual(res.superados.map((j) => j.tribunal), ['TJSP']);
  assert.equal(res.julgados.length, 1);
  assert.ok(res.julgados[0].link.startsWith('https://'));
  // 5. o que a IA inventou fica "não verificado"
  const marcas = res.nao_verificadas.map((n) => n.trecho).join(' | ');
  assert.match(marcas, /J9/, 'julgado fora da lista');
  assert.match(marcas, /9\.999\.999/, 'REsp inventado');
  assert.match(marcas, /999/, 'súmula inventada');
  assert.ok(textoPeca.includes('NÃO VERIFICADO'));
  assert.ok(!res.nao_verificadas.some((n) => /1\.111\.111/.test(n.trecho) && /não veio da pesquisa/.test(n.motivo)), 'o julgado da pesquisa não é marcado');
  // 6. guardado: julgados da execução, versão do agente e execução
  assert.equal((await sql('SELECT count(*)::int AS n FROM pecas_jurisprudencia WHERE execucao_id = $1', [r.execucao_id]))[0].n, 1);
  const [e] = await sql('SELECT versao, origem, situacao, saida_tipo, detalhes FROM agentes_execucoes WHERE id = $1', [r.execucao_id]);
  assert.equal(e.versao, 2, 'a execução guarda a versão usada');
  assert.equal(e.origem, 'teste');
  assert.equal(e.detalhes.consultas_jusratio, 2);
  assert.ok(!JSON.stringify(e.detalhes).includes(NOME), 'o registro da execução não guarda dado de cliente');
  ctx.peca = pecaId;
});

test('a IA não aprova nada: estagiário não aprova; advogado só com ciência das citações; auditoria completa', async () => {
  assert.ok([403, 404].includes((await EST('POST', `/api/pecas/${ctx.peca}/aprovar`, { versao: 1 })).status), 'estagiário não aprova');
  const peca = (await ok(ADV, 'GET', `/api/pecas/${ctx.peca}`)).peca;
  const semCiencia = await ADV('POST', `/api/pecas/${ctx.peca}/aprovar`, { versao: peca.versao });
  assert.ok([409, 403].includes(semCiencia.status), `sem ciência não aprova (${semCiencia.status})`);
  assert.equal((await sql('SELECT situacao FROM pecas WHERE id = $1', [ctx.peca]))[0].situacao, 'rascunho');
  const acoes = (await sql(`SELECT acao, depois FROM auditoria WHERE acao IN ('agente.criar', 'agente.editar', 'agente.executar', 'peca.gerar') ORDER BY id`));
  assert.deepEqual([...new Set(acoes.map((a) => a.acao))].sort(), ['agente.criar', 'agente.editar', 'agente.executar', 'peca.gerar']);
  const gerar = acoes.find((a) => a.acao === 'peca.gerar').depois;
  assert.equal(gerar.por_agente, ctx.agente);
  assert.equal(gerar.agente_versao, 2);
  assert.ok(!JSON.stringify(acoes).includes(NOME), 'a auditoria não guarda o texto do cliente');
});

test('teto de consultas, sem crédito e Jusratio desligado: a peça sai sem inventar julgado', async () => {
  // teto 1: só a pesquisa; a conferência de superação não roda (não gasta mais crédito), e nada é descartado
  await ok(A, 'PUT', '/api/jusratio', { teto_por_peca: 1 }, 200);
  jusPedidos.length = 0;
  let r = await ok(ADV, 'POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'Cobrança indevida de tarifa bancária em 2024.' }, 200);
  assert.equal(jusPedidos.filter((p) => p.nome === 'pesquisar_documentos').length, 1);
  assert.equal(jusPedidos.filter((p) => p.nome === 'listar_overruling_por_tema').length, 0, 'o teto vale também para a conferência');
  assert.equal(r.resultado.julgados.length, 2);
  assert.ok(r.resultado.julgados.every((j) => j.superado === null), 'não conferido');
  await ok(A, 'PUT', '/api/jusratio', { teto_por_peca: 5 }, 200);
  // sem crédito
  FICHA.creditos = false;
  r = await ok(ADV, 'POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'Cobrança indevida de tarifa bancária em 2024.' }, 200);
  assert.equal(r.resultado.julgados.length, 0);
  assert.match(r.resultado.aviso_jusratio, /cr[eé]dito|Jusratio/i);
  assert.ok(JSON.stringify((await ok(ADV, 'GET', `/api/pecas/${r.pecaId}`)).peca.conteudo).includes('NÃO VERIFICADO'), 'sem pesquisa, toda citação fica não verificada');
  const semLista = claudePedidos.filter((p) => /redator/.test(p.corpo.system)).at(-1).corpo.system;
  assert.match(semLista, /NÃO cite nenhum julgado/);
  FICHA.creditos = true;
  // chave errada: o Jusratio recusa e a peça continua
  await ok(A, 'PUT', '/api/jusratio', { token: 'jusmcp_chave_errada_0000000000' }, 200);
  r = await ok(ADV, 'POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'Cobrança indevida de tarifa bancária em 2024.' }, 200);
  assert.match(r.resultado.aviso_jusratio, /chave/);
  await ok(A, 'PUT', '/api/jusratio', { token: CHAVE_JUS }, 200);
  // desligado
  await ok(A, 'PUT', '/api/jusratio', { ativo: false }, 200);
  jusPedidos.length = 0;
  r = await ok(ADV, 'POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'Cobrança indevida de tarifa bancária em 2024.' }, 200);
  assert.equal(jusPedidos.length, 0, 'desligado: nada vai ao Jusratio');
  assert.match(r.resultado.aviso_jusratio, /desligada/);
  await ok(A, 'PUT', '/api/jusratio', { ativo: true }, 200);
});

test('recusa do Claude: não vira peça, fica registrada', async () => {
  const antes = (await sql('SELECT count(*)::int AS n FROM pecas'))[0].n;
  const r = await ADV('POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'RECUSAR este pedido.' });
  assert.equal(r.status, 422);
  assert.equal((await sql('SELECT count(*)::int AS n FROM pecas'))[0].n, antes);
  assert.equal((await sql(`SELECT situacao FROM agentes_execucoes ORDER BY id DESC LIMIT 1`))[0].situacao, 'recusada');
});

test('ligar e desligar: agente desligado só roda como teste; estagiário roda mas não liga; secretaria não roda', async () => {
  assert.equal((await ADV('POST', `/api/agentes/${ctx.agente}/rodar`, { texto: 'fatos' })).status, 409);
  assert.equal((await EST('POST', `/api/agentes/${ctx.agente}/testar`, { texto: 'fatos' })).status, 403, 'teste gasta crédito: advogado');
  await ok(ADV, 'PATCH', `/api/agentes/${ctx.agente}`, { ativo: true }, 200);
  const r = await ok(EST, 'POST', `/api/agentes/${ctx.agente}/rodar`, { texto: 'Cobrança indevida de tarifa bancária.' }, 200);
  assert.equal((await sql('SELECT situacao, criado_por FROM pecas WHERE id = $1', [r.pecaId]))[0].situacao, 'rascunho');
  assert.equal((await sql('SELECT criado_por FROM pecas WHERE id = $1', [r.pecaId]))[0].criado_por, ctx.estagiario);
  assert.equal((await SEC('POST', `/api/agentes/${ctx.agente}/rodar`, { texto: 'x' })).status, 403);
  const { execucoes } = await ok(ADV, 'GET', `/api/agentes/${ctx.agente}/execucoes`);
  assert.ok(execucoes.length >= 5);
  assert.deepEqual([...new Set(execucoes.map((e) => e.origem))].sort(), ['manual', 'teste']);
});

test('automação "Rodar um agente de IA": rascunho + comentário no cartão; análise preenche campo', async () => {
  const fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Produção' })).fluxo.id;
  await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Fila' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Fatos', tipo: 'texto_longo' });
  await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Resumo IA', tipo: 'texto_longo' });
  const analise = (await ok(ADV, 'POST', '/api/agentes', { tipo: 'analise', nome: 'Resumo de publicação', config: { tarefa: 'resumir_publicacao', modelo_ia: 'claude-sonnet-5-5', esforco: 'low' } })).agente;
  await ok(ADV, 'PATCH', `/api/agentes/${analise.id}`, { ativo: true }, 200);
  const sonnet = await ok(ADV, 'POST', `/api/agentes/${analise.id}/testar`, { texto: 'Publicação fictícia do diário.' }, 200);
  assert.equal(claudePedidos.at(-1).corpo.model, 'claude-sonnet-5-5');
  assert.equal(sonnet.texto, 'Resumo curto da publicação.');
  // agente de atendimento não entra em automação
  const atend = (await ok(ADV, 'POST', '/api/agentes', { tipo: 'atendimento', nome: 'Recepção', config: { prompt: 'Atenda com educação.', acoes: ['passar_humano'], avatar: '🙂' } })).agente;
  const corpoAuto = (acoes, nome = 'Gera peça') => ({ fluxo_id: fluxo, nome, ativa: true, gatilho: { tipo: 'card_criado' }, acoes });
  assert.equal((await A('POST', '/api/automacoes', corpoAuto([{ tipo: 'agente_ia', agente_id: atend.id, entrada: 'oi' }]))).status, 400);
  assert.equal((await A('POST', '/api/automacoes', corpoAuto([{ tipo: 'agente_ia', agente_id: 99999, entrada: 'oi' }]))).status, 400);
  assert.equal((await A('POST', '/api/automacoes', corpoAuto([{ tipo: 'agente_ia', agente_id: ctx.agente, entrada: '' }]))).status, 400);
  const a1 = (await ok(A, 'POST', '/api/automacoes', corpoAuto([{ tipo: 'agente_ia', agente_id: ctx.agente, entrada: 'Fatos: {{card.titulo}} sofreu cobrança indevida de tarifa bancária.' }]))).automacao;
  const a2 = (await ok(A, 'POST', '/api/automacoes', corpoAuto([{ tipo: 'agente_ia', agente_id: analise.id, entrada: 'Publicação: {{card.titulo}}', saida: 'campo', campo: 'resumo_ia' }], 'Resume'))).automacao;
  const antesPecas = (await sql('SELECT count(*)::int AS n FROM pecas'))[0].n;
  const card = (await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, { titulo: 'Caso do Fulano' })).card;
  await motor.processar(ctx.conta);
  assert.equal((await sql('SELECT count(*)::int AS n FROM pecas'))[0].n, antesPecas + 1, 'um rascunho de peça');
  const c = (await ok(A, 'GET', `/api/cards/${card.id}`)).card;
  assert.equal(c.valores.resumo_ia, 'Resumo curto da publicação.');
  const comentarios = await sql('SELECT texto FROM card_comentarios WHERE card_id = $1', [card.id]);
  assert.ok(comentarios.some((x) => /RASCUNHO da peça/.test(x.texto) && /versão 2/.test(x.texto) && /aprovação de um advogado/.test(x.texto)));
  const eventos = await sql(`SELECT automacao_id, dados FROM card_eventos WHERE card_id = $1 AND tipo = 'comentario'`, [card.id]);
  assert.ok(eventos.some((e) => e.automacao_id === a1.id && e.dados.agente_id === ctx.agente), 'o histórico diz qual agente');
  const aud = await sql(`SELECT depois FROM auditoria WHERE acao = 'agente.executar' AND depois->>'origem' = 'automacao' ORDER BY id`);
  assert.ok(aud.length >= 2 && aud.every((x) => x.depois.card_id === card.id && x.depois.automacao_id), 'auditoria da automação');
  for (const a of [a1, a2]) await ok(A, 'PATCH', `/api/automacoes/${a.id}`, { ativa: false }, 200);
});

test('atendimento: ações fora da lista são ignoradas; análise só preenche campos permitidos', async () => {
  const ag = (await ok(ADV, 'POST', '/api/agentes', { tipo: 'atendimento', nome: 'Recepção 2', config: { prompt: 'Atenda com educação.', acoes: ['passar_humano'] } })).agente;
  let r = await ok(ADV, 'POST', `/api/agentes/${ag.id}/testar`, { texto: 'Quero AGENDAR uma reunião.' }, 200);
  assert.equal(r.resultado.acao_pedida, 'marcar_reuniao');
  assert.equal(r.resultado.acao_permitida, false);
  assert.match(r.resultado.aviso, /ignorada/);
  r = await ok(ADV, 'POST', `/api/agentes/${ag.id}/testar`, { texto: 'Quero falar com um advogado.' }, 200);
  assert.equal(r.resultado.acao_permitida, true);
  const camp = (await ok(ADV, 'POST', '/api/agentes', { tipo: 'analise', nome: 'Campos', config: { tarefa: 'preencher_campos', campos_saida: ['valor_causa'] } })).agente;
  r = await ok(ADV, 'POST', `/api/agentes/${camp.id}/testar`, { texto: 'Valor da causa: mil reais.' }, 200);
  assert.deepEqual(r.campos, { valor_causa: 'R$ 1.000,00' }, 'campo fora da lista é descartado');
  assert.equal((await ADV('POST', '/api/agentes', { tipo: 'atendimento', nome: 'Sem prompt', config: { acoes: [] } })).status, 400);
  const numero = (await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', nome: 'Pessoal', funcao: 'pessoal' })).numero;
  assert.equal((await ADV('POST', '/api/agentes', { tipo: 'atendimento', nome: 'No pessoal', config: { prompt: 'x', wa_numero_id: numero.id } })).status, 400, 'número pessoal nunca tem agente');
});

test('"Como está meu processo?": identifica pelo telefone, só responde andamento; dúvida e reclamação vão para a equipe', async () => {
  await ok(A, 'PATCH', '/api/whatsapp/secretaria', { consulta_processos: 'alguns' }, 200).catch(() => {});
  const posvenda = (await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', nome: 'Pós-venda', funcao: 'posvenda' })).numero;
  await sql('UPDATE wa_numeros SET conectado = true WHERE id = $1', [posvenda.id]);
  const ag = (await ok(ADV, 'POST', '/api/agentes', { tipo: 'atendimento', nome: 'Como está meu processo?', config: { modelo: 'como_esta_meu_processo', wa_numero_id: posvenda.id, acoes: ['passar_humano'], esforco: 'low' } })).agente;
  ctx.posvenda = { agente: ag.id, numero: posvenda.id };
  const t = (texto, telefone = '5592988887766') => ok(ADV, 'POST', `/api/agentes/${ag.id}/testar`, { texto, telefone }, 200);
  claudePedidos.length = 0;
  let r = await t(`Oi, aqui é ${NOME}. Como está o andamento do meu processo?`);
  assert.equal(r.resultado.acao, 'resposta');
  assert.match(r.texto, /0000009-00\.2026\.8\.04\.0001/);
  assert.match(r.texto, /sentença/i);
  assert.ok(!/prazo interno|chance|garant|vai ganhar/i.test(r.texto), 'sem promessa nem prazo interno');
  assert.ok(!JSON.stringify(claudePedidos.map((p) => p.corpo)).includes(NOME), 'o nome do cliente não sai para a nuvem');
  r = await t('Qual a minha chance de ganhar e quanto vou receber de indenização?');
  assert.equal(r.resultado.acao, 'equipe');
  assert.equal(r.resultado.motivo, 'duvida_juridica');
  r = await t('Que atendimento péssimo, um absurdo.');
  assert.equal(r.resultado.motivo, 'reclamacao');
  r = await t('Como está meu processo?', '5592900000000');
  assert.equal(r.resultado.motivo, 'sem_cadastro');
  // segredo de justiça: não responde por WhatsApp
  await sql('UPDATE processos SET nivel_sigilo = 2 WHERE id = $1', [ctx.processo]);
  r = await t('Como está meu processo?');
  assert.equal(r.resultado.motivo, 'sigilo');
  await sql('UPDATE processos SET nivel_sigilo = 0 WHERE id = $1', [ctx.processo]);
  // consulta não liberada para o processo
  await sql('UPDATE processo_clientes SET whatsapp_consulta = false WHERE processo_id = $1', [ctx.processo]);
  r = await t('Como está meu processo?');
  assert.equal(r.resultado.motivo, 'sem_consulta');
  await sql('UPDATE processo_clientes SET whatsapp_consulta = true WHERE processo_id = $1', [ctx.processo]);
});

test('"Como está meu processo?" pelo WhatsApp: só quando o agente está ligado para o número', async () => {
  const { receber } = await import('../src/atendimento.js');
  const { agente, numero } = ctx.posvenda;
  const chegar = (texto) => receber(ctx.conta, { jid: '5592988887766@s.whatsapp.net', numero: '5592988887766', nome: 'Cliente', texto }, { numeroId: numero });
  claudePedidos.length = 0;
  let r = await chegar('Será que dá para saber o que houve com a minha ação nesta semana?');
  assert.notEqual(r.acao, 'agente', 'desligado: segue a regra antiga');
  assert.equal(claudePedidos.filter((p) => /classifica a mensagem/.test(p.corpo.system)).length, 0);
  await ok(ADV, 'PATCH', `/api/agentes/${agente}`, { ativo: true }, 200);
  r = await chegar('Gostaria de saber se aconteceu alguma coisa com a minha ação esta semana.');
  assert.equal(r.acao, 'agente', JSON.stringify(r));
  assert.match(r.resposta?.texto ?? JSON.stringify(r.resposta), /0000009-00/);
  r = await chegar('Qual a chance de eu ganhar essa ação e receber indenização?');
  assert.equal(r.acao, 'equipe');
});

test('alerta de possível prescrição: só para a equipe, no cartão do lead, nunca ao cliente', async () => {
  const { detectarPrescricao } = await import('../src/prescricao.js');
  const hoje = new Date('2026-12-21T12:00:00Z');
  assert.equal(detectarPrescricao('Fui demitido em 2022 e não recebi minhas verbas rescisórias.', { hoje }).possivel, true);
  assert.equal(detectarPrescricao('Saí da empresa há 3 anos e quero meus direitos de FGTS.', { hoje }).possivel, true);
  assert.equal(detectarPrescricao('Fui demitido em 2026 e não recebi minhas verbas.', { hoje }).possivel, false);
  assert.equal(detectarPrescricao('Bati o carro em 2019 e quero indenização.', { hoje }).possivel, true);
  assert.equal(detectarPrescricao('Preciso de ajuda com uma dívida.', { hoje }).possivel, false);
  // no CRM
  const fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'CRM Comercial' })).fluxo.id;
  const fase = (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Novo lead' })).fase.id;
  await ok(A, 'PUT', '/api/crm/config', { ativo: true, fluxo_id: fluxo, fase_id: fase, rodizio_ids: [] }, 200);
  const { receber } = await import('../src/atendimento.js');
  const numero = (await ok(A, 'POST', '/api/whatsapp/numeros', { provedor: 'simulador', nome: 'Campanhas', funcao: 'campanhas' })).numero;
  const r = await receber(ctx.conta, { jid: '5592977770000@s.whatsapp.net', numero: '5592977770000', nome: 'Contato Novo', texto: 'Boa tarde, fui demitido em 2021 e nunca recebi as horas extras.' }, { numeroId: numero.id });
  assert.ok(r.lead_id);
  const [card] = await sql('SELECT id FROM cards WHERE fluxo_id = $1', [fluxo]);
  assert.ok(card, 'o CRM criou o cartão');
  const comentarios = await sql('SELECT texto FROM card_comentarios WHERE card_id = $1', [card.id]);
  assert.ok(comentarios.some((c) => /Possível prescrição, conferir/.test(c.texto) && /não dizer ao cliente/.test(c.texto)));
  const msgs = await sql(`SELECT texto FROM wa_mensagens WHERE direcao = 'saida'`);
  assert.ok(!msgs.some((m) => /prescri/i.test(m.texto)), 'nada de prescrição foi dito ao cliente');
});
