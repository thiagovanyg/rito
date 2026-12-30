// Cofre privado de documentos do cliente e do processo com adendos imutáveis (Issue #24).
// Sem links públicos: arquivo fica fora da raiz web e só baixa autenticado dentro da RLS da conta.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linha, linhas, query, transacao } from './db.js';
import { booleano, falha, inteiro, texto } from './http.js';
import { ehJuridico } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { podeVerFluxo } from './fluxos.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIMITE_BYTES = 5 * 1024 * 1024; // 5 MB

export function pastaDocs() {
  return path.resolve(process.env.DOCS_PASTA || path.join(PASTA_API, '.documentos-privados'));
}

// Confere o tipo real pelos primeiros bytes (magic bytes), não apenas pela extensão.
function detectarMimeReal(buf, nomeArquivo) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && /\.docx$/i.test(nomeArquivo)) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (/\.txt$/i.test(nomeArquivo) && !buf.includes(0)) return 'text/plain; charset=utf-8';
  return null;
}

function sanitizarNome(nome) {
  return String(nome || 'documento')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140) || 'documento';
}

// confere o arquivo que chegou (nome, tamanho e tipo de verdade)
function lerArquivo(corpo, tipos = null) {
  const nomeArquivo = sanitizarNome(texto(corpo.nome_arquivo, { campo: 'o nome do arquivo', max: 140, obrigatorio: true }));
  const base64 = typeof corpo.conteudo_base64 === 'string' ? corpo.conteudo_base64.replace(/^data:[^;]+;base64,/, '').trim() : '';
  if (!base64) falha(400, 'Envie o arquivo em conteudo_base64.');
  const buf = Buffer.from(base64, 'base64');
  if (!buf.length) falha(400, 'Arquivo vazio.');
  if (buf.length > LIMITE_BYTES) falha(413, 'Arquivo acima do limite de 5 MB.');
  const mimeReal = detectarMimeReal(buf, nomeArquivo);
  if (tipos && !tipos.includes(mimeReal)) falha(400, 'Tipo de arquivo não aceito. Envie PDF, PNG, JPG ou WEBP.');
  if (!mimeReal) falha(400, 'Tipo de arquivo não aceito. Envie PDF, PNG, JPG, WEBP, DOCX ou TXT.');
  return { nomeArquivo, buf, mimeReal, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}
// grava fora da raiz web e devolve o caminho relativo
async function gravarNoDisco(u, buf) {
  await fs.mkdir(path.join(pastaDocs(), `conta-${u.conta_id}`), { recursive: true });
  const caminhoRel = path.join(`conta-${u.conta_id}`, `${crypto.randomUUID()}.bin`);
  await fs.writeFile(path.join(pastaDocs(), caminhoRel), buf, { mode: 0o600 });
  return caminhoRel;
}

/**
 * Comprovante de despesa: guarda o arquivo nos Documentos do cliente e chama `usar(id)` na mesma transação. Se `usar`
 * falhar, nem o documento nem o arquivo ficam. Quem chama já conferiu se a pessoa pode mexer na despesa: por isso vale
 * para cargo que lança despesa e não envia documentos.
 */
export async function comComprovante({ u, clienteId, arquivo, req }, usar) {
  if (!arquivo || typeof arquivo !== 'object') falha(400, 'Envie o comprovante com nome_arquivo e conteudo_base64.');
  const a = lerArquivo(arquivo, ['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
  const caminhoRel = await gravarNoDisco(u, a.buf);
  let docId;
  let saida;
  try {
    saida = await transacao(async () => {
      docId = (await linha(
        `INSERT INTO documentos_arquivos (cliente_id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, assinado, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8) RETURNING id`,
        [clienteId, `Comprovante de despesa: ${a.nomeArquivo}`.slice(0, 200), a.nomeArquivo, a.mimeReal, a.buf.length, a.sha256, caminhoRel, u.id],
      )).id;
      return usar(docId);
    });
  } catch (e) {
    await fs.rm(path.join(pastaDocs(), caminhoRel), { force: true });
    throw e;
  }
  await registrarAuditoria({
    usuario: u, acao: 'documento.upload', entidade: 'documento', entidadeId: docId,
    depois: { documento_id: docId, cliente_id: clienteId, processo_id: null, documento_pai_id: null, assinado: false, sha256: a.sha256 }, req,
  });
  return saida;
}

// anexo de um cartão: segue o acesso ao quadro dele (e a RLS esconde cartão de processo que a pessoa não vê)
async function cartaoDoAnexo(cardId, u) {
  const c = await linha('SELECT c.id, c.fluxo_id, c.cliente_id, c.processo_id, f.config FROM cards c JOIN fluxos f ON f.id = c.fluxo_id WHERE c.id = $1', [cardId]);
  return c && podeVerFluxo(u, c.config) ? c : null;
}

/**
 * Quem pode baixar este documento? Devolve null (pode) ou { status, mensagem }. É a regra única: o download e o envio ao Drive usam a mesma.
 * Anexo de cartão segue o acesso ao quadro; documento de processo não é para cargo sem acesso jurídico.
 */
export async function negarAcessoAoDocumento(u, doc) {
  if (doc.card_id && !(await cartaoDoAnexo(doc.card_id, u))) return { status: 404, mensagem: 'Documento não encontrado.' };
  if (doc.processo_id && !ehJuridico(u)) return { status: 403, mensagem: 'Seu acesso não inclui documentos de processo.' };
  return null;
}

export async function rotasDocumentos(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if (caminho === '/api/documentos' && m === 'GET') {
    const vals = [];
    const where = [];
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); where.push(`d.cliente_id = $${vals.length}`); }
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); where.push(`d.processo_id = $${vals.length}`); }
    if (!ehJuridico(u)) where.push('d.processo_id IS NULL');
    const card = inteiro(params.get('cartao'), { campo: 'cartão' });
    if (card) { vals.push(card); where.push(`d.card_id = $${vals.length}`); }
    // anexos de cartões de quadros que a pessoa não vê ficam de fora (antes do limite da lista)
    const visiveis = (await linhas('SELECT id, config FROM fluxos')).filter((f) => podeVerFluxo(u, f.config)).map((f) => f.id);
    vals.push(visiveis);
    where.push(`(d.card_id IS NULL OR EXISTS (SELECT 1 FROM cards k WHERE k.id = d.card_id AND k.fluxo_id = ANY($${vals.length}::int[])))`);
    const lista = await linhas(
      `SELECT d.id, d.cliente_id, c.nome AS cliente_nome, d.processo_id, p.numero_cnj,
              d.documento_pai_id, d.titulo, d.nome_arquivo, d.mime, d.tamanho_bytes,
              d.sha256, d.assinado, d.observacoes, d.card_id, d.criado_em, us.nome AS criado_por_nome,
              fd.drive_link AS drive_link, (fd.id IS NOT NULL) AS no_drive
       FROM documentos_arquivos d
       LEFT JOIN drive_fila fd ON fd.fonte = 'arquivo' AND fd.fonte_id = d.id AND fd.situacao = 'enviado'
       LEFT JOIN clientes c ON c.id = d.cliente_id
       LEFT JOIN processos p ON p.id = d.processo_id
       LEFT JOIN usuarios us ON us.id = d.criado_por
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY COALESCE(d.documento_pai_id, d.id) DESC, d.documento_pai_id IS NOT NULL ASC, d.criado_em ASC
       LIMIT 300`,
      vals,
    );
    return [200, { documentos: lista }];
  }

  if (caminho === '/api/documentos' && m === 'POST') {
    const titulo = texto(corpo.titulo, { campo: 'o título do documento', max: 200, obrigatorio: true });
    const { nomeArquivo, buf, mimeReal, sha256 } = lerArquivo(corpo);

    let clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' });
    let processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    let cardId = inteiro(corpo.card_id, { campo: 'cartão' });
    const paiId = inteiro(corpo.documento_pai_id, { campo: 'documento original' });
    if (paiId) {
      const pai = await linha('SELECT id, cliente_id, processo_id, card_id, documento_pai_id FROM documentos_arquivos WHERE id = $1', [paiId]);
      if (!pai) falha(404, 'Documento original não encontrado.');
      if (pai.documento_pai_id) falha(400, 'O adendo precisa apontar para o documento original, não para outro adendo.');
      clienteId = clienteId ?? pai.cliente_id;
      processoId = processoId ?? pai.processo_id;
      if (pai.card_id && !(await cartaoDoAnexo(pai.card_id, u))) falha(404, 'Documento original não encontrado.');
      cardId = pai.card_id ?? cardId;
    }
    let cartao = null;
    if (cardId) {
      cartao = await cartaoDoAnexo(cardId, u);
      if (!cartao) falha(400, 'Cartão não encontrado.');
      clienteId = clienteId ?? cartao.cliente_id;
      processoId = processoId ?? cartao.processo_id;
    }
    if (!clienteId && !processoId && !cardId) falha(400, 'Vincule o documento a um cliente, processo ou cartão.');
    if (processoId && !ehJuridico(u)) falha(403, 'Seu acesso não permite anexar documentos a processos.');
    if (clienteId && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');

    const assinado = paiId ? true : booleano(corpo.assinado, false);
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 1000 });
    const caminhoRel = await gravarNoDisco(u, buf);

    const salvo = await linha(
      `INSERT INTO documentos_arquivos (cliente_id, processo_id, documento_pai_id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, assinado, observacoes, criado_por, card_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, cliente_id, processo_id, documento_pai_id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, assinado, observacoes, card_id, criado_em`,
      [clienteId, processoId, paiId, titulo, nomeArquivo, mimeReal, buf.length, sha256, caminhoRel, assinado, observacoes, u.id, cardId],
    );
    if (cartao) {
      await query(`INSERT INTO card_eventos (card_id, tipo, para, dados, usuario_id) VALUES ($1, 'arquivo', $2, $3, $4)`,
        [cardId, titulo, JSON.stringify({ documento_id: salvo.id }), u.id]);
    }
    await registrarAuditoria({
      usuario: u,
      acao: paiId ? 'documento.adendo' : 'documento.upload',
      entidade: 'documento',
      entidadeId: salvo.id,
      depois: { documento_id: salvo.id, cliente_id: clienteId, processo_id: processoId, documento_pai_id: paiId, assinado, sha256 },
      req,
    });
    return [201, { documento: salvo }];
  }

  if ((r = caminho.match(/^\/api\/documentos\/(\d+)\/download$/)) && m === 'GET') {
    const id = Number(r[1]);
    const doc = await linha('SELECT * FROM documentos_arquivos WHERE id = $1', [id]);
    if (!doc) falha(404, 'Documento não encontrado.');
    const negado = await negarAcessoAoDocumento(u, doc);
    if (negado) falha(negado.status, negado.mensagem);
    const raiz = pastaDocs();
    const absoluto = path.resolve(raiz, doc.caminho_disco);
    if (!absoluto.startsWith(raiz + path.sep)) falha(403, 'Caminho de arquivo inválido.');
    let buf;
    try {
      buf = await fs.readFile(absoluto);
    } catch {
      falha(404, 'Arquivo não encontrado no armazenamento privado.');
    }
    await registrarAuditoria({
      usuario: u,
      acao: 'documento.download',
      entidade: 'documento',
      entidadeId: doc.id,
      depois: { documento_id: doc.id, sha256: doc.sha256 },
      req,
    });
    return [200, { __binario: buf, contentType: doc.mime, filename: doc.nome_arquivo }];
  }

  return null;
}
