// Testes das automações dos quadros (E05 do plano): cada gatilho e ação, condições, variáveis, trava contra repetição,
// webhook assinado e bloqueio de endereço interno, webhook de entrada, WhatsApp, permissões e isolamento (RLS).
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
let pglite, socket, servidor, base, db, motor, fecharBanco, pastaDocs, alvo, urlAlvo;
const recebidos = []; // o que o "outro sistema" recebeu
let respostaDoAlvo = { protocolo: 'ABC-123' };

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

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-automacoes-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs,
    WEBHOOK_PERMITIR_HTTP: '1',
    WEBHOOK_PERMITIR_LOCAL: '1',
    AUTOMACAO_WA_INTERVALO_S: '0',
    LIMITE_ESCRITA_MIN: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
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
  alvo = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      recebidos.push({ cabecalhos: req.headers, corpo });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(respostaDoAlvo));
    });
  });
  await new Promise((ok) => alvo.listen(0, '127.0.0.1', ok));
  urlAlvo = `http://127.0.0.1:${alvo.address().port}/gancho`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await new Promise((ok) => alvo?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pastaDocs) fs.rmSync(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); // responsável do escritório A
const B = sessao(); // responsável do escritório B
const ADV = sessao();
const EST = sessao();
const SEC = sessao();
const ctx = {};

