// Backup cifrado do banco e dos documentos, e a restauração (Issue #31).
// O arquivo .ritobkp é um tar (banco.dump + documentos/) cifrado com AES-256-GCM; a chave sai de RITO_CHAVE_BACKUP.
// Usa as ferramentas do próprio PostgreSQL (pg_dump, pg_restore, psql) e o tar do sistema: nenhuma dependência nova.
// Os arquivos do WhatsApp não vão dentro do .ritobkp: cada um é cifrado uma vez só na pasta whatsapp/, ao lado dele.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const executar = promisify(execFile);
const MARCA = Buffer.from('RITOBKP1');
const TAM_SAL = 16;
const TAM_IV = 12;
const TAM_TAG = 16;
const TAM_CABECALHO = MARCA.length + TAM_SAL + TAM_IV;
const TAM_EXTRA = TAM_CABECALHO + TAM_TAG;
const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const pastaDocumentos = (env = process.env) => path.resolve(env.DOCS_PASTA || path.join(PASTA_API, '.documentos-privados'));
export const pastaMidias = (env = process.env) => path.resolve(env.WA_MIDIA_PASTA || path.join(PASTA_API, '.whatsapp-midias'));

function validarSenha(senha) {
  if (!senha || senha.length < 16) throw new Error('Defina RITO_CHAVE_BACKUP com pelo menos 16 caracteres (veja o README, "Backup e restauração").');
}

// O scrypt é lento de propósito. Guardar a última chave evita repetir a conta para cada arquivo do WhatsApp com o mesmo sal.
let ultimaChave = null;
function chaveDe(senha, sal) {
  validarSenha(senha);
  if (ultimaChave?.senha !== senha || !ultimaChave.sal.equals(sal)) ultimaChave = { senha, sal: Buffer.from(sal), chave: crypto.scryptSync(senha, sal, 32) };
  return ultimaChave.chave;
}

// O endereço do banco vai por variáveis PG*, nunca como argumento: argumento aparece na lista de processos com a senha.
export function ambientePg(url, env = process.env) {
  if (!url) throw new Error('Falta DATABASE_URL (endereço do PostgreSQL).');
  let u;
  try { u = new URL(url); } catch { throw new Error('O endereço do banco não é válido. Use o formato postgres://usuario:senha@servidor:5432/banco'); }
  if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error('O endereço do banco precisa começar com postgres://');
  const banco = decodeURIComponent(u.pathname.slice(1));
  if (!banco) throw new Error('O DATABASE_URL precisa terminar com o nome do banco.');
  // só vale o que está no endereço: PG* soltos no ambiente poderiam apontar para outro banco ou usuário
  const saida = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('PG')));
  Object.assign(saida, { PGHOST: u.hostname.replace(/^\[|\]$/g, ''), PGPORT: u.port || '5432', PGDATABASE: banco });
  if (u.username) saida.PGUSER = decodeURIComponent(u.username);
  if (u.password) saida.PGPASSWORD = decodeURIComponent(u.password);
  if (u.searchParams.get('sslmode')) saida.PGSSLMODE = u.searchParams.get('sslmode');
  return saida;
}

async function rodar(programa, args, env) {
  try {
    return (await executar(programa, args, { env, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`Não achei o programa "${programa}". Instale as ferramentas do PostgreSQL (e o tar) e deixe no PATH.`);
    const erro = String(e.stderr || e.message).trim();
    if (/row-level security/i.test(erro)) {
      throw new Error('O usuário do DATABASE_URL não enxerga todos os escritórios (RLS), então a cópia ficaria incompleta. Use um usuário superusuário ou com BYPASSRLS.');
    }
    throw new Error(`${programa} falhou: ${erro}`);
  }
}

const sql = (env, comando) => rodar('psql', ['-X', '-A', '-t', '-F', '\t', '-v', 'ON_ERROR_STOP=1', '-c', comando], env);

async function sha256De(arquivo) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(arquivo), hash);
  return hash.digest('hex');
}

// Lê uma tabela inteira, de todos os escritórios; tabela que ainda não existe (backup antigo) vem vazia.
async function lerTodos(env, tabela, consulta) {
  if ((await sql(env, `SELECT to_regclass('public.${tabela}') IS NOT NULL`)).trim() !== 't') return [];
  // row_security=off: em vez de esconder linhas, o banco dá erro se este usuário não puder ver todas
  const pgOptions = [env.PGOPTIONS, '-c row_security=off'].filter(Boolean).join(' ');
  const saida = await sql({ ...env, PGOPTIONS: pgOptions }, consulta);
  return saida.split('\n').filter(Boolean).map((l) => l.split('\t'));
}

