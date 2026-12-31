// Áudio e vídeo que o CONTATO manda pelo WhatsApp (QR): o arquivo é guardado como a foto e o documento (wa_midias, mesma pasta,
// mesma rota que serve o arquivo) e o ÁUDIO pode ser transcrito em texto pela OpenAI, por HTTP, sem SDK.
//
// Regras (decididas pelo responsável do escritório):
//  • o áudio sai do servidor para a OpenAI: só com a transcrição LIGADA pelo dono, com a chave da OpenAI cadastrada e com o aceite de IA na
//    nuvem DA OPENAI (a mesma tela dos agentes: src/ia-provedores.js). Sem isso o áudio aparece com o player e um aviso claro;
//  • roda em segundo plano (a mensagem chega antes), com limite de tamanho (16 MB) e de tentativas (3);
//  • o texto fica em wa_midias.transcricao_texto, NUNCA em wa_mensagens.texto: o assistente e a triagem leem só o texto da mensagem,
//    então a transcrição não chega a nenhuma IA por aqui. Se um dia ela for usada por IA na nuvem, TEM de passar por src/sigilo.js (ocultar);
//  • erro vai para o Registro de Integrações sem dado sensível (nada do áudio, da transcrição nem da chave).
import { linha, linhas, query, comConta, foraDoContexto, banco } from './db.js';
import { falha } from './http.js';
import { prepararMidia, gravarArquivo, lerArquivo, LIMITES } from './wa-midia.js';
import { lerProvedor } from './ia-provedores.js';
import { registrarLogDaConta } from './integracao-log.js';
import { registrarAuditoria } from './auditoria.js';

