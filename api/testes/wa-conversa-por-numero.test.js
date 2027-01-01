// Etapa 2 da reorganização do WhatsApp (migração 835): cada conversa pertence a um número do escritório, e o número
// principal vira a "Organização" na lista. O banco nasce no formato anterior (até a 834), recebe dados inventados e só então
// a 835 roda. Sem rede e sem credencial: o 'baileys' é trocado por testes/baileys-falso.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { falso } from './baileys-falso.mjs';

registerHooks({
  resolve(nome, contexto, proximo) {
    return nome === 'baileys' ? { url: new URL('./baileys-falso.mjs', import.meta.url).href, shortCircuit: true } : proximo(nome, contexto);
  },
});

const MIGRACOES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migracoes');
const ATUAL = '835_wa_conversa_por_numero.sql';
let pglite, socket, servidor, base, db, wa, atendimento, migrar, raiz;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}
async function ok(s, metodo, caminho, corpo) {
  const r = await s(metodo, caminho, corpo);
  assert.ok(r.status === 200 || r.status === 201, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
async function recusa(s, metodo, caminho, corpo, status, texto) {
  const r = await s(metodo, caminho, corpo);
  assert.equal(r.status, status, `${metodo} ${caminho}: ${JSON.stringify(r.corpo)}`);
  if (texto) assert.match(r.corpo.erro, texto);
}
const A = sessao(); const B = sessao(); const C = sessao();
const PESSOAS = { advogado: sessao(), escritorio: sessao(), equipe_fila: sessao(), equipe: sessao(), meus_fila: sessao(), meus: sessao() };
const ctx = { ids: {}, conv: {} };
const naConta = (conta) => (t, v) => db.comConta(conta, () => db.linhas(t, v));
const sql = (t, v) => naConta(ctx.conta)(t, v);
const um = async (t, v) => (await sql(t, v))[0];
const contaDe = async (nome) => (await db.banco().query('SELECT id FROM contas WHERE nome = $1', [nome])).rows[0].id;

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-numero-'));
  for (const p of ['sessoes', 'midia', 'migracoes']) fs.mkdirSync(path.join(raiz, p));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', WA_RITMO: '0', IA_PROVEDOR: 'nenhum',
    WA_PASTA: path.join(raiz, 'sessoes'), WA_MIDIA_PASTA: path.join(raiz, 'midia'), LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'),
  });
  delete process.env.DATAJUD_API_KEY;
  db = await import('../src/db.js');
  db.abrirBanco();
  ({ migrar } = await import('../src/migrar.js'));
  // o banco como estava no ar: tudo até a 834
  for (const f of fs.readdirSync(MIGRACOES)) if (f < ATUAL) fs.copyFileSync(path.join(MIGRACOES, f), path.join(raiz, 'migracoes', f));
  await migrar(path.join(raiz, 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  wa = await import('../src/whatsapp.js');
  atendimento = await import('../src/atendimento.js');
});

after(async () => {
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'AUTOMACAO_WA_INTERVALO_S']) delete process.env[k];
  process.env.WHATSAPP_PROVEDOR = 'simulador';
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});

// ---------- o que "chega" do WhatsApp ----------
let seq = 0;
const novoFone = () => `55929${String(81000000 + ++seq)}`;
const novoId = () => `MSG${String(++seq).padStart(6, '0')}`;
const jidDe = (fone) => `${fone}@s.whatsapp.net`;
const msg = ({ fone, jid = jidDe(fone), id = novoId(), texto = 'Olá', em = new Date(), doCelular = false, message, chave = {} }) => ({
  key: { remoteJid: jid, fromMe: doCelular, id, ...chave }, pushName: doCelular ? 'Escritório de Teste' : 'Contato',
  messageTimestamp: Math.floor(em.getTime() / 1000), message: message || { conversation: texto },
});
const chegar = (m, type = 'notify') => falso.sock.ev.emit('messages.upsert', { messages: [m].flat(), type });
const editar = ({ fone, id, texto, doCelular = false }) => falso.sock.ev.emit('messages.update', [{ key: { remoteJid: jidDe(fone), fromMe: doCelular, id },
  update: { message: { editedMessage: { message: { conversation: texto } } }, messageTimestamp: Math.floor(Date.now() / 1000) } }]);
