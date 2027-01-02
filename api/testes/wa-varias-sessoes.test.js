// WhatsApp, etapa 5: várias conexões por QR Code no mesmo escritório (a Organização e os números pessoais), cada uma com o seu
// celular, a sua pasta e a sua situação. Tudo inventado e sem internet: testes/baileys-falso.mjs faz o papel dos celulares, e as
// pastas de sessão são temporárias (nenhuma credencial de verdade é lida).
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
// Ana é a dona; Rui e Eva têm cargo que cadastra números; os outros, cada papel do escritório. Bia é de outro escritório.
const ANA = sessao(); const RUI = sessao(); const EVA = sessao(); const BIA = sessao();
const OUTROS = { advogado: sessao(), assistente: sessao(), estagiario: sessao(), secretaria: sessao(), cargo_tudo: sessao() };
const ctx = { ids: {} };
const sql = (t, v) => db.comConta(ctx.conta, () => db.linhas(t, v));
const um = async (t, v) => (await sql(t, v))[0];
const N = '/api/whatsapp/numeros';
const pastaDe = (n) => (n === null ? `conta-${ctx.conta}` : `conta-${ctx.conta}-n${n}`);
const caminhoDa = (n) => path.join(process.env.WA_PASTA, pastaDe(n));
const sockDe = (n) => falso.da(pastaDe(n));
const temSessao = (n) => fs.existsSync(path.join(caminhoDa(n), 'creds.json'));
const linhaDe = (id) => um('SELECT * FROM wa_numeros WHERE id = $1', [id]);
const abertasDe = (n) => falso.abertas().filter((s) => s.pasta === pastaDe(n)).length;
const ligar = () => wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);

const CEL = { org: '5592981000001', ana: '5592981000002', rui: '5592981000003', eva: '5592981000004', novo: '5592981000005', bia: '5592981000006' };

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-varias-'));
  for (const p of ['sessoes', 'midia']) fs.mkdirSync(path.join(raiz, p));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'qr', WA_RITMO: '0', IA_PROVEDOR: 'nenhum',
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

// ---------- o que "chega" do WhatsApp ----------
let seq = 0;
const novoFone = () => `55929${String(82000000 + ++seq)}`;
const novoId = () => `VAR${String(++seq).padStart(6, '0')}`;
const jidDe = (fone) => `${fone}@s.whatsapp.net`;
const msg = ({ fone, id = novoId(), texto = 'Olá', em = new Date(), doCelular = false, message }) => ({
  key: { remoteJid: jidDe(fone), fromMe: doCelular, id }, pushName: doCelular ? 'Nós' : 'Contato',
  messageTimestamp: Math.floor(em.getTime() / 1000), message: message || { conversation: texto },
});
async function ate(condicao, oQue, ms = 5000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await condicao();
    if (r) return r;
    if (Date.now() > fim) assert.fail(`não aconteceu a tempo: ${oQue}`);
    await new Promise((x) => setTimeout(x, 15));
  }
}
const respiro = (ms = 200) => new Promise((r) => setTimeout(r, ms)); // para provar que algo NÃO aconteceu
const gravadas = (waId) => sql('SELECT m.*, c.numero_id, c.numero AS fone FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1 ORDER BY c.numero_id', [waId]);
const gravada = (waId, numeroId) => ate(async () => (await gravadas(waId)).find((m) => m.numero_id === numeroId), `mensagem ${waId} no número ${numeroId}`);
const conversas = (fone) => sql('SELECT * FROM wa_conversas WHERE numero = $1 ORDER BY id', [fone]);
const consultar = (s, id) => ok(s, 'POST', `${N}/${id}/qr/consultar`);
const situacao = (n) => (n === null ? null : wa.situacaoDoNumero(ctx.conta, n).situacao);
const conectado = (n) => ate(() => situacao(n) === 'conectado', `número ${n} conectado`);
const criarPessoal = async (s, nome) => (await ok(s, 'POST', N, { nome, provedor: 'baileys', funcao: 'pessoal' })).numero.id;
async function lerQr(s, id, fone) {
  const r = await ok(s, 'POST', `${N}/${id}/conectar`);
  assert.equal(r.situacao, 'aguardando_qr', JSON.stringify({ ...r, qr_png: !!r.qr_png }));
  sockDe(id).ler(fone);
}
// com a sessão salva: volta sem QR (a tela recebe "conectando" e consulta de novo)
async function religar(s, id) { assert.equal((await ok(s, 'POST', `${N}/${id}/conectar`)).qr_png, null); await conectado(id); }
async function conectarPessoal(s, id, fone) { await lerQr(s, id, fone); await conectado(id); }
const orgConectada = () => ate(async () => (await um('SELECT situacao FROM wa_conexoes'))?.situacao === 'conectado' && abertasDe(null) === 1, 'Organização conectada');
// Organização, Ana e Rui: as três conexões do começo ao fim dos testes
const TODAS = () => [[null, ctx.org], [ctx.ana, ctx.ana], [ctx.rui, ctx.rui]];
const tresNoAr = async () => { for (const [n] of TODAS()) assert.equal(abertasDe(n), 1, `conexão ${pastaDe(n)} aberta uma vez só`); };

test('preparação: a equipe, e a Organização conectada pelo QR de sempre', async () => {
  await ligar();
  await ok(ANA, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@v.test', senha: 'SenhaForte123' });
  await ok(BIA, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@v.test', senha: 'SenhaForte123' });
  ctx.conta = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Alfa'")).rows[0].id;
  ctx.contaB = (await db.banco().query("SELECT id FROM contas WHERE nome = 'Beta'")).rows[0].id;
  ctx.ids.ana = (await ok(ANA, 'GET', '/api/eu')).usuario.id;
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const cargo = async (nome, alcance) => (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome, papel_base: 'advogado', permissoes: { ...modelo.permissoes, alcance, especiais: ['conectar_whatsapp', 'atender_fila'],
    modulos: { ...modelo.permissoes.modulos, whatsapp: ['ver', 'criar', 'editar', 'apagar'] } } })).cargo.id;
  const cargos = { rui: await cargo('Só os meus', 'meus'), eva: await cargo('Também', 'meus'), cargo_tudo: await cargo('Vê tudo', 'escritorio') };
  for (const [quem, s] of Object.entries({ rui: RUI, eva: EVA, ...OUTROS })) {
    const r = await ok(ANA, 'POST', '/api/equipe', { nome: `Pessoa ${quem}`, email: `${quem}@v.test`, papel: ['assistente', 'estagiario', 'secretaria'].includes(quem) ? quem : 'advogado' });
    ctx.ids[quem] = r.usuario.id;
    if (cargos[quem]) await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: r.usuario.id, cargo_id: cargos[quem] });
    await ok(s, 'POST', '/api/auth/entrar', { email: `${quem}@v.test`, senha: r.senha_provisoria });
  }
  const r = await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar');
  assert.ok(r.qr_png);
  sockDe(null).ler(CEL.org);
  await orgConectada();
  ctx.org = (await ate(() => um('SELECT id FROM wa_numeros WHERE principal'), 'Organização na lista')).id;
  assert.deepEqual(fs.readdirSync(process.env.WA_PASTA), [`conta-${ctx.conta}`], 'a pasta de sempre');
});