// Modelo recomendado na documentação da OpenAI (dez/2026). whisper-1, gpt-4o-transcribe e gpt-4o-mini-transcribe ainda funcionam, mas a
// OpenAI avisou que saem do ar em 26/02/2027. O nome é configurável: pelo painel (dono) ou por OPENAI_TRANSCRICAO_MODELO.
export const MODELO_PADRAO = () => process.env.OPENAI_TRANSCRICAO_MODELO || 'gpt-transcribe';
export const MODELOS_SUGERIDOS = ['gpt-transcribe', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1'];
const MODELO_VALIDO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
const URL_OPENAI = () => (process.env.NODE_ENV !== 'production' && process.env.OPENAI_TRANSCRICAO_URL_TESTE) || 'https://api.openai.com/v1/audio/transcriptions';
const MAX_TENTATIVAS = 3;
const MAX_BYTES = LIMITES.audio; // 16 MB (a OpenAI aceita 25 MB)
const esperaEntreTentativas = (n) => (process.env.TRANSCRICAO_ESPERA_MS !== undefined ? Number(process.env.TRANSCRICAO_ESPERA_MS) : [2000, 10000][n - 1] ?? 10000);
const FORMATOS_OPENAI = new Set(['ogg', 'mp3', 'm4a']); // o que o Rito guarda e a OpenAI aceita (amr não)

// ---------- configuração ----------
export async function lerConfigTranscricao() {
  const c = await linha('SELECT ligada, modelo FROM wa_transcricao_config');
  return { ligada: !!c?.ligada, modelo: c?.modelo || MODELO_PADRAO() };
}

/** Situação para a tela e para decidir se manda: { ligada, modelo, chave, aceite, pronta, motivo } (dentro de comConta). */
export async function situacaoDaTranscricao() {
  const cfg = await lerConfigTranscricao();
  const ia = await lerProvedor('openai');
  const chave = !!ia.chave;
  const aceite = !!ia.aceite_nuvem;
  const motivo = !cfg.ligada ? 'Transcrição desligada: o responsável pelo escritório precisa ligá-la nas configurações do WhatsApp.'
    : !chave ? 'Transcrição desligada: falta cadastrar a chave da OpenAI.'
    : !aceite ? 'Transcrição desligada: falta o aceite do responsável para enviar áudio à OpenAI.' : null;
  return { ...cfg, modelo_padrao: MODELO_PADRAO(), modelos_sugeridos: MODELOS_SUGERIDOS, chave, aceite, pronta: !motivo, motivo };
}

/** Só o dono liga/desliga e escolhe o modelo. Registra na auditoria. */
export async function salvarConfigTranscricao(u, corpo, req) {
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório liga ou desliga a transcrição dos áudios.');
  const antes = await lerConfigTranscricao();
  const ligada = corpo.ligada === undefined ? antes.ligada : corpo.ligada === true;
  let modelo = corpo.modelo === undefined ? antes.modelo : String(corpo.modelo || '').trim() || MODELO_PADRAO();
  if (!MODELO_VALIDO.test(modelo)) falha(400, 'O nome do modelo só pode ter letras, números, ponto, traço e sublinhado.');
  await query(`INSERT INTO wa_transcricao_config (ligada, modelo, atualizado_por, atualizado_em) VALUES ($1, $2, $3, now())
    ON CONFLICT (conta_id) DO UPDATE SET ligada = $1, modelo = $2, atualizado_por = $3, atualizado_em = now()`, [ligada, modelo, u.id]);
  if (ligada !== antes.ligada || modelo !== antes.modelo) {
    await registrarAuditoria({ usuario: u, acao: ligada !== antes.ligada ? (ligada ? 'whatsapp.transcricao_ligar' : 'whatsapp.transcricao_desligar') : 'whatsapp.transcricao_modelo',
      entidade: 'wa_transcricao_config', antes: { ligada: antes.ligada, modelo: antes.modelo }, depois: { ligada, modelo }, req, obrigatoria: true });
  }
  return situacaoDaTranscricao();
}

// ---------- chamada à OpenAI (multipart, sem SDK) ----------
class ErroTranscricao extends Error {
  constructor(msg, { definitivo = false, status = null } = {}) { super(msg); this.definitivo = definitivo; this.status = status; }
}
const MOTIVO_HTTP = (s) => s === 401 || s === 403 ? ['A OpenAI recusou a chave. Confira a chave cadastrada.', true]
  : s === 429 ? ['A OpenAI recusou por limite de uso ou falta de saldo.', false]
  : s === 413 ? ['O áudio é grande demais para a transcrição.', true]
  : s === 404 ? ['A OpenAI não conhece esse modelo de transcrição. Confira o nome do modelo.', true]
  : s >= 500 ? ['A OpenAI está com problema agora.', false] : ['A OpenAI não aceitou este áudio.', true];

async function pedirTranscricao({ buf, ext, mime, chave, modelo, fetchFn, comIdioma = true }) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime.split(';')[0] }), `audio.${ext}`);
  form.append('model', modelo);
  form.append('response_format', 'json');
  // português do Brasil. O gpt-transcribe usa "languages"; os modelos anteriores usam "language"
  if (comIdioma) form.append(modelo.startsWith('gpt-transcribe') ? 'languages' : 'language', 'pt');
  let r;
  try {
    r = await fetchFn(URL_OPENAI(), { method: 'POST', headers: { Authorization: `Bearer ${chave}` }, body: form, signal: AbortSignal.timeout(90000) });
  } catch {
    throw new ErroTranscricao('Não consegui falar com a OpenAI (rede).', { definitivo: false });
  }
  if (!r.ok) {
    // o corpo da resposta não é guardado (pode repetir trechos do pedido)
    if (r.status === 400 && comIdioma) return pedirTranscricao({ buf, ext, mime, chave, modelo, fetchFn, comIdioma: false }); // modelo que não aceita o campo de idioma
    const [msg, definitivo] = MOTIVO_HTTP(r.status);
    throw new ErroTranscricao(msg, { definitivo, status: r.status });
  }
  const j = await r.json().catch(() => null);
  if (!j || typeof j.text !== 'string') throw new ErroTranscricao('A OpenAI respondeu em formato inesperado.', { definitivo: true, status: r.status });
  return j.text.trim().slice(0, 20000);
}

// ---------- trabalho em segundo plano ----------
let fila = Promise.resolve(); // um áudio por vez: não sobrecarrega o servidor nem a OpenAI
const emAndamento = new Set();
/** para os testes e para desligar o servidor com calma: espera o que está na fila terminar */
export const aguardarTranscricoes = async () => { while (emAndamento.size) await Promise.allSettled([...emAndamento]); };
const dormir = (ms) => (ms > 0 ? new Promise((ok) => setTimeout(ok, ms)) : Promise.resolve());

