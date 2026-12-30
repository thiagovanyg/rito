// WhatsApp, etapa 4, num PostgreSQL de verdade criado só para o teste, com dados inventados:
//  1. a 837 aplica e desfaz (scripts/voltar-837.sql) sem deixar rastro;
//  2. a lixeira vai no backup, volta na restauração, e o prazo continua valendo no banco restaurado;
//  3. o código da versão anterior (e2ff13b) roda sobre o banco novo e não mostra as conversas excluídas.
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
const ATUAL = '837_wa_lixeira.sql';
const ANTERIOR = 'e2ff13b';
const DIA = 86400000;
const roda = (p, ...a) => { try { execFileSync(p, a, { stdio: 'ignore', cwd: API }); return true; } catch { return false; } };
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'pg_restore', 'psql', 'tar'].every((p) => roda(p, '--version'));
const temAnterior = roda('git', 'cat-file', '-e', `${ANTERIOR}^{commit}`);
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('etapa 4 num PostgreSQL de verdade', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-837-'));
  const dados = path.join(raiz, 'pg');
  const midias = path.join(raiz, 'midias');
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
      const chegar = async (fone, texto, extra = {}) => (await mod('atendimento.js')).receber(1, { jid: fone + '@s.whatsapp.net', numero: fone, nome: 'Fictícia ' + fone.slice(-1), texto, waId: 'W' + Math.random(), ...extra }, {});
      const resposta = await (async () => { ${trecho} })();
      process.stdout.write('\\n@@' + JSON.stringify(resposta ?? null)); process.exit(0);`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: { ...process.env, DATABASE_URL: url(banco), DB_PAPEL: 'rito_app', CADASTRO_ABERTO: '1', MONITOR: '0',
      WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', LIMITE_ESCRITA_MIN: '0', AUTOMACAO_WA_INTERVALO_S: '0', WA_MIDIA_PASTA: pastaMidias, DOCS_PASTA: path.join(raiz, 'docs'), RITO_CHAVE_SEGREDOS: chave } });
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
  const voltar = (banco) => psql(banco, ['-f', path.join(API, 'scripts/voltar-837.sql')]);
  for (const c of ['CREATE ROLE rito_app NOLOGIN', 'CREATE ROLE dono LOGIN BYPASSRLS IN ROLE rito_app', 'CREATE DATABASE passo OWNER dono', 'CREATE DATABASE rito OWNER dono', 'CREATE DATABASE volta OWNER dono']) sql('postgres', c);
  const ENTRAR = `const eu = await servidor(); const e = await eu('POST', '/api/auth/entrar', { email: 'ana@v.test', senha: 'SenhaForte123' }); if (e.status !== 200) throw new Error(JSON.stringify(e));`;

  await t.test('a 837 aplica, desfaz igual, e se recusa com conversa na lixeira ou arquivo por apagar', () => {
    const antigas = path.join(raiz, 'antigas'); fs.mkdirSync(antigas);
    const ate837 = path.join(raiz, 'ate837'); fs.mkdirSync(ate837); // o roteiro da 837 se recusa se houver migração mais nova
    for (const f of fs.readdirSync(path.join(API, 'migracoes'))) for (const [pasta, vai] of [[antigas, f < ATUAL], [ate837, f <= ATUAL]]) if (vai) fs.copyFileSync(path.join(API, 'migracoes', f), path.join(pasta, f));
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(antigas)});`);
    sql('passo', `INSERT INTO contas (nome) VALUES ('Fictício A');
      INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true);
      INSERT INTO wa_conversas (conta_id, jid, numero, numero_id) SELECT 1, g || '@s.whatsapp.net', g::text, 1 FROM generate_series(1, 2000) g;
      INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, texto, wa_id) SELECT 1, c.id, 'entrada', 'contato', 'oi', 'M' || c.id || '-' || g FROM wa_conversas c, generate_series(1, 10) g`);
    const antes = copia('passo');
    assert.throws(() => voltar('passo'), /não está aplicada/);
    const inicio = Date.now();
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate837)});`);
    t.diagnostic(`a 837 levou ${Date.now() - inicio} ms com 2 mil conversas e 20 mil mensagens`);
    sql('passo', 'UPDATE wa_conversas SET excluida_em = now() WHERE id = 1');
    const com = copia('passo');
    assert.throws(() => voltar('passo'), /1 conversa\(s\) da lixeira/); igual(copia('passo'), com);
    sql('passo', `UPDATE wa_conversas SET excluida_em = NULL; INSERT INTO wa_conversas_apagadas (conta_id, contato_jid, excluida_em, arquivos) VALUES (1, 'x', now(), '{conta-1/x.pdf}')`);
    assert.throws(() => voltar('passo'), /ainda têm arquivo/);
    sql('passo', 'DELETE FROM wa_conversas_apagadas');
    voltar('passo'); igual(copia('passo'), antes);
    comCodigo(API, 'passo', `await migrar(${JSON.stringify(ate837)});`);
  });

  // A: fica na lixeira. B: nunca excluída. C: na lixeira, e o contato volta a escrever
  const { a, b, c, foto } = comCodigo(API, 'rito', `
    await migrar();
    const eu = await servidor(); await eu('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@v.test', senha: 'SenhaForte123' });
    await db.comConta(1, async () => (await mod('whatsapp.js')).conectarSimulador(1));
    const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    await chegar('5592981110001', 'recado reservado'); await chegar('5592981110001', '(foto)', { anexo: { buf: PNG, nome: 'f.png', tipo: 'imagem' } });
    await chegar('5592981110002', 'fica'); await chegar('5592981110003', 'vai e volta');
    const [a, b, c] = (await db.comConta(1, () => db.linhas('SELECT id FROM wa_conversas ORDER BY id'))).map((x) => x.id);
    const r = await eu('POST', '/api/whatsapp/lixeira', { ids: [a, c] }); if (r.corpo.excluidas !== 2) throw new Error(JSON.stringify(r));
    return { a, b, c, foto: (await db.comConta(1, () => db.linha('SELECT id, caminho FROM wa_midias'))) };`);

  await t.test('backup e restauração: a lixeira volta como estava, e o prazo continua valendo', async () => {
    const senha = 'chave-de-teste-inventada-123'; const origem = path.join(raiz, 'copias', 'a.ritobkp'); const outra = path.join(raiz, 'midias-volta');
    fs.mkdirSync(path.join(raiz, 'docs'), { recursive: true });
    const feito = await criarBackup({ url: url('rito', 'postgres'), destino: origem, senha, documentos: path.join(raiz, 'docs'), midias });
    assert.deepEqual([feito.midias.total, feito.problemas], [1, []]);
    await restaurarBackup({ url: url('volta', 'postgres'), origem, senha, documentos: path.join(raiz, 'docs-volta'), midias: outra });
    assert.ok(fs.existsSync(path.join(outra, foto.caminho)));
    for (const consulta of ['SELECT id, excluida_em, excluida_por FROM wa_conversas ORDER BY id', 'SELECT count(*) FROM wa_mensagens', `SELECT qual, with_check FROM pg_policies WHERE tablename = 'wa_conversas'`]) assert.equal(sql('volta', consulta), sql('rito', consulta));
    // o banco foi restaurado pelo administrador: a aplicação usa o papel de sempre
    sql('volta', 'GRANT rito_app TO dono');
    const r = comCodigo(API, 'volta', `await migrar(); ${ENTRAR}
      const antes = [(await eu('GET', '/api/whatsapp/inbox')).corpo.conversas.map((x) => x.id), (await eu('GET', '/api/whatsapp/lixeira')).corpo.conversas.map((x) => x.id).sort()];
      const { apagadas } = await (await mod('wa-lixeira.js')).rodadaLixeira({ agora: new Date(Date.now() + 31 * ${DIA}) });
      return { antes, apagadas, sobrou: (await db.comConta(1, () => db.linhas('SELECT id FROM wa_conversas'))).map((x) => x.id) };`.replace('await migrar(); ', ''), outra);
    assert.deepEqual(r, { antes: [[b], [a, c]], apagadas: 2, sobrou: [b] });
    assert.equal(fs.existsSync(path.join(outra, foto.caminho)), false);
    assert.ok(fs.existsSync(path.join(midias, foto.caminho)), 'o original não foi tocado');
  });

  await t.test('a versão anterior sobre o banco novo: excluídas continuam escondidas; quem escreve de novo reaparece', { skip: !temAnterior && `sem o commit ${ANTERIOR} no histórico` }, () => {
    const velho = path.join(raiz, 'velho'); fs.mkdirSync(velho);
    fs.writeFileSync(path.join(raiz, 'velho.tar'), execFileSync('git', ['archive', ANTERIOR, 'api/src', 'api/server.js', 'api/migracoes', 'api/package.json', 'api/dados'].filter((x) => x !== 'api/dados' || roda('git', 'cat-file', '-e', `${ANTERIOR}:api/dados`)), { cwd: path.join(API, '..'), maxBuffer: 256 * 1024 * 1024 }));
    execFileSync('tar', ['-xf', path.join(raiz, 'velho.tar'), '-C', velho]);
    fs.symlinkSync(path.join(API, 'node_modules'), path.join(velho, 'api', 'node_modules'));
    const api = path.join(velho, 'api');
    assert.ok(!fs.existsSync(path.join(api, 'src/wa-lixeira.js')));
    const r = comCodigo(api, 'rito', `await migrar(); ${ENTRAR}
      const lista = async () => (await eu('GET', '/api/whatsapp/inbox')).corpo.conversas.map((x) => x.id).sort();
      const antes = await lista();
      const abrir = [(await eu('GET', '/api/whatsapp/inbox/${a}')).status, (await eu('GET', '/api/whatsapp/midias/${foto.id}')).status];
      await chegar('5592981110003', 'escrita antes', { quando: new Date(Date.now() - 3600000), recuperada: true });
      const comAntiga = await lista();
      await chegar('5592981110003', 'voltei');
      return { antes, abrir, comAntiga, depois: await lista(), saidas: (await db.comConta(1, () => db.linha('SELECT count(*)::int AS n FROM wa_saida'))).n };`);
    assert.deepEqual(r, { antes: [b], abrir: [404, 404], comAntiga: [b, c], depois: [b, c], saidas: 0 });
    // e de novo a versão nova: tudo continua no lugar, e a excluída pode ser restaurada
    const n = comCodigo(API, 'rito', `await migrar(); ${ENTRAR}
      const lixeira = (await eu('GET', '/api/whatsapp/lixeira')).corpo.conversas.map((x) => x.id);
      const restaurar = (await eu('POST', '/api/whatsapp/lixeira/${a}/restaurar', {})).status;
      return { lixeira, restaurar, lista: (await eu('GET', '/api/whatsapp/inbox')).corpo.conversas.map((x) => x.id).sort() };`);
    assert.deepEqual(n, { lixeira: [a], restaurar: 200, lista: [a, b, c] });
  });
});