test('interruptor desligado: o pessoal por QR não existe, e a Organização funciona igual', async () => {
  const lista = await ok(ANA, 'GET', N);
  assert.ok(!lista.provedores.some((p) => p.id === 'baileys')); assert.equal(lista.limite_pessoais_qr, undefined);
  await recusa(ANA, 'POST', N, { nome: 'Meu', provedor: 'baileys', funcao: 'pessoal' }, 400);
  const outro = (await ok(ANA, 'POST', N, { nome: 'Meu simulado', provedor: 'simulador', funcao: 'pessoal' })).numero.id;
  await recusa(ANA, 'PATCH', `${N}/${outro}`, { provedor: 'baileys' }, 400);
  await ok(ANA, 'DELETE', `${N}/${outro}`);
  const m = msg({ fone: novoFone() }); sockDe(null).chega(m);
  await gravada(m.key.id, ctx.org);
  process.env.WA_QR_PESSOAL = '1';
});

test('cadastro: só pessoal, dentro do limite que o dono define, e o telefone vem do celular', async () => {
  const lista = await ok(ANA, 'GET', N);
  assert.ok(lista.provedores.some((p) => p.id === 'baileys')); assert.equal(lista.limite_pessoais_qr, 3);
  await recusa(ANA, 'POST', N, { nome: 'De campanhas', provedor: 'baileys', funcao: 'campanhas' }, 400, /API oficial da Meta/);
  // o banco também recusa, para qualquer caminho: campanhas por QR e número por QR liberado para envio automático
  await assert.rejects(sql(`INSERT INTO wa_numeros (nome, provedor, funcao) VALUES ('Por fora', 'baileys', 'campanhas')`), /wa_numeros_provedor_check/);
  await assert.rejects(sql(`INSERT INTO wa_numeros (nome, provedor, funcao, envia_automacao) VALUES ('Por fora', 'baileys', 'geral', true)`), /wa_numeros_provedor_check/);
  await recusa(RUI, 'PUT', `${N}/limite`, { limite_pessoais_qr: 10 }, 403);
  for (const x of [-1, 31, 'muitos', 1.5]) await recusa(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: x }, 400);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 2 });

  const n = (await ok(ANA, 'POST', N, { nome: 'Celular da Ana', provedor: 'baileys', funcao: 'pessoal', telefone: '5511900000000' })).numero;
  ctx.ana = n.id;
  assert.deepEqual([n.telefone, n.webhook, n.conectado, n.situacao, n.meu], [null, null, false, 'desconectado', true]);
  ctx.rui = await criarPessoal(RUI, 'Celular do Rui');
  await recusa(EVA, 'POST', N, { nome: 'Celular da Eva', provedor: 'baileys', funcao: 'pessoal' }, 409, /máximo de números por QR Code \(2\)/);
  // também ao trocar de provedor e ao reativar
  const eva = (await ok(EVA, 'POST', N, { nome: 'Celular da Eva', provedor: 'simulador', funcao: 'pessoal' })).numero.id;
  await recusa(EVA, 'PATCH', `${N}/${eva}`, { provedor: 'baileys' }, 409, /máximo/);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 3 });
  await ok(EVA, 'PATCH', `${N}/${eva}`, { provedor: 'baileys' });
  await ok(EVA, 'PATCH', `${N}/${eva}`, { ativo: false });
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 1 }); // abaixo do que já existe: ninguém é derrubado
  assert.ok((await linhaDe(ctx.rui)).ativo);
  await recusa(EVA, 'PATCH', `${N}/${eva}`, { ativo: true }, 409, /máximo/);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 3 });
  ctx.eva = eva;
  assert.equal((await sql(`SELECT 1 FROM auditoria WHERE acao = 'whatsapp.numero.limite'`)).length, 4);
});

test('o QR é só da própria pessoa: outra pede e não recebe, e ele não aparece em lista, registro nem auditoria', async () => {
  const erros = []; const guarda = console.error; console.error = (...x) => erros.push(x.join(' '));
  try {
    for (const [quem, s] of Object.entries({ ana: ANA, eva: EVA, bia: BIA, ...OUTROS })) {
      for (const acao of ['conectar', 'qr/consultar', 'sair']) {
        const r = await s('POST', `${N}/${ctx.rui}/${acao}`, {});
        assert.ok([403, 404].includes(r.status), `${quem} ${acao}: ${r.status}`); assert.ok(!JSON.stringify(r.corpo).includes('qr_png'));
      }
    }
    assert.equal(sockDe(ctx.rui), null, 'nem chegou a abrir');
    const r = await ok(RUI, 'POST', `${N}/${ctx.rui}/conectar`);
    assert.match(r.qr_png, /^data:image/); assert.equal(r.conectado, false); assert.match(r.detalhe, /QR Code/);
    for (const s of [ANA, EVA, OUTROS.cargo_tudo, RUI]) assert.ok(!JSON.stringify(await ok(s, 'GET', N)).includes('data:image'));
    await recusa(ANA, 'GET', `${N}/${ctx.rui}/qr/consultar`, null, 404);
    const deFora = (await ok(ANA, 'GET', N)).numeros.find((n) => n.id === ctx.rui);
    assert.deepEqual([deFora.telefone, deFora.conectado, deFora.situacao, deFora.motivo], [null, null, undefined, undefined]);
    sockDe(ctx.rui).ler(CEL.rui);
    await conectado(ctx.rui);
    assert.equal((await consultar(RUI, ctx.rui)).qr_png, null);
    const auditoria = await ate(async () => { const a = await sql(`SELECT * FROM auditoria WHERE acao LIKE 'whatsapp.numero%'`); return a.some((x) => x.acao === 'whatsapp.numero.conectar') && a; }, 'conexão na auditoria');
    const c = auditoria.find((x) => x.acao === 'whatsapp.numero.conectar');
    assert.deepEqual([c.usuario_id, Number(c.entidade_id)], [ctx.ids.rui, ctx.rui]);
    assert.ok(!/81000003|QR-|data:image/.test(JSON.stringify(auditoria) + erros.join()), 'sem telefone nem QR');
  } finally { console.error = guarda; }
});

test('três conexões ao mesmo tempo, cada uma na sua pasta e com o seu telefone', async () => {
  await conectarPessoal(ANA, ctx.ana, CEL.ana);
  await tresNoAr();
  assert.deepEqual(fs.readdirSync(process.env.WA_PASTA).sort(), [null, ctx.ana, ctx.rui].map(pastaDe).sort());
  if (process.platform !== 'win32') assert.equal(fs.statSync(caminhoDa(ctx.ana)).mode & 0o777, 0o700);
  for (const [n, fone] of [[null, CEL.org], [ctx.ana, CEL.ana], [ctx.rui, CEL.rui]]) assert.equal(JSON.parse(fs.readFileSync(path.join(caminhoDa(n), 'creds.json'))).fone, fone);
  const l = await ate(async () => { const x = await linhaDe(ctx.ana); return x.conectado && x; }, 'situação gravada');
  assert.deepEqual([l.situacao, l.telefone, l.telefone_conectado, !!l.conectado_em, l.ultimo_erro], ['conectado', CEL.ana, CEL.ana, true, null]);
  assert.equal((await um('SELECT numero FROM wa_conexoes')).numero, CEL.org, 'o pessoal não mexe na conexão da Organização');
  const minha = (await ok(ANA, 'GET', N)).numeros.find((n) => n.id === ctx.ana);
  assert.deepEqual([minha.conectado, minha.situacao, minha.telefone], [true, 'conectado', CEL.ana]);
});