async function ok(sessaoDe, metodo, caminho, corpo, status) {
  const r = await sessaoDe(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const sql = (texto, vals) => db.comConta(ctx.conta, () => db.linhas(texto, vals));
const rodar = () => motor.processar(ctx.conta);
const verCard = async (id) => ok(A, 'GET', `/api/cards/${id}`);
const execucoes = async (automacao) => (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${automacao}`)).execucoes;
const novoCard = async (corpo, fluxo = ctx.fluxo) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, corpo)).card;
const desligar = (id) => ok(A, 'PATCH', `/api/automacoes/${id}`, { ativa: false });
const automacao = async (corpo, sessaoDe = A) => ok(sessaoDe, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Teste', ativa: true, ...corpo });

test('preparação: dois escritórios, equipe, quadro com fases e campos', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    ctx[papel] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.dona = (await ok(A, 'GET', '/api/eu')).usuario.id;
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Comercial' })).fluxo.id;
  ctx.outro = (await ok(A, 'POST', '/api/fluxos', { nome: 'Ativação' })).fluxo.id;
  const fase = async (fluxo, corpo) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, corpo)).fase.id;
  ctx.novo = await fase(ctx.fluxo, { nome: 'Novo lead' });
  ctx.contato = await fase(ctx.fluxo, { nome: 'Em contato' });
  ctx.fechado = await fase(ctx.fluxo, { nome: 'Fechado', conclusao: true });
  ctx.entrada = await fase(ctx.outro, { nome: 'Entrada' });
  const campo = async (corpo) => (await ok(A, 'POST', '/api/fluxo-campos', corpo)).campo;
  await campo({ rotulo: 'Telefone', tipo: 'telefone' });
  await campo({ rotulo: 'Origem', tipo: 'texto_curto' });
  await campo({ rotulo: 'Resumo', tipo: 'texto_longo' });
  await campo({ rotulo: 'Retorno', tipo: 'data' });
  await campo({ rotulo: 'Honorários', tipo: 'moeda' });
  await campo({ rotulo: 'Protocolo', tipo: 'texto_curto' });
});

test('quem configura: advogado e responsável; webhook só o responsável; outro escritório não vê', async () => {
  const corpo = { fluxo_id: ctx.fluxo, nome: 'Comentar', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'comentar', texto: 'Oi' }] };
  for (const s of [EST, SEC]) assert.equal((await s('POST', '/api/automacoes', corpo)).status, 403);
  assert.equal((await ADV('POST', '/api/automacoes', { ...corpo, acoes: [{ tipo: 'webhook', url: urlAlvo }] })).status, 403, 'webhook de saída');
  assert.equal((await ADV('POST', '/api/automacoes', { ...corpo, gatilho: { tipo: 'webhook', mapa: [{ de: 'nome', para: 'titulo' }] } })).status, 403, 'webhook de entrada');
  const { automacao: a } = await ok(ADV, 'POST', '/api/automacoes', corpo);
  assert.equal(a.ativa, false, 'nasce desligada');
  assert.equal((await B('GET', `/api/automacoes/${a.id}`)).status, 404);
  assert.deepEqual((await B('GET', '/api/automacoes')).corpo.automacoes, []);
  assert.equal((await B('POST', '/api/automacoes', corpo)).status, 404, 'quadro de outro escritório');
  const semAcao = await A('POST', '/api/automacoes', { ...corpo, acoes: [] });
  assert.equal(semAcao.status, 400);
  assert.equal((await A('POST', '/api/automacoes', { ...corpo, acoes: [{ tipo: 'agente_ia' }] })).status, 400, 'em breve');
  assert.equal((await A('POST', '/api/automacoes', { ...corpo, acoes: [{ tipo: 'comentar', texto: '{{senha}}' }] })).status, 400, 'variável desconhecida');
  await ok(A, 'DELETE', `/api/automacoes/${a.id}`);
});

test('entrar em uma fase: condições, variáveis, tarefa, responsável, campo e histórico', async () => {
  const { automacao: a } = await automacao({
    nome: 'Primeiro contato',
    gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato },
    condicoes: { itens: [{ campo: 'origem', operador: 'igual', valor: 'Anúncio' }] },
    acoes: [
      { tipo: 'atribuir', usuarios: [ctx.advogado, ctx.estagiario] },
      { tipo: 'atualizar_campo', campo: 'retorno', valor: '{{hoje+3}}' },
      { tipo: 'atualizar_campo', campo: 'resumo', valor: '{{card.titulo}} veio de {{campo.origem}}' },
      { tipo: 'criar_tarefa', titulo: 'Ligar para {{card.titulo}}', prazo_dias_uteis: 1 },
      { tipo: 'comentar', texto: 'Retornar até {{campo.retorno}}.' },
    ],
  });
  const sem = await novoCard({ titulo: 'Sem origem' });
  await ok(A, 'POST', `/api/cards/${sem.id}/mover`, { fase_id: ctx.contato }, 200);
  await rodar();
  let e = (await execucoes(a.id))[0];
  assert.equal(e.situacao, 'ignorada', 'condição não atendida');

  const c1 = await novoCard({ titulo: 'Maria', valores: { origem: 'Anúncio' } });
  const c2 = await novoCard({ titulo: 'João', valores: { origem: 'Anúncio' } });
  for (const c of [c1, c2]) { await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.contato }, 200); await rodar(); }
  e = (await execucoes(a.id)).find((x) => x.card_id === c1.id);
  assert.equal(e.situacao, 'ok', JSON.stringify(e.passos));
  const v1 = await verCard(c1.id);
  const v2 = await verCard(c2.id);
  assert.deepEqual([v1.card.responsavel_id, v2.card.responsavel_id].sort(), [ctx.advogado, ctx.estagiario].sort(), 'rodízio divide');
  const daqui3 = new Date(Date.now() + 3 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  assert.equal(v1.card.valores.retorno, daqui3);
  assert.equal(v1.card.valores.resumo, 'Maria veio de Anúncio');
  assert.equal(v1.tarefas[0].titulo, 'Ligar para Maria');
  assert.ok(v1.tarefas[0].vencimento);
  assert.match(v1.comentarios[0].texto, /^Retornar até \d{2}\/\d{2}\/\d{4}\.$/);
  assert.ok(v1.eventos.some((x) => x.automacao_nome === 'Primeiro contato' && x.usuario_id === null));
  await desligar(a.id);
});

test('campo alterado (qualquer e todos), sair da fase, enviar para outro quadro', async () => {
  const qualquer = (await automacao({ gatilho: { tipo: 'campo_atualizado', campos: ['origem', 'resumo'] }, acoes: [{ tipo: 'comentar', texto: 'qualquer' }] })).automacao;
  const todos = (await automacao({ gatilho: { tipo: 'campo_atualizado', campos: ['origem', 'resumo'], modo: 'todos' }, acoes: [{ tipo: 'comentar', texto: 'todos' }] })).automacao;
  const sair = (await automacao({ gatilho: { tipo: 'saiu_fase', fase_id: ctx.contato }, acoes: [{ tipo: 'enviar', fluxo_id: ctx.outro }] })).automacao;
  const c = await novoCard({ titulo: 'Campos' });
  await ok(A, 'PATCH', `/api/cards/${c.id}`, { valores: { origem: 'Site' } });
  await rodar();
  assert.deepEqual((await verCard(c.id)).comentarios.map((x) => x.texto), ['qualquer']);
  await ok(A, 'PATCH', `/api/cards/${c.id}`, { valores: { origem: 'Indicação', resumo: 'x' } });
  await rodar();
  assert.deepEqual((await verCard(c.id)).comentarios.map((x) => x.texto).sort(), ['qualquer', 'qualquer', 'todos']);
  await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.contato }, 200);
  await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.fechado }, 200);
  await rodar();
  const v = await verCard(c.id);
  assert.equal(v.card.fluxo_id, ctx.outro);
  assert.equal(v.card.fase_id, ctx.entrada);
  for (const a of [qualquer, todos, sair]) await desligar(a.id);
});

test('criar cartão, criar compromisso, esperar e rodar de novo', async () => {
  const { automacao: a } = await automacao({
    gatilho: { tipo: 'card_criado', fase_id: ctx.novo, origem: 'manual' },
    acoes: [
      { tipo: 'esperar', quantidade: 2, unidade: 'dias' },
      { tipo: 'criar_card', fluxo_id: ctx.outro, titulo: 'Ativar {{card.titulo}}', so_sem_cartao: false, valores: [{ campo: 'origem', valor: '{{campo.origem}}' }] },
      { tipo: 'criar_compromisso', titulo: 'Reunião com {{card.titulo}}', em_dias_uteis: 0, hora: '15:00' },
    ],
  });
  const c = await novoCard({ titulo: 'Espera', valores: { origem: 'Feira' } });
  await rodar();
  let e = (await execucoes(a.id))[0];
  assert.equal(e.situacao, 'aguardando');
  assert.ok(new Date(e.rodar_em) - Date.now() > 47 * 3600000);
  await sql('UPDATE automacao_execucoes SET rodar_em = now() WHERE id = $1', [e.id]);
  await rodar();
  e = (await execucoes(a.id))[0];
  assert.equal(e.situacao, 'ok', JSON.stringify(e.passos));
  const [novo] = await sql("SELECT id, fluxo_id, valores, criado_por FROM cards WHERE titulo = 'Ativar Espera'");
  assert.equal(novo.fluxo_id, ctx.outro);
  assert.equal(novo.valores.origem, 'Feira');
  assert.equal(novo.criado_por, null);
  const [comp] = await sql("SELECT titulo, cliente_id FROM compromissos WHERE titulo = 'Reunião com Espera'");
  assert.equal(comp.cliente_id, null, 'não liga ao cliente (não dispara lembrete)');

  // erro: a fase some; corrigida a automação, "rodar de novo" continua de onde parou
  const provisoria = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Provisória' })).fase.id;
  await ok(A, 'PATCH', `/api/automacoes/${a.id}`, { gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato }, acoes: [{ tipo: 'comentar', texto: 'um' }, { tipo: 'mover', fase_id: provisoria }] });
  await ok(A, 'DELETE', `/api/fluxos/${ctx.fluxo}/fases/${provisoria}`);
  await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.contato }, 200);
  await rodar();
  e = (await execucoes(a.id))[0];
  assert.equal(e.situacao, 'erro');
  assert.match(e.erro, /fase/i);
  await ok(A, 'PATCH', `/api/automacoes/${a.id}`, { acoes: [{ tipo: 'comentar', texto: 'um' }, { tipo: 'mover', fase_id: ctx.fechado }] });
  await ok(A, 'POST', `/api/automacoes/execucoes/${e.id}/rodar`, {}, 200);
  await rodar();
  e = (await execucoes(a.id))[0];
  assert.equal(e.situacao, 'ok', JSON.stringify(e.passos));
  const v = await verCard(c.id);
  assert.equal(v.card.fase_id, ctx.fechado);
  assert.equal(v.comentarios.filter((x) => x.texto === 'um').length, 1, 'não repetiu o que já tinha dado certo');
  assert.ok(v.comentarios.find((x) => x.texto === 'um').automacao_nome, 'o comentário diz que veio de automação');

  // se a automação ganhou ou perdeu ações, não dá para "continuar de onde parou"
  await sql("UPDATE automacao_execucoes SET situacao = 'erro' WHERE id = $1", [e.id]);
  await ok(A, 'PATCH', `/api/automacoes/${a.id}`, { acoes: [{ tipo: 'comentar', texto: 'um' }] });
  await ok(A, 'POST', `/api/automacoes/execucoes/${e.id}/rodar`, {}, 409);
  await desligar(a.id);
});

test('trava contra repetição sem fim', async () => {
  const ida = (await automacao({ nome: 'Ida', gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato }, acoes: [{ tipo: 'mover', fase_id: ctx.novo }] })).automacao;
  const volta = (await automacao({ nome: 'Volta', gatilho: { tipo: 'entrou_fase', fase_id: ctx.novo }, acoes: [{ tipo: 'mover', fase_id: ctx.contato }] })).automacao;
  const c = await novoCard({ titulo: 'Pingue-pongue' });
  await rodar();
  const todas = [...await execucoes(ida.id), ...await execucoes(volta.id)].filter((x) => x.card_id === c.id);
  assert.ok(todas.filter((x) => x.situacao === 'ok').length <= 6, `rodou ${todas.length}`);
  assert.ok(todas.some((x) => x.situacao === 'ignorada' && /repetição/.test(x.erro)));
  assert.ok(!todas.some((x) => ['pendente', 'rodando'].includes(x.situacao)));
  for (const a of [ida, volta]) await desligar(a.id);

  // cadeia: cada cartão criado cria outro → para no quinto nível
  const cadeia = (await automacao({ gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'criar_card', titulo: 'filho', so_sem_cartao: false }] })).automacao;
  await novoCard({ titulo: 'pai' });
  await rodar();
  const [{ n }] = await sql("SELECT count(*)::int AS n FROM cards WHERE titulo = 'filho'");
  assert.equal(n, motor.NIVEL_MAX);
  await desligar(cadeia.id);
});

test('prazo da fase (mover ao vencer), prazo para vencer, vencido e horário marcado', async () => {
  const prazoFase = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Aguardando', prazo_dias: 2, mover_ao_vencer_para: ctx.contato })).fase.id;
  const vence = (await automacao({ gatilho: { tipo: 'prazo_vence', dias: 1 }, acoes: [{ tipo: 'comentar', texto: 'vence amanhã' }] })).automacao;
  const venceu = (await automacao({ gatilho: { tipo: 'prazo_venceu' }, acoes: [{ tipo: 'comentar', texto: 'venceu' }] })).automacao;
  const agenda = (await automacao({ gatilho: { tipo: 'agendado', hora: '09:00', dias_semana: [0, 1, 2, 3, 4, 5, 6], fase_id: ctx.contato }, acoes: [{ tipo: 'comentar', texto: 'bom dia' }] })).automacao;
  const parado = await novoCard({ titulo: 'Parado', fase_id: prazoFase });
  const amanha = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const comPrazo = await novoCard({ titulo: 'Amanhã', prazo: amanha });
  const atrasado = await novoCard({ titulo: 'Ontem', prazo: ontem });
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const as = (h) => new Date(`${hoje}T${h}:00-03:00`);
  const textos = async (id) => (await verCard(id)).comentarios.map((x) => x.texto);

  await motor.rodadaAutomacoes({ agora: as('06:00') });
  assert.deepEqual(await textos(comPrazo.id), [], 'avisos de prazo só a partir das 08:00');
  await motor.rodadaAutomacoes({ agora: as('09:10') });
  await motor.rodadaAutomacoes({ agora: as('09:20') });
  assert.deepEqual(await textos(comPrazo.id), ['vence amanhã'], 'uma vez só');
  assert.deepEqual(await textos(atrasado.id), ['venceu']);
  assert.equal((await verCard(parado.id)).card.fase_id, prazoFase, 'ainda dentro do prazo da fase');

  await sql("UPDATE cards SET entrou_na_fase_em = now() - interval '5 days' WHERE id = $1", [parado.id]);
  await motor.rodadaAutomacoes({ agora: as('09:30') });
  const v = await verCard(parado.id);
  assert.equal(v.card.fase_id, ctx.contato, 'moveu ao vencer');
  assert.ok(v.eventos.some((x) => x.tipo === 'moveu' && x.dados.vencimento));
  assert.ok((await textos(parado.id)).includes('bom dia'), 'horário marcado, na fase escolhida');
  for (const a of [vence, venceu, agenda]) await desligar(a.id);
});

test('simular não grava nada', async () => {
  const c = await novoCard({ titulo: 'Simulado', valores: { origem: 'Site' } });
  const r = await ok(A, 'POST', '/api/automacoes/simular', {
    fluxo_id: ctx.fluxo, card_id: c.id, gatilho: { tipo: 'card_criado' },
    acoes: [{ tipo: 'criar_tarefa', titulo: 'Ligar {{card.titulo}}' }, { tipo: 'mover', fase_id: ctx.fechado }],
  }, 200);
  assert.equal(r.atende, true);
  assert.match(r.passos[0], /Ligar Simulado/);
  const v = await verCard(c.id);
  assert.equal(v.card.fase_id, ctx.novo);
  assert.equal(v.tarefas.length, 0);
});

test('webhook de saída: assinado, guarda a resposta e não alcança endereço interno', async () => {
  const r = await automacao({
    gatilho: { tipo: 'entrou_fase', fase_id: ctx.fechado },
    acoes: [{ tipo: 'webhook', url: urlAlvo, campos: ['origem'], gravar: { caminho: 'protocolo', campo: 'protocolo' } }],
  });
  assert.match(r.segredo, /^whsec_/);
  const c = await novoCard({ titulo: 'Fecha', valores: { origem: 'Site', resumo: 'sigiloso' } });
  recebidos.length = 0;
  await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.fechado }, 200);
  await rodar();
  assert.equal(recebidos.length, 1);
  const { cabecalhos, corpo } = recebidos[0];
  const [, t, v1] = cabecalhos['x-rito-assinatura'].match(/^t=(\d+),v1=([0-9a-f]+)$/);
  assert.equal(v1, crypto.createHmac('sha256', r.segredo).update(`${t}.${corpo}`).digest('hex'));
  assert.deepEqual(JSON.parse(corpo).campos, { origem: 'Site' }, 'só os campos escolhidos');
  assert.ok(!corpo.includes('sigiloso'));
  assert.equal((await verCard(c.id)).card.valores.protocolo, 'ABC-123');
  // advogado vê a automação sem o endereço e não altera
  assert.equal((await ok(ADV, 'GET', `/api/automacoes/${r.automacao.id}`)).automacao.acoes[0].url, '');
  assert.equal((await ADV('PATCH', `/api/automacoes/${r.automacao.id}`, { nome: 'x' })).status, 403);

  process.env.WEBHOOK_PERMITIR_LOCAL = '0';
  try {
    assert.equal((await A('POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'interno', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'webhook', url: 'http://127.0.0.1:3000/x' }] })).status, 400);
    const d = await novoCard({ titulo: 'Interno' });
    recebidos.length = 0;
    await ok(A, 'POST', `/api/cards/${d.id}/mover`, { fase_id: ctx.fechado }, 200);
    await rodar();
    assert.equal(recebidos.length, 0, 'não chegou ao endereço interno');
    assert.equal((await execucoes(r.automacao.id))[0].situacao, 'erro');
  } finally { process.env.WEBHOOK_PERMITIR_LOCAL = '1'; }
  await desligar(r.automacao.id);
});

test('webhook de entrada: token, criar e atualizar o mesmo cartão, limites', async () => {
  const r = await automacao({
    gatilho: { tipo: 'webhook', buscar_por: 'telefone', mapa: [{ de: 'nome', para: 'titulo' }, { de: 'contato.fone', para: 'campo:telefone' }, { de: 'origem', para: 'campo:origem' }] },
    acoes: [{ tipo: 'comentar', texto: 'chegou' }],
  });
  const caminho = new URL(r.endereco).pathname;
  const enviar = (c, corpo, tipo = 'application/json') => fetch(`${base}${c}`, { method: 'POST', headers: { 'Content-Type': tipo }, body: JSON.stringify(corpo) })
    .then(async (x) => ({ status: x.status, corpo: await x.json().catch(() => null) }));
  assert.equal((await enviar('/api/entrada/ent_tokenerradotokenerradotokenerrado123', { nome: 'x' })).status, 404);
  assert.equal((await enviar(caminho, {})).status, 400, 'sem dado reconhecido');
  const um = await enviar(caminho, { nome: 'Lead do site', contato: { fone: '(92) 99999-0001' }, origem: 'Site' });
  assert.equal(um.status, 200, JSON.stringify(um.corpo));
  assert.equal(um.corpo.criado, true);
  const dois = await enviar(caminho, { nome: 'Outro nome', contato: { fone: '92999990001' }, origem: 'Anúncio' });
  assert.equal(dois.corpo.criado, false);
  assert.equal(dois.corpo.cartao_id, um.corpo.cartao_id);
  await rodar();
  const v = await verCard(um.corpo.cartao_id);
  assert.equal(v.card.titulo, 'Lead do site', 'atualização não troca o título');
  assert.equal(v.card.valores.origem, 'Anúncio');
  assert.equal(v.comentarios.length, 2);
  assert.equal((await enviar(caminho, { nome: 'x'.repeat(70000) })).status, 413);
  // o banco guarda só o hash do token
  const [{ token_hash }] = (await db.banco().query('SELECT token_hash FROM automacao_entradas WHERE automacao_id = $1', [r.automacao.id])).rows;
  assert.ok(!caminho.includes(token_hash));
  // endereço novo invalida o anterior; desligada não recebe
  const novo = new URL((await ok(A, 'POST', `/api/automacoes/${r.automacao.id}/endereco`, {})).endereco).pathname;
  assert.equal((await enviar(caminho, { nome: 'x' })).status, 404);
  await desligar(r.automacao.id);
  assert.equal((await enviar(novo, { nome: 'x' })).status, 404);
});

test('WhatsApp: só número liberado, só quem escreveu, com consentimento e intervalo', async () => {
  const { numero } = await ok(A, 'POST', '/api/whatsapp/numeros', { nome: 'Campanhas', provedor: 'simulador' });
  await sql('UPDATE wa_numeros SET conectado = true WHERE id = $1', [numero.id]);
  const corpo = {
    gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato },
    acoes: [{ tipo: 'whatsapp', numero_id: numero.id, telefone_campo: 'telefone', texto: 'Olá, {{card.titulo}}!' }],
  };
  assert.equal((await A('POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'zap', ...corpo })).status, 400, 'número não liberado');
  assert.equal((await ADV('PUT', `/api/automacoes/numeros/${numero.id}`, { envia_automacao: true })).status, 403);
  await ok(A, 'PUT', `/api/automacoes/numeros/${numero.id}`, { envia_automacao: true });
  const { automacao: a } = await automacao(corpo);
  const enviar = async (titulo, telefone) => {
    const c = await novoCard({ titulo, valores: { telefone } });
    await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.contato }, 200);
    await rodar();
    return (await execucoes(a.id)).find((x) => x.card_id === c.id);
  };
  let e = await enviar('Estranho', '92988887777');
  assert.equal(e.situacao, 'erro');
  assert.match(e.erro, /nunca escreveu/);

  const { receber } = await import('../src/atendimento.js');
  const chegar = (fone, texto) => receber(ctx.conta, { jid: `55${fone}@s.whatsapp.net`, numero: `55${fone}`, nome: 'Contato', texto }, { numeroId: numero.id });
  await chegar('92977776666', 'Quero uma consulta');
  e = await enviar('Carla', '92977776666');
  assert.equal(e.situacao, 'ok', e.erro);
  const [m] = await sql("SELECT texto, autor FROM wa_mensagens WHERE direcao = 'saida' AND texto = 'Olá, Carla!'");
  assert.equal(m.autor, 'sistema');

  await chegar('92966665555', 'parar');
  assert.match((await enviar('Saiu', '92966665555')).erro, /pediu para não receber/);

  const cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', telefone: '92955554444' })).cliente.id;
  await chegar('92955554444', 'Bom dia');
  assert.match((await enviar('Cliente', '92955554444')).erro, /não autorizou/);
  await sql('UPDATE clientes SET whatsapp_autorizado = true WHERE id = $1', [cliente]);
  assert.equal((await enviar('Cliente 2', '92955554444')).situacao, 'ok');

  process.env.AUTOMACAO_WA_INTERVALO_S = '3600';
  try {
    e = await enviar('Carla 2', '92977776666');
    assert.equal(e.situacao, 'aguardando', 'espera o intervalo');
  } finally { process.env.AUTOMACAO_WA_INTERVALO_S = '0'; }
  await desligar(a.id);

  // mensagem recebida cria o cartão uma vez e usa o que foi escrito
  const chegou = (await automacao({
    gatilho: { tipo: 'whatsapp_recebida', numero_id: numero.id },
    acoes: [{ tipo: 'criar_card', titulo: '{{contato.nome}} no WhatsApp', valores: [{ campo: 'resumo', valor: '{{mensagem.texto}}' }] }],
  })).automacao;
  await chegar('92944443333', 'Preciso de ajuda');
  await rodar();
  await chegar('92944443333', 'Alguém?');
  await rodar();
  const cards = await sql("SELECT valores, conversa_id FROM cards WHERE titulo = 'Contato no WhatsApp'");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].valores.resumo, 'Preciso de ajuda');
  assert.ok(cards[0].conversa_id);
  const [{ evento }] = await sql('SELECT evento FROM automacao_execucoes WHERE automacao_id = $1 LIMIT 1', [chegou.id]);
  assert.ok(!JSON.stringify(evento).includes('ajuda'), 'a fila não guarda o texto da mensagem');
  await desligar(chegou.id);
});

test('intimação nova cria tarefa e cartão', async () => {
  const { automacao: a } = await automacao({
    gatilho: { tipo: 'intimacao_nova' },
    acoes: [{ tipo: 'criar_card', titulo: 'Intimação {{intimacao.processo}}' }, { tipo: 'criar_tarefa', titulo: 'Ver intimação do {{intimacao.tribunal}}', prazo_dias_uteis: 1 }],
  });
  const [i] = await sql(`INSERT INTO intimacoes (djen_id, numero_limpo, numero_cnj, sigla_tribunal, data_disponibilizacao, data_publicacao, texto)
    VALUES (991, '00000010020268040001', '0000001-00.2026.8.04.0001', 'TJAM', current_date, current_date, 'texto fictício') RETURNING id`);
  await db.comConta(ctx.conta, () => motor.aoChegarIntimacao([{ id: i.id, processo_id: null }]));
  await rodar();
  await db.comConta(ctx.conta, () => motor.aoChegarIntimacao([{ id: i.id, processo_id: null }]));
  await rodar();
  const cards = await sql("SELECT id FROM cards WHERE titulo = 'Intimação 0000001-00.2026.8.04.0001'");
  assert.equal(cards.length, 1, 'a mesma intimação não dispara duas vezes');
  assert.equal((await verCard(cards[0].id)).tarefas[0].titulo, 'Ver intimação do TJAM');
  await desligar(a.id);
});

test('quem não vê valores não mexe em automação com campo de moeda; auditoria e exclusão', async () => {
  const corpo = { fluxo_id: ctx.fluxo, nome: 'Valor', gatilho: { tipo: 'card_criado' }, condicoes: { itens: [{ campo: 'honorarios', operador: 'maior', valor: '1.000,00' }] }, acoes: [{ tipo: 'comentar', texto: '{{campo.honorarios}}' }] };
  assert.equal((await ADV('POST', '/api/automacoes', corpo)).status, 403);
  const { automacao: a } = await ok(A, 'POST', '/api/automacoes', { ...corpo, ativa: true });
  assert.ok(!(await ok(ADV, 'GET', '/api/automacoes')).automacoes.some((x) => x.id === a.id));
  assert.equal((await ADV('GET', `/api/automacoes/${a.id}`)).status, 404);
  const rico = await novoCard({ titulo: 'Rico', valores: { honorarios: '5.000,00' } });
  const pobre = await novoCard({ titulo: 'Pequeno', valores: { honorarios: '500,00' } });
  await rodar();
  assert.equal((await verCard(rico.id)).comentarios[0].texto, 'R$ 5.000,00');
  assert.equal((await verCard(pobre.id)).comentarios.length, 0);
  await ok(A, 'DELETE', `/api/automacoes/${a.id}`);
  assert.equal((await sql('SELECT count(*)::int AS n FROM automacao_execucoes WHERE automacao_id = $1', [a.id]))[0].n, 0);
  const acoes = (await sql("SELECT DISTINCT acao FROM auditoria WHERE entidade = 'automacao'")).map((x) => x.acao);
  for (const x of ['automacao.criar', 'automacao.editar', 'automacao.apagar']) assert.ok(acoes.includes(x), x);
});

test('quem vê só alguns processos não usa; o que nasce de um processo restrito continua restrito', async () => {
  await sql("UPDATE usuarios SET acesso_processos = 'selecionados' WHERE id = $1", [ctx.advogado]);
  try {
    assert.equal((await ADV('GET', '/api/automacoes/opcoes')).status, 403);
    assert.equal((await ADV('GET', '/api/automacoes/execucoes')).status, 403);
  } finally { await sql("UPDATE usuarios SET acesso_processos = 'todos' WHERE id = $1", [ctx.advogado]); }

  const [p] = await sql(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento)
    VALUES ('0000009-00.2026.8.04.0001', '00000090020268040001', 'tjam', 8) RETURNING id`);
  const { automacao: a } = await automacao({
    gatilho: { tipo: 'intimacao_nova' },
    acoes: [{ tipo: 'criar_tarefa', titulo: 'Restrita', prazo_dias_uteis: null }, { tipo: 'criar_compromisso', titulo: 'Restrito', em_dias_uteis: 1, hora: '10:00' }],
  });
  const [i] = await sql(`INSERT INTO intimacoes (djen_id, processo_id, numero_limpo, numero_cnj, sigla_tribunal, data_disponibilizacao, data_publicacao, texto)
    VALUES (992, $1, '00000090020268040001', '0000009-00.2026.8.04.0001', 'TJAM', current_date, current_date, 'texto fictício') RETURNING id`, [p.id]);
  await db.comConta(ctx.conta, () => motor.aoChegarIntimacao([{ id: i.id, processo_id: p.id }]));
  await rodar();
  assert.equal((await sql("SELECT processo_id FROM tarefas WHERE titulo = 'Restrita'"))[0].processo_id, p.id);
  assert.equal((await sql("SELECT processo_id FROM compromissos WHERE titulo = 'Restrito'"))[0].processo_id, p.id);
  await desligar(a.id);

  // cartão copiado para outro quadro leva o processo junto, uma vez só
  const copia = (await automacao({ gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato }, acoes: [{ tipo: 'criar_card', fluxo_id: ctx.outro, titulo: 'Cópia de {{card.titulo}}' }] })).automacao;
  const c = await novoCard({ titulo: 'Sigiloso' });
  await sql('UPDATE cards SET processo_id = $2 WHERE id = $1', [c.id, p.id]);
  for (const fase of [ctx.contato, ctx.novo, ctx.contato]) {
    await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: fase }, 200);
    await rodar();
  }
  const copias = await sql("SELECT processo_id FROM cards WHERE titulo = 'Cópia de Sigiloso'");
  assert.equal(copias.length, 1);
  assert.equal(copias[0].processo_id, p.id);
  await desligar(copia.id);
});

