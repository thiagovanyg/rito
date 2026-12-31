// WhatsApp, etapa 6: foto de perfil dos contatos, só dos números por QR Code. Uma rotina própria, fora do pedido de qualquer
// pessoa, busca devagar (uma a cada 20 s por conexão, até 200 por dia): primeiro as conversas mais recentes sem foto, depois
// as vencidas (7 dias) com movimento no último mês. O servidor baixa uma vez e guarda no banco. Falha aqui nunca muda a
// situação do número nem aparece como erro para ninguém. WA_FOTOS=0 no .env desliga tudo (ausente: ligado).
import { comConta, linha, linhas, query } from './db.js';
import { detectar } from './wa-midia.js';
import { idPrincipal } from './wa-principal.js';
import { conexoesDeQrConectadas, definirAoMudarFoto, enderecoDaFoto, numeroDoJid } from './whatsapp.js';

export const fotosLigadas = () => process.env.WA_FOTOS !== '0';
export const INTERVALO_MS = 20000;
export const MAX_POR_DIA = 200;
export const TAMANHO_MAX = 200 * 1024;
const DIA = 24 * 60 * 60 * 1000;
const HORA = 60 * 60 * 1000;
const SEM_FOTO = [401, 403, 404]; // não tem, ou o contato escondeu

/** Baixa a foto. Só https do WhatsApp, sem redirecionamento, 5 s, até 200 KB, e só se os primeiros bytes forem de imagem. */
export async function baixarFoto(url, fetchFn = fetch) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !u.hostname.endsWith('.whatsapp.net') || u.port || u.username || u.password) throw new Error('endereço fora do WhatsApp');
  const res = await fetchFn(u, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (res.status !== 200 || res.redirected) throw new Error(`resposta ${res.status}`);
  if (Number(res.headers.get('content-length') || 0) > TAMANHO_MAX) throw new Error('foto grande demais');
  const partes = [];
  let total = 0;
  for await (const parte of res.body) {
    total += parte.length;
    if (total > TAMANHO_MAX) throw new Error('foto grande demais');
    partes.push(parte);
  }
  const foto = Buffer.concat(partes);
  const tipo = detectar(foto);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(tipo?.mime)) throw new Error('não é uma foto');
  return { foto, mime: tipo.mime };
}

// o ritmo de cada conexão, na memória; o total do dia começa do que está no banco
const ritmo = new Map();
/** para os testes: esquece o ritmo, como num reinício */
export const esquecerRitmo = () => ritmo.clear();

const numeroDaConexao = async (numeroId) => numeroId ?? await idPrincipal(); // a Organização: conexão sem número

async function proxima(numero, agora) {
  return linha(`SELECT c.id, c.jid FROM wa_conversas c LEFT JOIN wa_fotos f ON f.conversa_id = c.id
    WHERE c.numero_id = $1 AND c.excluida_em IS NULL AND coalesce(c.canal, 'whatsapp') <> 'instagram' AND c.jid NOT LIKE 'anon-%'
      AND (f.conversa_id IS NULL OR (f.proxima_em <= $2 AND GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) > $3))
    ORDER BY (f.conversa_id IS NULL) DESC, GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) DESC NULLS LAST LIMIT 1`,
  [numero, new Date(agora).toISOString(), new Date(agora - 30 * DIA).toISOString()]);
}

// grava só se a conversa continua ali: ela pode ter sido excluída ou anonimizada enquanto a foto vinha. FOR SHARE: se a
// anonimização está no meio (LGPD), espera ela terminar e confere de novo, para não guardar a foto depois do apagamento
export const gravarFoto = (conversaId, { foto, mime }, agora, depois, manter) => query(`INSERT INTO wa_fotos (conversa_id, foto, mime, buscada_em, proxima_em)
    SELECT c.id, $2, $3, $4, $5 FROM wa_conversas c WHERE c.id = $1 AND c.excluida_em IS NULL AND c.jid NOT LIKE 'anon-%' FOR SHARE OF c
  ON CONFLICT (conta_id, conversa_id) DO UPDATE SET buscada_em = EXCLUDED.buscada_em, proxima_em = EXCLUDED.proxima_em
    ${manter ? '' : `, foto = EXCLUDED.foto, mime = EXCLUDED.mime, versao = wa_fotos.versao + CASE WHEN wa_fotos.foto IS DISTINCT FROM EXCLUDED.foto THEN 1 ELSE 0 END`}`,
[conversaId, foto, mime, new Date(agora).toISOString(), new Date(depois).toISOString()]);

