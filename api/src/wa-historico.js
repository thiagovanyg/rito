// Histórico da conversa no cartão (etapa 4 do WhatsApp): antes de uma conversa que virou cartão ir para a lixeira, ela é guardada
// em PDF, com as transcrições, nos documentos do cartão, junto com os arquivos trocados.
//   • Quem vê o quadro vê o histórico. Por isso o texto de resumo de processo sai escondido, como já sai na caixa de entrada para
//     quem não lê processo, e as notas internas não entram.
//   • O título não diz de qual número veio: o nome do documento aparece na exportação de dados do cliente (LGPD).
//   • O documento fica ligado só ao cartão (nunca à ficha do cliente): quem não vê o quadro não o alcança.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fusoAtual, linhas, query, linha } from './db.js';
import { gerarPdf, pdfDisponivel } from './pecas-pdf.js';
import { caminhoArquivo } from './wa-midia.js';
import { pastaDocs } from './rotas-documentos.js';
import { apresentarMensagem } from './atendimento.js';

export const TITULO_HISTORICO = 'Histórico da conversa do WhatsApp';
const POR_PARTE = 1500; // mensagens em cada PDF: conversa muito longa vira mais de um
const TIPO = { imagem: 'Imagem', audio: 'Áudio', video: 'Vídeo', documento: 'Documento' };
const CONFIG = { fonte: 'Arial', tamanho: 10, entrelinha: 1.2, margens: { sup: 2, esq: 2, inf: 2, dir: 2 }, numeracao_titulos: 'nenhuma', numerar_paginas: true };

// trocado nos testes (não há navegador de impressão na máquina de teste)
let gerador = { gerar: gerarPdf, disponivel: pdfDisponivel };
export const definirGeradorDePdf = (g) => { gerador = g || { gerar: gerarPdf, disponivel: pdfDisponivel }; };
export const historicoDisponivel = () => gerador.disponivel();

/** Os cartões desta conversa, inclusive arquivados. Chamar como rotina: quem exclui pode não ver todos os quadros. */
export const cartoesDaConversa = async (conv) => (await linhas(`SELECT c.id FROM cards c WHERE c.conversa_id = $1 OR ($2::int IS NOT NULL AND c.lead_id = $2) ORDER BY c.id`,
  [conv.id, conv.lead_id ?? null])).map((c) => c.id);

const existe = async (caminho) => { try { return (await fs.stat(caminhoArquivo(caminho))).size > 0; } catch { return false; } };

/** O que vai para o PDF, os arquivos e um código do conteúdo (mudou o código = chegou coisa nova). Dentro do escritório. */
export async function lerHistorico(conv) {
  const mensagens = await linhas(`SELECT m.*, us.nome AS usuario_nome, md.tipo AS md_tipo, md.nome AS md_nome, md.caminho AS md_caminho, md.transcricao_texto,
      (SELECT json_agg(e.texto_anterior ORDER BY e.id) FROM wa_mensagens_edicoes e WHERE e.mensagem_id = m.id) AS edicoes
    FROM wa_mensagens m LEFT JOIN usuarios us ON us.id = m.usuario_id LEFT JOIN wa_midias md ON md.id = m.midia_id
    WHERE m.conversa_id = $1 ORDER BY m.criado_em, m.id`, [conv.id]);
  const midias = await linhas('SELECT id, tipo, mime, nome, tamanho, sha256, caminho FROM wa_midias WHERE conversa_id = $1 ORDER BY id', [conv.id]);
  const cartoes = await cartoesDaConversa(conv);
  const codigo = crypto.createHash('sha256').update(JSON.stringify([conv.nome, conv.numero, cartoes,
    mensagens.map((m) => [m.id, m.texto, m.erro, m.midia_id, m.transcricao_texto]), midias.map((m) => m.id)])).digest('hex');
  return { mensagens, midias, cartoes, codigo, fuso: fusoAtual() };
}

const quemEscreveu = (m, contato) => (m.direcao === 'entrada' ? contato
  : m.autor === 'equipe' ? (m.usuario_nome || 'Equipe (pelo celular)') : 'Mensagem automática do escritório');

async function blocosDaMensagem(bruta, contato, hora) {
  const m = apresentarMensagem(bruta, { papel: 'secretaria' }); // resumo de processo: escondido para quem não lê processo
  const escondida = m.texto !== bruta.texto;
  const p = (c) => ({ t: 'paragrafo', semRecuo: true, alinhar: 'esquerda', c });
  const blocos = [p([{ x: `${hora(m.criado_em)}  ${quemEscreveu(m, contato)}: `, n: true }, { x: m.texto || '' },
    ...(m.editada_em && !escondida ? [{ x: ' (editada)', i: true }] : []), ...(m.erro ? [{ x: ' (não confirmada pelo WhatsApp)', i: true }] : [])])];
  if (!escondida) for (const antes of m.edicoes || []) blocos.push(p([{ x: `Texto antes da edição: ${antes}`, i: true }]));
  if (m.md_tipo) {
    const guardado = await existe(m.md_caminho);
    blocos.push(p([{ x: `${TIPO[m.md_tipo] || 'Arquivo'}: ${m.md_nome}${guardado ? ' (guardado nos documentos deste cartão)' : ' (o arquivo não estava mais no servidor)'}`, i: true }]));
    if (m.transcricao_texto) blocos.push(p([{ x: 'Transcrição do áudio: ', n: true }, { x: m.transcricao_texto }]));
    else if (m.md_tipo === 'audio') blocos.push(p([{ x: 'Áudio sem transcrição.', i: true }]));
  }
  return blocos;
}

