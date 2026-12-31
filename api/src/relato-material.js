// O que a IA vai ler de uma conversa, e o que fica de fora e por quê (WhatsApp, etapa 9). Nada aqui chama IA.
// Regra: nunca cortar em silêncio. Toda mensagem ou arquivo que não segue para a IA aparece em `fora`, com o motivo.
import fs from 'node:fs/promises';
import { linhas } from './db.js';
import { apresentarMensagem } from './atendimento.js';
import { caminhoArquivo } from './wa-midia.js';
import { contarPaginasPdf } from './pdf-worker.js';
import { medidasImagem } from './pecas-doc.js';

// limites da Anthropic e da OpenAI (documentação de 31/12/2026), com folga: 10 MB por foto e 32 MB por pedido, já em base64
export const LIMITES_IA = { fotoBytes: 7 * 1024 * 1024, fotoPixels: 8000, pdfBytes: 16 * 1024 * 1024, pdfPaginas: 100 };
export const LIMITES_PARTE = { letras: 60000, fotos: 15, paginas: 100, bytes: 18 * 1024 * 1024 };
const FOTOS = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SO_ROTULO = /^\[(áudio|imagem|vídeo|documento)\]|^\(mensagem sem texto/;

const paginasLidas = new Map(); // sha256 → páginas ou o erro: a tela pergunta e a análise pergunta de novo
async function paginasDoPdf(sha256, buf) {
  if (paginasLidas.has(sha256)) return paginasLidas.get(sha256);
  let r;
  try { r = { paginas: await contarPaginasPdf(buf) }; } catch (e) {
    if (/senha/.test(e.message)) r = { motivo: 'Está protegido por senha' };
    else if (/inválido|corrompido/.test(e.message)) r = { motivo: 'O arquivo está danificado' };
    else return { motivo: 'Não consegui abrir este PDF agora' }; // demora ou fila cheia: não fica guardado
  }
  if (paginasLidas.size > 500) paginasLidas.clear();
  paginasLidas.set(sha256, r);
  return r;
}

/** As mensagens da conversa com as mídias, até a mensagem `ate` (o que a pessoa viu ao pedir). Dentro do escritório, em nome da pessoa. */
export async function lerMensagens(conversaId, u, ate = null) {
  const l = await linhas(`SELECT w.id, w.direcao, w.autor, w.texto, w.erro, w.resumo_processo, w.criado_em, md.id AS md_id, md.tipo AS md_tipo, md.mime, md.nome, md.tamanho, md.sha256, md.caminho,
      md.transcricao_situacao, md.transcricao_texto, md.transcricao_aviso
    FROM wa_mensagens w LEFT JOIN wa_midias md ON md.id = w.midia_id WHERE w.conversa_id = $1 AND ($2::int IS NULL OR w.id <= $2) ORDER BY w.criado_em, w.id`, [conversaId, ate]);
  return l.map((m) => ({ ...m, texto: apresentarMensagem(m, u).texto }));
}

/**
 * Separa o que vai do que fica. Usa o disco, não o banco.
 * opcoes: { enviarArquivos, le: { imagens, pdf }, desmarcados: [id da mídia], transcrever }
 * → { linhas, arquivos, fora, audios, periodo, ultimaId }
 */
export async function separar(mensagens, { enviarArquivos = true, le = { imagens: true, pdf: true }, desmarcados = [], transcrever = false } = {}) {
  const itens = []; const arquivos = []; const fora = []; const pendentes = []; const porHash = new Map();
  const audios = { com_texto: 0, a_transcrever: 0 };
  const semMarca = new Set(desmarcados.map(Number));
  let textos = 0; let n = 0;
  const deixar = (m, tipo, motivo, extra = {}) => fora.push({ tipo, motivo, nome: ['documento', 'pdf'].includes(tipo) ? m.nome : null, mensagem_id: m.id, midia_id: m.md_id, quando: m.criado_em, ...extra });
  for (const m of mensagens) {
    if (m.direcao === 'saida' && m.erro) { deixar(m, 'mensagem', 'Não chegou a ser enviada ao contato'); continue; }
    n += 1;
    const item = { id: `M${n}`, mensagem_id: m.id, quando: m.criado_em, direcao: m.direcao, automatica: m.direcao === 'saida' && ['ia', 'modelo', 'sistema'].includes(m.autor), tipo: 'mensagem', texto: null, arquivo: null };
    const legenda = m.texto && !(m.md_id && SO_ROTULO.test(m.texto)) ? m.texto : null;
    if (legenda) { item.texto = legenda; textos += 1; }
    if (m.md_tipo === 'audio') {
      if (m.transcricao_situacao === 'pronta' && m.transcricao_texto) { itens.push({ ...item, tipo: 'audio', midia_id: m.md_id, texto: [legenda, m.transcricao_texto].filter(Boolean).join('\n') }); audios.com_texto += 1; continue; }
      if (m.transcricao_situacao === 'pronta') deixar(m, 'audio', 'Nenhuma fala foi reconhecida no áudio');
      else if (m.direcao === 'saida') deixar(m, 'audio', 'Áudio enviado pelo escritório: o Rito só transcreve os recebidos');
      else {
        audios.a_transcrever += 1;
        if (transcrever) pendentes.push({ letras: Math.min(20000, Math.ceil(m.tamanho / 2000) * 18) });
        else deixar(m, 'audio', 'Sem transcrição', { transcrever: true });
      }
    } else if (m.md_tipo === 'video') deixar(m, 'video', 'A IA não lê vídeo');
    else if (m.md_id) {
      const pdf = m.mime === 'application/pdf'; const foto = FOTOS.has(m.mime);
      const tipo = pdf ? 'pdf' : foto ? 'imagem' : 'documento';
      const ja = porHash.get(m.sha256);
      if (ja) { item.arquivo = ja; } // o mesmo arquivo mandado de novo: a IA lê uma vez
      else {
        const a = pdf || foto ? await conferirArquivo(m, { pdf, enviarArquivos, le, desmarcado: semMarca.has(m.md_id) }) : { motivo: 'A IA só lê fotos e PDFs' };
        if (a.motivo) deixar(m, tipo, a.motivo, { desmarcado: !!a.desmarcado, ...(a.paginas ? { paginas: a.paginas } : {}) });
        else {
          const id = `D${arquivos.length + 1}`;
          arquivos.push({ id, midia_id: m.md_id, mensagem_id: m.id, tipo, mime: m.mime, nome: m.nome, tamanho: m.tamanho, sha256: m.sha256, caminho: m.caminho, paginas: a.paginas || null, quando: m.criado_em, direcao: m.direcao });
          porHash.set(m.sha256, id); item.arquivo = id;
        }
      }
    }
    if (item.texto || item.arquivo) itens.push(item);
  }
  return { itens, arquivos, fora, pendentes, audios, textos, periodo: mensagens.length ? { de: mensagens[0].criado_em, ate: mensagens.at(-1).criado_em } : null, ultimaId: mensagens.reduce((s, m) => Math.max(s, m.id), 0) };
}

async function conferirArquivo(m, { pdf, enviarArquivos, le, desmarcado }) {
  if (!enviarArquivos) return { motivo: 'O agente está configurado para não enviar fotos e PDFs' };
  if (!(pdf ? le.pdf : le.imagens)) return { motivo: 'O modelo de IA escolhido só lê texto' };
  let buf;
  try { buf = await fs.readFile(caminhoArquivo(m.caminho)); } catch { return { motivo: 'O arquivo não está mais no servidor' }; }
  if (!buf.length) return { motivo: 'O arquivo está vazio' };
  if (buf.length > (pdf ? LIMITES_IA.pdfBytes : LIMITES_IA.fotoBytes)) return { motivo: `Grande demais para a IA (${(buf.length / 1048576).toFixed(1).replace('.', ',')} MB)` };
  let paginas = null;
  if (pdf) {
    const r = await paginasDoPdf(m.sha256, buf);
    if (r.motivo) return r;
    paginas = r.paginas;
    if (paginas > LIMITES_IA.pdfPaginas) return { motivo: `Tem ${paginas} páginas; a IA lê até ${LIMITES_IA.pdfPaginas} por arquivo`, paginas };
  } else {
    const med = medidasImagem(buf);
    if (med && Math.max(med.w, med.h) > LIMITES_IA.fotoPixels) return { motivo: 'A foto tem mais pontos do que a IA aceita' };
  }
  // por último: a tela só oferece a caixa de marcar para o que dá para enviar
  return desmarcado ? { motivo: 'Desmarcado por quem pediu a análise', desmarcado: true, paginas } : { paginas };
}

/** Divide em partes que cabem num pedido à IA. Uma mensagem nunca é partida: maior que a parte, vai sozinha. */
export function dividir({ itens, arquivos }, limites = LIMITES_PARTE, tamanhoDe = (i) => (i.texto?.length || 0) + 160) {
  const porId = new Map(arquivos.map((a) => [a.id, a]));
  const usados = new Set(); const partes = [];
  let atual = null;
  const nova = () => { atual = { itens: [], arquivos: [], letras: 0, fotos: 0, paginas: 0, bytes: 0 }; partes.push(atual); };
  nova();
  for (const i of itens) {
    const a = i.arquivo && !usados.has(i.arquivo) ? porId.get(i.arquivo) : null;
    const mais = { letras: tamanhoDe(i), fotos: a?.tipo === 'imagem' ? 1 : 0, paginas: a?.paginas || 0, bytes: a?.tamanho || 0 };
    if (atual.itens.length && Object.keys(mais).some((k) => atual[k] + mais[k] > limites[k])) nova();
    for (const k of Object.keys(mais)) atual[k] += mais[k];
    atual.itens.push(i);
    if (a) { atual.arquivos.push(a); usados.add(a.id); }
  }
  return partes.filter((p) => p.itens.length);
}