async function ate(condicao, oQue, ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
const respiro = () => new Promise((r) => setTimeout(r, 250)); // para provar que algo NÃO aconteceu
const noNumero = (waId, numeroId) => um('SELECT m.*, c.jid, c.numero_id FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1 AND c.numero_id = $2', [waId, numeroId]);
const gravada = (waId, numeroId = ctx.org) => ate(() => noNumero(waId, numeroId), `mensagem ${waId} gravada`);
const conversas = (fone) => sql('SELECT * FROM wa_conversas WHERE numero = $1 ORDER BY id', [fone]);
const peloNumero = (numeroId, { fone, texto = 'Olá', id = novoId(), nome = 'Contato', quando = null, recuperada = false }) =>
  atendimento.receber(ctx.conta, { jid: jidDe(fone), numero: fone, nome, texto, waId: id, quando, recuperada }, { numeroId });

// tudo o que as tabelas do WhatsApp guardam, menos o número da conversa (o que muda) e a lista de números
const fotografia = async (conta) => {
  const l = naConta(conta);
  const tabela = async (t, ordem = 'id') => (await l(`SELECT to_jsonb(x) - 'numero_id' AS j FROM ${t} x ORDER BY ${ordem}`)).map((x) => x.j);
  // o limite de pessoais por QR (838) nasce com o padrão, igual para todos; as colunas da lixeira (837) nascem vazias: sem valor, não contam como mudança
  const semLixeira = (c) => Object.fromEntries(Object.entries(c).filter(([k, v]) => !(v === null && /^(excluida|exclusao)_/.test(k))));
  return { conversas: (await tabela('wa_conversas')).map(semLixeira), mensagens: await tabela('wa_mensagens'), midias: await tabela('wa_midias'), edicoes: await tabela('wa_mensagens_edicoes'),
    chaves: await tabela('wa_mensagens_chaves', 'mensagem_id'), conexoes: (await tabela('wa_conexoes', 'conta_id')).map(({ max_pessoais_qr, ...c }) => c), notas: await tabela('wa_notas_internas'), leads: await tabela('leads') };
};
// antes da 835 todo número era de equipe (não havia a coluna "principal"): é a regra antiga, e ninguém tinha número pessoal
const acesso = async ({ antes = false } = {}) => {
  const { conversaNoAlcance } = await import('../src/cargos.js');
  const r = {};
  for (const [quem, id] of Object.entries(ctx.ids)) {
    r[quem] = await db.comConta(ctx.conta, async () => {
      const p = await db.linha('SELECT u.id, u.papel, c.permissoes FROM usuarios u LEFT JOIN cargos c ON c.id = u.cargo_id WHERE u.id = $1', [id]);
      const u = { id: p.id, papel: p.papel, cargo: p.permissoes ? { permissoes: p.permissoes } : null, ...(antes ? { __principal: null, __pessoais: new Map() } : {}) };
      const vistas = [];
      for (const c of await db.linhas('SELECT id, responsavel_id, setor_id, numero_id FROM wa_conversas ORDER BY id')) if (await conversaNoAlcance(u, c)) vistas.push(c.id);
      return vistas;
    });
  }
  return r;
};

test('preparação: escritórios no formato anterior, com conversas, mensagens, arquivos, edições e chaves', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@num.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@num.test', senha: 'SenhaForte123' });
  await ok(C, 'POST', '/api/auth/cadastro', { escritorio: 'Gama', nome: 'Caio Dono', email: 'caio@num.test', senha: 'SenhaForte123' }); // nunca usou o WhatsApp
  ctx.conta = await contaDe('Alfa'); ctx.contaB = await contaDe('Beta'); ctx.contaC = await contaDe('Gama');

  const modelo = (await ok(A, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const alcances = { escritorio: ['escritorio', []], equipe_fila: ['equipe', ['atender_fila']], equipe: ['equipe', []], meus_fila: ['meus', ['atender_fila']], meus: ['meus', []] };
  for (const [quem, s] of Object.entries(PESSOAS)) {
    const r = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@num.test`, papel: 'advogado' });
    ctx.ids[quem] = r.usuario.id;
    if (alcances[quem]) {
      const [alcance, especiais] = alcances[quem];
      const { cargo } = await ok(A, 'POST', '/api/cargos', { ...modelo, nome: `Cargo ${quem}`, permissoes: { ...modelo.permissoes, alcance, especiais } });
      await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: r.usuario.id, cargo_id: cargo.id });
    }
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@num.test`, senha: r.senha_provisoria });
  }
  const eqs = (await ok(A, 'GET', '/api/equipes')).equipes;
  const trab = eqs.find((e) => /trabalh/i.test(e.nome)).id; const fam = eqs.find((e) => /fam/i.test(e.nome)).id;
  await ok(A, 'PUT', `/api/equipes/${trab}/membros`, { usuarios: [ctx.ids.equipe_fila, ctx.ids.equipe] });

  // dois números extras: um da Família e um que JÁ se chama "Organização"
  const extra = async (nome) => (await um(`INSERT INTO wa_numeros (nome, provedor, conectado) VALUES ($1, 'simulador', true) RETURNING id`, [nome])).id;
  ctx.familia = await extra('Família'); ctx.homonimo = await extra('organização');
  await sql('INSERT INTO wa_numero_setores (numero_id, setor_id) VALUES ($1, $2)', [ctx.familia, fam]);

  const conversa = async (chave, c = {}) => {
    const fone = novoFone();
    const { id } = await um(`INSERT INTO wa_conversas (jid, numero, nome, canal, numero_id, setor_id, responsavel_id, nao_lidas, ultima_entrada_em, criado_em)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 1, now() - interval '1 hour', now() - interval '3 days') RETURNING id`,
    [c.jid || jidDe(fone), c.jid ? null : fone, `Contato ${chave}`, c.canal || 'whatsapp', c.numero_id || null, c.setor_id || null, c.responsavel_id || null]);
    const waId = novoId();
    await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, wa_id, criado_em) VALUES ($1, 'entrada', 'contato', $2, $3, now() - interval '1 hour')`, [id, `oi de ${chave}`, waId]);
    ctx.conv[chave] = { id, fone, waId };
    return id;
  };
  await conversa('fila'); await conversa('trabalhista', { setor_id: trab }); await conversa('familia', { setor_id: fam });
  await conversa('da_equipe', { responsavel_id: ctx.ids.equipe_fila }); await conversa('do_meus', { responsavel_id: ctx.ids.meus_fila });
  await conversa('outro_numero', { numero_id: ctx.familia }); await conversa('instagram', { jid: 'ig:123', canal: 'instagram' });

  // na conversa da fila: resposta da equipe já editada, com chave, um arquivo e uma nota
  const { id: conv } = ctx.conv.fila;
  const { id: midia } = await um(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, sha256, caminho) VALUES ($1, 'documento', 'application/pdf', 'x.pdf', 10, 'abc', 'conta-1/abc.pdf') RETURNING id`, [conv]);
  await sql(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, midia_id) VALUES ($1, 'entrada', 'contato', '[documento]', $2)`, [conv, midia]);
  const { id: m } = await um(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, wa_id, pelo_celular, editada_em, criado_em) VALUES ($1, 'saida', 'equipe', 'corrigido', 'ANTIGA1', true, now(), now() - interval '30 minutes') RETURNING id`, [conv]);
  await sql(`INSERT INTO wa_mensagens_edicoes (mensagem_id, texto_anterior) VALUES ($1, 'errado')`, [m]);
  await sql('INSERT INTO wa_mensagens_chaves (mensagem_id, chave) VALUES ($1, $2)', [m, crypto.randomBytes(32)]);
  await sql(`INSERT INTO wa_notas_internas (conversa_id, texto) VALUES ($1, 'nota')`, [conv]);
  await sql(`INSERT INTO wa_conexoes (provedor, situacao, numero, conectado_em) VALUES ('qr', 'conectado', '559230001000', now() - interval '2 days')`);
  // Beta: tem uma conversa com o MESMO contato e nenhuma conexão
  await naConta(ctx.contaB)(`WITH c AS (INSERT INTO wa_conversas (jid, numero, nome) VALUES ($1, $2, 'Contato da Beta') RETURNING id)
    INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto) SELECT id, 'entrada', 'contato', 'segredo da Beta' FROM c`, [jidDe(ctx.conv.fila.fone), ctx.conv.fila.fone]);
  // sessão do QR já salva (conteúdo inventado)
  const pasta = path.join(process.env.WA_PASTA, `conta-${ctx.conta}`);
  fs.mkdirSync(pasta); fs.writeFileSync(path.join(pasta, 'creds.json'), '{"ficticio":true}');
});