/** Um ou mais PDFs: [{ titulo, nome, buf }]. Não usa o banco (a impressão demora). Lança o erro do gerador (501, 503...). */
export async function pdfsDoHistorico(conv, { mensagens, fuso }) {
  const data = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, dateStyle: 'short', timeStyle: 'short' });
  const hora = (d) => data.format(new Date(d));
  const contato = conv.nome || conv.numero || 'Contato';
  const partes = Math.max(1, Math.ceil(mensagens.length / POR_PARTE));
  const saida = [];
  for (let i = 0; i < partes; i++) {
    const daParte = mensagens.slice(i * POR_PARTE, (i + 1) * POR_PARTE);
    const titulo = `${TITULO_HISTORICO}${partes > 1 ? ` (parte ${i + 1} de ${partes})` : ''}`;
    const blocos = [{ t: 'titulo', nivel: 1, c: [{ x: titulo }] },
      { t: 'paragrafo', semRecuo: true, alinhar: 'esquerda', c: [{ x: `Contato: ${contato}${conv.numero && conv.numero !== contato ? ` (${conv.numero})` : ''}. Mensagens: ${mensagens.length}. Guardado em ${hora(new Date())}, antes de a conversa ser excluída do Rito.` }] }];
    for (const m of daParte) blocos.push(...await blocosDaMensagem(m, contato, hora));
    const buf = await gerador.gerar({ blocos }, CONFIG, { titulo });
    saida.push({ titulo, nome: `historico-conversa${partes > 1 ? `-parte-${i + 1}` : ''}.pdf`, buf });
  }
  return saida;
}

const novoCaminho = (contaId) => path.join(`conta-${contaId}`, `${crypto.randomUUID()}.bin`);
const noDisco = (rel) => path.join(pastaDocs(), rel);
export async function apagarDoDisco(caminhos) { for (const c of caminhos) await fs.rm(noDisco(c), { force: true }); }

/** Copia para a pasta de documentos (um arquivo por cartão). Devolve o que gravar no banco; `escritos` serve para desfazer. */
export async function gravarArquivosDoHistorico(contaId, { cartoes, midias }, pdfs, escritos) {
  await fs.mkdir(path.join(pastaDocs(), `conta-${contaId}`), { recursive: true });
  const docs = [];
  for (const cardId of cartoes) {
    for (const pdf of pdfs) {
      const rel = novoCaminho(contaId);
      escritos.push(rel);
      await fs.writeFile(noDisco(rel), pdf.buf, { mode: 0o600 });
      docs.push({ cardId, titulo: pdf.titulo, nome: pdf.nome, mime: 'application/pdf', tamanho: pdf.buf.length, sha256: crypto.createHash('sha256').update(pdf.buf).digest('hex'), rel, historico: true });
    }
    const vistos = new Set();
    for (const md of midias) {
      if (vistos.has(md.sha256) || !(await existe(md.caminho))) continue;
      vistos.add(md.sha256);
      const rel = novoCaminho(contaId);
      escritos.push(rel);
      await fs.copyFile(caminhoArquivo(md.caminho), noDisco(rel));
      await fs.chmod(noDisco(rel), 0o600);
      docs.push({ cardId, titulo: `Anexo da conversa: ${md.nome}`.slice(0, 200), nome: md.nome, mime: md.mime, tamanho: md.tamanho, sha256: md.sha256, rel });
    }
  }
  return docs;
}

/** Grava os documentos nos cartões (na transação de quem chama). Anexo que o cartão já tem não se repete: devolve os que sobraram no disco. */
export async function anexarAosCartoes(docs, usuarioId) {
  const sobraram = [];
  for (const d of docs) {
    if (!d.historico && await linha('SELECT 1 FROM documentos_arquivos WHERE card_id = $1 AND sha256 = $2 LIMIT 1', [d.cardId, d.sha256])) { sobraram.push(d.rel); continue; }
    const { id } = await linha(`INSERT INTO documentos_arquivos (titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, assinado, criado_por, card_id)
      VALUES ($1, $2, $3, $4, $5, $6, false, $7, $8) RETURNING id`, [d.titulo, d.nome, d.mime, d.tamanho, d.sha256, d.rel, usuarioId, d.cardId]);
    await query(`INSERT INTO card_eventos (card_id, tipo, para, dados, usuario_id) VALUES ($1, 'arquivo', $2, $3, $4)`, [d.cardId, d.titulo, JSON.stringify({ documento_id: id }), usuarioId]);
  }
  return sobraram;
}