async function tentar(contaId, midiaId, fetchFn) {
  // 1) lê o que precisa e solta o banco antes de usar a rede
  const preparo = await comConta(contaId, async () => {
    const md = await linha(`SELECT id, tipo, mime, caminho, tamanho, transcricao_situacao FROM wa_midias WHERE id = $1`, [midiaId]);
    if (!md || md.tipo !== 'audio' || md.transcricao_situacao !== 'pendente') return null;
    // conversa excluída enquanto o áudio esperava: nada vai à OpenAI
    if (await linha('SELECT 1 FROM wa_midias m JOIN wa_conversas c ON c.id = m.conversa_id WHERE m.id = $1 AND c.excluida_em IS NOT NULL', [midiaId])) {
      await query(`UPDATE wa_midias SET transcricao_situacao = 'indisponivel', transcricao_aviso = $2 WHERE id = $1`, [midiaId, AVISO_LIXEIRA]);
      return null;
    }
    const s = await situacaoDaTranscricao();
    if (!s.pronta) {
      await query(`UPDATE wa_midias SET transcricao_situacao = 'indisponivel', transcricao_aviso = $2 WHERE id = $1`, [midiaId, s.motivo]);
      return null;
    }
    const ia = await lerProvedor('openai');
    await query('UPDATE wa_midias SET transcricao_tentativas = transcricao_tentativas + 1 WHERE id = $1', [midiaId]);
    return { md, modelo: s.modelo, chave: ia.chave };
  });
  if (!preparo) return 'fim';
  const { md, modelo, chave } = preparo;
  const ext = (md.caminho.match(/\.([a-z0-9]+)$/) || [])[1] || '';
  try {
    if (md.tamanho > MAX_BYTES) throw new ErroTranscricao('O áudio é grande demais para a transcrição (limite de 16 MB).', { definitivo: true });
    if (!FORMATOS_OPENAI.has(ext)) throw new ErroTranscricao('Este formato de áudio não pode ser transcrito.', { definitivo: true });
    const texto = await pedirTranscricao({ buf: await lerArquivo(md.caminho), ext, mime: md.mime, chave, modelo, fetchFn });
    await comConta(contaId, () => query(`UPDATE wa_midias SET transcricao_situacao = 'pronta', transcricao_texto = $2, transcricao_modelo = $3, transcricao_aviso = NULL, transcricao_em = now() WHERE id = $1`,
      [midiaId, texto, modelo]));
    return 'fim';
  } catch (e) {
    const err = e instanceof ErroTranscricao ? e : new ErroTranscricao('Não consegui ler o arquivo de áudio guardado.', { definitivo: true });
    const tent = (await comConta(contaId, () => linha('SELECT transcricao_tentativas AS n FROM wa_midias WHERE id = $1', [midiaId])))?.n || 1;
    const acabou = err.definitivo || tent >= MAX_TENTATIVAS;
    await comConta(contaId, async () => {
      if (acabou) await query(`UPDATE wa_midias SET transcricao_situacao = 'falhou', transcricao_aviso = $2 WHERE id = $1`, [midiaId, err.message]);
    });
    await registrarLogDaConta(contaId, { integracao: 'ia', nivel: acabou ? 'erro' : 'aviso', etapa: 'transcricao_audio', mensagem: err.message,
      dica: err.status === 401 || err.status === 403 ? 'Cadastre a chave da OpenAI de novo em Agentes › Provedores de IA.' : null,
      detalhe: { status: err.status ?? 0, tentativa: tent, modelo, ultima: acabou } });
    return acabou ? 'fim' : 'repetir';
  }
}

