// WhatsApp, etapa 3: a conversa do número pessoal só existe para a pessoa dele. Um contato desconhecido manda texto, foto,
// documento e áudio, e o teste procura os dados dele por TODOS os caminhos, com cada pessoa da equipe (inclusive o dono do
// escritório), pela API e direto no banco. CRM, automação, assistente, transcrição e Drive ficam ligados de propósito: se
// o número pessoal escapasse para algum deles, apareceria aqui. Sem internet, com números no simulador e dados inventados.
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
const SRC = path.join(AQUI, '..', 'src');
let pglite, socket, servidor, base, db, falso, raiz, atendimento, transcricao;
const pedidos = []; // o que a "OpenAI" falsa recebeu
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo, redirect: 'manual',
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const bytes = Buffer.from(await res.arrayBuffer());
    let json = null; try { json = JSON.parse(bytes.toString('utf8')); } catch { /* arquivo */ }
    return { status: res.status, corpo: json ?? bytes, bruto: bytes.toString('latin1') + bytes.toString('utf8') };
  };
}
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(status ? r.status === status : r.status >= 200 && r.status < 300, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
// Ana é a dona do escritório. RUI é quem tem o número pessoal: um advogado com cargo que só alcança "meus".
const ANA = sessao(); const RUI = sessao(); const BIA = sessao();
const OUTROS = { dona: ANA, advogado: sessao(), assistente: sessao(), estagiario: sessao(), secretaria: sessao(), cargo_tudo: sessao(), cargo_equipe: sessao() };
const ctx = { ids: {} };
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v)); // rotina do servidor
const um = async (t, v) => (await sql(t, v))[0];
const comoPessoa = (id, t, v) => db.comConta(ctx.conta, () => db.linhas(t, v), { usuarioId: id, veTodos: true });
const quantos = async (t) => (await um(`SELECT count(*)::int AS n FROM ${t}`)).n;

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-pessoal-'));
  falso = http.createServer((req, res) => { req.resume(); req.on('end', () => { pedidos.push(req.url); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ text: 'falado no audio' })); }); });
  await new Promise((r) => falso.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1',
    MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', TRANSCRICAO_ESPERA_MS: '0',
    WA_MIDIA_PASTA: path.join(raiz, 'midia'), DOCS_PASTA: path.join(raiz, 'docs'), RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
    OPENAI_TRANSCRICAO_URL_TESTE: `http://127.0.0.1:${falso.address().port}/v1/audio/transcriptions`,
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  atendimento = await import('../src/atendimento.js');
  transcricao = await import('../src/wa-transcricao.js');
});
after(async () => {
  for (const s of [servidor, falso]) { s?.closeAllConnections(); await new Promise((r) => (s ? s.close(r) : r())); }
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_MIDIA_PASTA', 'DOCS_PASTA', 'OPENAI_TRANSCRICAO_URL_TESTE', 'TRANSCRICAO_ESPERA_MS', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

let seq = 0;
// a pessoa que escreve no número pessoal. Nada disto pode aparecer para mais ninguém
const FONE = '5592981357924';
const NOME = 'Zuleica Desconhecida';
const SEGREDOS = /Zuleica|981357924|98135-7924|recado reservado|exame-reservado|anotacao reservada|falado no audio/i;
const chegar = (numeroId, { fone = FONE, nome = NOME, texto = 'recado reservado', anexo = null, ...m } = {}) =>
  atendimento.receber(ctx.conta, { jid: `${fone}@s.whatsapp.net`, numero: fone, nome, texto, waId: `W${++seq}`, ...(anexo ? { anexo } : {}), ...m }, { numeroId });
const foto = () => ({ buf: PNG, nome: 'exame-reservado.png', tipo: 'imagem' });
const documento = (nome = 'exame-reservado.pdf') => ({ buf: PDF, nome, tipo: 'documento' });
const audio = () => ({ buf: OGG, nome: 'audio.ogg', tipo: 'audio', voz: true });
const esteira = async () => ({ leads: await quantos('leads'), cartoes: await quantos('cards'), automacoes: await quantos('automacao_execucoes'), triagens: await quantos('triagens'),
  drive: await quantos('drive_fila'), saidas: (await um(`SELECT count(*)::int AS n FROM wa_mensagens WHERE direcao = 'saida'`)).n, openai: pedidos.length });
const conversaPessoal = () => um('SELECT * FROM wa_conversas WHERE numero_id = $1 AND numero = $2', [ctx.pessoal, FONE]);

// todos os endereços de leitura do sistema, tirados do próprio código (tela nova entra sozinha). Fora: a base pública de leis,
// que abre um processo auxiliar e seguraria o teste no fim
const LEITURAS = [...new Set(fs.readdirSync(SRC).flatMap((f) => (f.endsWith('.js') ? [...fs.readFileSync(path.join(SRC, f), 'utf8').matchAll(/caminho === '(\/api\/[a-z\/-]+)'/g)].map((m) => m[1]) : [])))]
  .filter((c) => !/^\/api\/(auth|publico|mcp|setup|legislacao)|\/retorno$|\/programa$/.test(c));

test('preparação: equipe com vários acessos, e tudo o que é automático ligado', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@p.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@p.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.ids.dona = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const tudo = ['ver', 'criar', 'editar', 'apagar'];
  const cargo = async (nome, alcance, especiais) => (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome, papel_base: 'advogado', permissoes: { ...modelo.permissoes, alcance, especiais,
    modulos: { ...modelo.permissoes.modulos, whatsapp: tudo, fluxos: tudo, clientes: tudo, documentos: tudo } } })).cargo.id;
  const cargos = { rui: await cargo('Só os meus', 'meus', ['conectar_whatsapp']), cargo_tudo: await cargo('Vê tudo', 'escritorio', ['conectar_whatsapp', 'atender_fila', 'atribuir_conversas']),
    cargo_equipe: await cargo('Da equipe', 'equipe', ['atender_fila']) };
  for (const [quem, s] of Object.entries({ rui: RUI, ...OUTROS })) {
    if (quem === 'dona') continue;
    const m = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@p.test`, papel: ['assistente', 'estagiario', 'secretaria'].includes(quem) ? quem : 'advogado' });
    ctx.ids[quem] = m.usuario.id;
    if (cargos[quem]) await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: m.usuario.id, cargo_id: cargos[quem] });
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@p.test`, senha: m.senha_provisoria });
  }
  // CRM: lead novo vira cartão
  ctx.fluxo = (await ok(ANA, 'POST', '/api/fluxos', { nome: 'CRM' })).fluxo.id;
  ctx.fase = (await ok(ANA, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Novo' })).fase.id;
  await ok(ANA, 'POST', '/api/fluxo-campos', { rotulo: 'Whatsapp', tipo: 'telefone' });
  await ok(ANA, 'PUT', '/api/crm/config', { ativo: true, fluxo_id: ctx.fluxo });
  // automação: qualquer mensagem, de qualquer número
  const { automacao } = await ok(ANA, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Toda mensagem', gatilho: { tipo: 'whatsapp_recebida' }, acoes: [{ tipo: 'criar_card', fluxo_id: ctx.fluxo, titulo: '{{contato.nome}}' }] });
  await ok(ANA, 'PATCH', `/api/automacoes/${automacao.id}`, { ativa: true });
  // assistente de atendimento e transcrição prontos; Google simulado conectado
  await sql(`INSERT INTO triagem_config (dados) VALUES ('{"ativo": true}') ON CONFLICT (conta_id) DO UPDATE SET dados = '{"ativo": true}'`);
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { token: 'sk-TESTE-pessoal-0001' });
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { aceite_nuvem: true });
  assert.equal((await ok(ANA, 'PUT', '/api/whatsapp/transcricao', { ligada: true })).transcricao.pronta, true);
  await ok(ANA, 'POST', '/api/google/conectar', {}, 200);
  ctx.org = (await ok(ANA, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.principal)?.id;
});