test('o mesmo contato escreve para os três: três conversas, cada uma só de quem pode, e a resposta sai pelo celular certo', async () => {
  const fone = novoFone();
  const [paraOrg, paraAna, paraRui] = ['para o escritório', 'reservado da Ana', 'reservado do Rui'].map((texto) => msg({ fone, texto }));
  sockDe(ctx.ana).chega(paraAna); sockDe(ctx.rui).chega(paraRui); sockDe(null).chega(paraOrg);
  await Promise.all([gravada(paraOrg.key.id, ctx.org), gravada(paraAna.key.id, ctx.ana), gravada(paraRui.key.id, ctx.rui)]);
  const todas = await conversas(fone);
  assert.deepEqual(todas.map((c) => c.numero_id).sort(), [ctx.org, ctx.ana, ctx.rui].sort());
  const de = Object.fromEntries(todas.map((c) => [c.numero_id, c]));
  assert.ok(de[ctx.org].lead_id); assert.equal(de[ctx.ana].lead_id, null); assert.equal(de[ctx.rui].lead_id, null, 'o pessoal não vira lead');

  for (const [quem, s] of Object.entries({ ana: ANA, rui: RUI, eva: EVA, bia: BIA, ...OUTROS })) {
    for (const [dono, n] of [['ana', ctx.ana], ['rui', ctx.rui]]) {
      assert.equal((await s('GET', `/api/whatsapp/inbox/${de[n].id}`)).status, quem === dono ? 200 : 404, `${quem} abre a do ${dono}`);
      if (quem !== dono) for (const acao of ['responder', 'midia']) assert.ok([403, 404].includes((await s('POST', `/api/whatsapp/conversas/${de[n].id}/${acao}`, { texto: 'x', arquivo_base64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'), nome: 'x.pdf' })).status), `${quem} ${acao}`);
    }
    const inbox = JSON.stringify((await s('GET', '/api/whatsapp/inbox')).corpo);
    assert.equal(/reservado da Ana/.test(inbox), quem === 'ana', quem); assert.equal(/reservado do Rui/.test(inbox), quem === 'rui', quem);
  }
  await respiro();
  assert.deepEqual([...new Set(falso.enviados.filter((e) => e.jid === jidDe(fone)).map((e) => e.pasta))], [pastaDe(null)], 'saudação só pela Organização: nada automático pelo pessoal');
  for (const [s, n, pasta] of [[ANA, ctx.org, null], [ANA, ctx.ana, ctx.ana], [RUI, ctx.rui, ctx.rui]]) {
    const { mensagem } = await ok(s, 'POST', `/api/whatsapp/conversas/${de[n].id}/responder`, { texto: `resposta ${n}` });
    const e = falso.enviados.at(-1);
    assert.deepEqual([e.pasta, e.jid, mensagem.erro ?? null], [pastaDe(pasta), jidDe(fone), null]); assert.match(e.conteudo.text, new RegExp(`resposta ${n}`));
  }
  assert.equal((await conversas(fone)).length, 3, 'o eco do envio não abre conversa');
});

test('cada tipo de mensagem, em cada conexão: ao vivo, recuperada, do celular, editada, arquivo e voz', async () => {
  const PDF = Buffer.from('%PDF-1.4\n%%EOF\n'); const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200, 1)]);
  for (const [n, numeroId] of TODAS()) {
    const s = n === ctx.rui ? RUI : ANA; const fone = novoFone(); const sock = () => sockDe(n);
    const viva = msg({ fone, texto: 'ao vivo' }); const antiga = msg({ fone, texto: 'com o Rito fora', em: new Date(Date.now() - 30 * 60000) }); const celular = msg({ fone, texto: 'pelo celular', doCelular: true });
    const arquivo = msg({ fone, message: { documentMessage: { fileName: 'laudo.pdf', mimetype: 'application/pdf' } } });
    falso.arquivos.set(arquivo.key.id, PDF);
    sock().chega(viva); sock().chega([antiga, celular], { type: 'append' }); sock().chega(arquivo);
    for (const m of [viva, antiga, celular, arquivo]) await gravada(m.key.id, numeroId);
    sock().chega([viva, antiga, celular], { type: 'append' }); await respiro(120);
    for (const m of [viva, antiga, celular, arquivo]) assert.deepEqual((await gravadas(m.key.id)).map((x) => x.numero_id), [numeroId], 'uma vez só, e só neste número');
    assert.ok((await gravada(celular.key.id, numeroId)).pelo_celular);
    await ate(async () => (await gravada(arquivo.key.id, numeroId)).midia_id, 'arquivo guardado');
    const edicao = { key: { remoteJid: jidDe(fone), fromMe: false, id: viva.key.id }, update: { message: { editedMessage: { message: { conversation: 'corrigida pelo contato' } } }, messageTimestamp: Math.floor(Date.now() / 1000) } };
    sock().ev.emit('messages.update', [edicao]);
    await ate(async () => (await gravada(viva.key.id, numeroId)).texto === 'corrigida pelo contato', 'edição do contato');

    // pelo Rito: texto, correção, documento e voz, sempre pela mesma conexão
    const [c] = await conversas(fone); const antes = falso.enviados.length;
    const { mensagem } = await ok(s, 'POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: 'valor 100' });
    const naTela = (await ok(s, 'GET', `/api/whatsapp/inbox/${c.id}`)).mensagens.find((m) => m.id === mensagem.id);
    assert.ok(naTela.editar || naTela.pode_editar || JSON.stringify(naTela).includes('"ate"'), 'a tela oferece editar');
    await ok(s, 'POST', `/api/whatsapp/conversas/${c.id}/mensagens/${mensagem.id}/editar`, { texto: 'valor 200' });
    assert.equal(falso.enviados.at(-1).conteudo.edit.id, mensagem.wa_id);
    await ok(s, 'POST', `/api/whatsapp/conversas/${c.id}/midia`, { arquivo_base64: PDF.toString('base64'), nome: 'proposta.pdf' });
    assert.ok(falso.enviados.at(-1).conteudo.document);
    await ok(s, 'POST', `/api/whatsapp/conversas/${c.id}/midia`, { arquivo_base64: OGG.toString('base64'), nome: 'voz.ogg', voz: true });
    assert.ok(falso.enviados.at(-1).conteudo.audio);
    assert.deepEqual([...new Set(falso.enviados.slice(antes).filter((e) => e.jid === jidDe(fone)).map((e) => e.pasta))], [pastaDe(n)]);
  }
});

test('mensagem entre dois números do escritório: cada lado fica na sua conversa', async () => {
  const id = novoId();
  sockDe(ctx.rui).chega(msg({ fone: CEL.org, id, texto: 'do Rui para o escritório', doCelular: true }), { type: 'append' });
  sockDe(null).chega(msg({ fone: CEL.rui, id, texto: 'do Rui para o escritório' }));
  await gravada(id, ctx.rui); await gravada(id, ctx.org);
  assert.deepEqual((await gravadas(id)).map((m) => m.direcao).sort(), ['entrada', 'saida']);
});

test('uma cai, as outras não sentem: rede, saída pelo celular, bloqueio e sessão aberta em outro lugar', async () => {
  const outras = () => [null, ctx.ana].map((n) => sockDe(n));
  const firmes = outras();
  // queda de rede: volta sozinha, sem QR
  let velho = sockDe(ctx.rui); velho.cair(428);
  await ate(() => sockDe(ctx.rui) !== velho && situacao(ctx.rui) === 'conectado', 'voltou');
  // enquanto está caída, o envio dá erro claro e não sai por outra
  falso.naoAbrir = (p) => p === pastaDe(ctx.rui);
  sockDe(ctx.rui).cair(503);
  const [c] = await sql('SELECT id FROM wa_conversas WHERE numero_id = $1 LIMIT 1', [ctx.rui]); const antes = falso.enviados.length;
  const r = await RUI('POST', `/api/whatsapp/conversas/${c.id}/responder`, { texto: 'não deve sair' });
  assert.match(JSON.stringify(r.corpo), /desconectado do Rito/); assert.equal(falso.enviados.length, antes);
  await ate(() => sockDe(ctx.rui) && !sockDe(ctx.rui).encerrado, 'tentando de novo');
  falso.naoAbrir = null; sockDe(ctx.rui).abrir(CEL.rui); await conectado(ctx.rui);

  for (const [codigo, motivo] of [[403, /bloqueio/], [440, /outro lugar/]]) {
    velho = sockDe(ctx.rui); velho.cair(codigo); await respiro(250);
    assert.equal(sockDe(ctx.rui), velho, `${codigo}: não insiste sozinha`); assert.ok(temSessao(ctx.rui));
    const n = (await ok(RUI, 'GET', N)).numeros.find((x) => x.id === ctx.rui);
    assert.equal(n.conectado, false); assert.match(n.motivo, motivo); assert.match((await linhaDe(ctx.rui)).ultimo_erro, motivo);
    await religar(RUI, ctx.rui);
  }
  sockDe(ctx.rui).cair(401); await respiro();
  assert.ok(!fs.existsSync(caminhoDa(ctx.rui))); assert.match((await consultar(RUI, ctx.rui)).erro, /saiu no celular/);
  assert.ok(temSessao(null) && temSessao(ctx.ana), 'só a pasta dela foi apagada');
  assert.deepEqual(outras(), firmes, 'as outras continuam na mesma conexão'); assert.ok(firmes.every((s) => !s.encerrado && !s.saiu));
  // e o contrário: a Organização cai e volta sem mexer nas pessoais
  await conectarPessoal(RUI, ctx.rui, CEL.rui);
  const [a, b] = [sockDe(ctx.ana), sockDe(ctx.rui)]; sockDe(null).cair(428); await orgConectada();
  assert.deepEqual([sockDe(ctx.ana), sockDe(ctx.rui)], [a, b]); await tresNoAr();
});

test('evento atrasado da conexão antiga não mexe na nova, mas a mensagem que ela já tinha recebido entra', async () => {
  const velho = sockDe(ctx.rui);
  await ok(RUI, 'POST', `${N}/${ctx.rui}/sair`); assert.equal(velho.saiu, 1);
  await conectarPessoal(RUI, ctx.rui, CEL.rui);
  const novo = sockDe(ctx.rui); const salvas = () => { try { return fs.readFileSync(path.join(caminhoDa(ctx.rui), 'salvas.txt'), 'utf8').length; } catch { return 0; } };
  const antes = salvas();
  velho.cair(401); velho.cair(428); velho.pedirQr(); velho.ev.emit('creds.update', {}); velho.ev.emit('connection.update', { connection: 'open' });
  const m = msg({ fone: novoFone(), texto: 'recebida pela antiga' }); velho.chega(m);
  await gravada(m.key.id, ctx.rui); await respiro();
  assert.equal(situacao(ctx.rui), 'conectado'); assert.equal(sockDe(ctx.rui), novo); assert.ok(temSessao(ctx.rui)); assert.equal(salvas(), antes);
  await tresNoAr();
});

test('cliques repetidos, sair no meio da abertura e QR que ninguém leu', async () => {
  const id = ctx.eva; await ok(EVA, 'PATCH', `${N}/${id}`, { ativo: true });
  const quantos = () => falso.socks.filter((s) => s.pasta === pastaDe(id)).length;
  await Promise.all([1, 2, 3].map(() => ok(EVA, 'POST', `${N}/${id}/conectar`)));
  assert.equal(quantos(), 1, 'uma conexão só');
  // ninguém leu: para, sem gerar QR para sempre
  sockDe(id).cair(408); await respiro();
  assert.equal(quantos(), 1); assert.match((await consultar(EVA, id)).erro, /venceu/); assert.ok(!fs.existsSync(caminhoDa(id)));
  // desiste enquanto a abertura ainda lê as credenciais: a conexão não nasce depois
  let soltar; falso.segurarAbertura = () => new Promise((r) => { soltar = r; });
  const pedido = wa.conectarNumero(ctx.conta, id, { id: ctx.ids.eva, nome: 'Eva' });
  await ate(() => soltar, 'abertura no meio');
  const saida = wa.sairDoNumero(ctx.conta, id); soltar(); falso.segurarAbertura = null;
  await saida; await pedido; await respiro();
  assert.equal(quantos(), 1, 'nenhuma conexão depois de sair'); assert.equal(situacao(id), 'desconectado'); assert.ok(!temSessao(id));
  await tresNoAr();
});

test('o mesmo celular em dois números é recusado, inclusive ao mesmo tempo e sem o 9º dígito; e o pessoal não troca de telefone', async () => {
  const anaFirme = sockDe(ctx.ana);
  for (const fone of [CEL.ana, CEL.ana.replace('55929', '5592'), CEL.org]) {
    await lerQr(EVA, ctx.eva, fone);
    const r = await ate(async () => { const x = await consultar(EVA, ctx.eva); return x.erro && x; }, 'recusa');
    assert.match(r.erro, /já está ligado a outro número/); assert.ok(!/Ana/.test(r.erro), 'não diz de que pessoa é');
    assert.equal(/é o da Organização.*em Integrações/.test(r.erro), fone === CEL.org, 'a Organização não se desativa: diz onde trocar');
    await ate(() => sockDe(ctx.eva).saiu === 1 && !fs.existsSync(caminhoDa(ctx.eva)), 'saiu do celular e apagou a sessão nova');
  }
  assert.equal((await linhaDe(ctx.eva)).telefone_conectado, null); assert.equal(sockDe(ctx.ana), anaFirme); assert.ok(!anaFirme.encerrado); await tresNoAr();
  // mensagem que chegou antes da recusa não entra em lugar nenhum
  await lerQr(EVA, ctx.eva, CEL.ana); falso.naoAbrir = null;
  const m = msg({ fone: novoFone() }); await ate(() => falso.da(pastaDe(ctx.eva)).user, 'abriu'); falso.da(pastaDe(ctx.eva)).chega(m);
  await ate(() => sockDe(ctx.eva).saiu, 'recusada'); await respiro(); assert.equal((await gravadas(m.key.id)).length, 0);

  // dois números, o mesmo celular, ao mesmo tempo: só um fica
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 4 });
  const extra = await criarPessoal(EVA, 'Segundo da Eva');
  await ok(EVA, 'POST', `${N}/${ctx.eva}/conectar`); await ok(EVA, 'POST', `${N}/${extra}/conectar`);
  sockDe(ctx.eva).ler(CEL.eva); sockDe(extra).ler(CEL.eva);
  await ate(() => [ctx.eva, extra].filter((n) => situacao(n) === 'conectado').length === 1 && [ctx.eva, extra].filter((n) => situacao(n) === 'desconectado').length === 1, 'um conecta e o outro é recusado');
  const ficou = situacao(ctx.eva) === 'conectado' ? ctx.eva : extra; const saiu = ficou === extra ? ctx.eva : extra;
  // a trava do telefone só vale para número que já teve conversa (sem nenhuma, o celular certo pode tomar o lugar)
  const primeira = msg({ fone: novoFone() }); sockDe(ficou).chega(primeira); await gravada(primeira.key.id, ficou);
  await ok(EVA, 'POST', `${N}/${ficou}/sair`);
  // outro telefone no número que já teve conversas: recusa. O mesmo telefone volta.
  await lerQr(EVA, ficou, CEL.novo);
  assert.match((await ate(async () => { const x = await consultar(EVA, ficou); return x.erro && x; }, 'recusa')).erro, /cadastre um número novo/);
  await conectarPessoal(EVA, ficou, CEL.eva);
  await ok(EVA, 'DELETE', `${N}/${saiu}`); ctx.eva = ficou;

  // a Organização também não aceita o celular de um pessoal, e nada acontece com o pessoal
  await ok(ANA, 'POST', '/api/whatsapp/sair'); await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar'); sockDe(null).ler(CEL.rui);
  await ate(async () => /já está ligado/.test((await ok(ANA, 'POST', '/api/whatsapp/qr/consultar')).erro || ''), 'Organização recusada');
  assert.equal(situacao(ctx.rui), 'conectado');
  await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar'); sockDe(null).ler(CEL.org); await orgConectada(); await tresNoAr();
});

test('o que o WhatsApp já entregou e a biblioteca ainda segurava é gravado na queda, ao sair e ao desligar', async () => {
  const m1 = msg({ fone: novoFone(), texto: 'na queda' }); const s = sockDe(ctx.ana); s.chega(m1, { type: 'append', guardar: true }); s.cair(428);
  await gravada(m1.key.id, ctx.ana); await conectado(ctx.ana);
  const m2 = msg({ fone: novoFone(), texto: 'ao sair' }); sockDe(ctx.eva).chega(m2, { guardar: true });
  await ok(EVA, 'POST', `${N}/${ctx.eva}/sair`); await gravada(m2.key.id, ctx.eva);
  const ms = TODAS().map(([n, id]) => { const m = msg({ fone: novoFone(), texto: 'ao desligar' }); sockDe(n).chega(m, { guardar: true }); return [m, id]; });
  await wa.pausarWhatsapp();
  for (const [m, id] of ms) assert.deepEqual((await gravadas(m.key.id)).map((x) => x.numero_id), [id], 'já gravada quando o desligamento termina');
  assert.equal(falso.abertas().length, 0); assert.ok(falso.socks.slice(-3).every((x) => !x.saiu), 'desligar não encerra a sessão');
  assert.equal((await linhaDe(ctx.ana)).conectado, false);
});

test('reinício: todas voltam sem QR, a Organização primeiro e uma de cada vez; pasta sem número ou de número desativado não conecta', async () => {
  const orfa = pastaDe(999999); const inativa = caminhoDa(ctx.eva); const antigas = falso.socks.length;
  for (const p of [path.join(process.env.WA_PASTA, orfa), inativa]) { fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'creds.json'), JSON.stringify({ ficticio: true, fone: CEL.eva })); }
  await sql('UPDATE wa_numeros SET ativo = false WHERE id = $1', [ctx.eva]);
  await sql(`UPDATE wa_numeros SET conectado = true, situacao = 'conectado' WHERE id = $1`, [ctx.eva]); // como fica depois de uma queda do servidor
  const nomes = ['lixo', 'conta-x', `conta-${ctx.conta}-n0`, `conta-${ctx.conta}-copia`]; for (const p of nomes) fs.mkdirSync(path.join(process.env.WA_PASTA, p));
  let juntas = 0; const { segurarAbertura } = falso; falso.segurarAbertura = async () => { juntas = Math.max(juntas, falso.socks.slice(antigas).filter((s) => !s.user).length); };
  await ligar(); falso.segurarAbertura = segurarAbertura;
  assert.deepEqual(falso.socks.slice(antigas).map((s) => s.pasta), [null, ctx.ana, ctx.rui].map(pastaDe)); assert.equal(juntas, 0, 'a seguinte só abre depois que a anterior conectou');
  await orgConectada(); await conectado(ctx.ana); await conectado(ctx.rui); await tresNoAr();
  assert.ok(fs.existsSync(path.join(process.env.WA_PASTA, orfa)), 'pasta desconhecida fica onde está'); assert.ok(!fs.existsSync(inativa), 'credencial de número desativado é apagada');
  assert.equal((await linhaDe(ctx.eva)).conectado, false);
  for (const p of [orfa, ...nomes]) fs.rmSync(path.join(process.env.WA_PASTA, p), { recursive: true });
});

