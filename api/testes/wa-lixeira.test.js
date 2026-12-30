// WhatsApp, etapa 4: excluir conversa. A conversa excluída some de todos os caminhos, para todos os cargos; o cartão fica com o
// histórico; restaurar traz tudo igual; depois do prazo (relógio simulado) sai do banco e do disco; e nada, nunca, sai pelo WhatsApp.
// Sem internet, com números no simulador, PDF simulado e dados inventados.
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
const DIA = 86400000;
let pglite, socket, servidor, base, db, falso, raiz, atendimento, lixeira, historico, secretaria;
const OGG = (n = 1) => Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, n)]);
const PNG = (n = 7) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, n)]);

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
    return { status: res.status, corpo: json ?? bytes, bruto: bytes.toString('utf8') };
  };
}
async function ok(s, metodo, caminho, corpo, status) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(status ? r.status === status : r.status >= 200 && r.status < 300, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const ANA = sessao(); const BIA = sessao(); const RUI = sessao();
const EQUIPE = { dona: ANA, rui: RUI, advogado: sessao(), assistente: sessao(), estagiario: sessao(), secretaria: sessao(), cargo_tudo: sessao(), cargo_sem_apagar: sessao() };
const ctx = { ids: {} };
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v)); // rotina do servidor
const um = async (t, v) => (await sql(t, v))[0];
const quantos = async (t, v) => (await um(`SELECT count(*)::int AS n FROM ${t}`, v)).n;
const naPessoa = (id, t, v) => db.comConta(ctx.conta, () => db.linhas(t, v), { usuarioId: id, veTodos: true });

// gerador de PDF simulado: guarda o que seria impresso e falha quando o teste pede
const pdf = { feitos: [], disponivel: true, erro: null, durante: null };
const textoDoPdf = (doc) => doc.blocos.map((b) => b.c.map((t) => t.x).join('')).join('\n');
// nada pode sair pelo WhatsApp por causa de exclusão, restauração, limpeza ou saída de pessoa
const saidas = async () => ({ mensagens: await quantos(`wa_mensagens WHERE direcao = 'saida' AND NOT pelo_celular`), saida: await quantos('wa_saida') });

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-lixeira-'));
  falso = http.createServer((req, res) => { req.resume(); req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ text: 'falado no audio' })); }); });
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
  lixeira = await import('../src/wa-lixeira.js');
  historico = await import('../src/wa-historico.js');
  secretaria = await import('../src/secretaria.js');
  historico.definirGeradorDePdf({ disponivel: () => pdf.disponivel, gerar: async (doc, _cfg, { titulo }) => {
    if (pdf.erro) throw pdf.erro;
    await pdf.durante?.();
    pdf.feitos.push({ titulo, texto: textoDoPdf(doc) });
    return Buffer.from(`%PDF-1.4 ${pdf.feitos.length}\n${textoDoPdf(doc)}\n%%EOF\n`);
  } });
});
after(async () => {
  historico?.definirGeradorDePdf(null);
  for (const s of [servidor, falso]) { s?.closeAllConnections(); await new Promise((r) => (s ? s.close(r) : r())); }
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_MIDIA_PASTA', 'DOCS_PASTA', 'OPENAI_TRANSCRICAO_URL_TESTE', 'TRANSCRICAO_ESPERA_MS', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

let seq = 0;
const chegar = (numeroId, { fone, nome = null, texto = 'oi', anexo = null, ...m } = {}) =>
  atendimento.receber(ctx.conta, { jid: `${fone}@s.whatsapp.net`, numero: fone, nome, texto, waId: `W${++seq}`, ...(anexo ? { anexo } : {}), ...m }, { numeroId });
const conversa = (fone, numeroId = ctx.org) => um('SELECT * FROM wa_conversas WHERE numero = $1 AND numero_id = $2', [fone, numeroId]);
const excluir = async (s, ids, extra = {}) => { const r = await ok(s, 'POST', '/api/whatsapp/lixeira', { ids, ...extra }, 200); await lixeira.aguardarLixeira(); return r; };
const excluida = async (id) => (await um('SELECT excluida_em FROM wa_conversas WHERE id = $1', [id]))?.excluida_em;
const semCartao = async (fone, extra = {}) => { // conversa da Organização sem cartão: a de um cliente
  await ok(ANA, 'POST', '/api/clientes', { nome: `Cliente ${fone.slice(-4)}`, telefone: fone.slice(2) });
  await chegar(null, { fone, ...extra });
  return conversa(fone);
};
const arquivoNoDisco = (caminho) => fs.existsSync(path.join(raiz, 'midia', caminho));

const LEITURAS = [...new Set(fs.readdirSync(SRC).flatMap((f) => (f.endsWith('.js') ? [...fs.readFileSync(path.join(SRC, f), 'utf8').matchAll(/caminho === '(\/api\/[a-z\/-]+)'/g)].map((m) => m[1]) : [])))]
  .filter((c) => !/^\/api\/(auth|publico|mcp|setup|legislacao)|\/retorno$|\/programa$/.test(c));

test('preparação: equipe, CRM, automação e transcrição ligados, e o número pessoal do Rui', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@l.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@l.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.ids.dona = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const tudo = ['ver', 'criar', 'editar', 'apagar'];
  const cargo = async (nome, papel, whatsapp) => (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome, papel_base: papel, permissoes: { ...modelo.permissoes, alcance: 'escritorio', especiais: ['atender_fila', 'conectar_whatsapp'],
    modulos: { ...modelo.permissoes.modulos, whatsapp } } })).cargo.id;
  // secretaria com cargo que tem "apagar" no WhatsApp: continua sem excluir conversa. Advogado com cargo sem "apagar": também não.
  const cargos = { cargo_tudo: await cargo('Secretaria com tudo', 'secretaria', tudo), cargo_sem_apagar: await cargo('Advogado sem apagar', 'advogado', ['ver', 'criar', 'editar']) };
  for (const [quem, s] of Object.entries(EQUIPE)) {
    if (quem === 'dona') continue;
    const m = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@l.test`,
      papel: { rui: 'estagiario', assistente: 'assistente', estagiario: 'estagiario', secretaria: 'secretaria', cargo_tudo: 'secretaria' }[quem] || 'advogado' });
    ctx.ids[quem] = m.usuario.id;
    if (quem === 'rui') ctx.senhaRui = m.senha_provisoria;
    if (cargos[quem]) await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: m.usuario.id, cargo_id: cargos[quem] });
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@l.test`, senha: m.senha_provisoria });
  }
  ctx.fluxo = (await ok(ANA, 'POST', '/api/fluxos', { nome: 'CRM' })).fluxo.id;
  await ok(ANA, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'Novo' });
  await ok(ANA, 'POST', '/api/fluxo-campos', { rotulo: 'Whatsapp', tipo: 'telefone' });
  await ok(ANA, 'PUT', '/api/crm/config', { ativo: true, fluxo_id: ctx.fluxo });
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { token: 'sk-TESTE-lixeira-0001' });
  await ok(ANA, 'PUT', '/api/agentes/provedores/openai', { aceite_nuvem: true });
  await ok(ANA, 'PUT', '/api/whatsapp/transcricao', { ligada: true });
  await ok(ANA, 'POST', '/api/google/conectar', {}, 200);
  await db.comConta(ctx.conta, async () => (await import('../src/whatsapp.js')).conectarSimulador(ctx.conta));
  ctx.org = await db.comConta(ctx.conta, async () => (await import('../src/wa-principal.js')).garantirPrincipal());
  // o número pessoal é de um estagiário de propósito: no dele, papel e cargo não contam
  await sql(`INSERT INTO wa_numeros (nome, provedor, funcao, usuario_id, conectado) VALUES ('Celular do Rui', 'simulador', 'pessoal', $1, true)`, [ctx.ids.rui]);
  ctx.pessoal = (await um(`SELECT id FROM wa_numeros WHERE funcao = 'pessoal'`)).id;
});