test('migração: nada se perde, a Organização aparece e quem vê o quê não muda', async () => {
  const [antesA, antesB] = [await fotografia(ctx.conta), await fotografia(ctx.contaB)];
  const vistasAntes = await acesso({ antes: true });
  const pastaSessao = path.join(process.env.WA_PASTA, `conta-${ctx.conta}`, 'creds.json');
  const sessaoAntes = fs.statSync(pastaSessao).mtimeMs;

  assert.equal((await migrar(MIGRACOES))[0], ATUAL); // e as seguintes: nenhuma muda nada nestes dados

  assert.deepEqual(await fotografia(ctx.conta), antesA); assert.deepEqual(await fotografia(ctx.contaB), antesB);
  assert.deepEqual(await acesso(), vistasAntes, 'mesmo acesso, antes e depois');
  const nums = await sql('SELECT id, nome, principal, provedor, config, webhook_token FROM wa_numeros ORDER BY id');
  const org = nums.filter((n) => n.principal);
  assert.equal(org.length, 1); assert.equal(nums.length, 3);
  assert.deepEqual([org[0].nome, org[0].provedor, org[0].config, org[0].webhook_token], ['Organização (principal)', 'conexao', {}, null], 'já havia um número com o nome');
  ctx.org = org[0].id;
  const numeroDe = Object.fromEntries((await sql('SELECT id, numero_id FROM wa_conversas')).map((c) => [c.id, c.numero_id]));
  for (const [chave, c] of Object.entries(ctx.conv)) assert.equal(numeroDe[c.id], chave === 'outro_numero' ? ctx.familia : chave === 'instagram' ? null : ctx.org, chave);
  assert.deepEqual((await naConta(ctx.contaB)('SELECT nome, principal FROM wa_numeros')), [{ nome: 'Organização', principal: true }]);
  assert.deepEqual(await naConta(ctx.contaC)('SELECT id FROM wa_numeros'), [], 'quem nunca usou ganha a Organização no primeiro uso');
  assert.equal(fs.statSync(pastaSessao).mtimeMs, sessaoAntes); assert.deepEqual(fs.readdirSync(process.env.WA_PASTA), [`conta-${ctx.conta}`], 'nenhuma sessão movida nem copiada');
  assert.deepEqual(await migrar(MIGRACOES), [], 'rodar de novo não faz nada');
});