test('uma sessão que não abre não impede as outras; desligar no meio da subida ou da espera não deixa conexão nova', async () => {
  await wa.pausarWhatsapp(); let antes = falso.socks.length;
  falso.segurarAbertura = async (p) => { if (p === pastaDe(ctx.ana)) throw new Error('arquivo estragado'); };
  const guarda = console.error; console.error = () => {}; try { await ligar(); } finally { console.error = guarda; }
  assert.deepEqual(falso.socks.slice(antes).map((s) => s.pasta), [null, ctx.rui].map(pastaDe));
  falso.segurarAbertura = null;
  assert.match((await consultar(ANA, ctx.ana)).erro, /Não foi possível abrir/); await religar(ANA, ctx.ana);

  // no meio da abertura
  await wa.pausarWhatsapp(); antes = falso.socks.length; let soltar;
  falso.segurarAbertura = () => new Promise((r) => { soltar = r; });
  const subida = ligar(); await ate(() => soltar, 'abrindo'); const fim = wa.pausarWhatsapp(); soltar(); falso.segurarAbertura = null; await fim; await subida; await respiro();
  assert.equal(falso.socks.length, antes, 'nenhuma nasceu depois de desligar');
  // com reconexão marcada
  await ligar(); await tresNoAr(); for (const [n] of TODAS()) sockDe(n).cair(428); antes = falso.socks.length;
  await wa.pausarWhatsapp(); await respiro(300);
  assert.equal(falso.socks.length, antes, 'reconexões canceladas');
  assert.equal((await ANA('POST', `${N}/${ctx.ana}/conectar`)).status, 503, 'desligando: não abre');
  await ligar(); await tresNoAr();
});