// Confere se cada documento registrado no banco tem o arquivo, com o mesmo conteúdo.
async function conferirDocumentos(env, pasta) {
  const registros = await lerTodos(env, 'documentos_arquivos', 'SELECT id, sha256, caminho_disco FROM documentos_arquivos ORDER BY id');
  const problemas = [];
  for (const [id, sha, caminho] of registros) {
    const arquivo = path.resolve(pasta, caminho);
    if (!arquivo.startsWith(path.resolve(pasta) + path.sep)) problemas.push(`documento ${id}: caminho fora da pasta`);
    else if (!fs.existsSync(arquivo)) problemas.push(`documento ${id}: arquivo não encontrado`);
    else if (await sha256De(arquivo) !== sha) problemas.push(`documento ${id}: conteúdo diferente do registrado`);
  }
  return { total: registros.length, problemas };
}

async function cifrarArquivo(origem, destino, senha, sal = crypto.randomBytes(TAM_SAL)) {
  const iv = crypto.randomBytes(TAM_IV);
  const cabecalho = Buffer.concat([MARCA, sal, iv]);
  const cifra = crypto.createCipheriv('aes-256-gcm', chaveDe(senha, sal), iv);
  cifra.setAAD(cabecalho);
  await fsp.writeFile(destino, cabecalho, { mode: 0o600, flag: 'wx' });
  await pipeline(fs.createReadStream(origem), cifra, fs.createWriteStream(destino, { flags: 'a' }));
  await fsp.appendFile(destino, cifra.getAuthTag());
}

async function decifrarArquivo(origem, destino, senha) {
  let info;
  try {
    info = await fsp.stat(origem);
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error(`Arquivo de backup não encontrado: ${origem}`);
    throw e;
  }
  if (!info.isFile()) throw new Error(`${origem} não é um arquivo de backup (.ritobkp).`);
  const { size } = info;
  const cabecalho = Buffer.alloc(TAM_CABECALHO);
  const tag = Buffer.alloc(TAM_TAG);
  const arq = await fsp.open(origem, 'r');
  try {
    await arq.read(cabecalho, 0, TAM_CABECALHO, 0);
    if (size <= TAM_CABECALHO + TAM_TAG || !cabecalho.subarray(0, MARCA.length).equals(MARCA)) throw new Error('Este arquivo não é um backup do Rito.');
    await arq.read(tag, 0, TAM_TAG, size - TAM_TAG);
  } finally {
    await arq.close();
  }
  const sal = cabecalho.subarray(MARCA.length, MARCA.length + TAM_SAL);
  const decifra = crypto.createDecipheriv('aes-256-gcm', chaveDe(senha, sal), cabecalho.subarray(MARCA.length + TAM_SAL));
  decifra.setAAD(cabecalho);
  decifra.setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(origem, { start: TAM_CABECALHO, end: size - TAM_TAG - 1 }), decifra, fs.createWriteStream(destino, { mode: 0o600 }));
  } catch (e) {
    await fsp.rm(destino, { force: true });
    if (/authenticate/i.test(e.message)) throw new Error('Não consegui abrir o backup: a chave está errada ou o arquivo foi alterado ou cortado.');
    throw e;
  }
}

// ---------- arquivos do WhatsApp: cópia única, cifrada, um a um ----------
// O nome no disco é o SHA-256 do conteúdo (wa-midia.js), então o arquivo nunca muda: basta copiar os que ainda não têm cópia.
const NOME_MIDIA = /^conta-\d+\/([0-9a-f]{64})\.[a-z0-9]{1,5}$/;
const NOME_COPIA = /^conta-\d+\/[0-9a-f]{64}\.[a-z0-9]{1,5}\.ritomid$/;
const DIAS_APOS_EXCLUIR = 31; // um a mais que os 30 dos .ritobkp: nenhum backup guardado aponta para uma cópia que já saiu
const DIA_MS = 24 * 3600 * 1000;
const TESTE_CHAVE = 'teste-da-chave.ritomid';

// Um item por arquivo (duas mensagens podem usar o mesmo), só do que ainda está registrado no Rito.
const lerMidias = (env) => lerTodos(env, 'wa_midias', 'SELECT min(id), caminho, max(tamanho) FROM wa_midias GROUP BY caminho ORDER BY 1');

