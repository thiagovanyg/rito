// WhatsApp, etapa 9 (segunda entrega): o relato APROVADO vira o rascunho de uma peça, escrito pelo agente de petição.
// Sem internet: "Claude" e "Jusratio" falsos e dados inventados. O envio do WhatsApp é vigiado, como em wa-etapa9.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
globalThis.enviosDoWhatsapp = [];
registerHooks({ load(url, ctx, proximo) {
  const r = proximo(url, ctx);
  if (!url.endsWith('/src/whatsapp.js')) return r;
  let vigiadas = 0;
  const source = String(r.source).replace(/export async function (enviar\w+|editarTexto)\(([^\n]*)\{\n/g, (m, nome) => { vigiadas += 1; return `${m}  globalThis.enviosDoWhatsapp.push('${nome}');\n`; });
  assert.ok(vigiadas >= 3, 'as funções de envio mudaram de nome: atualize a vigia');
  return { ...r, source };
} });

let pglite, socket, servidor, base, db, falso, fila, analise;
const paraIa = []; const paraJus = [];
let responder = null; // (corpo, res, json) => texto | { texto, motivo } | undefined (já respondeu)
const PECA = '# DOS FATOS\n\nA reclamante [NOME_1] foi dispensada sem justa causa.\n\n# DO DIREITO\n\nConforme [[J1]], são devidas as horas extras.\n\nNo mesmo sentido, a Súmula 999 do TST.';
const USO = { input_tokens: 10000, output_tokens: 1000 }; // Opus 5.6: 0,04 + 0,02
const CUSTO = 0.06;
const TESE_IA = 'Horas extras sem registro de ponto.';
const ehTese = (corpo) => /TESE JURÍDICA genérica/.test(corpo.system);

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo, redirect: 'manual', headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const bruto = await res.text();
    let json = null; try { json = JSON.parse(bruto); } catch { /* arquivo */ }
    return { status: res.status, corpo: json, bruto };
  };
}
async function ok(s, metodo, caminho, corpo) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(r.status >= 200 && r.status < 300, `${metodo} ${caminho}: ${r.status} ${r.bruto}`);
  return r.corpo;
}
const nega = async (s, status, caminho, corpo, texto) => {
  const r = await s('POST', caminho, corpo);
  assert.equal(r.status, status, `${caminho}: ${r.status} ${r.bruto}`);
  if (texto) assert.match(r.corpo.erro, texto);
};
// ANA é a dona; RUI, advogado, tem número pessoal; LIA é advogada; TOM é assistente jurídico; SEM é advogado com cargo que não cria peças
const [ANA, RUI, LIA, TOM, EST, SEC, SEM, BIA] = Array.from({ length: 8 }, sessao);
const ids = {}; const ctx = {};
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v)); // rotina do servidor: vê tudo
const um = async (t, v) => (await sql(t, v))[0];