test('lista de conversas por cargo e alcance, pela tela', async () => {
  const todas = Object.keys(ctx.conv).sort();
  const esperado = { advogado: todas, escritorio: todas, equipe_fila: ['da_equipe', 'fila', 'instagram', 'trabalhista'], equipe: ['trabalhista'], meus_fila: ['do_meus', 'fila', 'instagram'], meus: [] };
  for (const [quem, s] of [['advogado', A], ...Object.entries(PESSOAS)]) {
    const vistas = (await ok(s, 'GET', '/api/whatsapp/inbox')).conversas.map((c) => Object.keys(ctx.conv).find((k) => ctx.conv[k].id === c.id)).sort();
    assert.deepEqual(vistas, esperado[quem], quem);
    for (const [chave, c] of Object.entries(ctx.conv)) assert.equal((await s('GET', `/api/whatsapp/inbox/${c.id}`)).status, esperado[quem].includes(chave) ? 200 : 404, `${quem} abre ${chave}`);
  }
});

test('nenhum QR novo: a sessão salva religa sozinha, e a Organização mostra a conexão de verdade', async () => {
  await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
  await ate(async () => (await wa.status(ctx.conta)).conectado, 'religou');
  assert.equal((await wa.status(ctx.conta)).qr_png, null);
  const { numeros } = await ok(A, 'GET', '/api/whatsapp/numeros');
  const org = numeros[0];
  assert.deepEqual([org.id, org.principal, org.conectado, org.telefone, org.webhook, org.campos, org.ativo], [ctx.org, true, true, '559230001000', null, {}, true]);
  assert.equal(numeros.length, 3); assert.equal(numeros.filter((n) => n.principal).length, 1);
  // quem só vê as equipes dele vê a Organização (sem o total de conversas), e não o número da Família
  const daEquipe = (await ok(PESSOAS.equipe, 'GET', '/api/whatsapp/numeros')).numeros;
  assert.deepEqual(daEquipe.map((n) => [n.id, n.conversas_abertas]), [[ctx.org, null]]);
  // na conversa antiga: responde pelo QR, e a mensagem de antes ainda pode ser corrigida no WhatsApp
  await ok(A, 'POST', `/api/whatsapp/conversas/${ctx.conv.fila.id}/responder`, { texto: 'Respondendo depois da atualização' });
  assert.equal(falso.enviados.at(-1).jid, jidDe(ctx.conv.fila.fone));
  editar({ fone: ctx.conv.fila.fone, id: 'ANTIGA1', texto: 'corrigido de novo', doCelular: true });
  await ate(async () => (await noNumero('ANTIGA1', ctx.org)).texto === 'corrigido de novo', 'edição da mensagem antiga');
});