const FONE = '5592981110001';
const SEGREDOS = /recado reservado|falado no audio|anotacao reservada/i;
test('conversa com texto, foto, áudio e cartão: some de todos os caminhos, para todos os cargos, e o histórico fica no cartão', async () => {
  await chegar(null, { fone: FONE, nome: 'Zuleica Fictícia', texto: 'recado reservado' });
  await chegar(null, { fone: FONE, texto: '(foto)', anexo: { buf: PNG(), nome: 'exame.png', tipo: 'imagem' } });
  await chegar(null, { fone: FONE, texto: '(áudio)', anexo: { buf: OGG(), nome: 'audio.ogg', tipo: 'audio', voz: true } });
  await (await import('../src/wa-transcricao.js')).aguardarTranscricoes();
  const c = ctx.conv = await conversa(FONE);
  await ok(ANA, 'POST', `/api/whatsapp/inbox/${c.id}/notas`, { texto: 'anotacao reservada' });
  await db.comConta(ctx.conta, () => atendimento.responder(ctx.conta, c, 'andamento sigiloso do processo', { autor: 'modelo' }));
  const card = ctx.card = await um('SELECT * FROM cards WHERE conversa_id = $1', [c.id]);
  assert.ok(card, 'o contato virou cartão');
  const midias = await sql('SELECT id, caminho, tipo, transcricao_texto FROM wa_midias WHERE conversa_id = $1 ORDER BY id', [c.id]);
  assert.deepEqual(midias.map((m) => m.tipo), ['imagem', 'audio']);
  assert.equal(midias[1].transcricao_texto, 'falado no audio');
  const antes = await saidas();

  const conf = await ok(ANA, 'POST', '/api/whatsapp/lixeira/conferir', { ids: [c.id] }, 200);
  assert.deepEqual([conf.conversas, conf.com_cartao, conf.pessoais, conf.pode_ignorar, conf.dias], [1, 1, 0, false, 30]);
  const r = await excluir(EQUIPE.assistente, [c.id]);
  assert.deepEqual(r, { excluidas: 0, em_andamento: 1, recusadas: [] });
  assert.ok(await excluida(c.id));

  // API: todas as leituras do sistema, com cada pessoa
  for (const [quem, s] of Object.entries(EQUIPE)) {
    for (const rota of LEITURAS) {
      const x = await s('GET', rota);
      assert.ok(!SEGREDOS.test(x.bruto), `${quem} achou a conversa excluída em ${rota}`);
    }
    const busca = await s('GET', `/api/busca?q=${encodeURIComponent('recado reservado')}`);
    assert.deepEqual(busca.corpo.grupos || [], [], quem);
    assert.ok(!SEGREDOS.test((await s('GET', `/api/cards/${card.id}/conversa`)).bruto), `${quem}: conversa pelo cartão`);
    for (const rota of [`inbox/${c.id}`, `conversas/${c.id}`, `inbox/${c.id}/contato`, `inbox/${c.id}/card`, ...midias.map((m) => `midias/${m.id}`)]) {
      assert.equal((await s('GET', `/api/whatsapp/${rota}`)).status, 404, `${quem}: ${rota}`);
    }
    assert.equal((await s('POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: 'x' })).status >= 400, true, quem);
    const caixa = await s('GET', '/api/whatsapp/inbox');
    if (caixa.status === 200) assert.deepEqual([caixa.corpo.conversas.length, caixa.corpo.contadores.abertas, caixa.corpo.contadores.aguardando], [0, 0, 0], quem);
    const radar = await s('GET', '/api/radar');
    if (radar.status === 200) assert.ok(!radar.corpo.itens.some((i) => ['lead', 'whatsapp'].includes(i.tipo)), `${quem}: Radar`);
  }
  // banco, direto, como cada pessoa
  for (const [quem, id] of Object.entries(ctx.ids)) {
    for (const t of ['wa_conversas', 'wa_mensagens', 'wa_midias', 'wa_notas_internas', 'triagens']) assert.equal((await naPessoa(id, `SELECT count(*)::int AS n FROM ${t}`))[0].n, 0, `${quem}: ${t}`);
    assert.equal((await naPessoa(id, 'SELECT count(*)::int AS n FROM drive_fila WHERE conversa_id IS NOT NULL'))[0].n, 0, quem);
  }

  // o cartão: PDF com a conversa e a transcrição, e os dois arquivos; sem nota interna e sem o texto do processo
  const { anexos } = await ok(ANA, 'GET', `/api/cards/${card.id}`);
  assert.deepEqual(anexos.map((a) => a.titulo).sort(), ['Anexo da conversa: audio.ogg', 'Anexo da conversa: exame.png', 'Histórico da conversa do WhatsApp']);
  const { texto } = pdf.feitos.at(-1);
  assert.match(texto, /recado reservado/); assert.match(texto, /falado no audio/); assert.match(texto, /exame\.png/);
  assert.match(texto, /\[resumo do processo enviado ao cliente\]/);
  assert.doesNotMatch(texto, /sigiloso|anotacao reservada/);
  for (const a of anexos) assert.equal((await ANA('GET', `/api/documentos/${a.id}/arquivo`)).status !== 500, true);
  const docs = await sql('SELECT cliente_id, assinado, caminho_disco, tamanho_bytes FROM documentos_arquivos WHERE card_id = $1', [card.id]);
  for (const d of docs) { assert.equal(d.cliente_id, null); assert.equal(fs.statSync(path.join(raiz, 'docs', d.caminho_disco)).size, d.tamanho_bytes); }

  // nada saiu pelo WhatsApp, e a auditoria não diz com quem foi
  assert.deepEqual(await saidas(), antes);
  const trilha = (await sql(`SELECT * FROM auditoria WHERE acao = 'whatsapp.lixeira_excluir'`));
  assert.equal(trilha.length, 1);
  assert.deepEqual([trilha[0].usuario_id, trilha[0].entidade, trilha[0].entidade_id, trilha[0].depois], [ctx.ids.assistente, 'wa_numero', String(ctx.org), { conversas: 1, com_historico: true }]);
});

test('só o dono vê a lixeira do escritório e restaura; tudo volta igual', async () => {
  const { id } = ctx.conv;
  for (const [quem, s] of Object.entries(EQUIPE)) {
    const l = await s('GET', '/api/whatsapp/lixeira');
    assert.deepEqual((l.corpo.conversas || []).map((c) => c.id), quem === 'dona' ? [id] : [], quem);
    if (quem !== 'dona') for (const [m, rota] of [['POST', `${id}/restaurar`], ['DELETE', `${id}`]]) assert.equal((await s(m, `/api/whatsapp/lixeira/${rota}`, {})).status, 404, `${quem} ${rota}`);
  }
  const [item] = (await ok(ANA, 'GET', '/api/whatsapp/lixeira')).conversas;
  assert.deepEqual([item.nome, item.mensagens, item.excluida_por_nome, item.pessoal], ['Zuleica Fictícia', 5, 'Pessoa assistente', false]);
  assert.equal(new Date(item.apagar_em) - new Date(item.excluida_em), 30 * DIA);

  const foto = async () => ({ conv: await um('SELECT * FROM wa_conversas WHERE id = $1', [id]), msgs: await sql('SELECT * FROM wa_mensagens WHERE conversa_id = $1 ORDER BY id', [id]),
    midias: await sql('SELECT * FROM wa_midias WHERE conversa_id = $1 ORDER BY id', [id]), notas: await sql('SELECT * FROM wa_notas_internas WHERE conversa_id = $1', [id]), leads: await sql('SELECT * FROM leads') });
  const na = await foto();
  await ok(ANA, 'POST', `/api/whatsapp/lixeira/${id}/restaurar`, {}, 200);
  const de = await foto();
  // igual ao que era antes de excluir: só o que marca a exclusão muda
  const limpa = (f) => ({ ...f, conv: { ...f.conv, excluida_em: null, excluida_por: null } });
  assert.deepEqual(de, limpa(na));
  for (const k of ['nao_lidas', 'status', 'setor_id', 'responsavel_id', 'lead_id', 'ultima_entrada_em']) assert.deepEqual(de.conv[k], ctx.conv[k], k);
  const aberta = await ok(ANA, 'GET', `/api/whatsapp/inbox/${id}`);
  assert.match(JSON.stringify(aberta), /recado reservado/);
  assert.equal((await ANA('GET', `/api/whatsapp/midias/${de.midias[0].id}`)).status, 200);
  assert.equal((await ANA('POST', `/api/whatsapp/lixeira/${id}/restaurar`, {})).status, 404);
});

test('depois de 30 dias a rotina apaga de vez, do banco e do disco; o arquivo que outra conversa usa fica', async () => {
  const { id } = ctx.conv;
  // a mesma foto chegou de outra pessoa
  await chegar(null, { fone: '5592981110002', nome: 'Outra Pessoa', texto: 'mesma foto', anexo: { buf: PNG(), nome: 'igual.png', tipo: 'imagem' } });
  const [imagem, audio] = await sql('SELECT caminho FROM wa_midias WHERE conversa_id = $1 ORDER BY id', [id]);
  assert.ok(await quantos('drive_fila WHERE conversa_id = $1', [id]) > 0, 'a foto estava na fila do Drive');
  await sql(`INSERT INTO triagens (conversa_id) VALUES ($1)`, [id]);
  await sql(`INSERT INTO wa_mensagens_edicoes (mensagem_id, texto_anterior) SELECT min(id), 'recado reservado antigo' FROM wa_mensagens WHERE conversa_id = $1`, [id]);
  await sql(`INSERT INTO wa_mensagens_chaves (mensagem_id, chave) SELECT min(id), '\\x01' FROM wa_mensagens WHERE conversa_id = $1`, [id]);
  const pdfs = pdf.feitos.length; const antes = await saidas();
  await excluir(ANA, [id]);
  assert.equal(pdf.feitos.length, pdfs + 1);
  // os anexos que o cartão já tinha não se repetem
  assert.equal(await quantos(`documentos_arquivos WHERE card_id = $1 AND titulo LIKE 'Anexo%'`, [ctx.card.id]), 2);
  assert.equal(await quantos(`drive_fila WHERE conversa_id = $1`, [id]) > 0, true);

  assert.equal((await lixeira.rodadaLixeira({ agora: new Date(Date.now() + 29 * DIA) })).apagadas, 0);
  assert.ok(await excluida(id), 'com 29 dias ainda está lá');
  assert.equal((await lixeira.rodadaLixeira({ agora: new Date(Date.now() + 30 * DIA + 60000) })).apagadas, 1);
  for (const t of ['wa_mensagens', 'wa_midias', 'wa_notas_internas', 'triagens', 'drive_fila']) assert.equal(await quantos(`${t} WHERE conversa_id = $1`, [id]), 0, t);
  assert.equal(await quantos('wa_conversas WHERE id = $1', [id]), 0);
  for (const t of ['wa_mensagens_edicoes', 'wa_mensagens_chaves']) assert.equal(await quantos(`${t} x WHERE NOT EXISTS (SELECT 1 FROM wa_mensagens m WHERE m.id = x.mensagem_id)`), 0, t);
  assert.equal(await quantos(`wa_mensagens_edicoes WHERE texto_anterior LIKE 'recado%'`), 0);
  assert.deepEqual([arquivoNoDisco(imagem.caminho), arquivoNoDisco(audio.caminho)], [true, false]);
  // o cartão continua, com o histórico; o contato também, sem o que ele escreveu
  assert.equal((await ok(ANA, 'GET', `/api/cards/${ctx.card.id}`)).anexos.length, 4);
  const lead = await um('SELECT * FROM leads WHERE id = $1', [ctx.conv.lead_id]);
  assert.deepEqual([lead.nome, lead.mensagem, lead.resumo, lead.situacao], ['Zuleica Fictícia', null, null, 'arquivado']);
  // o que sobra não tem nome, telefone nem texto
  const marca = await um('SELECT * FROM wa_conversas_apagadas');
  assert.doesNotMatch(JSON.stringify(marca), /Zuleica|81110001|recado/);
  assert.deepEqual(marca.arquivos, []);
  assert.deepEqual(await saidas(), { ...antes, mensagens: antes.mensagens - 1 - 1 }, 'só saíram as duas mensagens da conversa apagada');
});

test('mensagem de antes da exclusão não recria a conversa apagada; a nova recria, sem outro lead e sem saudação repetida', async () => {
  const leads = await quantos('leads'); const cartoes = await quantos('cards');
  // atrasada, e a repetição (mesmo código) de uma que estava lá, sem hora
  assert.deepEqual(await chegar(null, { fone: FONE, texto: 'atrasada', quando: new Date(Date.now() - DIA), recuperada: true }), { acao: 'apagada' });
  const repetida = await atendimento.receber(ctx.conta, { jid: `${FONE}@s.whatsapp.net`, numero: FONE, texto: 'recado reservado', waId: 'W1' });
  assert.deepEqual(repetida, { acao: 'apagada' });
  const doCelular = await atendimento.registrarDoCelular(ctx.conta, { jid: `${FONE}@s.whatsapp.net`, numero: FONE, texto: 'antiga', waId: 'C1', quando: new Date(Date.now() - DIA) });
  assert.deepEqual(doCelular, { acao: 'apagada' });
  assert.equal(await conversa(FONE), undefined);
  const antes = await saidas();
  const r = await chegar(null, { fone: FONE, nome: 'Zuleica Fictícia', texto: 'voltei' });
  assert.equal(r.acao, 'lead');
  assert.equal(r.resposta, undefined, 'a saudação já tinha saído há pouco');
  const nova = await conversa(FONE);
  assert.equal(nova.lead_id, ctx.conv.lead_id);
  assert.deepEqual([await quantos('leads'), await quantos('cards')], [leads, cartoes]);
  assert.deepEqual(await saidas(), antes);
  assert.equal((await um('SELECT situacao FROM leads WHERE id = $1', [nova.lead_id])).situacao, 'novo');
});

test('contato escreve de novo: a conversa sai da lixeira, até com mensagem escrita antes da exclusão que o Rito ainda não tinha', async () => {
  const fone = '5592981110003';
  const c = await semCartao(fone, { texto: 'primeira', waId: 'REPETIDA' });
  assert.deepEqual(await excluir(EQUIPE.advogado, [c.id]), { excluidas: 1, em_andamento: 0, recusadas: [] });
  const antes = await saidas();
  // repetição da que o Rito já tinha: nada muda
  assert.deepEqual(await chegar(null, { fone, texto: 'primeira', waId: 'REPETIDA', recuperada: true }), { duplicada: true });
  assert.ok(await excluida(c.id));
  // o que a equipe escreveu no celular antes da exclusão, e só chegou agora, fica guardado lá: não é recado de cliente
  const velha = await atendimento.registrarDoCelular(ctx.conta, { jid: c.jid, numero: fone, texto: 'da equipe, antes', waId: 'C0', quando: new Date(Date.now() - 7200000) });
  assert.equal(velha.acao, 'lixeira');
  assert.ok(await excluida(c.id));
  // a conexão tinha caído, o contato escreveu, alguém excluiu sem ver, e a mensagem chegou depois: volta, não lida e na fila, sem enviar nada
  const naoLidas = (await conversa(fone)).nao_lidas;
  const r = await chegar(null, { fone, texto: 'escrita antes', quando: new Date(Date.now() - 3600000), recuperada: true });
  assert.equal(r.acao, 'recuperada');
  assert.equal(await excluida(c.id), null);
  const naLista = (await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.id === c.id);
  assert.ok(naLista);
  const depois = await conversa(fone);
  assert.deepEqual([depois.nao_lidas, !!depois.aguardando_equipe_desde], [naoLidas + 1, true]);
  assert.deepEqual(await saidas(), antes);
  await excluir(ANA, [c.id]);
  await chegar(null, { fone, texto: 'escrita depois' });
  assert.equal(await excluida(c.id), null);
  // a equipe escreve pelo celular: volta
  await excluir(ANA, [c.id]);
  assert.equal((await atendimento.registrarDoCelular(ctx.conta, { jid: c.jid, numero: fone, texto: 'pelo celular', waId: 'C2' })).acao, 'celular');
  assert.equal(await excluida(c.id), null);
});

test('mensagem que chega com a janela de confirmação aberta: aquela conversa não sai, e as outras saem', async () => {
  const a = await semCartao('5592981110021'); const b = await semCartao('5592981110022');
  await chegar(null, { fone: '5592981110023', nome: 'Com Cartão' }); const c = await conversa('5592981110023');
  const { ate_mensagem } = await ok(ANA, 'POST', '/api/whatsapp/lixeira/conferir', { ids: [a.id, b.id, c.id] }, 200);
  await chegar(null, { fone: '5592981110021', texto: 'é urgente' }); await chegar(null, { fone: '5592981110023', texto: 'também' });
  const r = await excluir(ANA, [a.id, b.id, c.id], { ate_mensagem });
  assert.deepEqual([r.excluidas, r.em_andamento, r.recusadas.map((x) => x.id)], [1, 0, [a.id, c.id]]);
  assert.match(r.recusadas[0].motivo, /mensagem nova/);
  assert.deepEqual([await excluida(a.id), !!(await excluida(b.id)), await excluida(c.id)], [null, true, null]);
});

test('quem exclui no escritório: dono, advogado e assistente; estagiário e secretaria não, mesmo com cargo que apaga', async () => {
  const c = await semCartao('5592981110004');
  for (const [quem, pode] of Object.entries({ estagiario: false, secretaria: false, cargo_tudo: false, cargo_sem_apagar: false, rui: false, advogado: true, assistente: true, dona: true })) {
    const r = await EQUIPE[quem]('POST', '/api/whatsapp/lixeira', { ids: [c.id] });
    assert.equal(r.status, pode ? 200 : 403, `${quem}: ${JSON.stringify(r.corpo)}`);
    assert.equal(!!(await excluida(c.id)), pode, quem);
    if (pode) await ok(ANA, 'POST', `/api/whatsapp/lixeira/${c.id}/restaurar`, {}, 200);
  }
  assert.equal((await ANA('POST', '/api/whatsapp/lixeira', { ids: [] })).status, 400);
  // várias de uma vez, e a que não existe é recusada sem atrapalhar as outras
  const outra = await semCartao('5592981110005');
  const r = await excluir(ANA, [c.id, outra.id, 999999]);
  assert.deepEqual([r.excluidas, r.recusadas.map((x) => x.id)], [2, [999999]]);
  // outro escritório: não vê, não restaura, não apaga
  for (const [m, rota] of [['POST', `${c.id}/restaurar`], ['DELETE', `${c.id}`]]) assert.equal((await BIA(m, `/api/whatsapp/lixeira/${rota}`, {})).status, 404);
  assert.deepEqual((await ok(BIA, 'GET', '/api/whatsapp/lixeira')).conversas, []);
  assert.equal((await BIA('POST', '/api/whatsapp/lixeira', { ids: [ctx.conv.id] })).corpo.excluidas, 0);
  // "Apagar agora"
  await ok(ANA, 'DELETE', `/api/whatsapp/lixeira/${c.id}`, undefined, 200);
  assert.equal(await quantos('wa_conversas WHERE id = $1', [c.id]), 0);
  assert.equal(await quantos(`auditoria WHERE acao = 'whatsapp.lixeira_apagar_agora'`), 1);
});

test('PDF falhou, está desligado ou chegou mensagem no meio: avisa e nada se perde', async () => {
  const fone = '5592981110006';
  await chegar(null, { fone, nome: 'Contato Seis', texto: 'com cartão' });
  const c = await conversa(fone); const card = await um('SELECT id FROM cards WHERE conversa_id = $1', [c.id]);
  const docs = () => quantos('documentos_arquivos WHERE card_id = $1', [card.id]);
  const noDisco = () => fs.readdirSync(path.join(raiz, 'docs', `conta-${ctx.conta}`)).length;
  const arquivos = noDisco();
  const aviso = async () => (await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.id === c.id)?.exclusao_aviso;

  pdf.disponivel = false;
  const r = await excluir(ANA, [c.id]);
  assert.deepEqual([r.excluidas, r.em_andamento, r.recusadas.length], [0, 0, 1]);
  assert.match(r.recusadas[0].motivo, /Nada foi excluído/);
  pdf.disponivel = true;

  pdf.erro = Object.assign(new Error('travou'), { status: 500 });
  await excluir(ANA, [c.id]);
  assert.equal(await excluida(c.id), null);
  assert.match(await aviso(), /Nada foi excluído/);
  // fila de impressão cheia: o pedido espera a vez, sem aviso
  pdf.erro = Object.assign(new Error('cheia'), { status: 503 });
  await excluir(ANA, [c.id]);
  assert.deepEqual([await excluida(c.id), await aviso()], [null, null]);
  assert.match((await excluir(ANA, [c.id])).recusadas[0].motivo, /em andamento/);
  await sql('UPDATE wa_conversas SET exclusao_pedida_em = NULL, exclusao_tentar_em = NULL WHERE id = $1', [c.id]);
  pdf.erro = null;

  pdf.durante = async () => { pdf.durante = null; await chegar(null, { fone, texto: 'chegou no meio' }); };
  await excluir(ANA, [c.id]);
  assert.equal(await excluida(c.id), null);
  assert.match(await aviso(), /mensagem nova/);
  assert.deepEqual([await docs(), noDisco()], [0, arquivos], 'nenhum documento pela metade');
  await ok(ANA, 'DELETE', `/api/whatsapp/lixeira/${c.id}/aviso`, undefined, 200);
  assert.equal(await aviso(), null);
  // o servidor reiniciou antes de gravar o histórico: a rotina termina o pedido
  await sql('UPDATE wa_conversas SET exclusao_pedida_em = now(), exclusao_pedida_por = $2 WHERE id = $1', [c.id, ctx.ids.dona]);
  await lixeira.rodadaLixeira();
  assert.ok(await excluida(c.id));
  assert.equal(await docs(), 1);
});

test('com cartão: mensagem recuperada, escrita antes do pedido mas que chegou depois dele, também cancela a exclusão', async () => {
  const fone = '5592981110031';
  await chegar(null, { fone, nome: 'Contato Trinta e Um', texto: 'com cartão' });
  const c = await conversa(fone);
  pdf.erro = Object.assign(new Error('cheia'), { status: 503 }); // o pedido fica esperando a vez
  await excluir(ANA, [c.id]);
  pdf.erro = null;
  await chegar(null, { fone, texto: 'escrita com a conexão caída', quando: new Date(Date.now() - 3600000), recuperada: true });
  await sql('UPDATE wa_conversas SET exclusao_tentar_em = NULL WHERE id = $1', [c.id]);
  await lixeira.rodadaLixeira();
  assert.equal(await excluida(c.id), null);
  assert.match((await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.find((x) => x.id === c.id).exclusao_aviso, /mensagem nova/);
  await excluir(ANA, [c.id]); // a pessoa viu e pediu de novo
  assert.ok(await excluida(c.id));
});

test('contato com a conversa na lixeira: assumir, marcar respondido e virar cliente não mostram nem copiam o que ele escreveu', async () => {
  const novo = async (fone, texto) => { await chegar(null, { fone, nome: 'Contato Lead', texto }); const c = await conversa(fone); assert.ok(c.lead_id); return c; };
  const c = await novo('5592981110032', 'segredo do contato');
  await sql("UPDATE leads SET resumo = 'segredo resumido' WHERE id = $1", [c.lead_id]);
  assert.match((await ok(EQUIPE.secretaria, 'POST', `/api/leads/${c.lead_id}/assumir`, {}, 200)).lead.mensagem, /segredo/, 'fora da lixeira, como sempre');
  await excluir(ANA, [c.id]);
  assert.ok(await excluida(c.id));
  for (const acao of ['assumir', 'respondido']) {
    const { lead } = await ok(EQUIPE.secretaria, 'POST', `/api/leads/${c.lead_id}/${acao}`, {}, 200);
    assert.deepEqual([lead.id, lead.mensagem, lead.resumo, lead.wa_contato_id], [c.lead_id, null, null, null], acao);
  }
  const { cliente } = await ok(ANA, 'POST', `/api/leads/${c.lead_id}/cliente`, {}, 201);
  assert.equal(cliente.observacoes, null);
  // com a conversa na lista, o primeiro contato continua indo para a ficha
  const d = await novo('5592981110033', 'primeiro recado');
  assert.match((await ok(ANA, 'POST', `/api/leads/${d.lead_id}/cliente`, {}, 201)).cliente.observacoes, /primeiro recado/);
});

test('lembretes pendentes da conversa são cancelados, não voltam sozinhos, e voltam se a conversa voltar', async () => {
  const fone = '5592981110007';
  const c = await semCartao(fone);
  await sql('UPDATE clientes SET whatsapp_autorizado = true WHERE id = $1', [c.cliente_id]);
  await sql(`INSERT INTO compromissos (tipo, titulo, cliente_id, inicio) VALUES ('audiencia', 'Audiência', $1, now() + interval '3 hours')`, [c.cliente_id]);
  const enfileirar = () => db.comConta(ctx.conta, () => secretaria.enfileirarLembretes());
  await sql(`UPDATE compromissos SET tipo = 'atendimento', inicio = now() + interval '2 hours'`);
  await sql(`INSERT INTO secretaria_config (dados) VALUES ('{}') ON CONFLICT DO NOTHING`).catch(() => {});
  await enfileirar();
  const fila = () => sql('SELECT situacao, erro FROM wa_fila WHERE cliente_id = $1 ORDER BY id', [c.cliente_id]);
  assert.deepEqual((await fila()).map((f) => f.situacao), ['pendente']);
  assert.equal((await ok(ANA, 'POST', '/api/whatsapp/lixeira/conferir', { ids: [c.id] }, 200)).lembretes, 1);
  await excluir(ANA, [c.id]);
  await enfileirar();
  assert.deepEqual(await fila(), [{ situacao: 'cancelada', erro: 'Conversa excluída.' }]);
  await ok(ANA, 'POST', `/api/whatsapp/lixeira/${c.id}/restaurar`, {}, 200);
  await enfileirar();
  assert.deepEqual((await fila()).map((f) => f.situacao), ['cancelada', 'pendente']);
  await sql(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'fim do teste' WHERE situacao = 'pendente'`);
});

test('número pessoal: só a própria pessoa exclui, vê a lixeira e restaura, mesmo sendo estagiário', async () => {
  const fone = '5592981110008';
  await chegar(ctx.pessoal, { fone, nome: 'Amigo do Rui', texto: 'recado reservado' });
  const c = await conversa(fone, ctx.pessoal);
  for (const [quem, s] of Object.entries(EQUIPE)) {
    if (quem === 'rui') continue;
    const r = await s('POST', '/api/whatsapp/lixeira', { ids: [c.id] });
    assert.ok(r.status === 200 ? r.corpo.excluidas === 0 && r.corpo.recusadas[0].motivo === 'Conversa não encontrada.' : r.status === 403, quem);
  }
  assert.deepEqual((await ok(RUI, 'POST', '/api/whatsapp/lixeira/conferir', { ids: [c.id] }, 200)).pode_ignorar, true);
  assert.equal((await excluir(RUI, [c.id])).excluidas, 1);
  assert.ok(!(await ok(ANA, 'GET', '/api/whatsapp/lixeira')).conversas.some((x) => x.id === c.id), 'nem o dono vê');
  for (const [m, rota] of [['POST', `${c.id}/restaurar`], ['DELETE', `${c.id}`]]) assert.equal((await ANA(m, `/api/whatsapp/lixeira/${rota}`, {})).status, 404);
  assert.deepEqual((await ok(RUI, 'GET', '/api/whatsapp/lixeira')).conversas.map((x) => [x.id, x.pessoal]), [[c.id, true]]);
  const trilha = await um(`SELECT * FROM auditoria WHERE acao = 'whatsapp.lixeira_excluir' AND entidade_id = $1`, [String(ctx.pessoal)]);
  assert.doesNotMatch(JSON.stringify(trilha), /Amigo|81110008|recado/);
  await ok(RUI, 'POST', `/api/whatsapp/lixeira/${c.id}/restaurar`, {}, 200);
  ctx.doRui = c.id;
});

test('número pessoal: mensagem atrasada que o Rito não tinha também traz a conversa de volta, e só para a pessoa', async () => {
  const fone = '5592981110041';
  await chegar(ctx.pessoal, { fone, nome: 'Pessoal Atrasado', texto: 'oi' });
  const c = await conversa(fone, ctx.pessoal);
  await excluir(RUI, [c.id]);
  assert.ok(await excluida(c.id));
  await chegar(ctx.pessoal, { fone, texto: 'escrita antes', quando: new Date(Date.now() - 3600000), recuperada: true });
  assert.equal(await excluida(c.id), null);
  assert.ok((await ok(RUI, 'GET', '/api/whatsapp/inbox')).conversas.some((x) => x.id === c.id));
  assert.ok(!(await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.some((x) => x.id === c.id));
});

test('ignorar: opção à parte, nunca para cliente ou lead; guarda só a contagem; desfazer; virou cliente, deixa de ser', async () => {
  const fone = '5592981110009';
  await chegar(ctx.pessoal, { fone, nome: 'Propaganda', texto: 'promoção' });
  const c = await conversa(fone, ctx.pessoal);
  await excluir(RUI, [c.id], { ignorar: true });
  const antes = await quantos('wa_mensagens'); const midias = await quantos('wa_midias');
  for (const texto of ['outra promoção', 'mais uma']) assert.deepEqual(await chegar(ctx.pessoal, { fone, texto, anexo: { buf: PNG(9), nome: 'p.png', tipo: 'imagem' } }), { acao: 'ignorado' });
  assert.deepEqual([await quantos('wa_mensagens'), await quantos('wa_midias')], [antes, midias]);
  assert.ok(await excluida(c.id), 'ignorado não tira da lixeira');
  const [i] = (await ok(RUI, 'GET', '/api/whatsapp/ignorados')).ignorados;
  assert.deepEqual([i.nome, i.mensagens, !!i.ultima_em], ['Propaganda', 2, true]);
  assert.doesNotMatch(JSON.stringify(await sql('SELECT * FROM wa_ignorados')), /promoção/);
  for (const [quem, s] of Object.entries(EQUIPE)) if (quem !== 'rui') {
    assert.deepEqual((await s('GET', '/api/whatsapp/ignorados')).corpo.ignorados || [], [], quem);
    assert.equal((await s('DELETE', `/api/whatsapp/ignorados/${i.id}`)).status, 404, quem);
  }
  // vale por número: na Organização o mesmo contato entra normalmente (e vira lead)
  assert.equal((await chegar(null, { fone: '5592981110010', texto: 'oi' })).acao, 'lead');
  // desfazer
  await ok(RUI, 'DELETE', `/api/whatsapp/ignorados/${i.id}`, undefined, 200);
  await chegar(ctx.pessoal, { fone, texto: 'agora chega' });
  assert.equal(await excluida(c.id), null);
  // ignora de novo e o contato vira cliente: volta a entrar
  await excluir(RUI, [c.id], { ignorar: true });
  await ok(ANA, 'POST', '/api/clientes', { nome: 'Virou Cliente', telefone: fone.slice(2) });
  assert.deepEqual((await ok(RUI, 'GET', '/api/whatsapp/ignorados')).ignorados, []);
  assert.equal((await chegar(ctx.pessoal, { fone, texto: 'sou cliente' })).acao, 'pessoal');
  assert.equal(await excluida(c.id), null);
  // cliente, lead e conversa com cartão: não se ignora
  assert.equal((await RUI('POST', '/api/whatsapp/lixeira', { ids: [c.id], ignorar: true })).status, 409);
  const lead = await conversa('5592981110010');
  assert.equal((await ANA('POST', '/api/whatsapp/lixeira', { ids: [lead.id], ignorar: true })).status, 409);
  assert.equal(await excluida(lead.id), null);
});

test('saída da pessoa: número pessoal desligado e conversas na lixeira dela, com histórico das que têm cartão; se volta, ela restaura', async () => {
  const fone = '5592981110011';
  await chegar(ctx.pessoal, { fone, nome: 'Indicado do Rui', texto: 'caso indicado' });
  const comCartao = await conversa(fone, ctx.pessoal);
  await sql(`INSERT INTO cards (fluxo_id, fase_id, titulo, conversa_id) SELECT $1, min(id), 'Indicado do Rui', $2 FROM fluxo_fases WHERE fluxo_id = $1`, [ctx.fluxo, comCartao.id]);
  const card = await um('SELECT id FROM cards WHERE conversa_id = $1', [comCartao.id]);
  const antes = await saidas();
  // o PDF falha na hora: a pessoa sai do mesmo jeito, e a conversa com cartão espera o histórico
  pdf.erro = Object.assign(new Error('travou'), { status: 500 });
  const r = await ok(ANA, 'PATCH', `/api/equipe/${ctx.ids.rui}`, { ativo: false }, 200);
  assert.deepEqual(r.numero_pessoal, { com_historico: 1, aparelho_encerrado: true });
  await lixeira.aguardarLixeira();
  assert.deepEqual(await um('SELECT ativo, conectado FROM wa_numeros WHERE id = $1', [ctx.pessoal]), { ativo: false, conectado: false });
  assert.ok(await excluida(ctx.doRui));
  assert.equal(await excluida(comCartao.id), null);
  assert.ok(!(await ok(ANA, 'GET', '/api/whatsapp/inbox')).conversas.some((c) => c.id === comCartao.id));
  pdf.erro = null;
  await sql('UPDATE wa_conversas SET exclusao_tentar_em = now() WHERE id = $1', [comCartao.id]);
  await lixeira.rodadaLixeira();
  assert.ok(await excluida(comCartao.id));
  assert.equal(await quantos(`documentos_arquivos WHERE card_id = $1 AND titulo LIKE 'Histórico%'`, [card.id]), 1);
  assert.deepEqual(await saidas(), antes);

  // volta dentro do prazo
  await ok(ANA, 'PATCH', `/api/equipe/${ctx.ids.rui}`, { ativo: true }, 200);
  await ok(RUI, 'POST', '/api/auth/entrar', { email: 'rui@l.test', senha: ctx.senhaRui });
  const ids = (await naPessoa(ctx.ids.rui, 'SELECT id FROM wa_conversas WHERE numero_id = $1', [ctx.pessoal])).map((c) => c.id);
  assert.deepEqual(ids, [], 'nada volta sozinho');
  await lixeira.rodadaLixeira();
  assert.ok(await excluida(ctx.doRui), 'a rotina não mexe no que está na lixeira de quem voltou');
  assert.ok((await ok(RUI, 'GET', '/api/whatsapp/lixeira')).conversas.some((c) => c.id === ctx.doRui));
  await ok(RUI, 'POST', `/api/whatsapp/lixeira/${ctx.doRui}/restaurar`, {}, 200);
  await lixeira.rodadaLixeira();
  assert.equal(await excluida(ctx.doRui), null);
});

test('LGPD: a exportação não traz a conversa da lixeira; a anonimização alcança a que ainda está lá', async () => {
  const c = await semCartao('5592981110013', { texto: 'segredo do titular' });
  await excluir(ANA, [c.id]);
  const pacote = await ok(ANA, 'GET', `/api/clientes/${c.cliente_id}/exportar`);
  assert.deepEqual(pacote.conversas_whatsapp, []);
  assert.ok(!('aviso' in pacote), 'o aviso é da tela, não do arquivo');
  await ok(ANA, 'POST', `/api/clientes/${c.cliente_id}/anonimizar`, { confirmar: true });
  assert.ok(await excluida(c.id));
  assert.equal(await quantos(`wa_mensagens WHERE conversa_id = $1 AND texto LIKE '%segredo%'`, [c.id]), 0);
  assert.doesNotMatch(JSON.stringify(await um('SELECT * FROM wa_conversas WHERE id = $1', [c.id])), /81110013/);
});

test('automação não escreve para conversa na lixeira, e a exclusão não conhece nenhuma função de envio', async () => {
  for (const f of ['wa-lixeira.js', 'wa-historico.js', 'rotas-lixeira.js']) {
    const codigo = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    assert.doesNotMatch(codigo, /whatsapp\.js'|wa-provedores|wa-numeros|enviarTexto|enviarMidia|editarTexto|responder\(|respostaDaEquipe/, f);
  }
  const c = await semCartao('5592981110012', { texto: 'quero saber' });
  await sql('UPDATE clientes SET whatsapp_autorizado = true WHERE id = $1', [c.cliente_id]);
  await sql('UPDATE wa_numeros SET envia_automacao = true WHERE id = $1', [ctx.org]);
  await excluir(ANA, [c.id]);
  const antes = await saidas();
  const { automacao } = await ok(ANA, 'POST', '/api/automacoes', { fluxo_id: ctx.fluxo, nome: 'Escreve ao criar', gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'whatsapp', numero_id: ctx.org, texto: 'olá automático' }] });
  await ok(ANA, 'PATCH', `/api/automacoes/${automacao.id}`, { ativa: true });
  await sql(`INSERT INTO cards (fluxo_id, fase_id, titulo, cliente_id) SELECT $1, min(id), 'Outro', $2 FROM fluxo_fases WHERE fluxo_id = $1`, [ctx.fluxo, c.cliente_id]);
  const card = await um('SELECT max(id) AS id FROM cards');
  await sql(`INSERT INTO automacao_execucoes (automacao_id, card_id, evento, acoes, alvo) SELECT id, $2, '{"tipo":"card_criado"}', acoes, 'card:teste' FROM automacoes WHERE id = $1`, [automacao.id, card.id]);
  await (await import('../src/automacoes.js')).rodadaAutomacoes();
  assert.match((await um('SELECT erro FROM automacao_execucoes WHERE automacao_id = $1 ORDER BY id DESC LIMIT 1', [automacao.id])).erro, /nunca escreveu/);
  assert.deepEqual(await saidas(), antes);
  assert.ok(await excluida(c.id));
});