// "Jusratio" falso: devolve um julgado, sem pesquisa demorada
async function jusratio(corpo, res) {
  const json = (r) => { res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's1' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: corpo.id, result: r })); };
  const ferramenta = (name, campo) => ({ name, inputSchema: { type: 'object', properties: { [campo]: { type: 'string' } }, required: [campo] } });
  if (corpo.method === 'initialize') return json({ protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'falso' } });
  if (corpo.method === 'notifications/initialized') { res.writeHead(202); return res.end(); }
  if (corpo.method === 'tools/list') return json({ tools: [ferramenta('pesquisar_documentos', 'pergunta'), ferramenta('listar_overruling_por_tema', 'assunto')] });
  paraJus.push(corpo.params.arguments);
  return json({ content: [{ type: 'text', text: JSON.stringify(corpo.params.name === 'pesquisar_documentos'
    ? { resultados: [{ tribunal: 'TST', numero: 'RR 1000-11.2020.5.11.0001', data: '2023-05-10', ementa: 'Horas extras devidas sem controle de ponto.', id: 'd1' }] } : { superados: [] }) }] });
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  falso = http.createServer((req, res) => {
    const pedacos = []; req.on('data', (p) => pedacos.push(p));
    req.on('end', async () => {
      const corpo = JSON.parse(Buffer.concat(pedacos).toString('utf8') || '{}');
      if (req.url.startsWith('/mcp')) return jusratio(corpo, res);
      const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      paraIa.push(corpo);
      const r = responder ? await responder(corpo, res, json) : undefined;
      if (res.writableEnded || res.destroyed) return undefined;
      const { texto, motivo = 'end_turn' } = typeof r === 'object' && r ? r : { texto: r ?? (ehTese(corpo) ? TESE_IA : PECA) };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const ev = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      ev({ type: 'message_start', message: { usage: { ...USO, output_tokens: 1 } } }); ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: texto } });
      ev({ type: 'message_delta', delta: { stop_reason: motivo }, usage: { output_tokens: USO.output_tokens } }); ev({ type: 'message_stop' });
      return res.end();
    });
  });
  await new Promise((r) => falso.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${falso.address().port}`;
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', // uma conexão só: segurá-la durante a IA travaria tudo
    MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', IA_ANALISE_TEMPO_MS: '2500',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), ANTHROPIC_URL_TESTE: `${url}/claude`, JUSRATIO_URL_TESTE: `${url}/mcp`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  fila = await import('../src/ia-segundo-plano.js');
  analise = await import('../src/relato-analise.js');
});
after(async () => {
  await (await import('../src/legislacao.js')).fecharLegislacao().catch(() => {});
  for (const s of [servidor, falso]) { s?.closeAllConnections(); await new Promise((r) => (s ? s.close(r) : r())); }
  await db?.fecharBanco(); await socket?.stop(); await pglite?.close();
  for (const k of ['ANTHROPIC_URL_TESTE', 'JUSRATIO_URL_TESTE', 'IA_ANALISE_TEMPO_MS']) delete process.env[k];
});

// ---------- montar cartões com relato ----------
const FATOS = [
  { id: 'aaa', data: '2017-03-06', texto: 'Rosana Modelo foi admitida no Supermercado Exemplo, CPF 529.982.247-25.' },
  { id: 'bbb', data: '2024-11', texto: 'Foi dispensada; o telefone dela é 92988887766.' },
  { id: 'ccc', data: null, texto: 'Duas colegas, Joana e Carla, podem ser testemunhas.' },
];
const NOTA = 'A Rosana parece segura. SEGREDODAEQUIPE: conferir o sindicato, CPF 529.982.247-25.';
let fone = 5592922200000;
/** Conversa, cliente, processo e cartão com um relato já aprovado. Devolve { conv, card, relato, cliente, processo }. */
async function caso({ numero = ids.org, nome = 'Rosana Modelo', fatos = FATOS, apontamentos = NOTA, comCliente = true } = {}) {
  const conv = await um(`INSERT INTO wa_conversas (jid, numero, nome, numero_id) VALUES ($1, $2, $3, $4) RETURNING id`, [`${++fone}@s.whatsapp.net`, String(fone), nome, numero]);
  const { id: card } = (await ok(ANA, 'POST', `/api/fluxos/${ctx.quadro}/cards`, { titulo: 'Caso do mercado' })).card;
  let cliente = null; let processo = null;
  if (comCliente) {
    cliente = (await ok(ANA, 'POST', '/api/clientes', { nome, tipo_pessoa: 'PF' })).cliente.id;
    processo = (await um(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, classe) VALUES ($1, $1, 'trt11', 5, 'Trabalhista') RETURNING id`, [`P${fone}`])).id;
  }
  await sql('UPDATE cards SET conversa_id = $2, cliente_id = $3, processo_id = $4 WHERE id = $1', [card, conv.id, cliente, processo]);
  const c = { conv: conv.id, card, cliente, processo };
  c.relato = await versao(c, { fatos, apontamentos });
  return c;
}
/** Mais uma versão do relato, direto no banco. */
const versao = async (c, { fatos = FATOS, apontamentos = NOTA, situacao = 'aprovado' } = {}) => (await um(`INSERT INTO relatos (card_id, conversa_id, rascunho_de, versao, situacao, conteudo, apontamentos, provedor, modelo, criado_por, aprovado_por, aprovado_em)
  VALUES ($1, $2, $3, (SELECT coalesce(max(versao), 0) + 1 FROM relatos WHERE card_id = $1), $4, $5, $6, 'claude', 'claude-opus-5-6', $7, $7, now()) RETURNING id`,
[c.card, c.conv, situacao === 'aprovado' ? null : c.conv, situacao, JSON.stringify({ fatos, faltas: ['FALTAQUENAOVAI'], prescricao: ['PRESCRICAOQUENAOVAI'] }), apontamentos, ids.ana])).id;
const rota = (c, x = '') => `/api/cards/${c.card}/relato/peticao${x}`;
const corpoDe = (c, extra = {}) => ({ agente_id: ids.agente, relato_id: c.relato, fatos: ['aaa', 'bbb'], ...extra });
const ver = (s, c) => ok(s, 'GET', `/api/cards/${c.card}/relato`);
async function gerar(s, c, extra) { await ok(s, 'POST', rota(c), corpoDe(c, extra)); await fila.aguardarFila(); return (await ver(s, c)).peticao; }
const comResposta = async (f, fn) => { responder = f; try { return await fn(); } finally { responder = null; } };
const pecasDe = (c) => sql('SELECT * FROM pecas WHERE card_id = $1 ORDER BY id', [c.card]);
const textoDaPeca = (p) => p.conteudo.blocos.map((b) => (b.c || []).map((x) => x.x).join('')).join('\n');
const tudoQueSaiu = (desde = 0) => JSON.stringify([paraIa.slice(desde), paraJus]);
const configurar = (config) => ok(ANA, 'PATCH', `/api/agentes/${ids.agente}`, { config: { modulo: 'inaugurais', modelo_ia: 'claude-opus-5-6', esforco: 'medium', modelo_estilo_texto: 'Frases curtas.', instrucoes: 'Seja objetivo.', usar_jurisprudencia: true, ...config } });