test('Organização: mensagem ao vivo, recuperada, do celular, reenviada e editada', async () => {
  const { fone, id: conv, waId } = ctx.conv.fila;
  const viva = msg({ fone, texto: 'ao vivo' }); const recuperada = msg({ fone, texto: 'com o Rito fora do ar', em: new Date(Date.now() - 20 * 60000) });
  const celular = msg({ fone, texto: 'pelo celular', doCelular: true });
  chegar(viva); chegar(recuperada, 'append'); chegar(celular, 'append');
  for (const m of [viva, recuperada, celular]) assert.equal((await gravada(m.key.id)).conversa_id, conv, 'entra na conversa que já existia');
  const total = async () => (await um('SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1', [conv])).n;
  await respiro(); const n = await total();
  chegar([viva, recuperada, celular], 'append'); chegar(viva); chegar(msg({ fone, id: waId, texto: 'a de antes da atualização' }), 'append');
  await respiro();
  assert.equal(await total(), n, 'reenvio não duplica');
  assert.deepEqual([(await gravada(celular.key.id)).direcao, (await gravada(celular.key.id)).pelo_celular], ['saida', true]);
  editar({ fone, id: viva.key.id, texto: 'ao vivo, corrigida' });
  await ate(async () => (await noNumero(viva.key.id, ctx.org)).texto === 'ao vivo, corrigida', 'edição do contato');
  // pelo Rito
  const { mensagem } = await ok(A, 'POST', `/api/whatsapp/conversas/${conv}/responder`, { texto: 'valor 100' });
  await ok(A, 'POST', `/api/whatsapp/conversas/${conv}/mensagens/${mensagem.id}/editar`, { texto: 'valor 200' });
  assert.ok(falso.enviados.at(-1).conteudo.edit); assert.match((await gravada(mensagem.wa_id)).texto, /valor 200/);
  assert.equal((await conversas(fone)).length, 1);
});

