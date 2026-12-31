// WhatsApp, etapa 6, num PostgreSQL de verdade criado só para o teste (o banco dos outros testes tem uma conexão só, e aqui são
// duas ao mesmo tempo): a foto que chega ENQUANTO o cliente está sendo anonimizado (LGPD) não pode sobrar no banco.
// Sem as ferramentas do PostgreSQL no PATH, é pulado.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const roda = (p) => { try { execFileSync(p, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const temFerramentas = ['initdb', 'pg_ctl', 'psql'].every(roda);
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('foto a caminho durante a anonimização', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-foto-'));
  const dados = path.join(raiz, 'pg');
  const porta = await portaLivre();
  const env = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env });
  const url = `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`;
  const psql = (comando) => execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', comando], { encoding: 'utf8' }).trim();
  Object.assign(process.env, { DATABASE_URL: url, DB_PAPEL: 'rito_app', MONITOR: '0' });
  let db;
  t.after(async () => {
    await db?.fecharBanco();
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  psql('CREATE ROLE rito_app NOLOGIN');
  db = await import('../src/db.js');
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(API, 'migracoes'));
  const { gravarFoto } = await import('../src/wa-fotos.js');
  psql(`INSERT INTO contas (nome) VALUES ('Fictício');
    INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true);
    INSERT INTO wa_conversas (conta_id, jid, numero, numero_id) VALUES (1, '5592981000001@s.whatsapp.net', '5592981000001', 1)`);

  let soltar; let apagou;
  const segurada = new Promise((r) => { soltar = r; });
  const jaApagou = new Promise((r) => { apagou = r; });
  // como a anonimização (src/rotas-lgpd.js): muda o contato e apaga a foto, na mesma transação, que ainda não terminou
  const anonimizacao = db.comConta(1, () => db.transacao(async () => {
    await db.query("UPDATE wa_conversas SET jid = 'anon-' || id || '@lgpd.invalid', numero = NULL WHERE id = 1");
    await db.query('DELETE FROM wa_fotos WHERE conversa_id = 1');
    apagou();
    await segurada;
  }));
  await jaApagou;
  const agora = Date.now();
  const foto = db.comConta(1, () => gravarFoto(1, { foto: Buffer.from('ffd8ff', 'hex'), mime: 'image/jpeg' }, agora, agora + 1000, false));
  await new Promise((r) => setTimeout(r, 500)); // tempo de sobra para a gravação passar na frente, se não esperasse
  soltar();
  await Promise.all([anonimizacao, foto]);
  assert.equal(psql('SELECT count(*) FROM wa_fotos'), '0');
});