test('preparação: equipe, quadro e números', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@e92.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@e92.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ids.ana = (await um('SELECT id FROM usuarios WHERE email = $1', ['ana@e92.test'])).id;
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const cargo = async (nome, modulos, especiais = []) => (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome, papel_base: 'advogado', permissoes: { ...modelo.permissoes, alcance: 'escritorio', especiais,
    modulos: { ...modelo.permissoes.modulos, fluxos: ['ver', 'criar', 'editar'], ...modulos } } })).cargo.id;
  const cargos = { rui: await cargo('Com número', { whatsapp: ['ver', 'criar', 'editar'], configuracoes: ['ver', 'criar', 'editar'], pecas: ['ver', 'criar', 'editar'] }, ['conectar_whatsapp']), sem: await cargo('Só lê peças', { pecas: ['ver'] }) };
  for (const [quem, s, papel] of [['rui', RUI, 'advogado'], ['lia', LIA, 'advogado'], ['tom', TOM, 'assistente'], ['est', EST, 'estagiario'], ['sec', SEC, 'secretaria'], ['sem', SEM, 'advogado']]) {
    const m = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@e92.test`, papel });
    ids[quem] = m.usuario.id;
    if (cargos[quem]) await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: m.usuario.id, cargo_id: cargos[quem] });
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@e92.test`, senha: m.senha_provisoria });
  }
  const { fluxo } = await ok(ANA, 'POST', '/api/fluxos', { nome: 'Comercial' });
  await ok(ANA, 'POST', `/api/fluxos/${fluxo.id}/fases`, { nome: 'Novo' });
  ctx.quadro = fluxo.id;
  await ok(ANA, 'PATCH', '/api/whatsapp', { ia_ligada: false });
  ids.org = (await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Organização', provedor: 'simulador' })).numero.id;
  ids.pessoal = (await ok(RUI, 'POST', '/api/whatsapp/numeros', { nome: 'Celular do Rui', provedor: 'simulador', funcao: 'pessoal', telefone: '5592900000003' })).numero.id;
  await ok(ANA, 'PUT', '/api/agentes/limite', { teto_dia_usd: 1000 });
});

test('sem agente, com ele desligado ou sem a chave: a tela diz o que fazer e nada sai', async () => {
  const c = await caso();
  const p = await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c, { agente_id: undefined }));
  assert.deepEqual([p.agente, p.agentes, p.desligados], [null, [], []]);
  ids.agente = (await ok(ANA, 'POST', '/api/agentes', { tipo: 'peticionamento', nome: 'Iniciais trabalhistas', config: { provedor: 'claude', modulo: 'inaugurais', modelo_ia: 'claude-opus-5-6', esforco: 'medium',
    modelo_estilo_texto: 'Frases curtas.', instrucoes: 'Seja objetivo.', usar_jurisprudencia: true } })).agente.id;
  assert.deepEqual((await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c))).desligados, ['Iniciais trabalhistas']);
  await nega(ANA, 409, rota(c), corpoDe(c), /desligado/);
  await ok(ANA, 'PUT', '/api/agentes/provedores/claude', { token: 'sk-ant-TESTE-etapa9-0001' });
  await ok(ANA, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: true });
  await ok(ANA, 'PATCH', `/api/agentes/${ids.agente}`, { ativo: true });
  const pronta = await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c));
  assert.equal(pronta.agente.id, ids.agente); assert.equal(pronta.aviso, null); assert.ok(pronta.custo_estimado > 0);
  assert.deepEqual([paraIa.length, paraJus.length, (await pecasDe(c)).length], [0, 0, 0]);
});