test('o mesmo contato não recebe duas vezes; teto de 20 por dia; vencido há muito tempo não é movido', async () => {
  const [numero] = await sql("SELECT id FROM wa_numeros WHERE nome = 'Campanhas'");
  const { receber } = await import('../src/atendimento.js');
  const chegar = (texto) => receber(ctx.conta, { jid: '5592933332222@s.whatsapp.net', numero: '5592933332222', nome: 'Duda', texto }, { numeroId: numero.id });
  await chegar('Oi');
  const [conversa] = await sql("SELECT id FROM wa_conversas WHERE numero = '5592933332222'");
  for (const titulo of ['Caso 1', 'Caso 2', 'Caso 3']) {
    const c = await novoCard({ titulo });
    await sql('UPDATE cards SET conversa_id = $2 WHERE id = $1', [c.id, conversa.id]);
  }
  const { automacao: a } = await automacao({
    gatilho: { tipo: 'whatsapp_recebida', numero_id: numero.id },
    acoes: [{ tipo: 'whatsapp', numero_id: numero.id, texto: 'Recebemos sua mensagem.' }],
  });
  await chegar('Tem novidade?');
  await rodar();
  await chegar('Alô?');
  await rodar();
  const [{ n }] = await sql("SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND texto = 'Recebemos sua mensagem.'", [conversa.id]);
  assert.equal(n, 1, 'três cartões e duas mensagens: uma resposta só');
  await desligar(a.id);

  const diaria = (await automacao({ gatilho: { tipo: 'entrou_fase', fase_id: ctx.contato }, acoes: [{ tipo: 'comentar', texto: 'mais uma' }] })).automacao;
  const c = await novoCard({ titulo: 'Vai e volta' });
  await sql(`INSERT INTO automacao_execucoes (automacao_id, card_id, alvo, situacao, criado_em)
    SELECT $1, $2::int, 'card:' || $2::int, 'ok', now() - interval '2 hours' FROM generate_series(1, 20)`, [diaria.id, c.id]);
  await ok(A, 'POST', `/api/cards/${c.id}/mover`, { fase_id: ctx.contato }, 200);
  await rodar();
  assert.match((await execucoes(diaria.id))[0].erro, /24 horas/);
  await desligar(diaria.id);

  const curta = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Curta', prazo_dias: 1, mover_ao_vencer_para: ctx.contato })).fase.id;
  const antigo = await novoCard({ titulo: 'Antigo', fase_id: curta });
  await sql("UPDATE cards SET entrou_na_fase_em = now() - interval '30 days' WHERE id = $1", [antigo.id]);
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  await motor.rodadaAutomacoes({ agora: new Date(`${hoje}T09:00:00-03:00`) });
  assert.equal((await verCard(antigo.id)).card.fase_id, curta);
});
