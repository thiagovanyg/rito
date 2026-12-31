// WhatsApp, etapa 8, num PostgreSQL de verdade criado só para o teste, com várias conexões: o mesmo contato escrevendo para dois
// números no mesmo instante não ganha dois cartões no mesmo quadro (o banco em memória dos outros testes tem uma conexão só e
// não reproduz a corrida). Sem as ferramentas do PostgreSQL no PATH, é pulado.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const roda = (p) => { try { execFileSync(p, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const temFerramentas = ['initdb', 'pg_ctl', 'psql'].every(roda);
const portaLivre = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

test('dois números, o mesmo contato, ao mesmo tempo: um cartão só no quadro', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-842-'));
  const dados = path.join(raiz, 'pg');
  const porta = await portaLivre();
  const env = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env });
  const url = `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`;
  const psql = (comando) => execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url, '-c', comando], { encoding: 'utf8' }).trim();
  psql('CREATE ROLE rito_app NOLOGIN');
  Object.assign(process.env, { DATABASE_URL: url, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '5', MONITOR: '0', IA_PROVEDOR: 'nenhum' });
  const db = await import('../src/db.js');
  let trava = null;
  t.after(async () => {
    trava?.kill();
    await db.fecharBanco();
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  db.abrirBanco();
  await (await import('../src/migrar.js')).migrar(path.join(API, 'migracoes'));
  psql(`INSERT INTO contas (nome) VALUES ('Fictício');
    INSERT INTO fluxos (conta_id, nome) VALUES (1, 'Comercial');
    INSERT INTO fluxo_fases (conta_id, fluxo_id, nome, posicao) VALUES (1, 1, 'Novo', 1);
    INSERT INTO leads (conta_id, nome, telefone, origem) VALUES (1, 'Contato inventado', '5592900000000', 'whatsapp');
    INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true);
    INSERT INTO wa_numeros (conta_id, nome, provedor) VALUES (1, 'Extra', 'simulador');
    INSERT INTO wa_conversas (conta_id, jid, numero, numero_id, lead_id) VALUES (1, 'a@s.whatsapp.net', '5592900000000', 1, 1), (1, 'a@s.whatsapp.net', '5592900000000', 2, 1)`);
  const crm = await import('../src/crm.js');
  const criar = (conversaId) => db.comConta(1, async () => {
    const conversa = await db.linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
    return crm.criarCartaoDoContato({ fluxoId: 1, conversa, leadId: 1 });
  });
  // outra sessão segura a gravação de cartões (ler pode): os dois pedidos chegam ao mesmo ponto antes de qualquer um gravar
  trava = spawn('psql', ['-X', '-q', '-d', url], { stdio: ['pipe', 'ignore', 'ignore'] });
  trava.stdin.write('BEGIN; LOCK TABLE cards IN EXCLUSIVE MODE;\n');
  for (let i = 0; i < 100 && psql("SELECT count(*) FROM pg_locks WHERE relation = 'cards'::regclass AND mode = 'ExclusiveLock' AND granted") === '0'; i++) await dormir(50);
  const dois = Promise.all([criar(1), criar(2)]);
  await dormir(1500);
  trava.stdin.end('COMMIT;\n');
  const feitos = await dois;
  assert.deepEqual(feitos.map((x) => x.criado).sort(), [false, true]);
  assert.equal(psql('SELECT count(*) FROM cards'), '1');
});