test('do relato aprovado ao rascunho: só os fatos marcados, peça ligada a tudo, custo no limite e registro sem conteúdo', async () => {
  const c = await caso();
  const antes = paraIa.length;
  const gasto = async () => Number((await um('SELECT coalesce(sum(custo_usd), 0) AS s FROM ia_gastos')).s);
  const g0 = await gasto();
  await ok(ANA, 'PATCH', `/api/agentes/${ids.agente}`, { config: { provedor: 'claude', modulo: 'inaugurais', modelo_ia: 'claude-opus-5-6', esforco: 'medium', modelo_estilo_texto: 'Frases curtas.', instrucoes: 'Seja objetivo.', usar_jurisprudencia: false } });
  const t = await gerar(LIA, c);
  assert.deepEqual([t.situacao, t.relato_versao, t.pedida_por, t.custo_usd], ['pronta', 1, 'Pessoa lia', CUSTO], JSON.stringify(t));
  assert.ok(Math.abs(await gasto() - g0 - CUSTO) < 1e-9);
  const [p, ...resto] = await pecasDe(c);
  assert.equal(resto.length, 0);
  assert.deepEqual([p.id, p.situacao, p.tipo, p.card_id, p.cliente_id, p.processo_id, p.relato_id, p.relato_versao, p.aprovada_por, p.criado_por],
    [t.peca.id, 'rascunho', 'inicial', c.card, c.cliente, c.processo, c.relato, 1, null, ids.lia]);
  // o que foi: os dois marcados; o que não foi: o desmarcado, o que falta, a prescrição e os apontamentos
  assert.equal(paraIa.length, antes + 1);
  const saiu = tudoQueSaiu(antes);
  assert.match(saiu, /- 06\/03\/2017: /); assert.match(saiu, /- 11\/2024: Foi dispensada/);
  assert.doesNotMatch(saiu, /Joana|testemunhas|FALTAQUENAOVAI|PRESCRICAOQUENAOVAI|SEGREDODAEQUIPE|APONTAMENTOS INTERNOS DA EQUIPE:/);
  // no cartão, no sino e na trilha
  const j = await ok(LIA, 'GET', `/api/cards/${c.card}/juridico`);
  assert.deepEqual(j.pecas.map((x) => [x.id, x.relato_versao, x.aprovada]), [[p.id, 1, false]]);
  const sino = (await ok(LIA, 'GET', '/api/notificacoes')).itens.find((i) => i.id === `relato-peticao:${t.id}`);
  assert.deepEqual([sino.titulo, sino.card_id, sino.aba], ['O rascunho da peça está pronto', c.card, 'juridico']);
  assert.ok(!(await ok(ANA, 'GET', '/api/notificacoes')).itens.some((i) => i.id === `relato-peticao:${t.id}`));
  const trilha = await sql("SELECT acao, entidade, entidade_id, depois FROM auditoria WHERE depois->>'relato_id' = $1 ORDER BY id", [String(c.relato)]);
  assert.deepEqual(trilha.map((x) => x.acao), ['relato.usar_na_peticao', 'peca.gerar']);
  assert.deepEqual([trilha[0].depois.fatos, trilha[0].depois.apontamentos, trilha[0].depois.versao], [2, false, 1]);
  const registros = JSON.stringify([trilha, await sql('SELECT * FROM relato_peticoes WHERE card_id = $1', [c.card]), await sql('SELECT * FROM agentes_execucoes WHERE card_id = $1', [c.card]), await sql('SELECT * FROM card_eventos WHERE card_id = $1', [c.card])]);
  assert.doesNotMatch(registros, /Rosana|Supermercado|dispensada|529\.982|92988887766|SEGREDO/);
});

test('sigilo: CPF, telefone e nome viram marcadores, com os apontamentos marcados também, e voltam só na peça', async () => {
  const c = await caso();
  const antes = paraIa.length;
  await gerar(ANA, c, { apontamentos: true });
  const saiu = tudoQueSaiu(antes);
  assert.match(saiu, /SEGREDODAEQUIPE/); assert.match(saiu, /APONTAMENTOS INTERNOS DA EQUIPE:/);
  assert.doesNotMatch(saiu, /529\.982|92988887766|Rosana/);
  assert.match(paraIa.at(-1).system, /\[NOME_1\]: é o próprio contato/);
  assert.match(textoDaPeca((await pecasDe(c))[0]), /A reclamante Rosana Modelo foi dispensada/);
  assert.equal((await um("SELECT depois->'apontamentos' AS a FROM auditoria WHERE acao = 'relato.usar_na_peticao' ORDER BY id DESC LIMIT 1")).a, true);
});

test('conversa apagada de vez: o relato aprovado ainda serve, e o nome do contato continua escondido', async () => {
  const c = await caso({ comCliente: false });
  await sql("UPDATE cards SET titulo = 'Rosana Modelo' WHERE id = $1", [c.card]);
  await sql('DELETE FROM wa_conversas WHERE id = $1', [c.conv]);
  const antes = paraIa.length;
  assert.equal((await gerar(ANA, c)).situacao, 'pronta');
  assert.doesNotMatch(tudoQueSaiu(antes), /Rosana Modelo/);
});