test('interruptor desligado com pessoais no ar: não religam, a sessão fica guardada, e sair continua valendo', async () => {
  await wa.pausarWhatsapp(); process.env.WA_QR_PESSOAL = '0';
  await ligar(); await orgConectada();
  assert.deepEqual([abertasDe(null), abertasDe(ctx.ana), abertasDe(ctx.rui)], [1, 0, 0]); assert.ok(temSessao(ctx.ana) && temSessao(ctx.rui));
  await recusa(ANA, 'POST', `${N}/${ctx.ana}/conectar`, {}, 409, /não está liberado/);
  await ok(ANA, 'PATCH', `${N}/${ctx.ana}`, { nome: 'Celular da Ana (novo nome)', provedor: 'baileys' }); // a tela manda o provedor junto
  const r = await ok(ANA, 'POST', `${N}/${ctx.ana}/sair`);
  assert.equal(r.aparelho_encerrado, false); assert.match(r.aviso, /Aparelhos conectados/); assert.ok(!temSessao(ctx.ana)); assert.ok(temSessao(null) && temSessao(ctx.rui));
  process.env.WA_QR_PESSOAL = '1';
  await conectarPessoal(ANA, ctx.ana, CEL.ana); await religar(RUI, ctx.rui); await tresNoAr();
});

test('desconectar é direito da pessoa: sem permissão de cadastrar, sem módulo de WhatsApp e com qualquer cargo', async () => {
  const modelo = (await ok(ANA, 'GET', '/api/cargos')).modelos.find((m) => m.nome === 'Recepcionista');
  const semNada = (await ok(ANA, 'POST', '/api/cargos', { ...modelo, nome: 'Sem WhatsApp', permissoes: { alcance: 'meus', especiais: [], modulos: { agenda: ['ver'] } } })).cargo.id;
  const antigo = (await um('SELECT cargo_id FROM usuarios WHERE id = $1', [ctx.ids.rui])).cargo_id;
  await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.ids.rui, cargo_id: semNada });
  await recusa(RUI, 'POST', `${N}/${ctx.rui}/conectar`, {}, 403); await recusa(RUI, 'DELETE', `${N}/${ctx.rui}`, {}, 403);
  assert.equal((await consultar(RUI, ctx.rui)).situacao, 'conectado');
  const s = sockDe(ctx.rui); const r = await ok(RUI, 'POST', `${N}/${ctx.rui}/sair`);
  assert.deepEqual([r.situacao, r.aparelho_encerrado, r.aviso, s.saiu], ['desconectado', true, null, 1]); assert.ok(!temSessao(ctx.rui));
  assert.ok(temSessao(null) && temSessao(ctx.ana)); assert.equal(abertasDe(null), 1);
  assert.equal((await ok(RUI, 'POST', `${N}/${ctx.rui}/sair`)).aparelho_encerrado, null, 'sair duas vezes não dá erro');
  await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.ids.rui, cargo_id: antigo });
  assert.equal((await sql(`SELECT 1 FROM auditoria WHERE acao = 'whatsapp.numero.desconectar' AND entidade_id = $1::text AND usuario_id = $2`, [String(ctx.rui), ctx.ids.rui])).length, 2);
  await conectarPessoal(RUI, ctx.rui, CEL.rui);
});