test('o mesmo contato em dois números: duas conversas, um lead só, e cada resposta sai pelo número certo', async () => {
  const fone = novoFone(); const enviados = () => falso.enviados.filter((e) => e.jid === jidDe(fone)).length;
  const m1 = msg({ fone, texto: 'escrevi para a Organização' });
  chegar(m1); await gravada(m1.key.id); await ate(() => enviados() === 1, 'saudação'); await respiro();
  await peloNumero(ctx.familia, { fone, texto: 'e agora para a Família' });
  const [c1, c2] = await conversas(fone);
  assert.deepEqual([c1.numero_id, c2.numero_id], [ctx.org, ctx.familia]);
  assert.ok(c1.lead_id); assert.equal(c2.lead_id, c1.lead_id); assert.equal((await um('SELECT count(*)::int AS n FROM leads WHERE id = $1 OR telefone LIKE $2', [c1.lead_id, `%${fone.slice(-8)}`])).n, 1);
  assert.equal((await sql(`SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida'`, [c2.id])).length, 0, 'a saudação não se repete');
  // a segunda mensagem na Organização não puxa a conversa do outro número
  const m2 = msg({ fone, texto: 'de novo na Organização' }); chegar(m2);
  assert.equal((await gravada(m2.key.id)).conversa_id, c1.id); assert.equal((await conversas(fone)).length, 2);
  await respiro(); const n = enviados();
  await ok(A, 'POST', `/api/whatsapp/conversas/${c2.id}/responder`, { texto: 'pela Família' });
  assert.equal(enviados(), n, 'não saiu pela Organização');
  await ok(A, 'POST', `/api/whatsapp/conversas/${c1.id}/responder`, { texto: 'pela Organização' });
  assert.equal(enviados(), n + 1);
  const { conversas: lista } = await ok(A, 'GET', '/api/whatsapp/inbox');
  assert.deepEqual(lista.filter((c) => c.numero === fone).map((c) => c.numero_nome).sort(), ['Família', 'Organização (principal)']);
});

test('telefone e "@lid" são o mesmo contato dentro do mesmo número, sem misturar números', async () => {
  const fone = novoFone(); const lid = `${novoId().slice(3)}999@lid`;
  await peloNumero(ctx.familia, { fone, texto: 'primeiro na Família' });
  falso.telefoneDoLid[lid] = jidDe(fone);
  const a = msg({ jid: lid, texto: 'pelo lid' }); chegar(a); const g1 = await gravada(a.key.id);
  const b = msg({ fone, texto: 'pelo telefone' }); chegar(b); const g2 = await gravada(b.key.id);
  assert.equal(g1.conversa_id, g2.conversa_id);
  assert.deepEqual((await conversas(fone)).map((c) => c.numero_id), [ctx.familia, ctx.org]);
});

test('mensagem entre dois números do escritório: gravada nos dois lados, sem duplicar no reenvio', async () => {
  const org = '559230001000'; const fam = novoFone();
  // a Organização (no celular) escreve para a Família: mesmo id nos dois aparelhos
  const ida = msg({ fone: fam, texto: 'mensagem interna', doCelular: true });
  chegar(ida, 'append'); await gravada(ida.key.id);
  for (let i = 0; i < 2; i++) await peloNumero(ctx.familia, { fone: org, texto: 'mensagem interna', id: ida.key.id });
  chegar(ida, 'append'); await respiro();
  const lados = async (id) => (await sql('SELECT m.direcao, c.numero_id, m.texto FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1 ORDER BY m.id', [id]));
  assert.deepEqual(await lados(ida.key.id), [{ direcao: 'saida', numero_id: ctx.org, texto: 'mensagem interna' }, { direcao: 'entrada', numero_id: ctx.familia, texto: 'mensagem interna' }]);
  // e a volta: a Família responde
  const volta = novoId();
  await atendimento.registrarDoCelular(ctx.conta, { jid: jidDe(org), numero: org, texto: 'resposta interna', waId: volta }, { numeroId: ctx.familia });
  for (let i = 0; i < 2; i++) chegar(msg({ fone: fam, id: volta, texto: 'resposta interna' }));
  await gravada(volta); await respiro();
  assert.deepEqual((await lados(volta)).map((x) => [x.direcao, x.numero_id]), [['saida', ctx.familia], ['entrada', ctx.org]]);
  // a edição que chega pelo QR muda só o lado da Organização
  editar({ fone: fam, id: volta, texto: 'resposta corrigida' });
  await ate(async () => (await noNumero(volta, ctx.org)).texto === 'resposta corrigida', 'edição na Organização');
  assert.equal((await noNumero(volta, ctx.familia)).texto, 'resposta interna');
});