test('só o relato aprovado de agora: rascunho, versão velha, fato apagado e texto vindo da tela não entram', async () => {
  const c = await caso();
  const antes = [paraIa.length, (await sql('SELECT 1 FROM relato_peticoes')).length];
  const rascunho = await versao(c, { situacao: 'rascunho' });
  await nega(ANA, 409, rota(c), corpoDe(c, { relato_id: rascunho }), /mudou/);
  const velho = c.relato;
  c.relato = await versao(c, { fatos: FATOS.slice(1) });
  await nega(ANA, 409, rota(c), corpoDe(c, { relato_id: velho }), /mudou/);
  await nega(ANA, 409, rota(c), corpoDe(c, { fatos: ['aaa', 'bbb'] }), /mudou/); // "aaa" foi apagado nesta versão
  await nega(ANA, 409, rota(c, '/previa'), corpoDe(c, { fatos: ['aaa'] }), /mudou/);
  await nega(ANA, 400, rota(c), corpoDe(c, { fatos: [] }), /pelo menos um fato/);
  await nega(ANA, 400, rota(c), corpoDe(c, { fatos: [{ id: 'bbb', texto: 'outro' }] }), /inválida/);
  const outro = await caso();
  await nega(ANA, 409, rota(c), corpoDe(c, { relato_id: outro.relato }), /mudou/); // relato de outro cartão
  assert.deepEqual([paraIa.length, (await sql('SELECT 1 FROM relato_peticoes')).length], antes);
  await gerar(ANA, c, { fatos: ['bbb'], texto: 'FATOINVENTADO', fatos_texto: ['FATOINVENTADO'] });
  assert.doesNotMatch(JSON.stringify(paraIa.at(-1)), /FATOINVENTADO|admitida/);
  const sem = await caso();
  await sql('DELETE FROM relatos WHERE card_id = $1', [sem.card]);
  await nega(ANA, 409, rota(sem), corpoDe(sem), /Só um relato aprovado/);
});

test('Jusratio: só a tese sai, sem nome nem documento; ela não fica guardada, e o que não veio da pesquisa é marcado', async () => {
  await ok(ANA, 'PUT', '/api/jusratio', { token: 'chave-inventada-do-jusratio', ativo: true });
  await configurar({ provedor: 'claude' });
  const c = await caso();
  const comTese = await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c, { com_tese: true }));
  const semTese = await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c));
  assert.deepEqual(comTese.jusratio, { agente_usa: true, pesquisa: true });
  assert.ok(semTese.custo_estimado > comTese.custo_estimado, 'sem tese, a IA faz uma chamada a mais');
  let antes = paraIa.length;
  const t = await gerar(ANA, c, { tese: 'Horas extras de Rosana Modelo, CPF 529.982.247-25, sem ponto', apontamentos: true });
  assert.equal(paraIa.length, antes + 1);
  assert.equal(paraJus.length, 2);
  assert.match(paraJus[0].pergunta, /^Horas extras de , .*sem ponto$/);
  assert.doesNotMatch(JSON.stringify(paraJus), /Rosana|529|NOME|CPF_|SEGREDO/);
  const texto = textoDaPeca((await pecasDe(c))[0]);
  assert.match(texto, /TST, RR 1000-11\.2020/); assert.match(texto, /Súmula 999.*NÃO VERIFICADO/);
  assert.match(t.avisos.join(' '), /não verificado/);
  assert.equal((await sql("SELECT 1 FROM relato_peticoes WHERE relato_peticoes::text LIKE '%Horas extras%'")).length, 0);
  // sem tese: a IA formula uma só com os fatos (os apontamentos ficam de fora desta) e a segunda chamada também conta
  antes = paraIa.length; paraJus.length = 0;
  const t2 = await gerar(ANA, c, { apontamentos: true });
  assert.equal(paraIa.length, antes + 2);
  assert.ok(ehTese(paraIa[antes])); assert.doesNotMatch(JSON.stringify(paraIa[antes]), /SEGREDODAEQUIPE/);
  assert.equal(paraJus[0].pergunta, TESE_IA);
  assert.ok(Math.abs(t2.custo_usd - 2 * CUSTO) < 1e-9);
  await nega(ANA, 400, rota(c), corpoDe(c, { tese: 'x'.repeat(601) }), /600/);
  await configurar({ provedor: 'claude', usar_jurisprudencia: false });
});

test('quem pode: dono, advogado e assistente; estagiário, secretaria, cargo que não cria peça e outro escritório, não', async () => {
  const c = await caso({ comCliente: false }); // sem processo: o estagiário nem enxerga o cartão de um processo que não é dele
  for (const s of [EST, SEC, SEM]) { await nega(s, 403, rota(c), corpoDe(c)); await nega(s, 403, rota(c, '/previa'), corpoDe(c)); }
  await nega(BIA, 404, rota(c), corpoDe(c));
  for (const [s, pode] of [[ANA, true], [LIA, true], [TOM, true], [EST, false], [SEM, false]]) assert.equal((await ver(s, c)).pode_usar_na_peticao, pode);
  const t = await gerar(TOM, c);
  assert.equal(t.situacao, 'pronta');
  assert.equal((await ver(EST, c)).peticao.peca.id, t.peca.id); // vê a peça, que já podia ver
  if ((await SEC('GET', `/api/cards/${c.card}/relato`)).status === 200) assert.equal((await ver(SEC, c)).peticao, null);
  for (const s of [EST, SEC, SEM]) await nega(s, 403, rota(c, '/cancelar'), {});
  // aprovar continua só com advogado
  await nega(TOM, 403, `/api/pecas/${t.peca.id}/aprovar`, { versao: 1 });
  await nega(EST, 403, `/api/pecas/${t.peca.id}/aprovar`, { versao: 1 });
  await ok(ANA, 'POST', `/api/cards/${c.card}/arquivar`, {});
  await nega(ANA, 409, rota(c), corpoDe(c), /arquivado/);
});