test('desativar encerra o aparelho; reativar pede QR; trocar de provedor também encerra', async () => {
  let s = sockDe(ctx.rui);
  await ok(ANA, 'PATCH', `${N}/${ctx.rui}`, { ativo: false }); // quem cadastra números pode desativar o de outra pessoa
  assert.deepEqual([s.saiu, s.encerrado, temSessao(ctx.rui), (await linhaDe(ctx.rui)).conectado], [1, true, false, false]);
  await recusa(RUI, 'POST', `${N}/${ctx.rui}/conectar`, {}, 409, /Ligue o número/);
  s.cair(428); await respiro(); assert.equal(sockDe(ctx.rui), s, 'não volta sozinho');
  await ok(RUI, 'PATCH', `${N}/${ctx.rui}`, { ativo: true }); await conectarPessoal(RUI, ctx.rui, CEL.rui);
  s = sockDe(ctx.rui); await ok(RUI, 'PATCH', `${N}/${ctx.rui}`, { provedor: 'simulador' });
  assert.deepEqual([s.saiu, temSessao(ctx.rui), (await linhaDe(ctx.rui)).situacao], [1, false, null]);
  await ok(RUI, 'PATCH', `${N}/${ctx.rui}`, { provedor: 'baileys' });
  await lerQr(RUI, ctx.rui, CEL.novo); await ate(async () => /número novo/.test((await consultar(RUI, ctx.rui)).erro || ''), 'nem trocando de provedor ele muda de telefone');
  await conectarPessoal(RUI, ctx.rui, CEL.rui); await tresNoAr();
  // desativado por outro caminho (direto no banco): a conferência do motor encerra
  s = sockDe(ctx.rui); await sql('UPDATE wa_numeros SET ativo = false WHERE id = $1', [ctx.rui]); await wa.conferirPessoais();
  assert.deepEqual([s.saiu, temSessao(ctx.rui)], [1, false]); assert.equal(abertasDe(ctx.ana), 1);
  await sql('UPDATE wa_numeros SET ativo = true WHERE id = $1', [ctx.rui]); await conectarPessoal(RUI, ctx.rui, CEL.rui);
});

test('sair com o WhatsApp travado: não segura a pessoa mais que o prazo, e as credenciais somem', async () => {
  sockDe(ctx.rui).logout = () => new Promise(() => {});
  const t = Date.now(); const r = await ok(RUI, 'POST', `${N}/${ctx.rui}/sair`);
  assert.ok(Date.now() - t < 9000); assert.equal(r.aparelho_encerrado, false); assert.match(r.aviso, /remova o Rito/); assert.ok(!temSessao(ctx.rui));
  await conectarPessoal(RUI, ctx.rui, CEL.rui);
});

test('excluir e ignorar no pessoal por QR: some só dali, e o contato ignorado não volta', async () => {
  const lixeira = await import('../src/wa-lixeira.js'); const fone = novoFone();
  const a = msg({ fone, texto: 'oi Rui' }); sockDe(ctx.rui).chega(a); const doRui = (await gravada(a.key.id, ctx.rui)).conversa_id;
  await ANA('POST', '/api/whatsapp/lixeira', { ids: [doRui] }); await ok(RUI, 'GET', `/api/whatsapp/inbox/${doRui}`); // nem a dona exclui a do Rui
  await ok(RUI, 'POST', '/api/whatsapp/lixeira', { ids: [doRui], ignorar: true }); await lixeira.aguardarLixeira();
  const c = msg({ fone, texto: 'de novo' }); const d = msg({ fone, texto: 'de novo no escritório' }); sockDe(ctx.rui).chega(c); sockDe(null).chega(d);
  const daOrg = (await gravada(d.key.id, ctx.org)).conversa_id; await respiro(); assert.equal((await gravadas(c.key.id)).length, 0, 'ignorado no pessoal');
  assert.equal((await ok(ANA, 'GET', `/api/whatsapp/inbox/${daOrg}`)).mensagens.some((m) => m.texto === 'de novo no escritório'), true);
});

test('outro escritório: mesmo celular permitido, nada se mistura', async () => {
  const id = await criarPessoal(BIA, 'Celular da Bia'); const pasta = `conta-${ctx.contaB}-n${id}`;
  await ok(BIA, 'POST', `${N}/${id}/conectar`); falso.da(pasta).ler(CEL.bia);
  await ate(() => wa.situacaoDoNumero(ctx.contaB, id).conectado, 'Bia conectada');
  for (const acao of ['conectar', 'qr/consultar', 'sair']) { await recusa(BIA, 'POST', `${N}/${ctx.ana}/${acao}`, {}, 404); await recusa(ANA, 'POST', `${N}/${id}/${acao}`, {}, 404); }
  const fone = novoFone(); const m = msg({ fone, texto: 'segredo da Beta' }); falso.da(pasta).chega(m);
  await ate(async () => (await db.comConta(ctx.contaB, () => db.linhas('SELECT 1 FROM wa_mensagens WHERE wa_id = $1', [m.key.id]))).length, 'gravada na Beta');
  assert.equal((await gravadas(m.key.id)).length, 0); assert.equal((await conversas(fone)).length, 0);
  await ok(BIA, 'POST', `${N}/${id}/sair`); await tresNoAr();
});

test('a pessoa sai do escritório: o WhatsApp dela sai do Rito na hora; se voltar, só com QR novo', async () => {
  const s = sockDe(ctx.rui);
  await ok(ANA, 'PATCH', `/api/equipe/${ctx.ids.rui}`, { ativo: false });
  assert.deepEqual([s.saiu, temSessao(ctx.rui), situacao(ctx.rui)], [1, false, 'desconectado']);
  const l = await linhaDe(ctx.rui); assert.deepEqual([l.ativo, l.conectado], [false, false]);
  await wa.pausarWhatsapp(); const antes = falso.socks.length; await ligar();
  assert.deepEqual(falso.socks.slice(antes).map((x) => x.pasta), [null, ctx.ana].map(pastaDe), 'nem depois de reiniciar');
  await ok(ANA, 'PATCH', `/api/equipe/${ctx.ids.rui}`, { ativo: true }); await respiro();
  assert.equal(situacao(ctx.rui), 'desconectado');
});

test('a conexão que abre durante o pedido de alguém recebe como rotina do servidor, sem herdar o acesso da pessoa', async () => {
  const quem = [];
  wa.definirAoReceber((conta, m, extra) => { quem.push(db.ctx()?.usuarioId ?? null); return atendimento.receber(conta, m, extra); });
  const m = msg({ fone: novoFone(), texto: 'durante o pedido' });
  sockDe(null).cair(440); await respiro();
  falso.aoAbrir = (s) => s.chega(m);
  // qualquer pessoa que abre a tela do WhatsApp religa a Organização pela sessão salva
  assert.equal((await ok(OUTROS.secretaria, 'GET', '/api/whatsapp')).conexao.conectado, true);
  await gravada(m.key.id, ctx.org); assert.deepEqual(quem, [null]);
  wa.definirAoReceber(atendimento.receber); await orgConectada();
});

