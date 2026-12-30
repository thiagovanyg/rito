// WhatsApp, etapa 5, num PostgreSQL de verdade criado só para o teste, com dados inventados e celulares de mentira:
//  1. a 838 aplica e desfaz (scripts/voltar-838.sql) sem deixar rastro;
//  2. backup e restauração com um número pessoal por QR: tudo volta, menos as credenciais (que não vão no backup);
//  3. o código da versão anterior (bda7c0a) roda sobre o banco novo, com a pasta do pessoal no disco, e só conecta a Organização.
// Sem as ferramentas do PostgreSQL no PATH, é pulado; sem o histórico do Git, só o ensaio 3 é pulado.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { criarBackup, restaurarBackup } from '../src/backup.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ATUAL = '838_wa_varias_sessoes_qr.sql';
const ANTERIOR = 'bda7c0a';
const roda = (p, ...a) => { try { execFileSync(p, a, { stdio: 'ignore', cwd: API }); return true; } catch { return false; } };
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'pg_restore', 'psql', 'tar'].every((p) => roda(p, '--version'));
const temAnterior = roda('git', 'cat-file', '-e', `${ANTERIOR}^{commit}`);
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('etapa 5 num PostgreSQL de verdade', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-838-'));
  const dados = path.join(raiz, 'pg');
  const midias = path.join(raiz, 'midias'); fs.mkdirSync(midias);
  const sessoes = path.join(raiz, 'sessoes'); fs.mkdirSync(sessoes);
  const porta = await portaLivre();
  const env = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env });
  t.after(() => {
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const url = (banco, usuario = 'dono') => `postgres://${usuario}@127.0.0.1:${porta}/${banco}?sslmode=disable`;
  const psql = (banco, args, usuario) => execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url(banco, usuario), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const sql = (banco, comando) => psql(banco, ['-c', comando], 'postgres');
  const chave = crypto.randomBytes(32).toString('base64');
  // roda um trecho com o código de uma versão, num processo só dele, e devolve o que ele imprimir em JSON
  const comCodigo = (api, banco, trecho, pastaMidias = midias) => {
    const saida = execFileSync(process.execPath, ['--input-type=module', '-e', `
      const { registerHooks } = await import('node:module'); const FALSO = ${JSON.stringify(new URL('./baileys-falso.mjs', import.meta.url).href)};
      registerHooks({ resolve: (nome, ctx, proximo) => (nome === 'baileys' ? { url: FALSO, shortCircuit: true } : proximo(nome, ctx)) });
      const { falso } = await import(FALSO); falso.varios = true;
      const ate = async (f, oQue) => { for (let i = 0; i < 400; i++) { const r = await f(); if (r) return r; await new Promise((x) => setTimeout(x, 15)); } throw new Error('não aconteceu: ' + oQue); };
      const ligar = async () => { const a = await mod('atendimento.js'); await (await mod('whatsapp.js')).iniciarWhatsapp(a.receber, a.registrarDoCelular, a.registrarEdicao); };
      const api = ${JSON.stringify(api)};
      const db = await import(api + '/src/db.js'); db.abrirBanco();
      const migrar = async (pasta = api + '/migracoes') => (await import(api + '/src/migrar.js')).migrar(pasta);
      const mod = (m) => import(api + '/src/' + m);
      const servidor = async () => {
        const s = (await import(api + '/server.js')).criarServidor(); await new Promise((r) => s.listen(0, '127.0.0.1', r));
        let cookie = '';
        return async (metodo, caminho, corpo) => {
          const r = await fetch('http://127.0.0.1:' + s.address().port + caminho, { method: metodo, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: corpo && JSON.stringify(corpo) });
          cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
          const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t.length; }
          return { status: r.status, corpo: j };
        };
      };
      const resposta = await (async () => { ${trecho} })();
      process.stdout.write('\\n@@' + JSON.stringify(resposta ?? null)); process.exit(0);`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, DATABASE_URL: url(banco), DB_PAPEL: 'rito_app', CADASTRO_ABERTO: '1', MONITOR: '0',
      WHATSAPP_PROVEDOR: 'qr', WA_QR_PESSOAL: '1', WA_PASTA: sessoes, WA_RELIGAR_MS: '40', WA_SUBIDA_INTERVALO_MS: '40', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', WA_MIDIA_PASTA: pastaMidias, DOCS_PASTA: path.join(raiz, 'docs'), RITO_CHAVE_SEGREDOS: chave } });
    return JSON.parse(saida.split('\n@@').at(-1));
  };
  const copia = (banco) => {
    const linhas = execFileSync('pg_dump', ['--inserts', '-d', url(banco, 'postgres')], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
      .split('\n').filter((l) => !/^\\(un)?restrict |^SELECT pg_catalog\.setval/.test(l));
    return [...linhas.filter((l) => !l.startsWith('INSERT INTO ')), ...linhas.filter((l) => l.startsWith('INSERT INTO ')).sort()].join('\n');
  };
  const igual = (a, b) => { // mostra só a primeira diferença
    if (a === b) return;
    const [x, y] = [a.split('\n'), b.split('\n')]; const i = x.findIndex((l, k) => l !== y[k]);
    assert.fail(`linha ${i}: "${x[i]}" em vez de "${y[i]}"`);
  };
  const voltar = (banco) => psql(banco, ['-f', path.join(API, 'scripts/voltar-838.sql')]);
  for (const c of ['CREATE ROLE rito_app NOLOGIN', 'CREATE ROLE dono LOGIN BYPASSRLS IN ROLE rito_app', 'CREATE DATABASE passo OWNER dono', 'CREATE DATABASE rito OWNER dono', 'CREATE DATABASE volta OWNER dono']) sql('postgres', c);
  const ENTRAR = `const eu = await servidor(); const e = await eu('POST', '/api/auth/entrar', { email: 'ana@v.test', senha: 'SenhaForte123' }); if (e.status !== 200) throw new Error(JSON.stringify(e));`;

  await t.test('a 838 aplica, desfaz igual, e se recusa com número por QR ativo', () => {
    const [antigas, ate838] = ['antigas', 'ate838'].map((p) => { const d = path.join(raiz, p); fs.mkdirSync(d); return d; });
    for (const f of fs.readdirSync(path.join(API, 'migracoes'))) for (const [pasta, vai] of [[antigas, f < ATUAL], [ate838, f <= ATUAL]]) if (vai) fs.copyFileSync(path.join(API, 'migracoes', f), path.join(pasta, f));
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(antigas)});`);
    sql('passo', `INSERT INTO contas (nome) VALUES ('Fictício A'); INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel) VALUES (1, 'Ana', 'a@v.test', 'x', 'dono');
      INSERT INTO wa_conexoes (conta_id, provedor, situacao, numero) VALUES (1, 'qr', 'conectado', '5592981000001');
      INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true);
      INSERT INTO wa_numeros (conta_id, nome, provedor, funcao, usuario_id, ativo) VALUES (1, 'Pessoal', 'simulador', 'pessoal', 1, false);
      INSERT INTO wa_conversas (conta_id, jid, numero, numero_id) SELECT 1, g || '@s.whatsapp.net', g::text, 1 + g % 2 FROM generate_series(1, 2000) g`);
    const antes = copia('passo');
    assert.throws(() => voltar('passo'), /não está aplicada/);
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate838)});`);
    assert.equal(sql('passo', 'SELECT max_pessoais_qr FROM wa_conexoes'), '3');
    sql('passo', `UPDATE wa_numeros SET provedor = 'baileys', ativo = true, conectado = true, situacao = 'conectado', telefone_conectado = '5592981000002' WHERE id = 2`);
    const com = copia('passo');
    assert.throws(() => voltar('passo'), /1 número\(s\) pessoal\(is\) por QR Code ainda ativo/); igual(copia('passo'), com);
    sql('passo', 'UPDATE wa_numeros SET ativo = false, conectado = false WHERE id = 2');
    voltar('passo'); igual(copia('passo'), antes);
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate838)});`);
  });

  // Organização e um pessoal conectados, com o mesmo contato nos dois
  const MSG = `const msg = (texto, id) => ({ key: { remoteJid: '5592981110001@s.whatsapp.net', fromMe: false, id }, pushName: 'Fictícia', messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto } });
    const gravada = (id) => ate(() => db.comConta(1, () => db.linha('SELECT c.numero_id FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1', [id])), 'gravar ' + id);`;
  const { org, pessoal } = comCodigo(API, 'rito', `
    await migrar(); await ligar(); ${MSG}
    const eu = await servidor(); await eu('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@v.test', senha: 'SenhaForte123' });
    const wa = await mod('whatsapp.js');
    await eu('POST', '/api/whatsapp/qr/iniciar', {}); falso.da('conta-1').ler('5592981000001'); await ate(() => db.comConta(1, () => db.linha('SELECT 1 FROM wa_numeros WHERE principal')), 'Organização');
    const { numero } = (await eu('POST', '/api/whatsapp/numeros', { nome: 'Pessoal', provedor: 'baileys', funcao: 'pessoal' })).corpo;
    await eu('POST', '/api/whatsapp/numeros/' + numero.id + '/conectar', {}); falso.da('conta-1-n' + numero.id).ler('5592981000002'); await ate(() => wa.situacaoDoNumero(1, numero.id).conectado, 'pessoal');
    falso.da('conta-1').chega(msg('para o escritório', 'O1')); falso.da('conta-1-n' + numero.id).chega(msg('recado reservado', 'P1'));
    const org = (await gravada('O1')).numero_id; const p = (await gravada('P1')).numero_id; if (p !== numero.id) throw new Error('trocou de número');
    await wa.pausarWhatsapp(); return { org, pessoal: p };`);
  const pastas = () => fs.readdirSync(sessoes).sort();
  const esperadas = ['conta-1', `conta-1-n${pessoal}`];
  assert.deepEqual(pastas(), esperadas);

  await t.test('backup e restauração: números, conversas e limite voltam; as credenciais não vão no backup, e o pessoal pede QR', async () => {
    const senha = 'chave-de-teste-inventada-123'; const origem = path.join(raiz, 'copias', 'a.ritobkp');
    fs.mkdirSync(path.join(raiz, 'docs'), { recursive: true });
    const feito = await criarBackup({ url: url('rito', 'postgres'), destino: origem, senha, documentos: path.join(raiz, 'docs'), midias });
    assert.deepEqual(feito.problemas, []);
    await restaurarBackup({ url: url('volta', 'postgres'), origem, senha, documentos: path.join(raiz, 'docs-volta'), midias: path.join(raiz, 'midias-volta') });
    for (const consulta of ['SELECT * FROM wa_numeros ORDER BY id', 'SELECT id, numero_id FROM wa_conversas ORDER BY id', 'SELECT conta_id, max_pessoais_qr FROM wa_conexoes', `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'wa_numeros_provedor_check'`]) assert.equal(sql('volta', consulta), sql('rito', consulta));
    sql('volta', 'GRANT rito_app TO dono');
    // servidor novo, sem as pastas de sessão
    const guardadas = `${sessoes}-guardadas`; fs.renameSync(sessoes, guardadas); fs.mkdirSync(sessoes);
    const r = comCodigo(API, 'volta', `await ligar(); ${ENTRAR}
      const lista = (await eu('GET', '/api/whatsapp/numeros')).corpo.numeros.map((n) => [n.id, n.conectado]);
      const c = (await eu('POST', '/api/whatsapp/numeros/${pessoal}/conectar', {})).corpo; const abertas = falso.socks.length;
      await (await mod('whatsapp.js')).pausarWhatsapp(); return { lista, abertas, situacao: c.situacao, qr: !!c.qr_png };`);
    assert.deepEqual(r, { lista: [[org, false], [pessoal, false]], abertas: 1, situacao: 'aguardando_qr', qr: true });
    fs.rmSync(sessoes, { recursive: true }); fs.renameSync(guardadas, sessoes);
  });

  await t.test('a versão anterior sobre o banco novo: só a Organização conecta, o pessoal fica escondido e a sessão dele, guardada', { skip: !temAnterior && `sem o commit ${ANTERIOR} no histórico` }, () => {
    const velho = path.join(raiz, 'velho'); fs.mkdirSync(velho);
    fs.writeFileSync(path.join(raiz, 'velho.tar'), execFileSync('git', ['archive', ANTERIOR, 'api/src', 'api/server.js', 'api/migracoes', 'api/package.json', 'api/dados'].filter((x) => x !== 'api/dados' || roda('git', 'cat-file', '-e', `${ANTERIOR}:api/dados`)), { cwd: path.join(API, '..'), maxBuffer: 256 * 1024 * 1024 }));
    execFileSync('tar', ['-xf', path.join(raiz, 'velho.tar'), '-C', velho]);
    fs.symlinkSync(path.join(API, 'node_modules'), path.join(velho, 'api', 'node_modules'));
    const api = path.join(velho, 'api');
    assert.ok(!/qrPessoalLigado/.test(fs.readFileSync(path.join(api, 'src/whatsapp.js'), 'utf8')));
    const r = comCodigo(api, 'rito', `await migrar(); await ligar(); ${ENTRAR} ${MSG}
      await ate(() => falso.da('conta-1')?.user, 'Organização'); await new Promise((x) => setTimeout(x, 300));
      falso.da('conta-1').chega(msg('na versão anterior', 'O2')); const chegou = (await gravada('O2')).numero_id;
      const lista = await eu('GET', '/api/whatsapp/numeros'); const antes = falso.enviados.length;
      const conv = await db.comConta(1, () => db.linha('SELECT id FROM wa_conversas WHERE numero_id = ${pessoal}'));
      const resposta = await eu('POST', '/api/whatsapp/conversas/' + conv.id + '/responder', { texto: 'não sai' });
      await new Promise((x) => setTimeout(x, 200)); const saiu = falso.enviados.slice(antes).filter((e) => e.conteudo.text?.includes('não sai')).length;
      await (await mod('whatsapp.js')).pausarWhatsapp();
      return { socks: falso.socks.map((s) => s.pasta), chegou, lista: lista.status, resposta: resposta.status >= 400 || !!resposta.corpo.mensagem?.erro || !!resposta.corpo.erro, saiu };`);
    assert.deepEqual(r, { socks: ['conta-1'], chegou: org, lista: 200, resposta: true, saiu: 0 });
    assert.deepEqual(pastas(), esperadas);
    // de volta à versão nova: os dois religam sem QR, e nada mudou de lugar
    const n = comCodigo(API, 'rito', `await migrar(); await ligar(); ${ENTRAR} ${MSG}
      const wa = await mod('whatsapp.js'); await ate(() => wa.situacaoDoNumero(1, ${pessoal}).conectado, 'pessoal religou');
      falso.da('conta-1-n${pessoal}').chega(msg('de novo', 'P2')); const chegou = (await gravada('P2')).numero_id; await wa.pausarWhatsapp();
      return { chegou, socks: falso.socks.map((s) => s.pasta) };`);
    assert.deepEqual(n, { chegou: pessoal, socks: esperadas });
  });
});