test('o número pessoal é de quem cadastra; outra pessoa só vê que ele existe e só pode desativar', async () => {
  const { numero } = await ok(RUI, 'POST', '/api/whatsapp/numeros', { nome: 'Celular do Rui', provedor: 'simulador', funcao: 'pessoal', telefone: '5592911112222' });
  ctx.pessoal = numero.id;
  assert.deepEqual([numero.meu, numero.pessoa], [true, 'Pessoa rui']);
  assert.deepEqual(await um('SELECT usuario_id, funcao FROM wa_numeros WHERE id = $1', [numero.id]), { usuario_id: ctx.ids.rui, funcao: 'pessoal' });
  await ok(RUI, 'POST', `/api/whatsapp/numeros/${numero.id}/conectar`, {}, 200);

  assert.equal((await ANA('POST', '/api/whatsapp/numeros', { nome: 'Do Rui 2', provedor: 'simulador', funcao: 'pessoal', usuario_id: ctx.ids.rui })).status, 403);
  const visto = (await ok(ANA, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.id === numero.id);
  assert.deepEqual([visto.nome, visto.pessoa, visto.meu, visto.telefone, visto.conectado, visto.conversas_abertas, visto.campos, visto.webhook], ['Celular do Rui', 'Pessoa rui', false, null, null, null, undefined, undefined]);
  for (const quem of ['advogado', 'secretaria', 'cargo_equipe']) assert.ok(!(await ok(OUTROS[quem], 'GET', '/api/whatsapp/numeros')).numeros.some((n) => n.id === numero.id), quem);
  for (const corpo of [{ nome: 'Meu agora' }, { ativo: true }, { ativo: false, nome: 'x' }, { funcao: 'geral' }, { usuario_id: ctx.ids.dona }]) {
    assert.equal((await ANA('PATCH', `/api/whatsapp/numeros/${numero.id}`, corpo)).status, 403, JSON.stringify(corpo));
  }
  assert.equal((await ANA('POST', `/api/whatsapp/numeros/${numero.id}/conectar`, {})).status, 403);
  assert.equal((await RUI('PATCH', `/api/whatsapp/numeros/${numero.id}`, { funcao: 'geral' })).status, 409, 'nem a própria pessoa torna público');
  // desativar pode; religar, só a pessoa
  await ok(ANA, 'PATCH', `/api/whatsapp/numeros/${numero.id}`, { ativo: false });
  await ok(RUI, 'PATCH', `/api/whatsapp/numeros/${numero.id}`, { ativo: true });
  await ok(RUI, 'POST', `/api/whatsapp/numeros/${numero.id}/conectar`, {}, 200);
});

test('desconhecido manda texto, foto, documento e áudio: fica guardado, e nada automático acontece', async () => {
  const antes = await esteira();
  assert.equal((await chegar(ctx.pessoal)).acao, 'pessoal');
  for (const anexo of [foto(), documento(), audio()]) assert.equal((await chegar(ctx.pessoal, { texto: '(mensagem sem texto: áudio, foto, vídeo ou arquivo)', anexo })).acao, 'pessoal');
  await chegar(ctx.pessoal, { texto: 'recado reservado antigo', recuperada: true, quando: new Date(Date.now() - 3600e3) });
  await transcricao.aguardarTranscricoes();
  await atendimento.registrarDoCelular(ctx.conta, { jid: `${FONE}@s.whatsapp.net`, numero: FONE, texto: 'resposta recado reservado', waId: `W${++seq}` }, { numeroId: ctx.pessoal });
  await (await import('../src/automacoes.js')).processar(ctx.conta);
  assert.deepEqual(await esteira(), { ...antes, saidas: antes.saidas + 1 }, 'só a mensagem que a pessoa escreveu no celular');

  const c = await conversaPessoal(); ctx.conv = c.id;
  assert.deepEqual([c.lead_id, c.cliente_id, c.setor_id, c.responsavel_id, c.aguardando_equipe_desde, c.com_assistente], [null, null, null, null, null, false]);
  const midias = await sql('SELECT * FROM wa_midias WHERE conversa_id = $1 ORDER BY id', [c.id]);
  assert.deepEqual(midias.map((m) => m.tipo), ['imagem', 'documento', 'audio'], 'guardados sem cartão');
  for (const m of midias) assert.ok(fs.existsSync(path.join(process.env.WA_MIDIA_PASTA, m.caminho)));
  assert.equal(midias[2].transcricao_situacao, 'indisponivel'); assert.match(midias[2].transcricao_aviso, /só é transcrito se você pedir/);
  ctx.midias = midias.map((m) => m.id);
});

test('a própria pessoa vê, abre os arquivos, anota e responde', async () => {
  const lista = await ok(RUI, 'GET', '/api/whatsapp/inbox');
  assert.deepEqual(lista.conversas.map((c) => c.id), [ctx.conv]);
  assert.equal(lista.contadores.abertas, 1);
  const d = await ok(RUI, 'GET', `/api/whatsapp/inbox/${ctx.conv}`);
  assert.equal(d.mensagens.length, 6); assert.equal(d.conversa.nome, NOME);
  assert.deepEqual((await RUI('GET', `/api/whatsapp/midias/${ctx.midias[0]}`)).status, 200);
  await ok(RUI, 'POST', `/api/whatsapp/inbox/${ctx.conv}/notas`, { texto: 'anotacao reservada' });
  assert.ok((await ok(RUI, 'POST', `/api/whatsapp/conversas/${ctx.conv}/responder`, { texto: 'Oi, recado reservado' })).mensagem.id);
  await ok(RUI, 'POST', `/api/whatsapp/conversas/${ctx.conv}/midia`, { arquivo_base64: PDF.toString('base64'), nome: 'exame-reservado-2.pdf' });
  await ok(RUI, 'PATCH', `/api/whatsapp/inbox/${ctx.conv}`, { status: 'resolvida' });
  await ok(RUI, 'PATCH', `/api/whatsapp/inbox/${ctx.conv}`, { status: 'aberta' });
  const setor = (await ok(ANA, 'GET', '/api/whatsapp/setores')).setores[0].id;
  // passar a conversa adiante não faz sentido: a outra pessoa não a veria
  assert.equal((await ANA('PATCH', `/api/whatsapp/inbox/${ctx.conv}`, { setor_id: setor })).status, 404);
  await sql("UPDATE cargos SET permissoes = jsonb_set(permissoes, '{especiais}', permissoes->'especiais' || '[\"atribuir_conversas\"]') WHERE nome = 'Só os meus'");
  for (const corpo of [{ setor_id: setor }, { responsavel_id: ctx.ids.advogado }]) assert.equal((await RUI('PATCH', `/api/whatsapp/inbox/${ctx.conv}`, corpo)).status, 409);
});

test('mais ninguém vê nem mexe: nem a dona do escritório, por nenhum endereço', async () => {
  const id = ctx.conv; const [fotoId, , audioId] = ctx.midias;
  const escrever = [['POST', `/api/whatsapp/conversas/${id}/responder`, { texto: 'oi' }], ['POST', `/api/whatsapp/conversas/${id}/midia`, { arquivo_base64: PDF.toString('base64'), nome: 'x.pdf' }],
    ['POST', `/api/whatsapp/conversas/${id}/assistente`, { ligado: true }], ['PATCH', `/api/whatsapp/inbox/${id}`, { status: 'resolvida' }], ['POST', `/api/whatsapp/inbox/${id}/notas`, { texto: 'x' }],
    ['POST', `/api/whatsapp/inbox/${id}/puxar`, {}], ['POST', `/api/whatsapp/inbox/${id}/soltar`, {}], ['POST', `/api/whatsapp/inbox/${id}/card`, { fluxo_id: ctx.fluxo }],
    ['POST', `/api/whatsapp/midias/${audioId}/transcrever`, {}], ['POST', '/api/whatsapp/inbox/simular', { numero_id: ctx.pessoal, numero: '92900001111', texto: 'x' }],
    ['POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'x', conversa_id: id }]];
  const abrir = [`/api/whatsapp/inbox/${id}`, `/api/whatsapp/inbox/${id}/contato`, `/api/whatsapp/inbox/${id}/card`, `/api/whatsapp/conversas/${id}`, `/api/whatsapp/midias/${fotoId}`, `/api/whatsapp/midias/${audioId}`];
  const antes = await esteira();
  const foto1 = await um('SELECT to_jsonb(c) AS j FROM wa_conversas c WHERE id = $1', [id]);
  for (const [quem, s] of Object.entries({ ...OUTROS, outro_escritorio: BIA })) {
    for (const c of abrir) assert.ok([403, 404].includes((await s('GET', c)).status), `${quem} ${c}`);
    for (const [m, c, corpo] of escrever) assert.ok([400, 403, 404].includes((await s(m, c, corpo)).status), `${quem} ${m} ${c}`);
    // as buscas trazem de volta o que foi procurado: só os resultados interessam
    for (const t of ['Zuleica', '981357924', 'reservado']) assert.doesNotMatch(JSON.stringify((await s('GET', `/api/busca?q=${t}`)).corpo?.grupos ?? []), SEGREDOS, `${quem} busca ${t}`);
    const inbox = await s('GET', '/api/whatsapp/inbox');
    if (inbox.status === 200) { assert.ok(!inbox.corpo.conversas.some((x) => x.numero_id === ctx.pessoal), quem); assert.equal(inbox.corpo.contadores.abertas, inbox.corpo.conversas.length, `${quem}: contador`); }
  }
  assert.deepEqual(await esteira(), antes);
  assert.deepEqual(await um('SELECT to_jsonb(c) AS j FROM wa_conversas c WHERE id = $1', [id]), foto1, 'nada mudou na conversa');
});

test('varredura: nenhuma tela de leitura do sistema mostra o contato para outra pessoa', async (t) => {
  assert.ok(LEITURAS.length > 90 && LEITURAS.includes('/api/radar/resumo') && LEITURAS.includes('/api/auditoria'));
  let lidas = 0;
  for (const [quem, s] of Object.entries({ ...OUTROS, outro_escritorio: BIA })) {
    for (const c of [...LEITURAS, '/api/radar', '/api/drive/fila?situacao=todos', '/api/automacoes/execucoes?limite=200', '/api/integracao-logs?limite=500', '/api/auditoria?limite=500']) {
      const r = await s('GET', c);
      if (r.status === 200) lidas++;
      assert.doesNotMatch(r.bruto, SEGREDOS, `${quem} GET ${c}`);
    }
  }
  t.diagnostic(`${lidas} leituras com resposta, em ${LEITURAS.length} endereços`);
  assert.ok(lidas > 300);
  // a trilha registrou o que o Rui fez, sem dizer com quem
  const { registros } = await ok(ANA, 'GET', '/api/auditoria?limite=500');
  const dele = registros.filter((x) => x.entidade === 'wa_conversa' && Number(x.entidade_id) === ctx.conv);
  assert.ok(dele.length >= 3); assert.ok(dele.every((x) => !x.alvo && !('cliente_id' in (x.depois || {}))));
});

test('o banco sozinho recusa, mesmo que uma rota esqueça de conferir', async () => {
  await sql('INSERT INTO triagens (conversa_id) VALUES ($1)', [ctx.conv]);
  await sql(`INSERT INTO drive_fila (fonte, fonte_id, conversa_id, nome_original, numero_pessoal) VALUES ('midia', $1, $2, 'exame-reservado.pdf', true)`, [ctx.midias[1], ctx.conv]);
  const msg = (await um('SELECT id FROM wa_mensagens WHERE conversa_id = $1 ORDER BY id LIMIT 1', [ctx.conv])).id;
  await sql(`INSERT INTO wa_mensagens_edicoes (mensagem_id, texto_anterior) VALUES ($1, 'recado reservado')`, [msg]);
  await sql('INSERT INTO wa_mensagens_chaves (mensagem_id, chave) VALUES ($1, $2)', [msg, crypto.randomBytes(32)]);
  await sql(`INSERT INTO wa_ignorados (numero_id, jid, nome) VALUES ($1, 'x@s.whatsapp.net', 'Zuleica Desconhecida')`, [ctx.pessoal]);
  await sql('INSERT INTO wa_fixadas (conversa_id, usuario_id) VALUES ($1, $2)', [ctx.conv, ctx.ids.rui]);
  await sql(`INSERT INTO wa_fotos (conversa_id, foto, mime) VALUES ($1, '\\xffd8ff'::bytea, 'image/jpeg')`, [ctx.conv]);
  // o relato em rascunho e a análise (etapa 9); depois de aprovado, quem vê o cartão vê (testes/wa-etapa9.test.js)
  const doRelato = (await ok(ANA, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Cartão do relato' })).card.id;
  const agente = (await ok(ANA, 'POST', '/api/agentes', { tipo: 'analise', nome: 'Relato', config: { provedor: 'claude', modelo_ia: 'claude-opus-5-6', tarefa: 'relato_conversa' } })).agente.id;
  await sql(`INSERT INTO relato_analises (card_id, conversa_id, agente_id, agente_versao, usuario_id, provedor, modelo, situacao) VALUES ($1, $2, $3, 1, $4, 'claude', 'modelo', 'pronta')`, [doRelato, ctx.conv, agente, ctx.ids.rui]);
  const relato = (await um(`INSERT INTO relatos (card_id, conversa_id, rascunho_de, versao, conteudo, provedor, modelo, criado_por) VALUES ($1, $2, $2, 1, '{"fatos": [], "faltas": []}', 'claude', 'modelo', $3) RETURNING id`, [doRelato, ctx.conv, ctx.ids.rui])).id;
  await sql('INSERT INTO relatos_privado (relato_id, conversa_id) VALUES ($1, $2)', [relato, ctx.conv]);
  await sql(`INSERT INTO wa_esperas (conversa_id, mensagens, primeira_em, sair_em, tentar_em) VALUES ($1, '{1}', now(), now(), now())`, [ctx.conv]); // nunca existe de verdade para o pessoal
  const tabelas = { wa_esperas: `conversa_id = ${ctx.conv}`, relato_analises: `conversa_id = ${ctx.conv}`, relatos: `conversa_id = ${ctx.conv}`, relatos_privado: `conversa_id = ${ctx.conv}`, wa_fotos: `conversa_id = ${ctx.conv}`, wa_fixadas: `conversa_id = ${ctx.conv}`, wa_ignorados: `numero_id = ${ctx.pessoal}`, wa_conversas: `id = ${ctx.conv}`, wa_mensagens: `conversa_id = ${ctx.conv}`, wa_midias: `conversa_id = ${ctx.conv}`, wa_notas_internas: `conversa_id = ${ctx.conv}`, triagens: `conversa_id = ${ctx.conv}`,
    drive_fila: `conversa_id = ${ctx.conv}`, wa_mensagens_edicoes: `mensagem_id = ${msg}`, wa_mensagens_chaves: `mensagem_id = ${msg}` };
  // toda tabela que aponta para conversa ou mensagem está nesta lista (tabela nova sem proteção faz o teste falhar)
  const apontam = (await sql(`SELECT DISTINCT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name IN ('conversa_id', 'mensagem_id', 'wa_contato_id')`)).map((x) => x.t);
  // cards e leads guardam só o número da conversa; wa_saida e wa_fila são filas da Organização: o número pessoal não passa por elas
  const SO_NUMERO = ['cards', 'leads', 'wa_saida', 'wa_fila'];
  assert.deepEqual(apontam.filter((x) => !tabelas[x] && !SO_NUMERO.includes(x)), []);
  for (const [tabela, onde] of Object.entries(tabelas)) {
    const conta = `SELECT count(*)::int AS n FROM ${tabela} WHERE ${onde}`;
    assert.ok((await um(conta)).n > 0, `${tabela}: a rotina vê`);
    assert.ok((await comoPessoa(ctx.ids.rui, conta))[0].n > 0, `${tabela}: a pessoa vê`);
    for (const quem of Object.keys(OUTROS)) assert.equal((await comoPessoa(ctx.ids[quem], conta))[0].n, 0, `${tabela}: ${quem}`);
    // sessão que não disse quem é nem que é rotina
    assert.equal((await db.comConta(ctx.conta, () => db.linhas(conta), { veTodos: false }))[0].n, 0, `${tabela}: sessão sem dono`);
    assert.equal((await comoPessoa(ctx.ids.dona, `DELETE FROM ${tabela} WHERE ${onde} RETURNING 1`)).length, 0, `${tabela}: apagar`);
  }
  assert.equal((await comoPessoa(ctx.ids.dona, 'UPDATE wa_conversas SET nome = nome WHERE id = $1 RETURNING 1', [ctx.conv])).length, 0);
  await assert.rejects(() => comoPessoa(ctx.ids.dona, `INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto) VALUES ($1, 'saida', 'equipe', 'x')`, [ctx.conv]), /row-level security/);
  await assert.rejects(() => comoPessoa(ctx.ids.dona, `INSERT INTO wa_conversas (jid, numero_id) VALUES ('x@s.whatsapp.net', $1)`, [ctx.pessoal]), /row-level security/);
  // nem trocando o cadastro do número
  await assert.rejects(() => comoPessoa(ctx.ids.dona, 'UPDATE wa_numeros SET usuario_id = $2 WHERE id = $1', [ctx.pessoal, ctx.ids.dona]), /não muda de pessoa/);
  await assert.rejects(() => comoPessoa(ctx.ids.dona, "UPDATE wa_numeros SET funcao = 'geral', usuario_id = NULL WHERE id = $1", [ctx.pessoal]), /não deixa de ser pessoal/);
  await assert.rejects(() => comoPessoa(ctx.ids.dona, "INSERT INTO wa_numeros (nome, provedor, funcao, usuario_id) VALUES ('z', 'simulador', 'pessoal', $1)", [ctx.ids.rui]), /pela própria pessoa/);
  for (const f of ['wa_saida', 'wa_fila']) assert.equal(await quantos(f), 0, f);
  // a sobra das conversas apagadas (etapa 4) é só da rotina do servidor: nem a própria pessoa consulta
  await sql(`INSERT INTO wa_conversas_apagadas (numero_id, contato_jid, excluida_em) VALUES ($1, 'codigo', now())`, [ctx.pessoal]);
  for (const id of Object.values(ctx.ids)) assert.equal((await comoPessoa(id, 'SELECT count(*)::int AS n FROM wa_conversas_apagadas'))[0].n, 0);
  await sql('DELETE FROM wa_conversas_apagadas'); await sql('DELETE FROM wa_ignorados');
  await sql('DELETE FROM triagens'); await sql('DELETE FROM drive_fila WHERE conversa_id = $1', [ctx.conv]); await sql('DELETE FROM wa_fixadas'); await sql('DELETE FROM wa_fotos'); await sql('DELETE FROM wa_esperas');
});

test('o código também recusa: automação, assistente e outra pessoa não enviam pelo número pessoal', async () => {
  const conv = await conversaPessoal();
  const enviar = (opcoes) => db.comConta(ctx.conta, () => atendimento.responder(ctx.conta, conv, 'x', opcoes));
  for (const o of [{ autor: 'sistema' }, { autor: 'ia' }, { autor: 'modelo' }, { autor: 'equipe' }, { autor: 'equipe', usuarioId: ctx.ids.dona }]) await assert.rejects(() => enviar(o), /só a pessoa dele/);
  // como rotina (que vê tudo), em nome de outra pessoa
  await assert.rejects(() => db.comConta(ctx.conta, () => atendimento.respostaDaEquipe(ctx.conta, conv.id, 'x', ctx.ids.dona)), (e) => e.status === 404);
  const { conversaNoAlcance } = await import('../src/cargos.js');
  for (const [quem, id] of Object.entries(ctx.ids)) {
    for (const cargo of [null, { permissoes: { alcance: 'escritorio', especiais: [], modulos: {} } }]) {
      assert.equal(await db.comConta(ctx.conta, () => conversaNoAlcance({ id, papel: quem === 'dona' ? 'dono' : 'advogado', cargo }, conv)), quem === 'rui', quem);
    }
  }
});

test('áudio: só o pedido da pessoa transcreve, e o que ficou pela metade não é retomado sozinho', async () => {
  const audioId = ctx.midias[2]; const antes = pedidos.length;
  await sql(`UPDATE wa_midias SET transcricao_situacao = 'pendente' WHERE id = $1`, [audioId]);
  await transcricao.retomarTranscricoes(); await transcricao.aguardarTranscricoes();
  assert.equal((await um('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [audioId])).s, 'indisponivel');
  assert.equal(pedidos.length, antes, 'nada foi à OpenAI');
  await ok(RUI, 'POST', `/api/whatsapp/midias/${audioId}/transcrever`, {}, 202);
  await transcricao.aguardarTranscricoes();
  assert.equal((await um('SELECT transcricao_situacao AS s FROM wa_midias WHERE id = $1', [audioId])).s, 'pronta');
  assert.equal(pedidos.length, antes + 1);
});

test('o mesmo contato na Organização: o escritório atende como primeiro contato, sem saber do número pessoal', async () => {
  await sql(`UPDATE triagem_config SET dados = '{"ativo": false}'`);
  const r = await chegar(null, { texto: 'mensagem publica', nome: 'Contato publico' });
  assert.equal(r.acao, 'lead'); assert.ok(r.resposta, 'a saudação de primeiro contato sai');
  const convs = await sql('SELECT id, numero_id, lead_id, nome FROM wa_conversas WHERE numero = $1 ORDER BY id', [FONE]);
  assert.equal(convs.length, 2); assert.equal(convs[0].lead_id, null, 'a pessoal continua fora dos leads'); assert.ok(convs[1].lead_id);
  ctx.convOrg = convs[1].id;
  const lista = (await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas;
  assert.deepEqual(lista.map((c) => c.id), [ctx.convOrg]);
  assert.doesNotMatch(JSON.stringify(lista), /Zuleica|reservado/);
  // o que acontece no pessoal não mexe no lead do escritório
  const lead = () => um('SELECT to_jsonb(l) AS j FROM leads l WHERE id = $1', [convs[1].lead_id]);
  const leadAntes = await lead();
  await chegar(ctx.pessoal, { texto: 'mensagem publica' });
  const ultima = await um('SELECT wa_id FROM wa_mensagens WHERE conversa_id = $1 ORDER BY id DESC LIMIT 1', [ctx.conv]);
  assert.ok(await atendimento.registrarEdicao(ctx.conta, { jid: `${FONE}@s.whatsapp.net`, numero: FONE, waId: ultima.wa_id, texto: 'recado reservado corrigido' }, { numeroId: ctx.pessoal }));
  await ok(RUI, 'POST', `/api/whatsapp/conversas/${ctx.conv}/responder`, { texto: 'recado reservado' });
  await atendimento.registrarDoCelular(ctx.conta, { jid: `${FONE}@s.whatsapp.net`, numero: FONE, texto: 'recado reservado', waId: `W${++seq}` }, { numeroId: ctx.pessoal });
  assert.deepEqual(await lead(), leadAntes);
});

test('virar cartão é escolha da pessoa: a equipe vê o cartão, não a conversa; só então os documentos vão ao Drive', async () => {
  const outra = '5592955556666';
  await chegar(ctx.pessoal, { fone: outra, nome: 'Indicado Ficticio', texto: 'recado reservado 2' });
  await chegar(ctx.pessoal, { fone: outra, nome: 'Indicado Ficticio', anexo: documento('RG.pdf') });
  assert.equal(await quantos('drive_fila'), 0);
  const conv = await um('SELECT id FROM wa_conversas WHERE numero = $1', [outra]);
  const { card_id: card } = await ok(RUI, 'POST', `/api/whatsapp/inbox/${conv.id}/card`, { fluxo_id: ctx.fluxo });
  assert.equal((await um('SELECT lead_id FROM wa_conversas WHERE id = $1', [conv.id])).lead_id, null);
  assert.equal((await ok(ANA, 'GET', `/api/cards/${card}`)).card.titulo, 'Indicado Ficticio');
  assert.deepEqual(await ok(ANA, 'GET', `/api/cards/${card}/conversa`), { conversa: null, mensagens: [] });
  assert.equal((await ANA('POST', `/api/cards/${card}/conversa/mensagens`, { texto: 'x' })).status, 404);
  assert.equal((await ok(RUI, 'GET', `/api/cards/${card}/conversa`)).conversa.id, conv.id);
  await ok(RUI, 'POST', `/api/cards/${card}/conversa/mensagens`, { texto: 'recado reservado 3' });
  await chegar(ctx.pessoal, { fone: outra, nome: 'Indicado Ficticio', anexo: documento('CNH.pdf') });
  assert.deepEqual((await sql('SELECT nome_original, numero_pessoal, situacao FROM drive_fila')), [{ nome_original: 'CNH.pdf', numero_pessoal: true, situacao: 'pendente' }]);
  assert.equal((await ok(ANA, 'GET', '/api/drive/fila')).itens.length, 0, 'quem confirma é a pessoa do número');
  // a automação do cartão não lê a conversa: contato só o que está no cartão
  const { lerCard } = await import('../src/automacoes.js');
  const lido = await db.comConta(ctx.conta, () => lerCard(card));
  assert.deepEqual([lido.contato_nome, lido.contato_numero, lido.titulo], [null, null, 'Indicado Ficticio']);
  ctx.card = card; ctx.convCard = conv.id;
});

test('LGPD: a exportação não mostra o número pessoal, e a anonimização não o alcança nem apaga arquivo dele', async () => {
  const { cliente } = await ok(ANA, 'POST', '/api/clientes', { nome: 'Titular Ficticio', tipo_pessoa: 'PF', telefone: '92977778888' });
  const fone = '5592977778888';
  await chegar(null, { fone, nome: 'Titular', texto: 'na organizacao', anexo: documento('comum.pdf') });
  await chegar(ctx.pessoal, { fone, nome: 'Titular', texto: 'recado reservado 4', anexo: documento('comum.pdf') }); // o mesmo arquivo nos dois números
  const [org, pessoal] = await sql('SELECT id, cliente_id FROM wa_conversas WHERE numero = $1 ORDER BY id', [fone]);
  assert.deepEqual([org.cliente_id, pessoal.cliente_id], [cliente.id, cliente.id]);
  // cartão que só a conversa pessoal liga ao titular: é do escritório, então entra
  const { card_id: card } = await ok(RUI, 'POST', `/api/whatsapp/inbox/${pessoal.id}/card`, { fluxo_id: ctx.fluxo });
  await sql('UPDATE cards SET cliente_id = NULL WHERE id = $1', [card]);
  const pacote = await ok(ANA, 'GET', `/api/clientes/${cliente.id}/exportar`);
  assert.deepEqual(pacote.conversas_whatsapp.map((c) => c.id), [org.id]);
  assert.doesNotMatch(JSON.stringify(pacote), /reservado|pessoal/i);
  assert.ok(pacote.cartoes.some((c) => c.id === card));
  const caminho = (await um('SELECT caminho FROM wa_midias WHERE conversa_id = $1', [pessoal.id])).caminho;
  const r = await ok(ANA, 'POST', `/api/clientes/${cliente.id}/anonimizar`, { confirmar: true }, 200);
  assert.equal(r.anonimizados.conversas_whatsapp, 1);
  assert.equal((await um('SELECT titulo FROM cards WHERE id = $1', [card])).titulo, `Titular anonimizado #${cliente.id}`);
  assert.ok(fs.existsSync(path.join(process.env.WA_MIDIA_PASTA, caminho)), 'o arquivo ainda é usado pela conversa pessoal');
  assert.equal((await um('SELECT texto FROM wa_mensagens WHERE conversa_id = $1 AND direcao = $2', [pessoal.id, 'entrada'])).texto, 'recado reservado 4');
  // depois de "ver como rotina", a conexão volta a ser a da pessoa
  assert.equal((await ANA('GET', `/api/whatsapp/inbox/${pessoal.id}`)).status, 404);
  await assert.rejects(() => db.comConta(ctx.conta, () => db.comoRotina(() => { throw new Error('falhou'); }), { usuarioId: ctx.ids.dona, veTodos: true }), /falhou/);
  const depois = await db.comConta(ctx.conta, async () => { await db.comoRotina(async () => {}); return db.linhas('SELECT usuario_atual() AS u, count(*)::int AS n FROM wa_conversas WHERE numero_id = $1', [ctx.pessoal]); }, { usuarioId: ctx.ids.dona, veTodos: true });
  assert.deepEqual(depois, [{ u: ctx.ids.dona, n: 0 }]);
});

test('o pessoal da dona também é só dela, e número com conversas da equipe não vira pessoal', async () => {
  const { numero: dela } = await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Celular da Ana', provedor: 'simulador', funcao: 'pessoal' });
  await chegar(dela.id, { fone: '5592944443333', nome: 'Amiga', texto: 'oi Ana' });
  assert.ok((await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.some((c) => c.numero_id === dela.id));
  assert.ok(!(await ok(RUI, 'GET', '/api/whatsapp/inbox')).conversas.some((c) => c.numero_id === dela.id));

  const { numero: equipe } = await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Da equipe', provedor: 'simulador', funcao: 'geral' });
  await ok(ANA, 'PATCH', `/api/whatsapp/numeros/${equipe.id}`, { funcao: 'pessoal' }); // vazio: pode, e passa a ser de quem mudou
  assert.equal((await um('SELECT usuario_id FROM wa_numeros WHERE id = $1', [equipe.id])).usuario_id, ctx.ids.dona);
  const { numero: usado } = await ok(ANA, 'POST', '/api/whatsapp/numeros', { nome: 'Usado', provedor: 'simulador', funcao: 'geral' });
  await chegar(usado.id, { fone: '5592944440000', nome: 'Outro', texto: 'oi' });
  assert.equal((await ANA('PATCH', `/api/whatsapp/numeros/${usado.id}`, { funcao: 'pessoal' })).status, 409);
  await assert.rejects(() => sql("UPDATE wa_numeros SET funcao = 'pessoal' WHERE id = $1", [usado.id]), /não vira pessoal/);
  assert.equal((await ANA('PATCH', `/api/whatsapp/numeros/${(await um('SELECT id FROM wa_numeros WHERE principal')).id}`, { funcao: 'pessoal' })).status, 409);
});

test('número pessoal sem pessoa definida, ou de cadastro apagado: não aparece para ninguém', async () => {
  const orfao = (await um("INSERT INTO wa_numeros (nome, provedor, funcao, conectado) VALUES ('Antigo', 'simulador', 'pessoal', true) RETURNING id")).id;
  await chegar(orfao, { fone: '5592933332222', nome: 'Orfa', texto: 'sem pessoa' });
  assert.equal((await sql('SELECT 1 FROM wa_conversas WHERE numero_id = $1', [orfao])).length, 1, 'guardada');
  for (const [quem, id] of Object.entries(ctx.ids)) assert.equal((await comoPessoa(id, 'SELECT 1 FROM wa_conversas WHERE numero_id = $1', [orfao])).length, 0, quem);
  assert.equal((await ok(ANA, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.id === orfao).pessoa, null);
  await assert.rejects(() => comoPessoa(ctx.ids.dona, 'UPDATE wa_numeros SET usuario_id = $2 WHERE id = $1', [orfao, ctx.ids.dona]), /não muda de pessoa/, 'ninguém assume as conversas antigas');
  await ok(ANA, 'DELETE', `/api/whatsapp/numeros/${orfao}`);
});