// ---------- números extras da Organização por QR Code ----------
const EXTRA = { um: '5592981000011', dois: '5592981000012', livre: '5592981000013' };
const criarExtra = async (s, nome, funcao = 'geral') => (await ok(s, 'POST', N, { nome, provedor: 'baileys', funcao })).numero.id;
const saidas = (pasta) => falso.enviados.filter((e) => e.pasta === pastaDe(pasta));
const chegaEm = async (numero, fone, texto = 'Olá, preciso de ajuda') => { const m = msg({ fone, texto }); sockDe(numero).chega(m); await gravada(m.key.id, numero ?? ctx.org); await respiro(); return m; };
const recusaDoQr = async (s, id, fone) => {
  await lerQr(s, id, fone);
  const r = await ate(async () => { const x = await consultar(s, id); return x.erro && x; }, `recusa do ${fone}`);
  assert.match(r.erro, /Este número de WhatsApp já está ligado a outro número/);
  await ate(() => !temSessao(id), 'sessão nova apagada');
};

test('números extras por QR Code: quem cadastra liga, o celular mostra qual número entrou, e só ele', async () => {
  await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar'); sockDe(null).ler(CEL.org); await orgConectada();
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 30 });
  ctx.x1 = await criarExtra(ANA, 'Extra um');
  ctx.x2 = await criarExtra(EVA, 'Extra dois', 'posvenda');

  // sem a permissão de cadastrar números: nem QR, nem consulta, nem desconectar
  const semCadastro = (await ok(ANA, 'POST', '/api/cargos', { nome: 'Sem cadastro', papel_base: 'advogado', nivel: 5, permissoes: { modulos: { whatsapp: ['ver', 'criar', 'editar', 'apagar'] }, especiais: [], alcance: 'escritorio' } })).cargo.id;
  await ok(ANA, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.ids.cargo_tudo, cargo_id: semCadastro });
  for (const [quem, s] of Object.entries(OUTROS)) {
    for (const acao of ['conectar', 'qr/consultar', 'sair']) assert.equal((await s('POST', `${N}/${ctx.x1}/${acao}`, {})).status, 403, `${quem} ${acao}`);
  }
  for (const acao of ['conectar', 'qr/consultar', 'sair']) await recusa(BIA, 'POST', `${N}/${ctx.x1}/${acao}`, {}, 404);
  assert.equal(sockDe(ctx.x1), null, 'nem chegou a abrir');

  const r = await ok(EVA, 'POST', `${N}/${ctx.x1}/conectar`);
  assert.match(r.qr_png, /^data:image/);
  assert.match(r.aviso, /Nada é enviado automaticamente/); assert.ok(!/só você/i.test(r.aviso), 'não é o aviso do pessoal');
  sockDe(ctx.x1).ler(EXTRA.um); await conectado(ctx.x1);
  assert.equal((await consultar(EVA, ctx.x1)).numero, EXTRA.um, 'a tela mostra qual número entrou');
  await lerQr(ANA, ctx.x2, EXTRA.dois); await conectado(ctx.x2);
  assert.deepEqual([(await linhaDe(ctx.x1)).telefone_conectado, (await linhaDe(ctx.x2)).telefone_conectado], [EXTRA.um, EXTRA.dois]);
  assert.equal((await ANA('PATCH', `${N}/${ctx.x1}`, { funcao: 'pessoal' })).status, 409, 'não vira pessoal');
});

test('pelos extras por QR Code nada sai sozinho: nem saudação, nem assistente, nem automação; a equipe responde com o nome', async () => {
  // o controle: a mesma situação na Organização manda a saudação
  const naOrg = novoFone(); await chegaEm(null, naOrg);
  await ate(() => falso.enviados.some((e) => e.jid === jidDe(naOrg)), 'saudação pela Organização');

  const lead = novoFone(); await chegaEm(ctx.x1, lead); await chegaEm(ctx.x2, novoFone(), 'oi');
  // um cliente que escreve "1" (pedido de andamento), com o assistente ligado
  const doCliente = novoFone();
  await ok(ANA, 'POST', '/api/clientes', { nome: 'Cliente Fictício', telefone: doCliente, whatsapp_autorizado: true });
  await sql('UPDATE wa_conexoes SET ia_ligada = true');
  const erros = []; const guarda = console.error; console.error = (...x) => erros.push(x.join(' '));
  try {
    await chegaEm(ctx.x1, doCliente, 'menu');
    await ate(async () => (await conversas(doCliente))[0]?.aguardando_equipe_desde, 'o cliente entra na fila da equipe');
    for (const texto of ['1', 'quero falar com atendente', 'SAIR']) await chegaEm(ctx.x1, doCliente, texto);
    await respiro(500);
  } finally { console.error = guarda; }
  assert.deepEqual(erros, [], 'não tenta enviar e não dá erro');
  // o pedido de sair dos avisos vale, mesmo sem resposta automática
  assert.equal((await um('SELECT whatsapp_autorizado AS a FROM clientes WHERE telefone = $1', [doCliente])).a, false);
  assert.deepEqual([saidas(ctx.x1).length, saidas(ctx.x2).length], [0, 0]);
  const [conv] = await conversas(lead);
  assert.ok(conv.lead_id && conv.aguardando_equipe_desde, 'vira contato e espera a equipe');
  assert.equal(conv.aviso_lead_em, null, 'a saudação não conta como dada');
  assert.equal((await sql(`SELECT 1 FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE c.numero_id = ANY($1::int[]) AND m.direcao = 'saida'`, [[ctx.x1, ctx.x2]])).length, 0);

  // o caminho único das mensagens de texto recusa o que não é de uma pessoa da equipe
  for (const extra of [{ autor: 'sistema' }, { autor: 'ia' }, { autor: 'modelo' }, { autor: 'equipe' }]) {
    await assert.rejects(db.comConta(ctx.conta, () => atendimento.responder(ctx.conta, conv, 'sozinho', extra)), /nada é enviado automaticamente/);
  }
  await recusa(ANA, 'PUT', `/api/automacoes/numeros/${ctx.x1}`, { envia_automacao: true }, 409, /nada é enviado automaticamente/);

  // a equipe responde pelo número certo, e o nome sai na frente como na Organização
  const { mensagem } = await ok(ANA, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'bom dia' });
  assert.equal(mensagem.erro ?? null, null);
  assert.deepEqual([saidas(ctx.x1).length, saidas(ctx.x1)[0].conteudo.text], [1, '*Ana:* bom dia']);
});