test('lembrete e aviso saem pela Organização, mesmo que o cliente só fale com outro número', async () => {
  const { enviarProxima } = await import('../src/secretaria.js');
  const fone = novoFone();
  const cli = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF', telefone: fone.slice(2) })).cliente.id;
  await sql('UPDATE clientes SET whatsapp_autorizado = true WHERE id = $1', [cli]);
  await peloNumero(ctx.familia, { fone, texto: 'sou cliente' });
  assert.deepEqual((await conversas(fone)).map((c) => c.numero_id), [ctx.familia]);
  await sql(`UPDATE wa_fila SET situacao = 'cancelada' WHERE situacao = 'pendente'`);
  await sql(`INSERT INTO wa_fila (cliente_id, tipo, jid, texto) VALUES ($1, 'confirmacao', $2, 'Lembrete da reunião')`, [cli, jidDe(fone)]);
  const item = await db.comConta(ctx.conta, () => enviarProxima(ctx.conta, { ignorarJanela: true }));
  assert.equal(item.situacao, 'enviada', item.erro);
  assert.equal(falso.enviados.at(-1).jid, jidDe(fone)); assert.match(falso.enviados.at(-1).conteudo.text, /Lembrete da reunião/);
  const m = await um('SELECT c.numero_id, c.cliente_id FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.id = $1', [item.mensagem_id]);
  assert.deepEqual(m, { numero_id: ctx.org, cliente_id: cli });
});

test('número pessoal: a mesma pessoa nele e na Organização são duas conversas, e nada automático sai por ele', async () => {
  const { numero } = await ok(A, 'POST', '/api/whatsapp/numeros', { nome: 'Pessoal', provedor: 'simulador', funcao: 'pessoal' });
  const fone = novoFone();
  chegar(msg({ fone })); await ate(async () => (await conversas(fone)).length === 1, 'conversa na Organização'); await respiro();
  await peloNumero(numero.id, { fone, texto: 'no pessoal' });
  const pessoal = (await conversas(fone)).find((c) => c.numero_id === numero.id);
  assert.deepEqual((await sql('SELECT direcao FROM wa_mensagens WHERE conversa_id = $1', [pessoal.id])).map((m) => m.direcao), ['entrada']);
});