test('número pessoal: aprovado o relato, outra pessoa do cartão pode usá-lo sem ver a conversa, e o nome segue escondido', async () => {
  const c = await caso({ numero: ids.pessoal, comCliente: false });
  const antes = paraIa.length;
  assert.equal((await ver(LIA, c)).tem_conversa, false);
  assert.equal((await gerar(LIA, c)).situacao, 'pronta');
  assert.doesNotMatch(tudoQueSaiu(antes), /Rosana/);
});

test('número pessoal: o nome do contato só volta na peça para quem já o enxerga; senão, vira campo que trava a aprovação', async () => {
  const semNome = [{ id: 'aaa', data: '2024-11', texto: 'O contato foi dispensado sem justa causa.' }, { id: 'bbb', data: null, texto: 'O contato trabalhava no Supermercado Modelo.' }];
  const novo = (extra) => caso({ numero: ids.pessoal, comCliente: false, fatos: semNome, apontamentos: 'Conferir o sindicato.', ...extra });
  const RESPOSTA = '# DOS FATOS\n\nA reclamante [NOME_1] foi dispensada. NOME_1 pede a multa.\n\n- Testemunha de [NOME_1]';
  const peca = async (s, c, extra) => {
    const antes = paraIa.length;
    const t = await comResposta((corpo) => ({ texto: ehTese(corpo) ? 'Multa devida a [NOME_1] na dispensa.' : RESPOSTA }), () => gerar(s, c, extra));
    assert.equal(t.situacao, 'pronta', t.motivo);
    assert.doesNotMatch(tudoQueSaiu(antes), /Rosana|nome_do_cliente/, 'o nome continua escondido da IA e do Jusratio');
    return { t, p: (await pecasDe(c)).at(-1) };
  };
  const tudo = (p) => JSON.stringify([p.titulo, p.conteudo]);

  // sem acesso à conversa e sem o nome à vista: campo, para quem pediu e para quem mais abrir a peça
  const c = await novo();
  const { t, p } = await peca(LIA, c);
  assert.doesNotMatch(tudo(p), /Rosana|NOME_1/);
  assert.equal(tudo(p).split('{{nome_do_cliente}}').length, 4, 'os três lugares viraram campo');
  assert.ok(t.avisos.some((a) => /nome do cliente ficou como campo/.test(a)));
  for (const s of [LIA, EST]) assert.doesNotMatch((await s('GET', `/api/pecas/${p.id}`)).bruto, /Rosana/);
  assert.doesNotMatch(JSON.stringify(await sql('SELECT * FROM relato_peticoes WHERE card_id = $1', [c.card])), /Rosana/);
  await sql("UPDATE usuarios SET oab = 'AM 4321' WHERE id = $1", [ids.lia]);
  await nega(LIA, 409, `/api/pecas/${p.id}/aprovar`, { versao: p.versao }, /campos por preencher/);

  // só um pedaço do nome à vista não entrega o resto
  const parte = await novo({ fatos: [{ ...semNome[0], texto: 'A Rosana foi dispensada.' }, semNome[1]] });
  assert.doesNotMatch(tudo((await peca(LIA, parte)).p), /Rosana Modelo/);

  // quem pode abrir a conversa recebe o nome
  const doRui = await peca(RUI, await novo());
  assert.match(textoDaPeca(doRui.p), /A reclamante Rosana Modelo foi dispensada/);
  assert.ok(!doRui.t.avisos.some((a) => /campo a completar/.test(a)));

  // sem acesso à conversa, mas com o nome no título, nos fatos, nos apontamentos enviados ou no cadastro do cliente
  const comTitulo = await novo();
  await sql("UPDATE cards SET titulo = 'Rosana Modelo' WHERE id = $1", [comTitulo.card]);
  for (const [onde, k, extra] of [['título', comTitulo], ['fatos', await novo({ fatos: [{ ...semNome[0], texto: 'ROSANA  modelo foi dispensada.' }, semNome[1]] })],
    ['apontamentos', await novo({ apontamentos: 'Rosana Modelo parece segura.' }), { apontamentos: true }], ['cliente', await novo({ comCliente: true })]]) {
    assert.match(textoDaPeca((await peca(LIA, k, extra)).p), /A reclamante Rosana Modelo foi dispensada/, onde);
  }
  // a tese que a IA escreve com o marcador vai ao Jusratio sem o nome e sem o campo
  await configurar({ provedor: 'claude' });
  const pesquisas = paraJus.length;
  await peca(LIA, await novo());
  await configurar({ provedor: 'claude', usar_jurisprudencia: false });
  assert.ok(paraJus.length > pesquisas); assert.match(JSON.stringify(paraJus.slice(pesquisas)), /Multa devida a na dispensa/);

  // apontamentos não enviados não contam
  assert.doesNotMatch(tudo((await peca(LIA, await novo({ apontamentos: 'Rosana Modelo parece segura.' }))).p), /Rosana/);
});