test('no número pessoal a resposta sai sem o nome; o mesmo vale para a legenda de arquivo', async () => {
  const fone = novoFone(); await chegaEm(ctx.ana, fone);
  const [conv] = await conversas(fone);
  await ok(ANA, 'POST', `/api/whatsapp/conversas/${conv.id}/responder`, { texto: 'oi, tudo bem?' });
  assert.equal(falso.enviados.at(-1).conteudo.text, 'oi, tudo bem?');
  await ok(ANA, 'POST', `/api/whatsapp/conversas/${conv.id}/midia`, { arquivo_base64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'), nome: 'x.pdf', legenda: 'segue' });
  assert.equal(falso.enviados.at(-1).conteudo.caption, 'segue');
});

test('o mesmo número de WhatsApp não entra duas vezes, mesmo com o outro desconectado; números diferentes entram', async () => {
  const terceiro = await criarExtra(ANA, 'Extra três');
  for (const fone of [CEL.org, CEL.ana, CEL.ana.replace('55929', '5592'), EXTRA.um]) await recusaDoQr(ANA, terceiro, fone);
  const segundoDaAna = await criarPessoal(ANA, 'Segundo da Ana');
  for (const fone of [CEL.org, EXTRA.dois]) await recusaDoQr(ANA, segundoDaAna, fone);

  // o pessoal saiu pelo celular (caiu de vez): o número continua preso ao cadastro dele, e não aparece para a equipe
  sockDe(ctx.ana).cair(401); await ate(() => situacao(ctx.ana) === 'desconectado', 'saiu');
  await recusaDoQr(ANA, terceiro, CEL.ana);
  // a Organização desconectada também continua dona do número dela
  await ok(ANA, 'POST', '/api/whatsapp/sair');
  await recusaDoQr(ANA, terceiro, CEL.org);
  await ok(ANA, 'POST', '/api/whatsapp/qr/iniciar'); sockDe(null).ler(CEL.org); await orgConectada();

  // gateway ou API oficial: o telefone digitado também é conferido
  for (const telefone of [CEL.org, CEL.ana, EXTRA.um]) {
    await recusa(ANA, 'POST', N, { nome: 'Por API', telefone, provedor: 'meta', campos: {} }, 409, /já está ligado/);
  }

  // leu o WhatsApp errado num número sem conversas: desconectar solta o número
  await lerQr(ANA, terceiro, EXTRA.livre); await conectado(terceiro);
  assert.equal((await ok(ANA, 'POST', `${N}/${terceiro}/sair`)).preso, null);
  assert.equal((await linhaDe(terceiro)).telefone_conectado, null);
  await conectarPessoal(ANA, segundoDaAna, EXTRA.livre);
  // o segundo pessoal é só da Ana, como o primeiro
  const fone = novoFone(); await chegaEm(segundoDaAna, fone, 'particular');
  const [conv] = await conversas(fone);
  assert.equal((await EVA('GET', `/api/whatsapp/inbox/${conv.id}`)).status, 404);
  assert.equal((await ANA('GET', `/api/whatsapp/inbox/${conv.id}`)).status, 200);
  assert.equal(saidas(segundoDaAna).length, 0);

  // com o cadastro antigo desativado, o número dele fica livre
  await ok(ANA, 'DELETE', `${N}/${ctx.ana}`);
  await lerQr(ANA, terceiro, CEL.ana); await conectado(terceiro);
  await ok(ANA, 'DELETE', `${N}/${terceiro}`);
  ctx.segundo = segundoDaAna;
});

test('o limite de números por QR Code conta pessoais e extras juntos', async () => {
  const emUso = (await ok(ANA, 'GET', N)).pessoais_qr_em_uso;
  assert.equal(emUso, (await sql(`SELECT 1 FROM wa_numeros WHERE provedor = 'baileys' AND ativo`)).length);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: emUso });
  for (const funcao of ['geral', 'pessoal']) await recusa(ANA, 'POST', N, { nome: `Passa do limite ${funcao}`, provedor: 'baileys', funcao }, 409, /máximo de números por QR Code/);
  await ok(ANA, 'PUT', `${N}/limite`, { limite_pessoais_qr: 30 });
});

test('os extras voltam depois de reiniciar, sem QR; desativado, sai do celular', async () => {
  await wa.pausarWhatsapp(); await ligar();
  await conectado(ctx.x1); await conectado(ctx.x2);
  const s = sockDe(ctx.x2);
  await ok(ANA, 'DELETE', `${N}/${ctx.x2}`);
  assert.deepEqual([s.saiu, temSessao(ctx.x2), situacao(ctx.x2)], [1, false, 'desconectado']);
});

test('reativar um cadastro antigo não derruba o número que hoje usa aquele telefone', async () => {
  const X = '5592981000078';
  const antigo = await criarPessoal(ANA, 'Cadastro antigo');
  await conectarPessoal(ANA, antigo, X);
  await ok(ANA, 'DELETE', `${N}/${antigo}`);
  const novo = await criarPessoal(ANA, 'Em uso');
  await conectarPessoal(ANA, novo, X);
  for (const caminho of [`${N}/${antigo}`, `/api/whatsapp/meu-numero/${antigo}`]) await recusa(ANA, 'PATCH', caminho, { ativo: true }, 409, /já está ligado a outro número/);
  // nem trocando de provedor e voltando ao QR (o telefone que ele leu antes continua guardado)
  await ok(ANA, 'PATCH', `${N}/${antigo}`, { provedor: 'simulador', telefone: null });
  await recusa(ANA, 'PATCH', `${N}/${antigo}`, { provedor: 'baileys', ativo: true }, 409, /já está ligado a outro número/);
  assert.equal((await linhaDe(antigo)).ativo, false);
  // o que está em uso aguenta uma queda comum e um reinício
  sockDe(novo).cair(428); await respiro(); await conectado(novo);
  await wa.pausarWhatsapp(); await ligar(); await conectado(novo);
  assert.ok(temSessao(novo));
  // solto o telefone, o cadastro antigo volta
  await ok(ANA, 'DELETE', `${N}/${novo}`);
  await ok(ANA, 'PATCH', `${N}/${antigo}`, { provedor: 'baileys', ativo: true });
  await ok(ANA, 'DELETE', `${N}/${antigo}`);
});

test('leu o WhatsApp errado e já entrou conversa: a tela é avisada de que o cadastro ficou preso', async () => {
  for (const [funcao, frase] of [['geral', /visíveis para a equipe/], ['pessoal', /só você as vê/]]) {
    const id = (await ok(ANA, 'POST', N, { nome: `Errado ${funcao}`, provedor: 'baileys', funcao })).numero.id;
    await conectarPessoal(ANA, id, novoFone()); await chegaEm(id, novoFone());
    const r = await ok(ANA, 'POST', `${N}/${id}/sair`);
    assert.match(r.preso, frase); assert.match(r.preso, /não aceita outro número/);
    assert.ok((await linhaDe(id)).telefone_conectado, 'continua preso');
    await ok(ANA, 'DELETE', `${N}/${id}`);
  }
});

test('número de QR não recebe agente de atendimento', async () => {
  for (const id of [ctx.x1, ctx.segundo]) {
    await recusa(ANA, 'POST', '/api/agentes', { tipo: 'atendimento', nome: `Agente ${id}`, config: { wa_numero_id: id, prompt: 'atenda bem', modelo_ia: 'claude-sonnet-5-5', esforco: 'low' } }, 400, /não tem agente/);
  }
});

test('número de pessoa sem acesso não religa, mesmo que o cadastro continue ativo', async () => {
  const id = await criarPessoal(EVA, 'Terceiro da Eva');
  await conectarPessoal(EVA, id, novoFone());
  await sql('UPDATE usuarios SET ativo = false WHERE id = $1', [ctx.ids.eva]); // direto no banco: sem a rota, que já desliga
  try {
    await wa.pausarWhatsapp(); const antes = falso.socks.length; await ligar();
    assert.ok(!falso.socks.slice(antes).some((s) => s.pasta === pastaDe(id)));
    assert.ok(falso.socks.slice(antes).some((s) => s.pasta === pastaDe(ctx.segundo)), 'os outros voltam');
  } finally { await sql('UPDATE usuarios SET ativo = true WHERE id = $1', [ctx.ids.eva]); }
  await ok(ANA, 'DELETE', `${N}/${id}`);
});

test('a Organização sai: os pessoais continuam', async () => {
  await ok(ANA, 'POST', '/api/whatsapp/sair');
  assert.ok(!temSessao(null)); assert.ok(temSessao(ctx.segundo)); assert.equal(situacao(ctx.segundo), 'conectado');
  await assert.rejects(wa.sairDoNumero(ctx.conta, null), /inválido/);
});
