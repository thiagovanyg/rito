// WhatsApp, etapa 6 (partes 1): quem liga o próprio número, celular errado lido por engano e o aviso de que o WhatsApp não
// confirmou a saída de quem foi desativado. Tudo inventado e sem internet: testes/baileys-falso.mjs faz o papel dos celulares.
import { test, before, after, beforeEach } from 'node:test';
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

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, db, wa, atendimento, raiz;

function sessao() {
  let cookie = null; let token = null;
  const s = async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, { method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
  s.usarToken = (t) => { token = t; };
  return s;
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

const M = '/api/whatsapp/meu-numero';
const N = '/api/whatsapp/numeros';
const ANA = sessao();
const PESSOAS = {}; // apelido → sessão
const ctx = { ids: {} };
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
const um = async (t, v) => (await sql(t, v))[0];
const pastaDe = (n) => `conta-${ctx.conta}-n${n}`;
const caminhoDa = (n) => path.join(process.env.WA_PASTA, pastaDe(n));
const sockDe = (n) => falso.da(pastaDe(n));
const situacao = (n) => wa.situacaoDoNumero(ctx.conta, n).situacao;
let seq = 0;
const novoFone = () => `55929${String(83000000 + ++seq)}`;
const jidDe = (fone) => `${fone}@s.whatsapp.net`;
const msg = ({ fone, texto = 'Olá' }) => ({ key: { remoteJid: jidDe(fone), fromMe: false, id: `MN${String(++seq).padStart(6, '0')}` }, pushName: 'Contato',
  messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto } });
async function ate(condicao, oQue, ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
const respiro = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const conectado = (n) => ate(() => situacao(n) === 'conectado', `número ${n} conectado`);
async function lerQr(s, id, fone, caminho = M) {
  const r = await ok(s, 'POST', `${caminho}/${id}/conectar`);
  assert.equal(r.situacao, 'aguardando_qr', JSON.stringify({ ...r, qr_png: !!r.qr_png }));
  sockDe(id).ler(fone);
}
const criarMeu = async (s, nome) => (await ok(s, 'POST', M, { nome, cor: '#27272a' })).numero.id;
const gravadas = (waId) => sql('SELECT m.*, c.numero_id FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1', [waId]);
async function chegaNo(id, texto = 'oi') {
  const m = msg({ fone: novoFone(), texto }); sockDe(id).chega(m);
  await ate(async () => (await gravadas(m.key.id)).length, 'mensagem gravada');
  return (await gravadas(m.key.id))[0];
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-meu-numero-'));
  for (const p of ['sessoes', 'midia']) fs.mkdirSync(path.join(raiz, p));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', IA_PROVEDOR: 'nenhum',
    WA_PASTA: path.join(raiz, 'sessoes'), WA_MIDIA_PASTA: path.join(raiz, 'midia'), LIMITE_ESCRITA_MIN: '0', LIMITE_LOGIN_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0',
    RITO_CHAVE_SEGREDOS: crypto.randomBytes(32).toString('base64'), WA_RELIGAR_MS: '40', WA_SUBIDA_INTERVALO_MS: '40',
  });
  delete process.env.DATAJUD_API_KEY; delete process.env.WA_QR_PESSOAL;
  falso.varios = true;
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(AQUI, '..', 'migracoes'));
  servidor = (await import('../server.js')).criarServidor();
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${servidor.address().port}`;
  wa = await import('../src/whatsapp.js');
  atendimento = await import('../src/atendimento.js');
  await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
});
after(async () => {
  await wa?.pausarWhatsapp({ ms: 500 });
  falso.varios = false;
  await new Promise((r) => servidor?.close(r));
  await db?.fecharBanco();
  await socket?.stop();
  await pglite?.close();
  for (const k of ['WA_PASTA', 'WA_MIDIA_PASTA', 'AUTOMACAO_WA_INTERVALO_S', 'WA_QR_PESSOAL', 'WA_RELIGAR_MS', 'WA_SUBIDA_INTERVALO_MS']) delete process.env[k];
  process.env.WHATSAPP_PROVEDOR = 'simulador';
  if (raiz) fs.rmSync(raiz, { recursive: true, force: true });
});
beforeEach(() => { falso.segurarAbertura = null; falso.naoAbrir = null; falso.aoAbrir = null; });

// quem pode ligar o próprio número (true) e quem não pode (false)
const QUEM = {
  advogado: { papel: 'advogado', pode: true },
  assistente: { papel: 'assistente', pode: true },
  estagiario: { papel: 'estagiario', pode: false },
  secretaria: { papel: 'secretaria', pode: false },
  cargo_adv: { base: 'advogado', especiais: [], modulos: { whatsapp: ['ver'] }, pode: true },
  cargo_ass: { base: 'assistente', especiais: [], modulos: { whatsapp: ['ver'] }, pode: true },
  cargo_adv_sem_modulo: { base: 'advogado', especiais: ['conectar_meu_whatsapp'], modulos: {}, pode: false },
  cargo_est_com: { base: 'estagiario', especiais: ['conectar_meu_whatsapp'], modulos: { whatsapp: ['ver'] }, pode: true },
  cargo_sec_com: { base: 'secretaria', especiais: ['conectar_meu_whatsapp'], modulos: { whatsapp: ['ver'] }, pode: true },
  cargo_sec_sem: { base: 'secretaria', especiais: [], modulos: { whatsapp: ['ver', 'criar', 'editar', 'apagar'] }, pode: false },
  cargo_sec_sem_modulo: { base: 'secretaria', especiais: ['conectar_meu_whatsapp'], modulos: {}, pode: false },
};

test('preparação: o escritório e uma pessoa de cada tipo', async () => {
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@m.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.ids.ana = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  for (const [quem, d] of Object.entries(QUEM)) {
    const s = sessao();
    const r = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@m.test`, papel: d.papel || d.base });
    ctx.ids[quem] = r.usuario.id;
    if (d.base) {
      const c = await ok(ANA, 'POST', '/api/cargos', { nome: `Cargo ${quem}`, papel_base: d.base, nivel: 5, permissoes: { modulos: d.modulos, especiais: d.especiais, alcance: 'meus' } });
      await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: r.usuario.id, cargo_id: c.cargo.id });
    }
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@m.test`, senha: r.senha_provisoria });
    PESSOAS[quem] = s;
  }
});

test('interruptor desligado: nada a oferecer, e criar ou conectar é recusado', async () => {
  const r = await ok(ANA, 'GET', M);
  assert.deepEqual([r.liberado, r.pode, r.limite_atingido, r.numeros], [false, true, false, []]);
  await recusa(ANA, 'POST', M, { nome: 'Meu' }, 409, /não está liberado/);
  assert.equal((await sql('SELECT count(*)::int AS n FROM wa_numeros WHERE provedor = $1', ['baileys']))[0].n, 0);
  // a tela de cargos também não fala do número pessoal, mas o que já está marcado num cargo não se perde
  const oferta = async () => (await ok(ANA, 'GET', '/api/cargos'));
  const marcados = (r) => r.cargos.filter((c) => c.permissoes.especiais.includes('conectar_meu_whatsapp'));
  const desligado = await oferta();
  assert.ok(!desligado.catalogo.especiais.some((e) => e.id === 'conectar_meu_whatsapp'));
  assert.ok(!JSON.stringify(desligado.catalogo).includes('Ligar o próprio WhatsApp'));
  assert.ok(marcados(desligado).length > 0);
  const [cargo] = marcados(desligado);
  const salvo = await ok(ANA, 'PATCH', `/api/cargos/${cargo.id}`, { permissoes: cargo.permissoes });
  assert.ok(salvo.cargo.permissoes.especiais.includes('conectar_meu_whatsapp'), 'salvar o cargo pela tela não apaga');
  process.env.WA_QR_PESSOAL = '1';
  assert.ok((await oferta()).catalogo.especiais.some((e) => e.id === 'conectar_meu_whatsapp' && e.nome === 'Ligar o próprio WhatsApp'));
});

test('quem pode: cria só o próprio, como pessoal por QR, ignorando o que mais vier; quem não pode, recusado', async () => {
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 30 });
  for (const [quem, d] of Object.entries(QUEM)) {
    const s = PESSOAS[quem];
    const lista = await ok(s, 'GET', M);
    assert.equal(lista.pode, d.pode, `${quem}: pode`);
    assert.equal(lista.liberado, true);
    if (!d.pode) {
      await recusa(s, 'POST', M, { nome: `WhatsApp de ${quem}` }, 403);
      continue;
    }
    // qualquer outro campo é ignorado
    const n = (await ok(s, 'POST', M, { nome: `WhatsApp de ${quem}`, cor: '#1f3b57', funcao: 'geral', provedor: 'meta', telefone: '5511999999999', usuario_id: ctx.ids.ana, setores: [1], campos: { x: 'y' } })).numero;
    const linhaBanco = await um('SELECT funcao, provedor, usuario_id, telefone, cor FROM wa_numeros WHERE id = $1', [n.id]);
    assert.deepEqual(linhaBanco, { funcao: 'pessoal', provedor: 'baileys', usuario_id: ctx.ids[quem], telefone: null, cor: '#1f3b57' }, quem);
    assert.deepEqual([n.meu, n.webhook, n.campos], [true, undefined, undefined], quem);
    ctx[quem] = n.id;
    // pode ter um segundo (o limite do escritório é que manda)
    const segundo = (await ok(s, 'POST', M, { nome: `Outro de ${quem}` })).numero;
    assert.equal(segundo.meu, true);
    assert.equal((await ok(s, 'GET', M)).numeros.filter((x) => x.ativo).length, 2, quem);
    await ok(s, 'DELETE', `${M}/${segundo.id}`);
    // ligar, renomear, desativar, reativar
    const r = await ok(s, 'POST', `${M}/${n.id}/conectar`);
    assert.equal(r.situacao, 'aguardando_qr', quem);
    assert.equal((await ok(s, 'PATCH', `${M}/${n.id}`, { nome: `Novo nome de ${quem}`, cor: 'vermelho' })).numero.cor, '#1f3b57', 'cor inválida não muda');
    await ok(s, 'POST', `${N}/${n.id}/sair`);
    await ok(s, 'DELETE', `${M}/${n.id}`);
    await recusa(s, 'POST', `${M}/${n.id}/conectar`, {}, 409, /Ligue o número/);
    assert.equal((await ok(s, 'PATCH', `${M}/${n.id}`, { ativo: true })).numero.ativo, true);
    await recusa(s, 'PATCH', `${M}/${n.id}`, { ativo: false }, 400);
    assert.equal((await ok(s, 'GET', M)).numeros.filter((x) => x.ativo).length, 1);
  }
});

test('o número de outra pessoa não existe para ninguém, nem para o dono; o número comum continua sendo de quem cadastra', async () => {
  const alvo = ctx.advogado;
  for (const s of [ANA, PESSOAS.assistente, PESSOAS.cargo_est_com]) {
    for (const [metodo, caminho, corpo] of [['PATCH', `${M}/${alvo}`, { nome: 'Tomado' }], ['POST', `${M}/${alvo}/conectar`], ['DELETE', `${M}/${alvo}`],
      ['POST', `${N}/${alvo}/qr/consultar`], ['POST', `${N}/${alvo}/sair`]]) {
      await recusa(s, metodo, caminho, corpo, 404);
    }
    await recusa(s, 'DELETE', `${M}/999999`, {}, 404);
  }
  // o mesmo 404 para número que não existe e para o de outra pessoa
  assert.equal((await um('SELECT nome FROM wa_numeros WHERE id = $1', [alvo])).nome, 'Novo nome de advogado');
  // criar número comum por /numeros continua recusado para quem não cadastra
  for (const quem of ['advogado', 'assistente', 'cargo_sec_com', 'cargo_adv']) await recusa(PESSOAS[quem], 'POST', N, { nome: 'Comum', provedor: 'simulador' }, 403);
});

test('quem perdeu a permissão ainda desativa e desconecta o próprio, mas não cria, liga, renomeia nem reativa', async () => {
  const s = PESSOAS.cargo_est_com; const id = ctx.cargo_est_com;
  const cargoId = (await um('SELECT cargo_id FROM usuarios WHERE id = $1', [ctx.ids.cargo_est_com])).cargo_id;
  await ok(ANA, 'PATCH', `/api/cargos/${cargoId}`, { permissoes: { modulos: { whatsapp: ['ver'] }, especiais: [], alcance: 'meus' } });
  assert.equal((await ok(s, 'GET', M)).pode, false);
  await recusa(s, 'POST', `${M}/${id}/conectar`, {}, 403);
  await recusa(s, 'PATCH', `${M}/${id}`, { nome: 'x' }, 403);
  await ok(s, 'POST', `${N}/${id}/sair`);
  await ok(s, 'DELETE', `${M}/${id}`);
  await recusa(s, 'PATCH', `${M}/${id}`, { ativo: true }, 403);
});

test('token de API não cria, não muda, não conecta nem desativa', async () => {
  const t = await ok(ANA, 'POST', '/api/tokens', { nome: 'integração', escopo: 'escrita' });
  const s = sessao(); s.usarToken(t.token);
  for (const [metodo, caminho] of [['POST', M], ['PATCH', `${M}/${ctx.advogado}`], ['DELETE', `${M}/${ctx.advogado}`], ['POST', `${M}/${ctx.advogado}/conectar`]]) {
    await recusa(s, metodo, caminho, { nome: 'x' }, 403, /login/);
  }
});

test('limite de pessoais por QR vale para o próprio número, ao criar e ao reativar', async () => {
  const ativos = (await um("SELECT count(*)::int AS n FROM wa_numeros WHERE provedor = 'baileys' AND ativo")).n;
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: ativos });
  assert.equal((await ok(ANA, 'GET', M)).limite_atingido, true);
  await recusa(ANA, 'POST', M, { nome: 'WhatsApp da Ana' }, 409, /máximo de números por QR Code/);
  await ok(PESSOAS.assistente, 'DELETE', `${M}/${ctx.assistente}`);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: ativos - 1 });
  await recusa(PESSOAS.assistente, 'PATCH', `${M}/${ctx.assistente}`, { ativo: true }, 409, /máximo/);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 30 });
});

// ---------- celular errado (decisão B) ----------
test('celular errado sem nenhuma conversa: o certo pode ser lido; com conversa, na lixeira, apagada ou ignorada, não', async () => {
  const s = PESSOAS.advogado; const id = ctx.advogado;
  const errado = novoFone(); const certo = novoFone(); const terceiro = novoFone();
  await lerQr(s, id, errado); await conectado(id);
  await ok(s, 'POST', `${N}/${id}/sair`);
  await lerQr(s, id, certo); await conectado(id);
  assert.deepEqual(await um('SELECT telefone, telefone_conectado FROM wa_numeros WHERE id = $1', [id]), { telefone: certo, telefone_conectado: certo });

  const recusaOutro = async () => {
    await ok(s, 'POST', `${N}/${id}/sair`);
    await lerQr(s, id, terceiro);
    const erro = await ate(async () => { const x = (await ok(s, 'POST', `${N}/${id}/qr/consultar`)); return x.erro; }, 'recusa');
    assert.match(erro, /cadastre um número novo/);
    assert.equal((await um('SELECT telefone_conectado AS t FROM wa_numeros WHERE id = $1', [id])).t, certo);
    await lerQr(s, id, certo); await conectado(id); // o mesmo celular volta
  };

  // conversa ativa
  const m = await chegaNo(id);
  await recusaOutro();
  // na lixeira
  await ok(s, 'POST', '/api/whatsapp/lixeira', { ids: [m.conversa_id] });
  await respiro(100);
  assert.ok((await db.comConta(ctx.conta, () => db.comLixeira(() => db.linhas('SELECT excluida_em FROM wa_conversas WHERE id = $1', [m.conversa_id]))))[0].excluida_em);
  await recusaOutro();
  // apagada de vez (sobra só o código dela)
  const lixeira = await import('../src/wa-lixeira.js');
  await ok(s, 'DELETE', `/api/whatsapp/lixeira/${m.conversa_id}`);
  await lixeira.aguardarLixeira();
  assert.equal((await sql('SELECT 1 FROM wa_conversas WHERE numero_id = $1', [id])).length, 0);
  assert.ok((await sql('SELECT 1 FROM wa_conversas_apagadas WHERE numero_id = $1', [id])).length);
  await recusaOutro();
  // só contato ignorado
  await sql('DELETE FROM wa_conversas_apagadas WHERE numero_id = $1', [id]);
  await sql('INSERT INTO wa_ignorados (numero_id, jid) VALUES ($1, $2)', [id, jidDe(novoFone())]);
  await recusaOutro();
  await sql('DELETE FROM wa_ignorados WHERE numero_id = $1', [id]);
});

// ---------- saída da pessoa (decisão A) ----------
const desativar = (quem) => ok(ANA, 'PATCH', `/api/equipe/${ctx.ids[quem]}`, { ativo: false });
test('saída da pessoa: confirmada, não confirmada, erro e sem aparelho, com e sem conversas', async () => {
  // sem aparelho e sem conversa: nada a dizer
  let r = await desativar('secretaria');
  assert.equal(r.numero_pessoal, undefined);

  // confirmada, com conversa sem cartão: não diz quantas
  const id = ctx.cargo_sec_com;
  await lerQr(PESSOAS.cargo_sec_com, id, novoFone()); await conectado(id);
  await chegaNo(id);
  r = await desativar('cargo_sec_com');
  assert.deepEqual(r.numero_pessoal, { com_historico: 0, aparelho_encerrado: true });
  assert.ok(sockDe(id).saiu);

  // não confirmada (a conexão tinha caído, com a sessão salva), sem conversa nenhuma: avisa do mesmo jeito
  const id2 = ctx.cargo_adv;
  await lerQr(PESSOAS.cargo_adv, id2, novoFone()); await conectado(id2);
  falso.naoAbrir = () => true;
  sockDe(id2).cair(428); // queda de rede: fica tentando religar, com a sessão salva
  await ate(() => situacao(id2) !== 'conectado', 'caiu');
  r = await desativar('cargo_adv');
  assert.deepEqual(r.numero_pessoal, { com_historico: 0, aparelho_encerrado: false });
  assert.equal(fs.existsSync(caminhoDa(id2)), false, 'as credenciais são apagadas do mesmo jeito');
  falso.naoAbrir = null;

  // o WhatsApp recusa o pedido de saída
  const id3 = ctx.cargo_ass;
  await lerQr(PESSOAS.cargo_ass, id3, novoFone()); await conectado(id3);
  await chegaNo(id3);
  sockDe(id3).logout = async () => { throw new Error('recusou'); };
  r = await desativar('cargo_ass');
  assert.deepEqual(r.numero_pessoal, { com_historico: 0, aparelho_encerrado: false });

  // erro ao desconectar (a pasta não pode ser apagada): conta como não confirmado, e a pessoa sai do mesmo jeito
  const id4 = ctx.assistente;
  await ok(PESSOAS.assistente, 'PATCH', `${M}/${id4}`, { ativo: true });
  await lerQr(PESSOAS.assistente, id4, novoFone()); await conectado(id4);
  fs.chmodSync(process.env.WA_PASTA, 0o500);
  try { r = await desativar('assistente'); } finally { fs.chmodSync(process.env.WA_PASTA, 0o700); }
  assert.deepEqual(r.numero_pessoal, { com_historico: 0, aparelho_encerrado: false });
  assert.equal((await um('SELECT ativo FROM usuarios WHERE id = $1', [ctx.ids.assistente])).ativo, false);
});