async function rodar(contaId, midiaId, fetchFn) {
  for (let n = 1; n <= MAX_TENTATIVAS; n++) {
    let r;
    try { r = await tentar(contaId, midiaId, fetchFn); } catch (e) {
      // erro inesperado (banco, disco...): o áudio não pode ficar "transcrevendo" para sempre
      console.error('Transcrição:', e.message);
      await comConta(contaId, () => query(`UPDATE wa_midias SET transcricao_situacao = 'falhou', transcricao_aviso = 'Não foi possível transcrever este áudio (erro no servidor).' WHERE id = $1 AND transcricao_situacao = 'pendente'`, [midiaId])).catch(() => {});
      await registrarLogDaConta(contaId, { integracao: 'ia', nivel: 'erro', etapa: 'transcricao_audio', mensagem: 'Erro inesperado ao transcrever um áudio.', detalhe: { ultima: true } });
      return;
    }
    if (r === 'fim') return;
    await dormir(esperaEntreTentativas(n));
  }
}

/** põe o áudio na fila (não espera). Nunca lança. */
export function agendarTranscricao(contaId, midiaId, fetchFn = fetch) {
  // fora do contexto de quem chamou: o trabalho abre a própria conexão do escritório (a de quem chamou já pode ter sido devolvida)
  const p = foraDoContexto(() => (fila = fila.then(() => rodar(contaId, midiaId, fetchFn)).catch(() => {})));
  emAndamento.add(p);
  p.finally(() => emAndamento.delete(p));
  return p;
}

// ---------- chegada do áudio/vídeo do contato ----------
const AVISO_LIXEIRA = 'A conversa estava na lixeira: o áudio só é transcrito se você pedir.';
const AVISO_PESSOAL = 'Áudio do número pessoal: só é transcrito se você pedir.';
/**
 * Guarda o áudio ou vídeo recebido, liga à mensagem e (áudio) agenda a transcrição. Devolve a mídia ou null. Falha aqui nunca derruba o atendimento.
 * doCelular: foi a EQUIPE que mandou, pelo celular: guarda do mesmo jeito, mas não transcreve (nada vai à OpenAI).
 * pessoal: chegou no número pessoal: guarda e não transcreve sozinho; o botão "Transcrever" fica para a pessoa pedir.
 */
