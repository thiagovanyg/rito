// Cópia única dos arquivos do WhatsApp no backup (src/backup.js), contra um PostgreSQL de verdade criado só para o teste.
// Sem as ferramentas do PostgreSQL no PATH, o teste é pulado (como em backup.test.js). Dados inventados.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ambientePg, criarBackup, guardarMidias, restaurarBackup } from '../src/backup.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIA = 24 * 3600 * 1000;
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'pg_restore', 'psql', 'tar'].every((p) => {
  try { execFileSync(p, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('backup dos arquivos do WhatsApp: cópia única, cifrada, e volta idêntica', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-bkpwa-'));
  const dados = path.join(raiz, 'pg');
  const docs = path.join(raiz, 'documentos');
  const midias = path.join(raiz, 'midias');
  const copias = path.join(raiz, 'copias');
  const cofre = path.join(copias, 'whatsapp');
  const senha = 'chave-de-teste-inventada-123';
  const porta = await portaLivre();
  const envPg = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env: envPg });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env: envPg });
  t.after(() => {
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const url = (banco) => `postgres://postgres@127.0.0.1:${porta}/${banco}?sslmode=disable`;
  const sql = (banco, comando) => execFileSync('psql', ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url(banco), '-c', comando], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const migrar = (banco) => execFileSync(process.execPath, ['scripts/migrar.js'], { cwd: API, stdio: 'ignore', env: { ...process.env, DATABASE_URL: url(banco), DB_PAPEL: 'rito_app' } });

  sql('postgres', 'CREATE ROLE rito_app NOLOGIN');
  sql('postgres', 'CREATE DATABASE origem');
  migrar('origem');
  sql('origem', `INSERT INTO contas (nome) VALUES ('Escritório Fictício A'), ('Escritório Fictício B');
    INSERT INTO wa_numeros (conta_id, nome, provedor, principal) VALUES (1, 'Organização', 'conexao', true), (2, 'Organização', 'conexao', true);
    INSERT INTO wa_conversas (conta_id, jid, numero_id) SELECT conta_id, 'ficticio-' || conta_id || '@lid', id FROM wa_numeros ORDER BY conta_id`);

  let n = 0;
  const fazer = (nome, extra = {}) => criarBackup({ url: url('origem'), destino: path.join(copias, nome), senha, documentos: docs, midias, ...extra });
  const guardar = (extra = {}) => guardarMidias({ pg: ambientePg(url('origem')), midias, cofre, senha, ...extra });
  const novoBanco = () => { const b = `volta${++n}`; sql('postgres', `CREATE DATABASE ${b}`); return b; };
  const criar = (conta, texto, ext) => {
    const buf = Buffer.from(texto);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    const rel = `conta-${conta}/${sha}.${ext}`;
    fs.mkdirSync(path.join(midias, `conta-${conta}`), { recursive: true });
    fs.writeFileSync(path.join(midias, rel), buf);
    const id = sql('origem', `INSERT INTO wa_midias (conta_id, conversa_id, tipo, mime, nome, tamanho, sha256, caminho)
      VALUES (${conta}, ${conta}, 'documento', 'application/pdf', 'x.${ext}', ${buf.length}, '${sha}', '${rel}') RETURNING id`);
    return { id, rel, buf, copia: path.join(cofre, `${rel}.ritomid`) };
  };

  await t.test('sem nenhum arquivo, o backup funciona e não cria a pasta', async () => {
    const r = await fazer('vazio.ritobkp');
    assert.deepEqual([r.midias, r.problemas], [{ total: 0, novas: 0, retiradas: 0 }, []]);
    assert.equal(fs.existsSync(cofre), false);
  });

  const a = criar(1, '%PDF-1.4 foto inventada do cliente', 'pdf');
  const b = criar(2, 'OggS áudio inventado', 'ogg');
  // a mesma foto em duas mensagens é um arquivo só
  sql('origem', `INSERT INTO wa_midias (conta_id, conversa_id, tipo, mime, nome, tamanho, sha256, caminho) SELECT conta_id, conversa_id, tipo, mime, nome, tamanho, sha256, caminho FROM wa_midias WHERE id = ${a.id}`);

  await t.test('copia os dois escritórios, cifrado e só para o dono', async () => {
    const r = await fazer('um.ritobkp');
    assert.deepEqual([r.midias, r.problemas], [{ total: 2, novas: 2, retiradas: 0 }, []]);
    for (const m of [a, b]) {
      assert.equal(fs.readFileSync(m.copia).includes('inventad'), false, 'a cópia precisa estar cifrada');
      assert.equal(fs.statSync(m.copia).mode & 0o777, 0o600);
    }
    assert.equal(fs.statSync(cofre).mode & 0o777, 0o700);
  });

  await t.test('no dia seguinte copia só o que é novo, sem refazer o que já tem', async () => {
    const antes = fs.readFileSync(a.copia);
    const c = criar(1, '%PDF-1.4 chegou no dia seguinte', 'pdf');
    const r = await fazer('dois.ritobkp');
    assert.deepEqual([r.midias, r.problemas], [{ total: 3, novas: 1, retiradas: 0 }, []]);
    assert.deepEqual(fs.readFileSync(a.copia), antes);
    assert.ok(fs.existsSync(c.copia));
  });

  await t.test('cópia cortada no meio é refeita', async () => {
    fs.truncateSync(b.copia, 50);
    const r = await guardar();
    assert.deepEqual([r.novas, r.problemas], [1, []]);
    assert.deepEqual(fs.readdirSync(cofre, { recursive: true }).filter((x) => x.endsWith('.parcial')), []);
  });

  await t.test('apaga tudo e restaura: os arquivos voltam idênticos, só para o dono', async () => {
    const destino = path.join(raiz, 'midias-volta');
    const r = await restaurarBackup({ url: url(novoBanco()), origem: path.join(copias, 'dois.ritobkp'), senha, documentos: path.join(raiz, 'd1'), midias: destino });
    assert.deepEqual([r.midias, r.problemas], [{ total: 3, restauradas: 3 }, []]);
    for (const m of [a, b]) {
      assert.deepEqual(fs.readFileSync(path.join(destino, m.rel)), m.buf);
      assert.equal(fs.statSync(path.join(destino, m.rel)).mode & 0o777, 0o600);
    }
  });

  await t.test('backup de um dia anterior traz só o que aquele dia usava', async () => {
    const destino = path.join(raiz, 'midias-dia-um');
    const r = await restaurarBackup({ url: url(novoBanco()), origem: path.join(copias, 'um.ritobkp'), senha, documentos: path.join(raiz, 'd2'), midias: destino });
    assert.deepEqual([r.midias, r.problemas], [{ total: 2, restauradas: 2 }, []]);
    assert.equal(fs.readdirSync(destino, { recursive: true }).filter((x) => /\.(pdf|ogg)$/.test(x)).length, 2);
  });

  await t.test('sem a pasta de cópias, o banco volta mesmo assim e cada arquivo ausente é avisado', async () => {
    const so = path.join(raiz, 'so-banco');
    fs.mkdirSync(so);
    fs.copyFileSync(path.join(copias, 'um.ritobkp'), path.join(so, 'um.ritobkp'));
    const banco = novoBanco();
    const r = await restaurarBackup({ url: url(banco), origem: path.join(so, 'um.ritobkp'), senha, documentos: path.join(raiz, 'd3'), midias: path.join(raiz, 'm3') });
    assert.equal(r.problemas.length, 2);
    assert.match(r.problemas[0], /sem cópia/);
    assert.equal(sql(banco, 'SELECT count(*) FROM contas'), '2');
  });

  await t.test('cópia adulterada vira aviso, não volta e não impede as outras', async () => {
    const outro = path.join(raiz, 'cofre-ruim');
    fs.cpSync(cofre, outro, { recursive: true });
    const alvo = path.join(outro, `${a.rel}.ritomid`);
    const bytes = fs.readFileSync(alvo);
    bytes[45] ^= 1;
    fs.writeFileSync(alvo, bytes);
    const destino = path.join(raiz, 'm4');
    const r = await restaurarBackup({ url: url(novoBanco()), origem: path.join(copias, 'um.ritobkp'), senha, documentos: path.join(raiz, 'd4'), midias: destino, cofreMidias: outro });
    assert.deepEqual([r.midias.restauradas, r.problemas.length], [1, 1]);
    assert.match(r.problemas[0], /alterado ou cortado/);
    assert.equal(fs.existsSync(path.join(destino, a.rel)), false);
    assert.ok(fs.existsSync(path.join(destino, b.rel)));
  });

  await t.test('não restaura por cima de pasta com arquivos nem toca no banco', async () => {
    const banco = novoBanco();
    await assert.rejects(restaurarBackup({ url: url(banco), origem: path.join(copias, 'um.ritobkp'), senha, documentos: path.join(raiz, 'd5'), midias }), /WhatsApp .* não está vazia/);
    assert.equal(sql(banco, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"), '0');
  });

  await t.test('arquivo sumido ou estragado no Rito: avisa, guarda o resto e mantém a cópia boa', async () => {
    const d = criar(1, '%PDF-1.4 some antes da primeira cópia', 'pdf');
    const e = criar(1, '%PDF-1.4 estraga antes da primeira cópia', 'pdf');
    const f = criar(1, '%PDF-1.4 este está bom', 'pdf');
    fs.rmSync(path.join(midias, d.rel));
    fs.writeFileSync(path.join(midias, e.rel), 'outra coisa');
    fs.renameSync(path.join(midias, a.rel), path.join(raiz, 'guardado'));
    const r = await fazer('tres.ritobkp');
    assert.ok(fs.existsSync(path.join(copias, 'tres.ritobkp')), 'o backup do banco sai mesmo assim');
    assert.equal(r.midias.novas, 1);
    assert.equal(r.problemas.length, 3);
    assert.match(r.problemas.join('\n'), new RegExp(`WhatsApp ${a.id}: não encontrado no Rito \\(a cópia do backup existe\\)`));
    assert.match(r.problemas.join('\n'), new RegExp(`WhatsApp ${d.id}: não encontrado no Rito$`, 'm'));
    assert.match(r.problemas.join('\n'), new RegExp(`WhatsApp ${e.id}: conteúdo diferente`));
    assert.equal(fs.existsSync(e.copia), false);
    assert.ok(fs.existsSync(f.copia) && fs.existsSync(a.copia));
    fs.renameSync(path.join(raiz, 'guardado'), path.join(midias, a.rel));
    sql('origem', `DELETE FROM wa_midias WHERE id IN (${d.id}, ${e.id})`);
  });

  await t.test('atalho e caminho estranho não são seguidos', async () => {
    const g = criar(1, '%PDF-1.4 vira atalho', 'pdf');
    fs.rmSync(path.join(midias, g.rel));
    fs.symlinkSync('/etc/hosts', path.join(midias, g.rel));
    const id = sql('origem', `INSERT INTO wa_midias (conta_id, conversa_id, tipo, mime, nome, tamanho, sha256, caminho) VALUES (1, 1, 'documento', 'text/plain', 'x', 1, 'x', '../../etc/hosts') RETURNING id`);
    const r = await guardar();
    assert.equal(r.problemas.length, 2);
    assert.match(r.problemas.join('\n'), /caminho inesperado/);
    assert.equal(fs.existsSync(g.copia), false);
    sql('origem', `DELETE FROM wa_midias WHERE id IN (${g.id}, ${id})`);
  });

  await t.test('excluído do Rito (LGPD): a cópia sai depois de 31 dias, e só ela vai para a lista de fora', async () => {
    const lista = path.join(cofre, 'apagar-fora.txt');
    const hoje = Date.now();
    sql('origem', `DELETE FROM wa_midias WHERE id = ${b.id}`);
    assert.equal((await guardar({ agora: hoje })).retiradas, 0);
    assert.equal((await guardar({ agora: hoje + 30 * DIA })).retiradas, 0);
    assert.ok(fs.existsSync(b.copia) && !fs.existsSync(lista));
    assert.equal((await guardar({ agora: hoje + 31 * DIA })).retiradas, 1);
    assert.equal(fs.existsSync(b.copia), false);
    assert.ok(fs.existsSync(a.copia));
    assert.equal(fs.readFileSync(lista, 'utf8'), `${b.rel}.ritomid\n`);
  });

  await t.test('voltou a ser usado dentro do prazo: a contagem recomeça', async () => {
    const h = criar(1, '%PDF-1.4 sai e volta', 'pdf');
    const hoje = Date.now();
    await guardar({ agora: hoje });
    sql('origem', `DELETE FROM wa_midias WHERE id = ${h.id}`);
    await guardar({ agora: hoje });
    const de_novo = criar(1, '%PDF-1.4 sai e volta', 'pdf');
    await guardar({ agora: hoje + 20 * DIA });
    sql('origem', `DELETE FROM wa_midias WHERE id = ${de_novo.id}`);
    await guardar({ agora: hoje + 25 * DIA });
    await guardar({ agora: hoje + 40 * DIA });
    assert.ok(fs.existsSync(h.copia));
  });

  await t.test('trocou a RITO_CHAVE_BACKUP: as cópias são refeitas com a chave nova', async () => {
    const nova = 'outra-chave-inventada-456';
    const r = await fazer('chave-nova.ritobkp', { senha: nova });
    assert.deepEqual([r.midias.novas, r.problemas], [r.midias.total, []]);
    const volta = await restaurarBackup({ url: url(novoBanco()), origem: path.join(copias, 'chave-nova.ritobkp'), senha: nova, documentos: path.join(raiz, 'd6'), midias: path.join(raiz, 'm6') });
    assert.deepEqual([volta.midias.restauradas, volta.problemas], [volta.midias.total, []]);
    assert.equal((await guardar({ senha: nova })).novas, 0, 'com a mesma chave, não refaz');
  });

  await t.test('os comandos fazem o ciclo completo e saem com 1 quando falta arquivo', () => {
    const env = { ...process.env, RITO_CHAVE_BACKUP: senha, DOCS_PASTA: docs, WA_MIDIA_PASTA: midias, BACKUP_DATABASE_URL: url('origem') };
    const arquivo = path.join(raiz, 'cli', 'cli.ritobkp');
    assert.match(execFileSync(process.execPath, ['scripts/backup.js', arquivo], { cwd: API, encoding: 'utf8', env }), /Arquivos do WhatsApp: \d+ registrado\(s\), \d+ cópia\(s\) nova\(s\)/);
    const movido = path.join(raiz, 'copias-do-drive');
    fs.renameSync(path.join(raiz, 'cli', 'whatsapp'), movido);
    const m = path.join(raiz, 'm-cli');
    const saida = execFileSync(process.execPath, ['scripts/restaurar.js', arquivo, movido], { cwd: API, encoding: 'utf8', env: { ...env, BACKUP_DATABASE_URL: url(novoBanco()), DOCS_PASTA: path.join(raiz, 'd-cli'), WA_MIDIA_PASTA: m } });
    const [, vieram, total] = /Arquivos do WhatsApp: (\d+) de (\d+)/.exec(saida);
    assert.equal(vieram, total);
    assert.deepEqual(fs.readFileSync(path.join(m, a.rel)), a.buf);
    fs.rmSync(path.join(midias, a.rel));
    assert.throws(() => execFileSync(process.execPath, ['scripts/backup.js', path.join(raiz, 'cli', 'cli2.ritobkp')], { cwd: API, stdio: 'pipe', env }), (e) => e.status === 1);
    assert.ok(fs.existsSync(path.join(raiz, 'cli', 'cli2.ritobkp')));
  });
});