const tamanhoDe = (arquivo) => fsp.lstat(arquivo).then((i) => (i.isFile() ? i.size : -1), (e) => { if (e.code === 'ENOENT') return null; throw e; });

async function gravarCifrado(origem, destino, senha, sal) {
  const parcial = `${destino}.${crypto.randomBytes(6).toString('hex')}.parcial`;
  try {
    await cifrarArquivo(origem, parcial, senha, sal);
    await fsp.rename(parcial, destino); // cópia pela metade nunca fica com o nome final
  } finally { await fsp.rm(parcial, { force: true }); }
}

async function lerJson(arquivo) {
  try { return JSON.parse(await fsp.readFile(arquivo, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`não consegui ler ${path.basename(arquivo)}: ${e.message}`);
  }
}
async function gravarJson(arquivo, dados) {
  await fsp.writeFile(`${arquivo}.novo`, JSON.stringify(dados), { mode: 0o600 });
  await fsp.rename(`${arquivo}.novo`, arquivo);
}

// Cópia que o Rito não usa mais (exclusão pela LGPD, por exemplo) sai depois do prazo. O nome vai para apagar-fora.txt, e
// quem envia as cópias apaga lá só o que está nessa lista: pasta vazia ou perdida no servidor nunca apaga a cópia de fora.
async function retirarExcluidas(cofre, emUso, agora) {
  const arquivoMarcas = path.join(cofre, 'excluidas.json');
  const antes = await lerJson(arquivoMarcas);
  const marcas = {};
  const vencidas = [];
  for (const rel of (await fsp.readdir(cofre, { recursive: true })).map((n) => n.split(path.sep).join('/'))) {
    if (!NOME_COPIA.test(rel) || emUso.has(rel)) continue;
    const desde = antes[rel] || agora;
    if (agora - desde >= DIAS_APOS_EXCLUIR * DIA_MS) vencidas.push(rel); else marcas[rel] = desde;
  }
  // a lista é gravada antes de apagar: se cair no meio, sobra nome repetido na lista, nunca cópia esquecida lá fora
  if (vencidas.length) await fsp.appendFile(path.join(cofre, 'apagar-fora.txt'), `${vencidas.join('\n')}\n`, { mode: 0o600 });
  for (const rel of vencidas) await fsp.rm(path.join(cofre, rel), { force: true });
  await gravarJson(arquivoMarcas, marcas);
  return vencidas.length;
}

export async function guardarMidias({ pg, midias, cofre, senha, agora = Date.now() }) {
  const registros = await lerMidias(pg);
  const r = { total: registros.length, novas: 0, retiradas: 0, problemas: [] };
  if (!registros.length && !fs.existsSync(cofre)) return r;
  await fsp.mkdir(cofre, { recursive: true, mode: 0o700 });
  return comPastaTemporaria(async (tmp) => {
    // A RITO_CHAVE_BACKUP mudou? As cópias antigas só abrem com a chave velha: refaz todas com a nova.
    const teste = path.join(cofre, TESTE_CHAVE);
    let refazer = false;
    if (fs.existsSync(teste)) {
      try { await decifrarArquivo(teste, path.join(tmp, 'aberto'), senha); } catch { refazer = true; }
    }
    const sal = crypto.randomBytes(TAM_SAL); // um sal por backup; o IV continua novo em cada arquivo
    const emUso = new Set();
    for (const [id, caminho, tamanho] of registros) {
      const nome = NOME_MIDIA.exec(caminho);
      if (!nome) { r.problemas.push(`arquivo do WhatsApp ${id}: caminho inesperado`); continue; }
      const original = path.join(midias, caminho);
      const copia = path.join(cofre, `${caminho}.ritomid`);
      emUso.add(`${caminho}.ritomid`);
      try {
        const temCopia = !refazer && await tamanhoDe(copia) === Number(tamanho) + TAM_EXTRA;
        const noRito = await tamanhoDe(original);
        if (noRito === null || noRito < 0) {
          r.problemas.push(`arquivo do WhatsApp ${id}: não encontrado no Rito${temCopia ? ' (a cópia do backup existe)' : ''}`);
        } else if (!temCopia) {
          // confere o conteúdo antes: arquivo estragado não vira cópia "boa"
          if (await sha256De(original) !== nome[1]) { r.problemas.push(`arquivo do WhatsApp ${id}: conteúdo diferente do registrado`); continue; }
          await fsp.mkdir(path.dirname(copia), { recursive: true, mode: 0o700 });
          await gravarCifrado(original, copia, senha, sal);
          r.novas += 1;
        }
      } catch (e) { r.problemas.push(`arquivo do WhatsApp ${id}: não copiado (${e.code || e.message})`); }
    }
    // por último: se o backup cair no meio de uma troca de chave, o próximo recomeça a troca
    if (refazer || !fs.existsSync(teste)) {
      const claro = path.join(tmp, 'teste');
      await fsp.writeFile(claro, 'rito', { mode: 0o600 });
      await gravarCifrado(claro, teste, senha, sal);
    }
    r.retiradas = await retirarExcluidas(cofre, emUso, agora);
    return r;
  });
}

// Traz de volta só o que o banco restaurado usa. Um arquivo com problema vira aviso e não impede os outros.
async function restaurarMidias({ pg, midias, cofre, senha }) {
  const registros = await lerMidias(pg);
  const r = { total: registros.length, restauradas: 0, problemas: [] };
  if (!registros.length) return r;
  await fsp.mkdir(midias, { recursive: true, mode: 0o700 });
  await fsp.chmod(midias, 0o700);
  for (const [id, caminho] of registros) {
    const nome = NOME_MIDIA.exec(caminho);
    if (!nome) { r.problemas.push(`arquivo do WhatsApp ${id}: caminho inesperado`); continue; }
    const copia = path.join(cofre, `${caminho}.ritomid`);
    if (!fs.existsSync(copia)) { r.problemas.push(`arquivo do WhatsApp ${id}: sem cópia na pasta ${cofre}`); continue; }
    const destino = path.join(midias, caminho);
    try {
      await fsp.mkdir(path.dirname(destino), { recursive: true, mode: 0o700 });
      await decifrarArquivo(copia, destino, senha);
      if (await sha256De(destino) !== nome[1]) { await fsp.rm(destino, { force: true }); throw new Error('conteúdo diferente do registrado'); }
      r.restauradas += 1;
    } catch (e) { r.problemas.push(`arquivo do WhatsApp ${id}: ${e.message}`); }
  }
  return r;
}

// Documento é sempre arquivo comum: um atalho (link simbólico) levaria a leitura ou a escrita para fora da pasta.
// De quebra, fecha as permissões como no envio (rotas-documentos.js): só o dono lê.
async function protegerArvore(pasta) {
  await fsp.chmod(pasta, 0o700);
  for (const item of await fsp.readdir(pasta, { withFileTypes: true })) {
    const caminho = path.join(pasta, item.name);
    if (item.isDirectory()) await protegerArvore(caminho);
    else if (item.isFile()) await fsp.chmod(caminho, 0o600);
    else throw new Error(`A pasta de documentos tem um item que não é arquivo comum (atalho ou similar): ${item.name}`);
  }
}

// Dá o nome final sem nunca sobrescrever, mesmo com dois backups ao mesmo tempo (rename sobrescreveria calado).
async function publicar(parcial, destino) {
  const jaExiste = () => new Error(`Já existe um arquivo em ${destino}. O backup não sobrescreve.`);
  try {
    await fsp.link(parcial, destino);
  } catch (e) {
    if (e.code === 'EEXIST') throw jaExiste();
    // discos sem link físico (exFAT, alguns compartilhamentos de rede): cópia que também falha se o destino existir
    try {
      await fsp.copyFile(parcial, destino, fs.constants.COPYFILE_EXCL);
    } catch (erro) {
      if (erro.code === 'EEXIST') throw jaExiste();
      await fsp.rm(destino, { force: true });
      throw erro;
    }
  }
  await fsp.rm(parcial, { force: true });
}

// A pasta temporária guarda os dados abertos por alguns instantes: só o dono lê, e ela é apagada mesmo se der erro.
async function comPastaTemporaria(fn) {
  const pasta = await fsp.mkdtemp(path.join(os.tmpdir(), 'rito-backup-'));
  try { return await fn(pasta); } finally { await fsp.rm(pasta, { recursive: true, force: true }); }
}

export async function criarBackup({ url, destino, senha, documentos = pastaDocumentos(), midias = pastaMidias(), cofreMidias = path.join(path.dirname(path.resolve(destino)), 'whatsapp'), env = process.env }) {
  const pg = ambientePg(url, env);
  validarSenha(senha); // falha antes de copiar qualquer coisa
  if (fs.existsSync(destino)) throw new Error(`Já existe um arquivo em ${destino}. O backup não sobrescreve.`);
  return comPastaTemporaria(async (tmp) => {
    const conteudo = path.join(tmp, 'conteudo');
    const copiaDocs = path.join(conteudo, 'documentos');
    await fsp.mkdir(copiaDocs, { recursive: true });
    // primeiro o banco, depois os arquivos: um envio feito no meio do backup só sobra, nunca falta
    await rodar('pg_dump', ['--format=custom', '--no-owner', '--file', path.join(conteudo, 'banco.dump')], pg);
    // realpath: a própria DOCS_PASTA pode ser um atalho para outro disco
    if (fs.existsSync(documentos)) await fsp.cp(await fsp.realpath(documentos), copiaDocs, { recursive: true });
    await protegerArvore(copiaDocs);
    const conferencia = await conferirDocumentos(pg, copiaDocs);
    const pacote = path.join(tmp, 'pacote.tar');
    await rodar('tar', ['-cf', pacote, '-C', conteudo, 'banco.dump', 'documentos'], { ...env, COPYFILE_DISABLE: '1' });
    const parcial = `${destino}.${crypto.randomBytes(6).toString('hex')}.parcial`; // um por execução
    await fsp.mkdir(path.dirname(path.resolve(destino)), { recursive: true });
    try {
      await cifrarArquivo(pacote, parcial, senha);
      await publicar(parcial, destino); // um backup pela metade nunca fica com o nome final
    } catch (e) {
      await fsp.rm(parcial, { force: true });
      throw e;
    }
    // o .ritobkp já está salvo: problema nos arquivos do WhatsApp vira aviso, nunca desfaz o backup do banco
    const wa = await guardarMidias({ pg, midias, cofre: cofreMidias, senha })
      .catch((e) => ({ total: 0, novas: 0, retiradas: 0, problemas: [`arquivos do WhatsApp: ${e.message}`] }));
    return { destino, total: conferencia.total, midias: { total: wa.total, novas: wa.novas, retiradas: wa.retiradas }, problemas: [...conferencia.problemas, ...wa.problemas] };
  });
}

// Só restaura em banco vazio e pasta vazia: restaurar nunca apaga nem mistura dados que já existem.
export async function restaurarBackup({ url, origem, senha, documentos = pastaDocumentos(), midias = pastaMidias(), cofreMidias = path.join(path.dirname(path.resolve(origem)), 'whatsapp'), env = process.env }) {
  const pg = ambientePg(url, env);
  const tabelas = Number((await sql(pg, "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")).trim());
  if (tabelas > 0) throw new Error('O banco de destino não está vazio. Crie um banco novo e aponte o BACKUP_DATABASE_URL (ou o DATABASE_URL) para ele.');
  if (fs.existsSync(documentos) && (await fsp.readdir(documentos)).length > 0) {
    throw new Error(`A pasta de documentos ${documentos} não está vazia. Mova o conteúdo ou aponte DOCS_PASTA para uma pasta nova.`);
  }
  if (fs.existsSync(cofreMidias) && fs.existsSync(midias) && (await fsp.readdir(midias)).length > 0) {
    throw new Error(`A pasta de arquivos do WhatsApp ${midias} não está vazia. Mova o conteúdo ou aponte WA_MIDIA_PASTA para uma pasta nova.`);
  }
  return comPastaTemporaria(async (tmp) => {
    const pacote = path.join(tmp, 'pacote.tar');
    await decifrarArquivo(origem, pacote, senha); // o arquivo inteiro é conferido antes de tocar no banco
    await rodar('tar', ['-xf', pacote, '-C', tmp], env);
    await protegerArvore(path.join(tmp, 'documentos')); // antes de tocar no banco
    await rodar('pg_restore', ['--single-transaction', '--exit-on-error', '--no-owner', '--dbname', pg.PGDATABASE, path.join(tmp, 'banco.dump')], pg);
    await fsp.mkdir(documentos, { recursive: true, mode: 0o700 });
    await fsp.chmod(documentos, 0o700); // a pasta pode já existir com permissão aberta: documentos são privados
    await fsp.cp(path.join(tmp, 'documentos'), documentos, { recursive: true });
    await protegerArvore(await fsp.realpath(documentos));
    const conferencia = await conferirDocumentos(pg, documentos);
    const wa = await restaurarMidias({ pg, midias, cofre: cofreMidias, senha });
    return { total: conferencia.total, midias: { total: wa.total, restauradas: wa.restauradas }, problemas: [...conferencia.problemas, ...wa.problemas] };
  });
}