export async function guardarMidiaDoContato(contaId, conv, mensagemId, anexo, { fetchFn, doCelular = false, pessoal = false, transcrever = !doCelular } = {}) {
  let m;
  try { m = prepararMidia(anexo.buf, anexo.nome || 'arquivo', { recebida: true }); } catch (e) { console.error('WhatsApp (mídia recebida):', e.message); return null; }
  if (!['audio', 'video'].includes(m.tipo)) return null;
  // no máximo 60 áudios/vídeos por conversa, por lado e por dia (estranho mandando sem parar não enche o disco nem a conta da OpenAI)
  if ((await linha(`SELECT count(*)::int AS n FROM wa_mensagens w JOIN wa_midias md ON md.id = w.midia_id WHERE w.conversa_id = $1 AND w.direcao = $2
    AND md.criado_por IS NULL AND md.tipo IN ('audio','video') AND md.criado_em > now() - interval '1 day'`, [conv.id, doCelular ? 'saida' : 'entrada'])).n >= 60) return null;
  const { sha256, caminho } = await gravarArquivo(contaId, m.buf, m.ext);
  let situacao = null; let aviso = null;
  if (m.tipo === 'audio' && transcrever && pessoal) {
    situacao = 'indisponivel'; aviso = AVISO_PESSOAL;
  } else if (m.tipo === 'audio' && transcrever) {
    const s = await situacaoDaTranscricao();
    situacao = s.pronta ? 'pendente' : 'indisponivel'; aviso = s.pronta ? null : s.motivo;
  }
  const md = await linha(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, sha256, caminho, voz, criado_por, transcricao_situacao, transcricao_aviso)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULL,$9,$10) RETURNING id, tipo, transcricao_situacao`,
  [conv.id, m.tipo, m.mime, m.nome, m.buf.length, sha256, caminho, !!anexo.voz, situacao, aviso]);
  await query('UPDATE wa_mensagens SET midia_id = $2 WHERE id = $1', [mensagemId, md.id]);
  if (situacao === 'pendente') agendarTranscricao(contaId, md.id, fetchFn || fetch);
  return md;
}

/** "Transcrever de novo" (botão da equipe): só áudio do contato, e só quando a transcrição está pronta para uso. */
export async function repetirTranscricao(contaId, midiaId, fetchFn = fetch) {
  const md = await linha('SELECT id, tipo, transcricao_situacao FROM wa_midias WHERE id = $1', [midiaId]);
  if (!md) falha(404, 'Arquivo não encontrado.');
  if (md.tipo !== 'audio' || !md.transcricao_situacao) falha(400, 'Só áudios recebidos podem ser transcritos.');
  if (md.transcricao_situacao === 'pronta') falha(409, 'Este áudio já foi transcrito.');
  if (md.transcricao_situacao === 'pendente') falha(409, 'Este áudio já está sendo transcrito.');
  const s = await situacaoDaTranscricao();
  if (!s.pronta) falha(409, s.motivo);
  await query(`UPDATE wa_midias SET transcricao_situacao = 'pendente', transcricao_aviso = NULL, transcricao_tentativas = 0 WHERE id = $1`, [midiaId]);
  agendarTranscricao(contaId, midiaId, fetchFn);
  return { ok: true };
}

// ---------- os áudios de uma conversa, a pedido (no "Criar cartão" do número pessoal) ----------
export const AUDIOS_POR_VEZ = 30;
// recebidos, sem transcrição e sem estar na fila; os mais novos primeiro
const semTranscricao = (conversaId) => linhas(`SELECT md.id FROM wa_mensagens w JOIN wa_midias md ON md.id = w.midia_id
  WHERE w.conversa_id = $1 AND w.direcao = 'entrada' AND md.tipo = 'audio' AND md.transcricao_situacao IN ('indisponivel', 'falhou')
  ORDER BY w.criado_em DESC, w.id DESC`, [conversaId]);

/** O que a tela mostra antes de pedir. Quem confere se a conversa é da pessoa é a rota. */
export async function audiosParaTranscrever(conversaId) {
  const quantos = (await semTranscricao(conversaId)).length;
  const s = await situacaoDaTranscricao();
  return { quantos, por_vez: AUDIOS_POR_VEZ, pronta: s.pronta, motivo: s.motivo };
}

/** Põe na fila os áudios da conversa (até o teto). { pedidos, fora, motivo }. Quem confere de quem é a conversa é a rota. */
export async function transcreverDaConversa(contaId, conversaId, fetchFn = fetch) {
  const todos = await semTranscricao(conversaId);
  if (!todos.length) return { pedidos: 0, fora: 0, motivo: null };
  const s = await situacaoDaTranscricao();
  if (!s.pronta) return { pedidos: 0, fora: todos.length, motivo: s.motivo };
  let pedidos = 0;
  for (const { id } of todos.slice(0, AUDIOS_POR_VEZ)) {
    try { await repetirTranscricao(contaId, id, fetchFn); pedidos++; } catch (e) { if (!e.status) throw e; } // já pedido por outro clique
  }
  return { pedidos, fora: Math.max(0, todos.length - AUDIOS_POR_VEZ), motivo: null };
}

/**
 * Ao subir a API: retoma os áudios que ficaram "pendente" (o serviço reiniciou no meio). Quem já gastou as 3 tentativas vira "falhou".
 * O áudio do número pessoal nunca é retomado sozinho: volta a esperar o pedido da pessoa.
 */
export async function retomarTranscricoes() {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo')).rows;
  for (const { id } of contas) {
    await comConta(id, async () => {
      await query(`UPDATE wa_midias md SET transcricao_situacao = 'indisponivel', transcricao_aviso = $1 FROM wa_conversas c JOIN wa_numeros n ON n.id = c.numero_id
        WHERE c.id = md.conversa_id AND n.funcao = 'pessoal' AND md.transcricao_situacao = 'pendente'`, [AVISO_PESSOAL]);
      await query(`UPDATE wa_midias SET transcricao_situacao = 'falhou', transcricao_aviso = 'O servidor reiniciou e este áudio já tinha esgotado as tentativas.'
        WHERE transcricao_situacao = 'pendente' AND transcricao_tentativas >= $1`, [MAX_TENTATIVAS]);
      const pendentes = await linhas(`SELECT id FROM wa_midias WHERE transcricao_situacao = 'pendente' ORDER BY id LIMIT 200`);
      for (const p of pendentes) agendarTranscricao(id, p.id);
    }).catch((e) => console.error(`Transcrição (conta ${id}):`, e.message));
  }
}