test('desativar um número mantém as conversas; a Organização não é desativada, apagada nem vira pessoal', async () => {
  const { numero } = await ok(A, 'POST', '/api/whatsapp/numeros', { nome: 'Vai sair', provedor: 'simulador' });
  const fone = novoFone();
  await peloNumero(numero.id, { fone, texto: 'fica guardada' });
  const [c] = await conversas(fone); const antes = await fotografia(ctx.conta);
  await sql('UPDATE wa_numeros SET envia_automacao = true WHERE id = $1', [numero.id]);
  for (let i = 0; i < 2; i++) await ok(A, 'DELETE', `/api/whatsapp/numeros/${numero.id}`);
  assert.deepEqual(await fotografia(ctx.conta), antes);
  assert.deepEqual(await um('SELECT ativo, conectado, envia_automacao FROM wa_numeros WHERE id = $1', [numero.id]), { ativo: false, conectado: false, envia_automacao: false });
  assert.equal((await um('SELECT numero_id FROM wa_conversas WHERE id = $1', [c.id])).numero_id, numero.id, 'não vai para outro número');
  assert.equal((await ok(A, 'GET', `/api/whatsapp/inbox/${c.id}`)).mensagens[0].texto, 'fica guardada');
  assert.equal((await ok(A, 'GET', '/api/whatsapp/numeros')).numeros.find((n) => n.id === numero.id).ativo, false);
  await recusa(A, 'POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: 'x' }, 409, /desligado/);
  await ok(A, 'PATCH', `/api/whatsapp/numeros/${numero.id}`, { ativo: true });
  await ok(A, 'POST', `/api/whatsapp/numeros/${numero.id}/conectar`);
  await ok(A, 'POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: 'voltou' });
  await assert.rejects(sql('DELETE FROM wa_numeros WHERE id = $1', [numero.id]), /foreign key|chave estrangeira/i, 'o banco também não deixa apagar');

  const org = `/api/whatsapp/numeros/${ctx.org}`;
  await recusa(A, 'DELETE', org, {}, 409, /Organização/);
  await recusa(A, 'PATCH', org, { ativo: false }, 409, /não pode ser desativada/);
  await recusa(A, 'PATCH', org, { funcao: 'pessoal' }, 409, /pessoal/);
  await recusa(A, 'PATCH', org, { provedor: 'simulador' }, 409, /Integrações/);
  await recusa(A, 'PATCH', org, { setores: [] }, 409, /todas as equipes/);
  await recusa(A, 'POST', `${org}/conectar`, {}, 409, /Integrações/);
  await recusa(PESSOAS.meus, 'PATCH', org, { nome: 'x' }, 403);
  await assert.rejects(sql(`UPDATE wa_numeros SET funcao = 'pessoal' WHERE id = $1`, [ctx.org]), /wa_numeros_principal_check|não vira pessoal/);
  const { numero: n } = await ok(A, 'PATCH', org, { nome: 'Pós-venda', cor: '#1f3b57' });
  assert.deepEqual([n.nome, n.principal, n.conectado], ['Pós-venda', true, true]);
});

test('isolamento: outro escritório não vê, não altera e não recebe nada', async () => {
  const doB = (await ok(B, 'GET', '/api/whatsapp/inbox')).conversas;
  assert.deepEqual(doB.map((c) => c.nome), ['Contato da Beta']);
  assert.deepEqual((await ok(B, 'GET', '/api/whatsapp/numeros')).numeros.map((n) => n.nome), ['Organização']);
  for (const id of [ctx.org, ctx.familia]) for (const m of ['PATCH', 'DELETE']) assert.equal((await B(m, `/api/whatsapp/numeros/${id}`, { nome: 'x' })).status, 404);
  assert.equal((await B('GET', `/api/whatsapp/inbox/${ctx.conv.fila.id}`)).status, 404);
  const naBeta = async () => (await naConta(ctx.contaB)('SELECT count(*)::int AS n FROM wa_mensagens'))[0].n;
  const n = await naBeta(); const m = msg({ fone: ctx.conv.fila.fone, texto: 'só da Alfa' });
  chegar(m); await gravada(m.key.id); assert.equal(await naBeta(), n);
  // conversa não aponta para número de outro escritório
  await assert.rejects(naConta(ctx.contaB)('UPDATE wa_conversas SET numero_id = $1', [ctx.org]), /wa_conversas_numero_fk/);
  // escritório que nunca usou: a Organização nasce uma vez só, no primeiro uso
  assert.deepEqual((await ok(C, 'GET', '/api/whatsapp/numeros')).numeros, []);
  await Promise.all([1, 2].map((i) => atendimento.receber(ctx.contaC, { jid: jidDe(novoFone()), nome: `Novo ${i}`, texto: 'oi', waId: novoId() })));
  assert.deepEqual((await ok(C, 'GET', '/api/whatsapp/numeros')).numeros.map((x) => [x.nome, x.principal]), [['Organização', true]]);
});

test('apagar um escritório inteiro no banco não esbarra nos números presos às conversas', async () => {
  const { rows: [{ id }] } = await pglite.query("INSERT INTO contas (nome) VALUES ('Delta') RETURNING id");
  await pglite.query("SELECT set_config('app.conta_id', $1, false), set_config('app.usuario_id', '', false), set_config('app.ve_todos', 'on', false)", [String(id)]); // rotina do servidor
  await pglite.query(`WITH n AS (INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES ($1, 'Organização', 'conexao', true) RETURNING id)
    INSERT INTO wa_conversas (conta_id, jid, numero_id) SELECT $1, 'x@lid', id FROM n`, [id]);
  await pglite.query('DELETE FROM contas WHERE id = $1', [id]);
  assert.equal((await pglite.query('SELECT 1 FROM wa_conversas WHERE conta_id = $1', [id])).rows.length, 0);
});
