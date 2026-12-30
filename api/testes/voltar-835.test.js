// Ensaio de voltar atrás das etapas 2 e 3 do WhatsApp (scripts/voltar-835.sql e voltar-836.sql) num PostgreSQL de verdade, criado só para o teste:
// aplica a 835 num banco no formato anterior, desfaz e compara estrutura e dados com os de antes. Dados inventados.
// Sem as ferramentas do PostgreSQL no PATH, o teste é pulado (como em backup.test.js).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ATUAL = '835_wa_conversa_por_numero.sql';
const SEGUINTE = '836_wa_privacidade_pessoal.sql';
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'psql'].every((p) => {
  try { execFileSync(p, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('voltar atrás da 835: o banco fica igual ao de antes, ou o script para sem mudar nada', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-voltar-'));
  const dados = path.join(raiz, 'pg');
  const porta = await portaLivre();
  const env = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env });
  t.after(() => {
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const url = (usuario = 'postgres') => `postgres://${usuario}@127.0.0.1:${porta}/rito?sslmode=disable`;
  const psql = (args, usuario) => execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url(usuario), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const sql = (comando) => psql(['-c', comando]);
  const migrar = (pasta) => execFileSync(process.execPath, ['--input-type=module', '-e', `
    const { abrirBanco, fecharBanco } = await import(${JSON.stringify(path.join(API, 'src/db.js'))}); abrirBanco();
    await (await import(${JSON.stringify(path.join(API, 'src/migrar.js'))})).migrar(${JSON.stringify(pasta)}); await fecharBanco();`],
  { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DATABASE_URL: url('dono'), DB_PAPEL: 'rito_app' } });
  // estrutura e dados, sem os contadores de ids (a Organização gastou um) e a linha aleatória do pg_dump. As linhas de dados vão
  // em ordem alfabética: mexer numa linha muda a posição dela no disco, não o conteúdo
  const copia = () => {
    const linhas = execFileSync('pg_dump', ['--inserts', '-d', url()], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    .split('\n').filter((l) => !/^\\(un)?restrict |^SELECT pg_catalog\.setval/.test(l));
    return [...linhas.filter((l) => !l.startsWith('INSERT INTO ')), ...linhas.filter((l) => l.startsWith('INSERT INTO ')).sort()].join('\n');
  };
  const igual = (a, b) => { // mostra só a primeira diferença
    if (a === b) return;
    const [x, y] = [a.split('\n'), b.split('\n')]; const i = x.findIndex((l, k) => l !== y[k]);
    assert.fail(`linha ${i}: "${x[i]}" em vez de "${y[i]}"`);
  };
  const voltar = (usuario = 'dono', roteiro = '835') => psql(['-f', path.join(API, `scripts/voltar-${roteiro}.sql`)], usuario);

  execFileSync('psql', ['-X', '-q', '-d', url().replace('/rito?', '/postgres?'), '-c', 'CREATE ROLE rito_app NOLOGIN', '-c', 'CREATE ROLE dono LOGIN BYPASSRLS IN ROLE rito_app',
    '-c', 'CREATE DATABASE rito OWNER dono'], { stdio: 'ignore' });
  const antigas = path.join(raiz, 'migracoes'); fs.mkdirSync(antigas);
  for (const f of fs.readdirSync(path.join(API, 'migracoes'))) if (f < ATUAL) fs.copyFileSync(path.join(API, 'migracoes', f), path.join(antigas, f));
  migrar(antigas);
  const ate835 = path.join(raiz, 'ate835'); fs.cpSync(antigas, ate835, { recursive: true }); fs.copyFileSync(path.join(API, 'migracoes', ATUAL), path.join(ate835, ATUAL));
  sql(`INSERT INTO contas (nome) VALUES ('Fictício A'), ('Fictício B'), ('Fictício sem WhatsApp');
    INSERT INTO wa_conexoes (conta_id, provedor, situacao, numero, conectado_em) VALUES (1, 'qr', 'conectado', '559230001000', now());
    INSERT INTO wa_numeros (conta_id, nome, provedor) VALUES (1, 'Família', 'simulador');
    INSERT INTO wa_conversas (conta_id, jid, numero, numero_id) SELECT 1, g || '@s.whatsapp.net', g::text, CASE WHEN g % 5 = 0 THEN 1 END FROM generate_series(1, 2000) g;
    INSERT INTO wa_conversas (conta_id, jid, canal) VALUES (1, 'ig:1', 'instagram'); INSERT INTO wa_conversas (conta_id, jid) VALUES (2, '1@s.whatsapp.net');
    INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, texto, wa_id) SELECT c.conta_id, c.id, 'entrada', 'contato', 'oi ' || g, 'M' || c.id || '-' || g FROM wa_conversas c, generate_series(1, 10) g;
    INSERT INTO wa_mensagens_edicoes (conta_id, mensagem_id, texto_anterior) VALUES (1, 1, 'antes'); INSERT INTO wa_mensagens_chaves (conta_id, mensagem_id, chave) VALUES (1, 1, '\\x01')`);
  const antes = copia();

  await t.test('sem a 835 aplicada, o script não faz nada', () => { assert.throws(() => voltar(), /não está aplicada/); igual(copia(), antes); });

  const inicio = Date.now();
  migrar(ate835);
  t.diagnostic(`a 835 levou ${Date.now() - inicio} ms com 2 mil conversas e 20 mil mensagens`);
  assert.equal(sql(`SELECT count(*) FROM wa_conversas WHERE numero_id IS NULL AND canal = 'whatsapp'`), '0');
  const nova = copia();

  await t.test('contato em dois números, mensagem nos dois lados ou usuário sem poder: para, sem mudar nada', () => {
    sql(`INSERT INTO wa_conversas (conta_id, jid, numero_id) VALUES (1, '1@s.whatsapp.net', 1)`);
    const comDois = copia();
    assert.throws(() => voltar(), /1 contato\(s\) têm conversa em mais de um número/); igual(copia(), comDois);
    sql(`UPDATE wa_conversas SET jid = 'novo@s.whatsapp.net' WHERE id = (SELECT max(id) FROM wa_conversas);
      INSERT INTO wa_mensagens (conta_id, conversa_id, direcao, autor, texto, wa_id) SELECT 1, max(id), 'saida', 'equipe', 'x', 'M1-1' FROM wa_conversas`);
    assert.throws(() => voltar(), /1 mensagem\(ns\) estão gravadas em dois números/);
    sql('DELETE FROM wa_conversas WHERE id = (SELECT max(id) FROM wa_conversas)');
    sql('CREATE ROLE fraco LOGIN; GRANT SELECT ON ALL TABLES IN SCHEMA public TO fraco');
    assert.throws(() => voltar('fraco'), /BYPASSRLS/);
    sql('DROP OWNED BY fraco; DROP ROLE fraco');
    igual(copia(), nova);
  });

  await t.test('volta: estrutura e dados iguais aos de antes, e a atualização pode ser aplicada de novo', () => {
    voltar();
    igual(copia(), antes);
    migrar(ate835);
    assert.equal(sql('SELECT count(*) FROM wa_numeros WHERE principal'), '2');
  });

  await t.test('836: aplica rápido, desfaz e volta igual; com conversa em número pessoal, para sem mudar nada', () => {
    assert.throws(() => voltar('dono', '836'), /836 não está aplicada/);
    const com835 = copia();
    const inicio836 = Date.now();
    const ate836 = path.join(raiz, 'ate836'); fs.cpSync(ate835, ate836, { recursive: true }); fs.copyFileSync(path.join(API, 'migracoes', SEGUINTE), path.join(ate836, SEGUINTE));
    migrar(ate836);
    t.diagnostic(`a 836 levou ${Date.now() - inicio836} ms com 2 mil conversas e 20 mil mensagens`);
    const nova836 = copia();
    assert.throws(() => voltar(), /desfaça a mais nova primeiro/); igual(copia(), nova836);
    sql(`INSERT INTO wa_numeros (conta_id, nome, provedor, funcao) VALUES (1, 'Pessoal', 'simulador', 'pessoal');
      INSERT INTO wa_conversas (conta_id, jid, numero_id) SELECT 1, 'p@s.whatsapp.net', id FROM wa_numeros WHERE funcao = 'pessoal'`);
    const comPessoal = copia();
    assert.throws(() => voltar('dono', '836'), /1 conversa\(s\) de número pessoal/); igual(copia(), comPessoal);
    sql(`DELETE FROM wa_conversas WHERE jid = 'p@s.whatsapp.net'; DELETE FROM wa_numeros WHERE funcao = 'pessoal'`);
    voltar('dono', '836'); igual(copia(), com835);
    voltar(); igual(copia(), antes);
    migrar(path.join(API, 'migracoes'));
  });
});
