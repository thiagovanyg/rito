// WhatsApp, etapa 6, num PostgreSQL de verdade criado só para o teste, com dados inventados e celulares de mentira:
//  1. a 839 e a 840 aplicam e desfazem (scripts/voltar-840.sql) sem deixar rastro;
//  2. backup e restauração com conversa fixada e foto de contato: tudo volta;
//  3. o código da versão anterior (5ec22c4) roda sobre o banco novo, e o roteiro de volta não mexe em conversa nem mensagem.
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
const PRIMEIRA = '839_wa_fixadas.sql';
const ULTIMA = '840_wa_fotos.sql';
const ANTERIOR = '5ec22c4';
const roda = (p, ...a) => { try { execFileSync(p, a, { stdio: 'ignore', cwd: API }); return true; } catch { return false; } };
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'pg_restore', 'psql', 'tar'].every((p) => roda(p, '--version'));
const temAnterior = roda('git', 'cat-file', '-e', `${ANTERIOR}^{commit}`);
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('etapa 6 num PostgreSQL de verdade', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-840-'));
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
  const roteiro = (banco, n) => psql(banco, ['-f', path.join(API, `scripts/voltar-${n}.sql`)]);
  // as mais novas primeiro: a 845 (etapa 10), a 844 e a 843 (etapa 9), a 842 (etapa 8) e a 841 (extras por QR), quando aplicadas
  const aplicada = (banco, versao) => sql(banco, `SELECT 1 FROM schema_migracoes WHERE versao = '${versao}.sql'`) === '1';
  const voltar = (banco) => {
    if (aplicada(banco, '845_wa_ritmo')) roteiro(banco, 845);
    if (aplicada(banco, '844_wa_relato_peticao')) roteiro(banco, 844);
    if (aplicada(banco, '843_wa_relato')) roteiro(banco, 843);
    if (aplicada(banco, '842_wa_destino_numero')) roteiro(banco, 842);
    if (aplicada(banco, '841_wa_qr_extras')) roteiro(banco, 841);
    return roteiro(banco, 840);
  };
  for (const c of ['CREATE ROLE rito_app NOLOGIN', 'CREATE ROLE dono LOGIN BYPASSRLS IN ROLE rito_app', 'CREATE DATABASE passo OWNER dono', 'CREATE DATABASE rito OWNER dono', 'CREATE DATABASE volta OWNER dono']) sql('postgres', c);
  const ENTRAR = `const eu = await servidor(); const e = await eu('POST', '/api/auth/entrar', { email: 'ana@v.test', senha: 'SenhaForte123' }); if (e.status !== 200) throw new Error(JSON.stringify(e));`;
  const MSG = `const msg = (texto, id) => ({ key: { remoteJid: '5592981110001@s.whatsapp.net', fromMe: false, id }, pushName: 'Fictícia', messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: texto } });
    const gravada = (id) => ate(() => db.comConta(1, () => db.linha('SELECT c.id, c.numero_id FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.wa_id = $1', [id])), 'gravar ' + id);`;
  const CONTAGEM = 'SELECT (SELECT count(*) FROM wa_fixadas), (SELECT count(*) FROM wa_fotos), (SELECT encode(foto, \'hex\') FROM wa_fotos LIMIT 1)';
  const CONVERSAS = 'SELECT c.id, c.nome, c.numero_id, m.texto FROM wa_conversas c JOIN wa_mensagens m ON m.conversa_id = c.id ORDER BY m.id';

  await t.test('a 839 e a 840 aplicam e desfazem igual; o roteiro se recusa sem elas', () => {
    const [antigas, ate840] = ['antigas', 'ate840'].map((p) => { const d = path.join(raiz, p); fs.mkdirSync(d); return d; });
    for (const f of fs.readdirSync(path.join(API, 'migracoes'))) for (const [pasta, vai] of [[antigas, f < PRIMEIRA], [ate840, f <= ULTIMA]]) if (vai) fs.copyFileSync(path.join(API, 'migracoes', f), path.join(pasta, f));
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(antigas)});`);
    sql('passo', `INSERT INTO contas (nome) VALUES ('Fictício A'); INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel) VALUES (1, 'Ana', 'a@v.test', 'x', 'dono');
      INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true);
      INSERT INTO wa_conversas (conta_id, jid, numero, numero_id) SELECT 1, g || '@s.whatsapp.net', g::text, 1 FROM generate_series(1, 500) g`);
    const antes = copia('passo');
    assert.throws(() => voltar('passo'), /não está aplicada/);
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate840)});`);
    sql('passo', `INSERT INTO wa_fixadas (conta_id, conversa_id, usuario_id) VALUES (1, 1, 1); INSERT INTO wa_fotos (conta_id, conversa_id, foto, mime) VALUES (1, 1, '\\xffd8ff'::bytea, 'image/jpeg')`);
    voltar('passo'); igual(copia('passo'), antes);
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate840)});`);
    assert.equal(sql('passo', CONTAGEM), '0|0|');
  });

  const { conversa } = comCodigo(API, 'rito', `
    await migrar(); await ligar(); ${MSG}
    const eu = await servidor(); await eu('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@v.test', senha: 'SenhaForte123' });
    await eu('POST', '/api/whatsapp/qr/iniciar', {}); falso.da('conta-1').ler('5592981000001'); await ate(() => db.comConta(1, () => db.linha('SELECT 1 FROM wa_numeros WHERE principal')), 'Organização');
    falso.da('conta-1').chega(msg('mensagem antes da volta', 'O1')); const c = await gravada('O1');
    const fixou = await eu('PUT', '/api/whatsapp/inbox/' + c.id + '/fixar', { fixada: true }); if (fixou.status !== 200) throw new Error(JSON.stringify(fixou));
    falso.fotos.set('5592981110001@s.whatsapp.net', 'https://pps.whatsapp.net/v/inventada.jpg');
    await (await mod('wa-fotos.js')).passoDasFotos({ fetchFn: async () => new Response(Buffer.from('ffd8ffe0696e76656e74616461', 'hex')) });
    await (await mod('whatsapp.js')).pausarWhatsapp(); return { conversa: c.id };`);
  assert.equal(sql('rito', CONTAGEM), '1|1|ffd8ffe0696e76656e74616461');

  await t.test('backup e restauração: a conversa fixada e a foto voltam', async () => {
    const senha = 'chave-de-teste-inventada-123'; const origem = path.join(raiz, 'copias', 'a.ritobkp');
    fs.mkdirSync(path.join(raiz, 'docs'), { recursive: true });
    const feito = await criarBackup({ url: url('rito', 'postgres'), destino: origem, senha, documentos: path.join(raiz, 'docs'), midias });
    assert.deepEqual(feito.problemas, []);
    await restaurarBackup({ url: url('volta', 'postgres'), origem, senha, documentos: path.join(raiz, 'docs-volta'), midias: path.join(raiz, 'midias-volta') });
    for (const consulta of [CONTAGEM, CONVERSAS, 'SELECT versao FROM schema_migracoes ORDER BY versao', `SELECT tablename, policyname FROM pg_policies WHERE tablename IN ('wa_fixadas', 'wa_fotos') ORDER BY 1`]) assert.equal(sql('volta', consulta), sql('rito', consulta));
  });

  await t.test('a versão anterior sobre o banco novo funciona; o roteiro de volta não mexe em conversa; a nova volta a subir', { skip: !temAnterior && `sem o commit ${ANTERIOR} no histórico` }, () => {
    const velho = path.join(raiz, 'velho'); fs.mkdirSync(velho);
    fs.writeFileSync(path.join(raiz, 'velho.tar'), execFileSync('git', ['archive', ANTERIOR, 'api/src', 'api/server.js', 'api/migracoes', 'api/package.json', 'api/dados'].filter((x) => x !== 'api/dados' || roda('git', 'cat-file', '-e', `${ANTERIOR}:api/dados`)), { cwd: path.join(API, '..'), maxBuffer: 256 * 1024 * 1024 }));
    execFileSync('tar', ['-xf', path.join(raiz, 'velho.tar'), '-C', velho]);
    fs.symlinkSync(path.join(API, 'node_modules'), path.join(velho, 'api', 'node_modules'));
    const api = path.join(velho, 'api');
    assert.ok(!fs.existsSync(path.join(api, 'src/wa-fotos.js')));
    const USAR = (texto, id) => `await migrar(); await ligar(); ${ENTRAR} ${MSG}
      await ate(() => falso.da('conta-1')?.user, 'Organização'); await new Promise((x) => setTimeout(x, 300));
      falso.da('conta-1').chega(msg('${texto}', '${id}')); await gravada('${id}');
      const lista = await eu('GET', '/api/whatsapp/inbox'); const aberta = await eu('GET', '/api/whatsapp/inbox/${conversa}');
      const fora = await eu('POST', '/api/whatsapp/lixeira', { ids: [${conversa}] }); const deVolta = await eu('POST', '/api/whatsapp/lixeira/${conversa}/restaurar', {});
      await (await mod('whatsapp.js')).pausarWhatsapp();
      return [lista.status, lista.corpo.conversas.length, aberta.status, fora.status, deVolta.status];`;
    assert.deepEqual(comCodigo(api, 'rito', USAR('na versão anterior', 'O2')), [200, 1, 200, 200, 200]);
    assert.equal(sql('rito', CONTAGEM), '1|1|ffd8ffe0696e76656e74616461', 'a versão anterior não toca nas tabelas novas');
    const antes = sql('rito', CONVERSAS);
    // com um extra por QR Code ativo, o roteiro da 841 se recusa
    sql('rito', "INSERT INTO wa_numeros (conta_id, nome, provedor, funcao) VALUES (1, 'Extra por QR', 'baileys', 'geral')");
    assert.throws(() => voltar('rito'), /Desative antes/);
    sql('rito', "DELETE FROM wa_numeros WHERE nome = 'Extra por QR'");
    voltar('rito');
    assert.equal(sql('rito', CONVERSAS), antes);
    assert.equal(sql('rito', `SELECT count(*) FROM pg_tables WHERE tablename IN ('wa_fixadas', 'wa_fotos')`), '0');
    assert.deepEqual(comCodigo(api, 'rito', USAR('depois do roteiro', 'O3')), [200, 1, 200, 200, 200]);
    assert.deepEqual(comCodigo(API, 'rito', USAR('de volta à nova', 'O4')), [200, 1, 200, 200, 200]);
    assert.equal(sql('rito', CONTAGEM), '0|0|');
  });
});