async function umaFoto({ contaId, numeroId }, agora, fetchFn) {
  const chave = `${contaId}:${numeroId ?? ''}`;
  const r = ritmo.get(chave) ?? { ultima: -Infinity, tentativas: null, falhas: 0, paradaAte: 0 };
  ritmo.set(chave, r);
  if (agora < r.paradaAte || agora - r.ultima < INTERVALO_MS) return;
  const conversa = await comConta(contaId, async () => {
    const numero = await numeroDaConexao(numeroId);
    if (!numero) return null;
    r.tentativas ??= (await linhas('SELECT f.buscada_em FROM wa_fotos f JOIN wa_conversas c ON c.id = f.conversa_id WHERE c.numero_id = $1 AND f.buscada_em > $2',
      [numero, new Date(agora - DIA).toISOString()])).map((x) => Date.parse(x.buscada_em));
    r.tentativas = r.tentativas.filter((t) => t > agora - DIA);
    return r.tentativas.length >= MAX_POR_DIA ? null : proxima(numero, agora);
  });
  if (!conversa) return;
  r.ultima = agora;
  r.tentativas.push(agora);
  // a busca e o download ficam fora do banco: não seguram uma conexão dele
  let nova = { foto: null, mime: null };
  let falhou = false;
  try {
    const achado = await enderecoDaFoto(contaId, numeroId, conversa.jid);
    if (!achado) return; // a conexão caiu no meio: tenta na próxima volta
    if (achado.url) nova = await baixarFoto(achado.url, fetchFn);
  } catch (e) {
    falhou = !SEM_FOTO.includes(Number(e?.data ?? e?.output?.statusCode));
  }
  await comConta(contaId, () => gravarFoto(conversa.id, nova, agora, agora + (falhou ? DIA : 7 * DIA), falhou));
  r.falhas = falhou ? r.falhas + 1 : 0;
  if (r.falhas >= 3) Object.assign(r, { falhas: 0, paradaAte: agora + HORA });
}

/** Uma volta da rotina: no máximo uma foto por conexão. */
export async function passoDasFotos({ agora = Date.now(), fetchFn } = {}) {
  if (!fotosLigadas()) return;
  for (const conexao of conexoesDeQrConectadas()) {
    await umaFoto(conexao, agora, fetchFn).catch((e) => console.error('WhatsApp (fotos):', e.message));
  }
}

/** O WhatsApp avisou que a foto mudou ou saiu: só marca como vencida (a rotina busca quando chegar a vez). */
export async function marcarVencida(contaId, numeroId, jid) {
  if (!fotosLigadas()) return;
  await comConta(contaId, async () => query(`UPDATE wa_fotos f SET proxima_em = now() FROM wa_conversas c
    WHERE c.id = f.conversa_id AND c.numero_id = $1 AND (c.jid = $2 OR c.numero = $3)`, [await numeroDaConexao(numeroId), jid, numeroDoJid(jid) || null]));
}

let relogio = null;
let rodando = false;
export function iniciarFotos() {
  definirAoMudarFoto((contaId, numeroId, jid) => { marcarVencida(contaId, numeroId, jid).catch((e) => console.error('WhatsApp (fotos):', e.message)); });
  if (relogio || !fotosLigadas() || process.env.MONITOR === '0') return; // MONITOR=0: sem rotinas (testes)
  relogio = setInterval(() => {
    if (rodando) return;
    rodando = true;
    passoDasFotos().catch((e) => console.error('WhatsApp (fotos):', e.message)).finally(() => { rodando = false; });
  }, 5000);
  relogio.unref();
}
export function pararFotos() {
  clearInterval(relogio);
  relogio = null;
}