test('tamanho: passou do limite, avisa e não corta; perto do limite, vai inteiro', async () => {
  const longo = (id, n) => ({ id, data: null, texto: `INICIO${id} ${'fato longo '.repeat(n)}FIM${id}` });
  const c = await caso({ fatos: [longo('aaa', 7000), longo('bbb', 4500)] });
  assert.match((await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c))).aviso, /limite é 120\.000/);
  await nega(ANA, 400, rota(c), corpoDe(c), /nada é cortado sozinho/);
  const antes = paraIa.length;
  await gerar(ANA, c, { fatos: ['aaa'] }); // 77 mil letras: o limite antigo do agente, 30 mil, cortaria
  assert.match(JSON.stringify(paraIa.slice(antes)), /FIMaaa/);
});

test('limite do dia: barra o que não cabe e conta o que está em andamento', async () => {
  const c = await caso(); const d = await caso();
  const { custo_estimado: e, limite } = await ok(ANA, 'POST', rota(c, '/previa'), corpoDe(c));
  await ok(ANA, 'PUT', '/api/agentes/limite', { teto_dia_usd: Number((limite.gasto_usd + e * 1.5).toFixed(2)) });
  let soltar; const espera = new Promise((r) => { soltar = r; });
  await comResposta(async () => { await espera; }, async () => {
    await ok(ANA, 'POST', rota(c), corpoDe(c));
    assert.equal((await ok(ANA, 'POST', rota(d, '/previa'), corpoDe(d))).cabe, false);
    await nega(ANA, 409, rota(d), corpoDe(d), /não comporta esta petição/);
    soltar(); await fila.aguardarFila();
  });
  assert.equal((await ver(ANA, c)).peticao.situacao, 'pronta');
  await ok(ANA, 'PUT', '/api/agentes/limite', { teto_dia_usd: 1000 });
});

test('dois cliques não geram duas peças; cancelar corta a chamada e não grava nada', async () => {
  const c = await caso();
  const antes = paraIa.length;
  await comResposta(() => new Promise((r) => { setTimeout(() => r({ texto: PECA }), 2000); }), async () => {
    const [a, b] = await Promise.all([ANA('POST', rota(c), corpoDe(c)), LIA('POST', rota(c), corpoDe(c))]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    while (paraIa.length === antes) await new Promise((r) => { setTimeout(r, 10); });
    const t = (await ok(LIA, 'POST', rota(c, '/cancelar'), {})).peticao;
    assert.equal(t.situacao, 'cancelada');
    const inicio = Date.now();
    await fila.aguardarFila();
    assert.ok(Date.now() - inicio < 1200, 'a chamada em curso foi cortada, sem esperar a IA terminar');
  });
  const t = (await ver(ANA, c)).peticao;
  assert.deepEqual([t.situacao, t.cobrada, (await pecasDe(c)).length, paraIa.length], ['cancelada', true, 0, antes + 1]);
  await nega(ANA, 409, rota(c, '/cancelar'), {}, /já terminou/);
});

test('falhas: recusa, fora do ar e resposta vazia não viram peça; cortada vira, com campo a completar que trava a aprovação', async () => {
  const c = await caso();
  for (const [f, motivo] of [[() => ({ texto: '', motivo: 'refusal' }), /recusou escrever/], [(_c, _r, json) => json({ error: { message: 'x' } }, 500), /^Claude.* está fora do ar/], [() => ({ texto: ' ' }), /não devolveu texto/]]) {
    const antes = paraIa.length;
    const t = await comResposta(f, () => gerar(ANA, c));
    assert.equal(t.situacao, 'falhou'); assert.match(t.motivo, motivo);
    assert.equal(paraIa.length, antes + 1, 'nada se repete sozinho');
  }
  assert.equal((await pecasDe(c)).length, 0);
  const t = await comResposta(() => ({ texto: '# DOS FATOS\n\nA reclamante foi', motivo: 'max_tokens' }), () => gerar(ANA, c));
  assert.equal(t.situacao, 'pronta'); assert.match(t.avisos[0], /parou no meio/);
  const [p] = await pecasDe(c);
  await sql("UPDATE usuarios SET oab = 'AM 1234' WHERE id = $1", [ids.ana]);
  await nega(ANA, 409, `/api/pecas/${p.id}/aprovar`, { versao: p.versao }, /campos por preencher/);
});

test('acesso, aceite, agente, cartão ou relato retirados durante a redação: a peça não é gravada', async () => {
  const durante = async (mudar, desfazer, motivo) => {
    const c = await caso();
    await comResposta(async () => { await mudar(c); }, async () => { await ok(LIA, 'POST', rota(c), corpoDe(c)); await fila.aguardarFila(); });
    const r = await um('SELECT situacao, motivo FROM relato_peticoes WHERE card_id = $1', [c.card]);
    assert.equal((await pecasDe(c)).length, 0);
    if (motivo) { assert.equal(r.situacao, 'falhou'); assert.match(r.motivo, motivo); } else assert.equal(r, undefined);
    await desfazer?.(c);
  };
  await durante(() => sql('UPDATE usuarios SET ativo = false WHERE id = $1', [ids.lia]), () => sql('UPDATE usuarios SET ativo = true WHERE id = $1', [ids.lia]), /não tem mais permissão/);
  await durante(() => ok(ANA, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: false }), () => ok(ANA, 'PUT', '/api/agentes/provedores/claude', { aceite_nuvem: true }), /ainda não autorizou/);
  await durante(() => ok(ANA, 'PATCH', `/api/agentes/${ids.agente}`, { ativo: false }), () => ok(ANA, 'PATCH', `/api/agentes/${ids.agente}`, { ativo: true }), /desligado/);
  await durante(() => configurar({ provedor: 'claude', usar_jurisprudencia: false, instrucoes: 'Outras.' }), () => configurar({ provedor: 'claude', usar_jurisprudencia: false }), /alterado depois do pedido/);
  await durante((c) => ok(ANA, 'POST', `/api/cards/${c.card}/arquivar`, {}), null, /arquivado/);
  await durante((c) => ok(ANA, 'POST', `/api/clientes/${c.cliente}/anonimizar`, { confirmar: true }), null, null); // exclusão de dados (LGPD): o pedido some com o relato
});

test('versão nova aprovada durante a redação: a peça sai e diz de qual versão nasceu', async () => {
  const c = await caso();
  await comResposta(async () => { await versao(c); }, () => gerar(ANA, c));
  assert.equal((await pecasDe(c))[0].relato_versao, 1);
});

test('o Rito reiniciou no meio: fica "interrompida" e não recomeça sozinha', async () => {
  const c = await caso();
  const antes = paraIa.length;
  await sql(`INSERT INTO relato_peticoes (card_id, relato_id, relato_versao, agente_id, agente_versao, usuario_id, situacao, provedor, modelo) VALUES ($1, $2, 1, $3, 1, $4, 'rodando', 'claude', 'claude-opus-5-6')`, [c.card, c.relato, ids.agente, ids.ana]);
  await analise.encerrarAnalisesInterrompidas(); await fila.aguardarFila();
  const t = (await ver(ANA, c)).peticao;
  assert.equal(t.situacao, 'interrompida'); assert.match(t.motivo, /reiniciado no meio do rascunho/);
  assert.equal(paraIa.length, antes);
  assert.ok((await ok(ANA, 'GET', '/api/notificacoes')).itens.some((i) => i.id === `relato-peticao:${t.id}` && i.aba === 'relato'));
});

test('nenhuma mensagem saiu pelo WhatsApp', () => { assert.deepEqual(globalThis.enviosDoWhatsapp, []); });

test('a migração 844 volta atrás e sobe de novo; peças, relatos e gastos ficam', async () => {
  await pglite.exec('RESET ROLE'); // último teste: daqui em diante só o dono das tabelas
  const conta = async () => (await pglite.query('SELECT (SELECT count(*) FROM pecas) AS p, (SELECT count(*) FROM relatos) AS r, (SELECT count(*) FROM ia_gastos) AS g')).rows[0];
  const tem = async () => (await pglite.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE (table_name = 'relato_peticoes' AND column_name = 'id') OR (table_name = 'pecas' AND column_name LIKE 'relato_%') OR (table_name = 'ia_gastos' AND column_name = 'peticao_id')")).rows[0].n;
  const antes = await conta();
  await pglite.exec(fs.readFileSync(path.join(AQUI, '..', 'scripts', 'voltar-845.sql'), 'utf8')); // a mais nova primeiro
  const voltar = fs.readFileSync(path.join(AQUI, '..', 'scripts', 'voltar-844.sql'), 'utf8');
  assert.equal(await tem(), 4);
  await pglite.exec(voltar);
  assert.deepEqual([await tem(), await conta()], [0, antes]);
  await assert.rejects(pglite.exec(voltar), /não está aplicada/);
  await pglite.exec('ROLLBACK');
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  assert.equal(await tem(), 4);
});
