// Conexão do WhatsApp do escritório: login por QR code, sessão salva em disco, envio e recebimento.
//
// UMA CONEXÃO POR NÚMERO (etapa 5). A chave de tudo aqui (estado em memória, pasta, fila, temporizador) é escritório + número:
//   • Organização (número principal): numeroId null, pasta conta-<id>, situação em wa_conexoes. É o de sempre.
//   • Número pessoal por QR: numeroId de wa_numeros, pasta conta-<id>-n<numero>, situação na linha dele.
// O que chega vai adiante SEMPRE com o numeroId da conexão: sem ele, a mensagem entraria na Organização e a equipe leria uma
// conversa pessoal. O pessoal só funciona com WA_QR_PESSOAL=1 no .env; a Organização nunca depende disso.
//
// Feito com o Baileys (MIT): conexão multi-dispositivo por WebSocket, como um WhatsApp Web, sem navegador.
// Fluxo:
//   status → (se já tem sessão salva, reconecta sozinho) · qr/iniciar → devolve o QR · qr/consultar (o front repete a
//   cada 2 s até o celular escanear) · sair → encerra no WhatsApp e apaga a sessão do disco.
//
// Provedores (WHATSAPP_PROVEDOR no .env):
//   simulador (padrão) → nada sai do computador; o painel de teste faz o papel do celular do cliente.
//   qr                 → WhatsApp de verdade pelo Baileys (npm install baileys qrcode). NÃO é a API oficial da Meta:
//                        os termos do WhatsApp não permitem cliente não oficial e o número pode ser bloqueado. Use um
//                        número de teste e decida com a equipe antes de produção (a oficial é a Cloud API, paga por
//                        mensagem fora da janela de 24 h).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { comConta, comLixeira, query, banco, foraDoContexto, linha, linhas, transacao } from './db.js';
import { SQL_PRINCIPAL, ehPrincipal, garantirPrincipal } from './wa-principal.js';
import { registrarAuditoria } from './auditoria.js';
import { GATEWAYS, contextoProvedor, camposDecifrados, situacao as situacaoGateway, pegarQr, enviar as enviarGateway, enviarMidia as enviarMidiaGateway, enviarModelo as enviarModeloGateway } from './wa-provedores.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pastaSessoes = () => path.resolve(PASTA_API, process.env.WA_PASTA || '.whatsapp-sessoes');
// Só o número da conexão decide a pasta: sair do pessoal nunca pode alcançar a da Organização.
function pastaDe({ contaId, numeroId }) {
  if (!Number.isInteger(contaId) || contaId <= 0 || (numeroId !== null && (!Number.isInteger(numeroId) || numeroId <= 0))) throw new Error('Conexão do WhatsApp sem número definido.');
  return path.join(pastaSessoes(), numeroId === null ? `conta-${contaId}` : `conta-${contaId}-n${numeroId}`);
}
// as credenciais podem estar sendo gravadas neste instante: tenta de novo em vez de deixar metade da pasta
const apagarPasta = (c) => fs.rmSync(pastaDe(c), { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
/** Números pessoais por QR Code ligados neste servidor? (.env) */
export const qrPessoalLigado = () => process.env.WA_QR_PESSOAL === '1';
//   painel    → o número é conectado no painel do escritório (WAHA); o Rito só decide o que responder e enviar.
//               O painel repassa cada mensagem recebida e busca a fila de saída (src/integracao.js).
export const provedor = () => (['qr', 'painel'].includes(process.env.WHATSAPP_PROVEDOR) ? process.env.WHATSAPP_PROVEDOR : 'simulador');
// Provedor de cada escritório (tela de Conexões, src/rotas-conexoes.js). Sem escolha, vale o do servidor (acima).
// Devolve { modo, cfg }: modo = 'simulador' | 'qr' (Baileys) | 'painel' | um dos GATEWAYS (meta, evolution, waha, zapi,
// uazapi); cfg = credenciais decifradas do provedor (só para usar aqui, nunca para devolver na API).
// Guardado 30 s por escritório (cada mensagem, status e polling consultava o banco e decifrava as credenciais de novo).
// Trocar de provedor limpa na hora (trocouProvedor); credencial editada sem trocar de provedor vale em até 30 s.
const PROVEDOR_CACHE_MS = 30000;
const provedores = new Map();
export function esquecerProvedor(contaId) { provedores.delete(contaId); }
export async function provedorDaConta(contaId) {
  const em = provedores.get(contaId);
  if (em && em.ate > Date.now()) return em.valor ?? { modo: provedor(), cfg: {} };
  // erro do banco não vira "provedor padrão" (a mensagem sairia pelo simulador e ficaria como enviada): tenta de novo
  // uma vez e, falhando, o erro sobe e o envio falha à vista
  const ler = () => comConta(contaId, () => linha('SELECT provedor_ativo, config_provedores FROM wa_conexoes'));
  const r = await ler().catch(() => ler());
  const escolhido = r?.provedor_ativo;
  const valor = !escolhido ? { modo: provedor(), cfg: {} }
    : escolhido === 'baileys' ? { modo: 'qr', cfg: {} }
      : !GATEWAYS.includes(escolhido) ? { modo: 'simulador', cfg: {} }
        : { modo: escolhido, cfg: camposDecifrados(r.config_provedores?.[escolhido], contextoProvedor(contaId, escolhido)) };
  // sem escolha própria, guarda só "segue o padrão": o padrão do servidor é lido na hora
  if (r) provedores.set(contaId, { valor: escolhido ? valor : null, ate: Date.now() + PROVEDOR_CACHE_MS });
  return valor;
}
// o responsável trocou de provedor: a conexão em memória do anterior (QR aberto, situação do gateway) deixa de valer.
// O Baileys é só fechado (a sessão salva fica: voltando ao QR, reconecta sem escanear de novo).
export async function trocouProvedor(contaId, novo) {
  esquecerProvedor(contaId);
  const c = estado(contaId);
  if (novo !== 'baileys') { const sock = soltar(c); try { sock?.end?.(undefined); } catch { /* já caiu */ } }
  if (novo === 'baileys' && c.sock) return;
  Object.assign(c, { situacao: 'desconectado', qr: null, qrPng: null, qrTexto: null, qrExpira: 0, gateway: null, gatewayAte: 0, erro: null });
  await gravar(c);
}
// simulador da tela de Atendimento: "escaneia" na hora (só no modo simulador; nada sai do computador)
export async function conectarSimulador(contaId) {
  if ((await provedorDaConta(contaId)).modo !== 'simulador') throw Object.assign(new Error('Simulador desligado neste escritório.'), { status: 409 });
  const c = estado(contaId);
  if (c.situacao === 'conectado') return retrato(c, 'simulador');
  Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null, erro: null });
  await gravar(c);
  return retrato(c, 'simulador');
}
const GATEWAY_STATUS_MS = 30000; // situação do gateway consultada no máximo a cada 30 s por escritório
const PAINEL_SEM_SINAL_MS = 15 * 60000; // painel que não informa a conexão há 15 min: tratado como desconectado

// situação informada pelo painel (dentro de comConta)
async function situacaoDoPainel(contaId) {
  const c = estado(contaId);
  const r = await linha('SELECT situacao, numero, nome, atualizado_em FROM wa_conexoes').catch(() => null);
  if (!r) return Object.assign(c, { situacao: 'desconectado', erro: 'O painel ainda não conectou o WhatsApp.' });
  const antigo = Date.now() - new Date(r.atualizado_em).getTime() > PAINEL_SEM_SINAL_MS;
  return Object.assign(c, { situacao: antigo ? 'desconectado' : r.situacao, numero: r.numero, nome: r.nome,
    erro: antigo && r.situacao === 'conectado' ? 'O painel não informa a conexão há mais de 15 minutos.' : null });
}
const soNoPainel = () => { throw Object.assign(new Error('O número do WhatsApp é conectado no painel do escritório (Conexões).'), { status: 409 }); };

const QR_VALIDADE_MS = 60000;
const simuladorEscaneiaEm = () => Number(process.env.WA_SIMULADOR_MS ?? 3000); // o "celular" do simulador lê o QR em 3 s

// estado em memória, por escritório + número (null = a Organização)
const conexoes = new Map();
const estado = (contaId, numeroId = null) => {
  const chave = numeroId === null ? `${contaId}` : `${contaId}:${numeroId}`;
  if (!conexoes.has(chave)) conexoes.set(chave, { contaId, numeroId, situacao: 'desconectado', sock: null, qr: null, qrPng: null, qrExpira: 0, numero: null, nome: null, erro: null, desejada: false, iniciadoEm: 0,
    enviados: new Set(), edicoes: new Set(), recuperando: Promise.resolve(), porContato: new Map(), baixando: Promise.resolve(), gravando: new Set(),
    vez: 0, fila: Promise.resolve(), religar: null, tentativas: 0, qrLido: false, conferindo: false, pedidoPor: null, anotando: new Set() });
  return conexoes.get(chave);
};
const ehOrganizacao = (c) => c.numeroId === null;
const rotulo = (c) => (ehOrganizacao(c) ? `conta ${c.contaId}` : `conta ${c.contaId}, número ${c.numeroId}`);

// Abrir e encerrar a MESMA conexão é um de cada vez: dois cliques não abrem a sessão duas vezes, e sair espera a abertura parar.
const naVez = (c, fn) => { const p = c.fila.then(fn); c.fila = p.catch(() => {}); return p; };
// Larga a conexão atual: os eventos dela deixam de valer, e a abertura que estava no meio ou agendada desiste. Devolve o socket.
function soltar(c) {
  const { sock } = c;
  c.vez++;
  clearTimeout(c.religar);
  sock?.ev?.flush?.(); // o que o WhatsApp já entregou e a biblioteca ainda segurava
  Object.assign(c, { sock: null, desejada: false, religar: null, pedidoPor: null });
  return sock;
}

// quem grava o que passa pelo número (src/atendimento.js): o que o contato escreveu e o que a equipe escreveu no celular.
// Recebem (contaId, mensagem, { numeroId, aoGravar }): numeroId é o da conexão por onde passou (null = a Organização); aoGravar é
// chamado assim que a mensagem está no banco (antes de baixar o arquivo).
let aoReceber = async () => {};
let aoEscreverNoCelular = async () => {};
let aoEditar = async () => {}; // (contaId, { jid, numero, waId, doCelular, texto, quando }, { numeroId }): alguém editou uma mensagem no WhatsApp
// foto de perfil de um contato mudou (src/wa-fotos.js): (contaId, numeroId, jid)
let aoMudarFoto = () => {};
export const definirAoMudarFoto = (fn) => { aoMudarFoto = fn; };
export function definirAoReceber(receber, doCelular, editada) {
  aoReceber = receber;
  if (doCelular) aoEscreverNoCelular = doCelular;
  if (editada) aoEditar = editada;
}

function gravar(c) {
  const p = comConta(c.contaId, () => (ehOrganizacao(c) ? gravarOrganizacao(c) : gravarNumero(c)))
    .catch((e) => console.error('WhatsApp (gravar):', e.message)).finally(() => c.anotando.delete(p));
  c.anotando.add(p);
  return p;
}
async function gravarOrganizacao(c) {
  await query(`INSERT INTO wa_conexoes (provedor, situacao, numero, nome, ultimo_erro, conectado_em)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $2 = 'conectado' THEN now() END)
    ON CONFLICT (conta_id) DO UPDATE SET provedor = EXCLUDED.provedor, situacao = EXCLUDED.situacao,
      numero = COALESCE(EXCLUDED.numero, wa_conexoes.numero), nome = COALESCE(EXCLUDED.nome, wa_conexoes.nome),
      ultimo_erro = EXCLUDED.ultimo_erro,
      conectado_em = CASE WHEN EXCLUDED.situacao = 'conectado' AND wa_conexoes.situacao <> 'conectado' THEN now() ELSE wa_conexoes.conectado_em END,
      atualizado_em = now()`, [provedor(), c.situacao, c.numero, c.nome, c.erro]);
  // conectou: a Organização aparece na lista de números
  if (c.situacao === 'conectado') await garantirPrincipal();
}
// O pessoal não mexe em wa_conexoes nem cria a Organização. Número desativado não volta a aparecer como conectado.
const gravarNumero = (c) => query(`UPDATE wa_numeros SET situacao = $2, conectado = $2 = 'conectado', ultimo_erro = $3,
    conectado_em = CASE WHEN $2 = 'conectado' AND NOT conectado THEN now() ELSE conectado_em END
  WHERE id = $1 AND provedor = 'baileys' AND (ativo OR $2 <> 'conectado')`, [c.numeroId, c.situacao, c.erro]);

// ---------- JIDs ----------
export const soDigitos = (s) => String(s || '').replace(/\D/g, '');
// número do Brasil → JID. Aceita "(11) 98765-4321", "11987654321", "5511987654321".
export function jidDoTelefone(tel) {
  let d = soDigitos(tel);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (d.length < 12 || d.length > 13) return null;
  return `${d}@s.whatsapp.net`;
}
export function numeroDoJid(jid) {
  if (!jid || !String(jid).endsWith('@s.whatsapp.net')) return null;
  return String(jid).split('@')[0].split(':')[0];
}
// só conversa com uma pessoa: grupo, status, canal, lista de transmissão e robô da Meta ficam de fora
const ehConversaIndividual = (jid) => /@(s\.whatsapp\.net|lid)$/.test(String(jid || ''));

// O conteúdo de verdade, tirando os "envelopes" do WhatsApp (mensagem temporária, documento com legenda, foto de álbum).
// editedMessage: escrita E corrigida com o Rito fora do ar; o Baileys junta as duas e entrega só o texto corrigido.
// unica: visualização única; o texto entra, mas o arquivo NÃO é guardado (o contato mandou para sumir).
function abrirMensagem(message) {
  let msg = message || null;
  let unica = false;
  for (let i = 0; msg && i < 5; i++) {
    const visualizacaoUnica = msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension;
    const envelope = visualizacaoUnica || msg.ephemeralMessage || msg.documentWithCaptionMessage || msg.associatedChildMessage || msg.editedMessage;
    if (!envelope?.message) break;
    if (visualizacaoUnica) unica = true;
    msg = envelope.message;
  }
  return { msg, unica };
}
const midiaDe = (msg) => msg.documentMessage || msg.imageMessage || msg.audioMessage || msg.videoMessage || msg.ptvMessage || null;

const TAMANHO_MAX_ANEXO = 16 * 1024 * 1024;
const PRAZO_ANEXO_MS = 90000; // download preso não pode segurar os arquivos das outras mensagens
const comPrazo = (promessa, ms) => {
  let relogio;
  return Promise.race([promessa, new Promise((_, falhou) => { relogio = setTimeout(() => falhou(new Error('demorou demais')), ms); })])
    .finally(() => clearTimeout(relogio));
};
// Foto, documento, áudio (inclusive mensagem de voz) ou vídeo que passou pelo QR (Baileys): baixa para o Rito guardar.
// Se não der (arquivo grande, erro), a mensagem fica sem o anexo.
async function baixarAnexo(m, sock) {
  const { msg, unica } = abrirMensagem(m.message);
  const alvo = msg && midiaDe(msg);
  if (!alvo || unica || alvo.viewOnce || Number(alvo.fileLength || 0) > TAMANHO_MAX_ANEXO) return null;
  const { documentMessage: doc, imageMessage: img, audioMessage: aud } = msg;
  const vid = msg.videoMessage || msg.ptvMessage;
  try {
    const b = await import('baileys');
    // arquivo que já saiu do servidor do WhatsApp (mensagem recuperada): o Baileys pede ao próprio celular do escritório
    // que o disponibilize de novo. Não é mensagem e não chega ao contato.
    const buf = await comPrazo(b.downloadMediaMessage(m, 'buffer', {}, { logger: MUDO, reuploadRequest: (x) => sock.updateMediaMessage(x) }), PRAZO_ANEXO_MS);
    if (!buf?.length || buf.length > TAMANHO_MAX_ANEXO) return null;
    return { buf, nome: doc?.fileName || (doc ? 'arquivo' : img ? 'foto.jpg' : aud ? 'audio.ogg' : 'video.mp4'), legenda: doc?.caption || img?.caption || vid?.caption || null,
      tipo: doc ? null : aud ? 'audio' : vid ? 'video' : null, voz: !!aud?.ptt };
  } catch (e) { console.error('WhatsApp (baixar anexo):', e.message); return null; }
}

// ---------- Baileys (opcional) ----------
let baileys = null;
async function carregarBaileys() {
  if (baileys) return baileys;
  try {
    const b = await import('baileys');
    const qr = await import('qrcode');
    baileys = {
      criar: b.makeWASocket || b.default?.default || b.default,
      authArquivos: b.useMultiFileAuthState,
      motivos: b.DisconnectReason,
      navegador: b.Browsers,
      novoId: b.generateMessageIDV2,
      chaveDaMensagem: b.getMessageSecret,
      envelopeCifrado: b.getMessageAddonEnvelope,
      abrirCifrada: b.decryptMessageAddon,
      qrPng: (texto) => (qr.toDataURL || qr.default.toDataURL)(texto, { margin: 1, width: 280 }),
    };
    return baileys;
  } catch (e) {
    throw Object.assign(new Error('O WhatsApp por QR precisa das bibliotecas opcionais: rode "npm install baileys qrcode" na pasta api.'), { status: 503, causa: e.message });
  }
}
// o Baileys pede um logger no formato do pino; este não imprime nada
const MUDO = { level: 'silent', child() { return MUDO; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

const contatoEmTexto = (c) => [c.displayName, c.vcard?.match(/waid=(\d+)/)?.[1]].filter(Boolean).join(', ');
function textoDaMensagem(msg) {
  if (!msg) return null;
  const t = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || msg.documentMessage?.caption;
  if (t) return t;
  if (midiaDe(msg) || msg.stickerMessage) return '(mensagem sem texto: áudio, foto, vídeo ou arquivo)';
  const contatos = msg.contactMessage ? [msg.contactMessage] : msg.contactsArrayMessage?.contacts;
  if (contatos?.length) return `(contato enviado: ${contatos.map(contatoEmTexto).join('; ')})`;
  const local = msg.locationMessage || msg.liveLocationMessage;
  if (local) return `(localização enviada: https://maps.google.com/?q=${local.degreesLatitude},${local.degreesLongitude})`;
  return null; // reações, confirmações de leitura, mensagens de protocolo
}

// ---------- o que chega pelo QR ----------
// O Baileys avisa cada mensagem como 'notify' (ao vivo) ou 'append' (ficou na fila do WhatsApp enquanto o Rito estava fora
// do ar, ou é o eco do que o próprio Rito enviou). Quando ele junta várias num aviso só, o tipo é o da PRIMEIRA: por isso
// a hora da mensagem também conta.
const RECUPERAR_ATE_MS = 30 * 86400000; // o WhatsApp guarda por até 30 dias o que não conseguiu entregar: nada além disso é fila
const ATRASADA_MS = 60000;              // ao vivo chega em segundos; acima disso, é mensagem recuperada
const LEMBRAR_ENVIADOS = 5000;
const lembrarEnviado = (c, id) => {
  c.enviados.add(id);
  if (c.enviados.size > LEMBRAR_ENVIADOS) c.enviados.delete(c.enviados.values().next().value);
};

// é o próprio número do escritório? (telefone ou @lid; o sufixo ":7" é o aparelho)
const usuarioDoJid = (jid) => String(jid || '').replace(/:\d+@/, '@');
const ehONossoNumero = (sock, jid) => !!jid && [sock.user?.id, sock.user?.lid].some((x) => x && usuarioDoJid(x) === usuarioDoJid(jid));

// Telefone do contato. Conta nova do WhatsApp vem com endereço "@lid" (sem telefone); o telefone vem no campo alternativo.
// CUIDADO: em mensagem escrita no celular, o campo alternativo pode trazer o NOSSO número (é o de quem enviou).
async function telefoneDoContato(sock, key) {
  const direto = [key.remoteJid, key.remoteJidAlt, key.senderPn].filter((j) => !ehONossoNumero(sock, j)).map(numeroDoJid).find(Boolean);
  if (direto) return direto;
  const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(key.remoteJid).catch(() => null);
  return pn && !ehONossoNumero(sock, pn) ? numeroDoJid(pn) : null;
}

// O WhatsApp já deu a mensagem como entregue: se o banco estiver fora por um instante, tenta de novo em vez de perder
const ESPERAS_GRAVAR_MS = [2000, 10000];
async function insistir(fn, jaGravou) {
  for (let n = 0; ; n++) {
    try { return await fn(); } catch (e) {
      if (jaGravou() || n >= ESPERAS_GRAVAR_MS.length) throw e;
      await new Promise((r) => setTimeout(r, ESPERAS_GRAVAR_MS[n]));
    }
  }
}

function tratarMensagem(c, sock, m, { daFila, chegouEm }) {
  const { remoteJid: jid, fromMe, id } = m.key || {};
  if (!ehConversaIndividual(jid)) return;
  // o que o próprio Rito enviou já está gravado; conversa do número consigo mesmo é anotação, não atendimento
  if (fromMe && (c.enviados.has(id) || ehONossoNumero(sock, jid))) return;
  const cifrada = baileys?.envelopeCifrado?.(m.message);
  if (cifrada?.kind === 'messageEdit') { tratarEdicaoCifrada(c, sock, m, cifrada.targetKey?.id); return; }
  const texto = textoDaMensagem(abrirMensagem(m.message).msg);
  if (!texto) return;
  const chave = baileys?.chaveDaMensagem?.(m.message) || null; // abre as edições que vierem depois
  const escritaEm = Number(m.messageTimestamp || 0) * 1000;
  const idade = escritaEm ? chegouEm - escritaEm : 0;
  if (idade > RECUPERAR_ATE_MS) { console.warn(`WhatsApp (${rotulo(c)}): mensagem com mais de 30 dias ignorada na recuperação.`); return; }
  const recuperada = daFila || idade > ATRASADA_MS;

  const processar = () => {
    let gravou = false;
    let avisar;
    const gravada = new Promise((r) => { avisar = r; });
    c.gravando.add(gravada);
    gravada.then(() => c.gravando.delete(gravada));
    const aoGravar = () => { gravou = true; avisar(); };
    // recuperadas: um arquivo por vez (a fila pode ter centenas)
    const anexo = !midiaDe(abrirMensagem(m.message).msg) ? null
      : recuperada ? () => (c.baixando = c.baixando.then(() => baixarAnexo(m, sock))) : () => baixarAnexo(m, sock);
    insistir(async () => (fromMe ? aoEscreverNoCelular : aoReceber)(c.contaId, {
      jid, numero: await telefoneDoContato(sock, m.key), nome: fromMe ? null : m.pushName || null, texto: texto.replaceAll('\u0000', '').slice(0, 4000), waId: id,
      quando: recuperada && escritaEm ? new Date(Math.min(escritaEm, chegouEm)) : new Date(chegouEm), recuperada, unirPeloTelefone: true, anexo, chave,
    }, { numeroId: c.numeroId, aoGravar }), () => gravou).catch((e) => console.error('WhatsApp (receber):', e.message)).finally(avisar);
    return gravada;
  };

  // recuperada: uma de cada vez e na ordem (cem mensagens acumuladas não disputam as conexões do banco).
  // ao vivo: entra na hora, a não ser que ainda haja mensagem antiga deste contato entrando (senão pareceria o primeiro contato)
  const antes = recuperada ? c.recuperando : c.porContato.get(jid);
  if (!antes) { processar(); return; }
  const vez = antes.then(processar);
  c.gravando.add(vez);
  if (recuperada) { c.recuperando = vez; c.porContato.set(jid, vez); }
  vez.then(() => { c.gravando.delete(vez); if (c.porContato.get(jid) === vez) c.porContato.delete(jid); });
}

// edição feita pelo Rito, à espera do eco (cada uma volta uma vez)
const marcaDaEdicao = (id, texto) => `${id} ${texto.trim().slice(0, 4000)}`;

// Mensagem editada no WhatsApp: pelo contato, ou pela equipe no celular. A que o próprio Rito editou volta como eco e é
// reconhecida pelo texto. Espera o que ainda está sendo gravado: a edição pode chegar logo atrás da mensagem.
function tratarEdicao(c, sock, { key, update }) {
  if (!update?.message?.editedMessage || !ehConversaIndividual(key?.remoteJid)) return;
  const { remoteJid: jid, fromMe, id } = key;
  if (fromMe && ehONossoNumero(sock, jid)) return;
  const texto = textoDaMensagem(abrirMensagem(update.message).msg)?.replaceAll('\u0000', '').slice(0, 4000);
  if (!texto || (fromMe && c.edicoes.delete(marcaDaEdicao(id, texto)))) return;
  depoisDeGravar(c, () => entregarEdicao(c, sock, key, id, texto, update.messageTimestamp));
}

// O celular manda a edição cifrada com a chave que veio na mensagem original. O Baileys só a abre se receber essa mensagem de
// volta (getMessage) e, sem ela, descarta a edição calado. Abrimos aqui: o getMessage também serve para REENVIAR mensagens,
// e devolver nele só a chave mandaria mensagem vazia.
function tratarEdicaoCifrada(c, sock, m, id) {
  if (!id) return;
  depoisDeGravar(c, async () => {
    const original = await comConta(c.contaId, () => linha(`SELECT k.chave, floor(extract(epoch FROM w.criado_em))::float8 AS em
      FROM wa_mensagens w JOIN wa_mensagens_chaves k ON k.mensagem_id = w.id JOIN wa_conversas v ON v.id = w.conversa_id
      WHERE w.wa_id = $1 AND v.numero_id = COALESCE($2::int, ${SQL_PRINCIPAL})`, [id, c.numeroId])); // entre dois números do escritório, o mesmo id está nos dois lados
    const r = await baileys.abrirCifrada({ key: m.key, message: m.message, messageTimestamp: m.messageTimestamp }, {
      me: { id: sock.user?.id, lid: sock.user?.lid }, lidMapping: sock.signalRepository?.lidMapping, logger: MUDO,
      getParent: async () => original && { messageSecret: original.chave, timestampS: original.em },
    });
    const texto = r.ok && textoDaMensagem(abrirMensagem(r.message.protocolMessage?.editedMessage).msg)?.replaceAll('\u0000', '').slice(0, 4000);
    if (!texto) { console.warn(`WhatsApp (${rotulo(c)}): edição de mensagem não aplicada (${r.reason || 'sem texto'}).`); return; }
    await entregarEdicao(c, sock, m.key, id, texto, m.messageTimestamp);
  });
}

async function entregarEdicao(c, sock, key, waId, texto, segundos) {
  const agora = Date.now();
  await aoEditar(c.contaId, { jid: key.remoteJid, numero: await telefoneDoContato(sock, key), waId, doCelular: !!key.fromMe, texto,
    quando: new Date(Math.min(Number(segundos || 0) * 1000 || agora, agora)) }, { numeroId: c.numeroId });
}

function depoisDeGravar(c, fazer) {
  const feita = Promise.all([...c.gravando]).then(() => insistir(fazer, () => false))
    .catch((e) => console.error('WhatsApp (mensagem editada):', e.message)).finally(() => c.gravando.delete(feita));
  c.gravando.add(feita);
}

// ---------- de quem é o celular que leu o QR ----------
// DDD + 8 últimos dígitos no Brasil: o WhatsApp informa contas antigas sem o 9º dígito
const chaveDoTelefone = (t) => { const d = soDigitos(t); return /^55\d{10,11}$/.test(d) ? `55${d.slice(2, 4)}${d.slice(-8)}` : d; };
const mesmoTelefone = (a, b) => !!a && !!b && chaveDoTelefone(a) === chaveDoTelefone(b);

/** O número por QR pode ficar conectado? Ativo, por QR, o escritório ativo e, no pessoal, a pessoa também. Dentro do escritório. */
const numeroElegivel = (numeroId) => linha(`SELECT n.id, n.telefone_conectado FROM wa_numeros n
  WHERE n.id = $1 AND n.ativo AND NOT n.principal AND n.provedor = 'baileys' AND EXISTS (SELECT 1 FROM contas ct WHERE ct.id = n.conta_id AND ct.ativo)
    AND (n.funcao <> 'pessoal' OR EXISTS (SELECT 1 FROM usuarios us WHERE us.id = n.usuario_id AND us.conta_id = n.conta_id AND us.ativo))`, [numeroId]);

// O mesmo número de WhatsApp em dois cadastros faria a equipe e o pessoal receberem as mesmas conversas. Vale o número, não o
// aparelho: dois WhatsApp no mesmo celular entram normalmente. Conta como "em uso" o da Organização e o de qualquer cadastro
// ativo, mesmo desconectado agora; para soltar o número, desative o cadastro antigo (ou, sem conversas, desconecte-o).
/** O telefone já é de outro número do escritório? menos: o cadastro que está sendo conferido. Dentro do escritório. */
export async function telefoneEmUso(contaId, menos, fone, { organizacao = true } = {}) {
  if (organizacao) {
    const salvo = await linha('SELECT numero FROM wa_conexoes');
    if (mesmoTelefone(estado(contaId).numero, fone) || mesmoTelefone(salvo?.numero, fone)) return 'organizacao';
  }
  const outros = await linhas(`SELECT provedor, telefone, telefone_conectado FROM wa_numeros
    WHERE ativo AND NOT principal AND provedor <> 'simulador' AND id IS DISTINCT FROM $1::int`, [menos]);
  return outros.some((n) => mesmoTelefone(n.provedor === 'baileys' ? n.telefone_conectado : n.telefone, fone)) && 'outro';
}
/** o que dizer a quem foi recusado (dono: o que telefoneEmUso devolveu). A Organização não se desativa: troca-se o número dela */
export const recusaDeTelefone = (dono) => `Este número de WhatsApp já está ligado a outro número do Rito${dono === 'organizacao'
  ? ': é o da Organização. Para usá-lo aqui, conecte antes a Organização com outro número, em Integrações › WhatsApp.'
  : '. Se ele ficou num cadastro que você não usa mais, desative aquele primeiro.'}`;

// Uma conferência por vez em cada escritório: dois números lidos ao mesmo tempo com o mesmo celular não passam os dois.
const conferencias = new Map();
function conferirCelular(c, fone, atual) {
  const p = (conferencias.get(c.contaId) || Promise.resolve()).then(async () => {
    for (let n = 0; ; n++) {
      try { return await comConta(c.contaId, () => lerCelular(c, fone, atual)); } catch (e) {
        // banco fora do ar: insiste, porque o que já chegou está esperando esta resposta
        if (desligando) return { adiada: true };
        console.error(`WhatsApp (${rotulo(c)}, conferir o celular):`, e.message);
        await new Promise((r) => { setTimeout(r, Math.min(30000, 2000 * 2 ** n)).unref(); });
      }
    }
  });
  conferencias.set(c.contaId, p);
  return p;
}
// Alguma conversa já passou por este número? Contam as da lixeira, as apagadas de vez e os contatos que mandaram ignorar.
export const jaTeveConversa = async (numeroId) => !!(await comLixeira(() => linha(`SELECT 1 FROM wa_conversas WHERE numero_id = $1
  UNION ALL SELECT 1 FROM wa_conversas_apagadas WHERE numero_id = $1 UNION ALL SELECT 1 FROM wa_ignorados WHERE numero_id = $1 LIMIT 1`, [numeroId])));
async function lerCelular(c, fone, atual) {
  if (!fone) return { erro: 'Não foi possível saber o telefone deste celular. Leia o QR Code de novo.' };
  let trocouCelular = false; // leu com o celular errado e nenhuma conversa entrou: o certo toma o lugar
  if (!ehOrganizacao(c)) {
    const n = await numeroElegivel(c.numeroId);
    if (!n) return { erro: null }; // desativado, ou a pessoa saiu: encerra sem mais
    trocouCelular = !!n.telefone_conectado && !mesmoTelefone(n.telefone_conectado, fone);
    if (trocouCelular && await jaTeveConversa(c.numeroId)) {
      return { erro: `Este número já tem conversas do telefone com final ${n.telefone_conectado.slice(-4)}. Leia o QR Code com o mesmo celular ou, para usar outro telefone, cadastre um número novo.` };
    }
  }
  // conferir e gravar com a mesma trava do cadastro e da reativação (838), para os dois não passarem ao mesmo tempo
  const dono = await transacao(async () => {
    await query('SELECT pg_advisory_xact_lock(838, conta_atual())');
    const emUso = await telefoneEmUso(c.contaId, c.numeroId, fone, { organizacao: !ehOrganizacao(c) });
    if (!emUso && !ehOrganizacao(c)) await query('UPDATE wa_numeros SET telefone_conectado = CASE WHEN $3 THEN $2 ELSE COALESCE(telefone_conectado, $2) END, telefone = $2 WHERE id = $1', [c.numeroId, fone, trocouCelular]);
    return emUso;
  });
  if (dono) return { erro: `${recusaDeTelefone(dono)} Confira qual WhatsApp está aberto no celular.` };
  if (atual()) c.numero = fone; // já vale para a próxima conferência da fila
  return { ok: true };
}

// ---------- abrir a conexão ----------
let desligando = false; // o servidor está saindo: nenhuma conexão nova (a mensagem chegaria com o banco fechando)
const RELIGAR_MS = () => Number(process.env.WA_RELIGAR_MS ?? 3000);

// Sempre FORA do pedido de quem clicou: os eventos da conexão herdariam o acesso dessa pessoa, e o banco esconderia da rotina a
// conversa que chegou. conferido: quem chamou já leu, no pedido, que o número pode ser conectado.
function conectarQr(c, { conferido = false } = {}) {
  if (c.sock) return Promise.resolve();
  const { vez } = c;
  return naVez(c, () => foraDoContexto(() => abrir(c, vez, conferido)));
}

async function abrir(c, vez, conferido) {
  const desistiu = () => desligando || c.vez !== vez;
  if (desligando) throw Object.assign(new Error('O Rito está reiniciando. Tente de novo em instantes.'), { status: 503 });
  if (c.sock || desistiu()) return;
  clearTimeout(c.religar);
  c.religar = null;
  const B = await carregarBaileys();
  if (!ehOrganizacao(c)) {
    if (!qrPessoalLigado()) {
      Object.assign(c, { situacao: 'desconectado', desejada: false });
      throw Object.assign(new Error('O número por QR Code ainda não está liberado neste servidor.'), { status: 409 });
    }
    if (!conferido && !(await comConta(c.contaId, () => numeroElegivel(c.numeroId)))) {
      if (!desistiu()) { soltar(c); apagarPasta(c); limparEstado(c); await gravar(c); } // desativado enquanto esperava
      return;
    }
  }
  if (desistiu()) return;
  c.desejada = true;
  c.situacao = 'conectando';
  c.erro = null;
  fs.mkdirSync(pastaDe(c), { recursive: true, mode: 0o700 }); // credenciais do WhatsApp: só o dono do processo
  const { state, saveCreds } = await B.authArquivos(pastaDe(c));
  if (desistiu()) return;
  const sock = B.criar({ auth: state, logger: MUDO, printQRInTerminal: false, browser: B.navegador?.ubuntu ? B.navegador.ubuntu('Rito') : undefined, markOnlineOnConnect: false, syncFullHistory: false });
  c.sock = sock;
  // Depois de sair e reconectar, ainda chegam eventos do socket antigo: ele não mexe na conexão nova nem nas credenciais dela.
  const atual = () => c.sock === sock;
  const ouvir = (evento, fn) => sock.ev.on(evento, (x) => foraDoContexto(() => fn(x)));
  // nenhum evento da biblioteca derruba a API (gravar credenciais numa pasta já apagada, erro de arquivo no Windows...)
  // caiu e ainda não abriu outra (mesma vez): as credenciais dele continuam sendo as boas
  ouvir('creds.update', () => { if (atual() || (!c.sock && c.vez === vez)) Promise.resolve(saveCreds()).catch((e) => { if (atual()) c.erro = `Credenciais do WhatsApp: ${e.message}`; }); });
  ouvir('connection.update', (u) => tratarConexao(u).catch((e) => { if (atual()) c.erro = e.message; console.error('WhatsApp (conexão):', e.message); }));

  // Só entra mensagem depois de saber de quem é o celular. A Organização que religa com a sessão de sempre não espera nada.
  let liberada = ehOrganizacao(c) && !c.qrLido;
  let conferencia = null;
  const conferir = () => (conferencia ??= (async () => {
    c.conferindo = true;
    const r = await conferirCelular(c, numeroDoJid(usuarioDoJid(sock.user?.id)) || soDigitos(sock.user?.id?.split(':')[0]), atual);
    c.conferindo = false;
    liberada = !!r.ok;
    if (!r.ok && !r.adiada && atual()) await encerrar(c, { erro: r.erro });
    return liberada;
  })());
  const quandoLiberada = (fn) => {
    if (liberada) { fn(); return; }
    const espera = conferir().then((ok) => { if (ok) fn(); }).catch((e) => console.error('WhatsApp (receber):', e.message)).finally(() => c.gravando.delete(espera));
    c.gravando.add(espera);
  };

  let esperandoLeitura = false;
  async function tratarConexao(u) {
    if (u.isNewLogin) esperandoLeitura = false; // leu: o WhatsApp derruba e pede para reiniciar (515)
    if (u.qr && atual()) {
      esperandoLeitura = true;
      c.qrLido = true;
      c.qr = u.qr;
      const png = await B.qrPng(u.qr).catch(() => null);
      if (!atual() || c.situacao === 'conectado') return;
      Object.assign(c, { qrPng: png, qrExpira: Date.now() + QR_VALIDADE_MS, situacao: 'aguardando_qr' });
      gravar(c);
    }
    if (u.connection === 'open' && atual()) {
      esperandoLeitura = false;
      c.tentativas = 0;
      comConta(c.contaId, () => query("DELETE FROM wa_mensagens_chaves WHERE criado_em < now() - interval '31 days'")).catch((e) => console.error('WhatsApp (chaves antigas):', e.message));
      if (!liberada && !(await conferir())) return;
      if (!atual()) return;
      Object.assign(c, { situacao: 'conectado', qr: null, qrPng: null, qrLido: false, erro: null, numero: numeroDoJid(usuarioDoJid(sock.user?.id)) || soDigitos(sock.user?.id?.split(':')[0]), nome: sock.user?.name || null });
      gravar(c);
      const quem = c.pedidoPor;
      c.pedidoPor = null;
      if (quem) comConta(c.contaId, () => registrarAuditoria({ usuario: quem, acao: 'whatsapp.numero.conectar', entidade: 'wa_numero', entidadeId: c.numeroId })).catch((e) => console.error('WhatsApp (auditoria):', e.message));
    }
    if (u.connection === 'close') {
      sock.ev.flush?.(); // a biblioteca descarta, ao fechar, o que já tinha recebido e ainda segurava
      if (!atual()) return;
      c.sock = null;
      const codigo = u.lastDisconnect?.error?.output?.statusCode;
      if (codigo === B.motivos?.loggedOut) {
        // saiu no celular (ou removeu o aparelho): a sessão salva não vale mais
        apagarPasta(c);
        limparEstado(c, 'Sessão encerrada pelo WhatsApp (saiu no celular). Gere um novo QR para reconectar.');
        gravar(c);
      } else if (codigo === 403 || codigo === 440) {
        // número bloqueado (403) ou sessão aberta em outro lugar (440): reconectar sozinho não resolve
        Object.assign(c, { situacao: 'desconectado', desejada: false, erro: codigo === 403 ? 'O WhatsApp recusou este número (bloqueio).' : 'A sessão foi aberta em outro lugar. Gere um novo QR se quiser voltar.' });
        gravar(c);
      } else if (!c.desejada) {
        c.situacao = 'desconectado';
        gravar(c);
      } else if (!ehOrganizacao(c) && esperandoLeitura && codigo !== 515) {
        // ninguém leu o QR do pessoal: para, em vez de gerar outro para sempre
        apagarPasta(c);
        limparEstado(c, 'O QR Code venceu sem ser lido. Gere outro.');
        gravar(c);
      } else {
        // queda de rede ou "reinicie" logo depois de escanear (código 515): reconecta, esperando cada vez mais (até 5 min)
        religarMaisTarde(c);
        if (!ehOrganizacao(c)) gravar(c);
      }
    }
  }
  ouvir('messages.upsert', ({ messages, type }) => {
    const chegouEm = Date.now();
    quandoLiberada(() => {
      for (const m of [...messages].sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0))) {
        try { tratarMensagem(c, sock, m, { daFila: type !== 'notify', chegouEm }); } catch (e) { console.error('WhatsApp (receber):', e.message); }
      }
    });
  });
  ouvir('contacts.update', (lista) => quandoLiberada(() => {
    for (const x of lista || []) if (x?.id && x.imgUrl !== undefined) aoMudarFoto(c.contaId, c.numeroId, x.id);
  }));
  ouvir('messages.update', (lista) => quandoLiberada(() => {
    for (const m of lista || []) {
      try { tratarEdicao(c, sock, m); } catch (e) { console.error('WhatsApp (mensagem editada):', e.message); }
    }
  }));
}

function religarMaisTarde(c) {
  c.situacao = 'conectando';
  c.tentativas = (c.tentativas || 0) + 1;
  const espera = Math.min(300000, RELIGAR_MS() * 2 ** Math.min(c.tentativas - 1, 7));
  clearTimeout(c.religar);
  c.religar = setTimeout(() => {
    c.religar = null;
    const { vez } = c;
    conectarQr(c).catch((e) => {
      c.erro = e.message;
      // pessoal: sem o banco não dá para conferir se ele ainda pode conectar; tenta de novo mais tarde
      if (!ehOrganizacao(c) && !e.status && !desligando && c.vez === vez && !c.sock) religarMaisTarde(c);
    });
  }, espera);
  c.religar.unref();
}

const limparEstado = (c, erro = null) => Object.assign(c, { situacao: 'desconectado', desejada: false, qr: null, qrPng: null, qrLido: false, numero: null, nome: null, pedidoPor: null, erro });

// Encerra de vez UMA conexão: tira o "aparelho" do Rito do WhatsApp da pessoa (o celular e as conversas não são tocados), fecha e
// apaga as credenciais dela. Devolve true se o WhatsApp recebeu o pedido; false se estava caída (o aparelho fica na lista do
// celular até a pessoa tirar); null se não havia aparelho.
const PRAZO_SAIR_MS = 5000;
async function encerrar(c, { erro = null } = {}) {
  const estava = c.situacao === 'conectado' || (c.conferindo && !!c.sock);
  const havia = estava || (temSessaoSalva(c) && c.situacao !== 'aguardando_qr');
  const sock = soltar(c);
  limparEstado(c, erro);
  const saiu = await naVez(c, async () => {
    let avisou = false;
    if (sock) {
      try { await comPrazo(Promise.resolve(sock.logout()), PRAZO_SAIR_MS); avisou = estava; } catch { /* já caiu: só limpa */ }
      try { await comPrazo(Promise.resolve(sock.end?.(undefined)), PRAZO_SAIR_MS); } catch { /* idem */ }
    }
    apagarPasta(c);
    return avisou;
  });
  await gravar(c);
  return havia ? saiu : null;
}

// Envio pelo QR com o id escolhido ANTES: o Baileys devolve o envio como mensagem nova, às vezes antes de sendMessage
// responder, e o id já anotado é o que impede gravá-lo de novo como "escrito no celular".
async function enviarPeloQr(c, jid, conteudo) {
  const id = (await carregarBaileys()).novoId(c.sock.user?.id);
  lembrarEnviado(c, id);
  const r = await c.sock.sendMessage(jid, conteudo, { messageId: id });
  return { wa_id: r?.key?.id || null, chave: baileys.chaveDaMensagem?.(r?.message) || null };
}

// A conexão do número da conversa, para editar: a da Organização, ou a do pessoal por QR. null = o número não usa QR Code.
async function conexaoDaConversa(contaId, numeroId) {
  if (!(await porOutroNumero(contaId, numeroId))) return { c: estado(contaId), modo: (await provedorDaConta(contaId)).modo };
  const n = await comConta(contaId, () => linha("SELECT 1 FROM wa_numeros WHERE id = $1 AND provedor = 'baileys' AND ativo", [numeroId]));
  return n ? { c: estado(contaId, numeroId), modo: 'qr' } : null;
}

/** A Organização pode enviar agora? No QR Code só olha: não tenta reconectar (numa queda, quem cuida disso é a espera crescente). */
export async function organizacaoConectada(contaId) {
  return (await provedorDaConta(contaId)).modo === 'qr' ? estado(contaId).situacao === 'conectado' : !!(await status(contaId)).conectado;
}

/**
 * "digitando…" na Organização (src/wa-ritmo.js). Só no QR Code, e só nela. Falhar aqui nunca impede o envio.
 * Não manda 'available': a conexão fica fora do ar para os outros de propósito (markOnlineOnConnect), senão o celular pode parar de avisar.
 */
export async function digitando(contaId, jid, ligado) {
  try {
    const c = estado(contaId);
    if ((await provedorDaConta(contaId)).modo !== 'qr' || c.situacao !== 'conectado' || !c.sock) return false;
    await comPrazo(Promise.resolve(c.sock.sendPresenceUpdate(ligado ? 'composing' : 'paused', jid)), 3000);
    return true;
  } catch { return false; }
}

/** Dá para editar mensagem por esta conexão? Só no QR Code (Baileys); o simulador do número principal imita. */
export const editaMensagens = async (contaId, numeroId = null) => ['qr', 'simulador'].includes((await conexaoDaConversa(contaId, numeroId))?.modo);

// Troca o texto de uma mensagem que o Rito já enviou (o contato vê "editada"). Quem chama confere o prazo do WhatsApp.
export async function editarTexto(contaId, jid, waId, texto, { numeroId = null } = {}) {
  const { c, modo } = await conexaoDaConversa(contaId, numeroId) || {};
  if (!['qr', 'simulador'].includes(modo)) throw Object.assign(new Error('Só dá para editar mensagens no número conectado por QR Code.'), { status: 409 });
  exigirConectado(c);
  if (modo === 'simulador') return;
  if (!waId) throw Object.assign(new Error('Esta mensagem não tem a confirmação do WhatsApp e não pode ser editada.'), { status: 409 });
  const marca = marcaDaEdicao(waId, texto);
  c.edicoes.add(marca); // antes de enviar: o eco pode voltar primeiro que a resposta
  if (c.edicoes.size > 500) c.edicoes.delete(c.edicoes.values().next().value);
  try {
    await enviarPeloQr(c, jid, { text: texto, edit: { remoteJid: jid, fromMe: true, id: waId } });
  } catch (e) {
    c.edicoes.delete(marca);
    throw e;
  }
}

// ---------- operações (login por QR, sessão salva, envio) ----------
const temSessaoSalva = (c) => fs.existsSync(path.join(pastaDe(c), 'creds.json'));

function retrato(c, modo = provedor()) {
  return {
    provedor: modo, situacao: c.situacao, conectado: c.situacao === 'conectado', numero: c.numero, nome: c.nome, erro: c.erro,
    qr_png: c.situacao === 'aguardando_qr' ? c.qrPng : null,
    qr_texto: c.situacao === 'aguardando_qr' && !c.qrPng ? c.qrTexto || null : null,
    qr_expira_em: c.situacao === 'aguardando_qr' && c.qrExpira ? new Date(c.qrExpira).toISOString() : null,
    aviso: modo === 'meta' ? 'API oficial da Meta: o número é verificado no painel da Meta; mensagens fora da janela de 24 h exigem modelo aprovado.'
      : GATEWAYS.includes(modo) ? `Gateway não oficial (${modo}): o número é conectado no servidor do gateway e pode ser bloqueado pelo WhatsApp.`
      : modo === 'qr'
      ? 'WhatsApp por QR (não oficial): use um número de teste; os termos do WhatsApp não permitem e o número pode ser bloqueado.'
      : modo === 'painel'
        ? 'O número é conectado no painel do escritório (Conexões). O Rito decide as respostas e os lembretes; o painel envia.'
        : 'Simulador: nada é enviado de verdade. O painel de teste faz o papel do celular do cliente.',
  };
}

export async function status(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  if (modo === 'painel') { await situacaoDoPainel(contaId); return retrato(estado(contaId), modo); }
  if (GATEWAYS.includes(modo)) { await statusDoGateway(contaId, modo, cfg); return retrato(estado(contaId), modo); }
  const c = estado(contaId);
  // autocorreção: com sessão salva e sem conexão, reconecta sem pedir QR
  if (modo === 'qr' && !c.sock && c.situacao !== 'conectado' && temSessaoSalva(c) && !desligando) {
    await conectarQr(c).catch((e) => { c.erro = e.message; });
    await esperar(() => c.situacao === 'conectado' || c.situacao === 'aguardando_qr', 3000);
  }
  return retrato(estado(contaId), modo);
}

// situação no gateway/Meta (guardada 30 s; { forcar: true } consulta na hora)
// forcar: no máximo uma consulta a cada 5 s (o painel consulta o QR a cada 1,5 s); várias telas pedindo ao mesmo tempo
// esperam a mesma consulta (antes, cada uma chamava o gateway); grava no banco só se a situação mudou
const GATEWAY_FORCADO_MS = 5000;
async function statusDoGateway(contaId, modo, cfg, { forcar = false, agora = false } = {}) {
  const c = estado(contaId);
  const recente = !agora && c.gateway === modo && (forcar ? Date.now() - (c.gatewayEm || 0) < GATEWAY_FORCADO_MS : c.gatewayAte > Date.now());
  if (recente) return c;
  if (c.gatewayPendente) return c.gatewayPendente;
  c.gatewayPendente = consultarGateway(contaId, modo, cfg).finally(() => { c.gatewayPendente = null; });
  return c.gatewayPendente;
}
async function consultarGateway(contaId, modo, cfg) {
  const c = estado(contaId);
  const antes = c.situacao;
  try {
    const st = await situacaoGateway(modo, cfg);
    Object.assign(c, { situacao: st.conectado ? 'conectado' : c.situacao === 'aguardando_qr' ? 'aguardando_qr' : 'desconectado',
      numero: st.numero || c.numero, nome: st.nome || c.nome, erro: st.conectado ? null : `Não conectado no provedor${st.detalhe ? ` (${st.detalhe})` : ''}.` });
  } catch (e) {
    Object.assign(c, { situacao: 'desconectado', erro: e.message });
  }
  Object.assign(c, { gateway: modo, gatewayAte: Date.now() + GATEWAY_STATUS_MS, gatewayEm: Date.now() });
  if (c.situacao !== antes) await gravar(c);
  return c;
}

// QR do gateway: imagem pronta ou o texto do QR (desenhado aqui se a biblioteca opcional qrcode estiver instalada)
async function qrDoGateway(contaId, modo, cfg) {
  const c = estado(contaId);
  const q = await pegarQr(modo, cfg);
  if (q.conectado) { c.gatewayAte = 0; c.gatewayEm = 0; await statusDoGateway(contaId, modo, cfg, { forcar: true }); return; }
  let png = q.qr_png;
  if (!png && q.qr_texto) {
    try { const qr = await import('qrcode'); png = await (qr.toDataURL || qr.default.toDataURL)(q.qr_texto, { margin: 1, width: 280 }); } catch { /* sem a biblioteca: vai o texto */ }
  }
  Object.assign(c, { situacao: 'aguardando_qr', qrPng: png || null, qrTexto: png ? null : q.qr_texto || null, qrExpira: Date.now() + QR_VALIDADE_MS, erro: null, gatewayAte: 0 });
}

const esperar = async (condicao, ms) => {
  const fim = Date.now() + ms;
  while (Date.now() < fim && !condicao()) await new Promise((r) => setTimeout(r, 100));
};

export async function iniciarQr(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  if (modo === 'painel') soNoPainel();
  const c = estado(contaId);
  if (GATEWAYS.includes(modo)) {
    await statusDoGateway(contaId, modo, cfg, { forcar: true, agora: true }); // clique da pessoa: sem reaproveitar
    if (c.situacao !== 'conectado') await qrDoGateway(contaId, modo, cfg);
    return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(c, modo) };
  }
  if (c.situacao === 'conectado') return { status: 'ja_conectado', ...retrato(c, modo) };
  if (modo === 'simulador') {
    Object.assign(c, { situacao: 'aguardando_qr', qrPng: QR_SIMULADOR, qrExpira: Date.now() + QR_VALIDADE_MS, iniciadoEm: Date.now(), erro: null });
    gravar(c);
    return { status: 'aguardando', ...retrato(c, modo) };
  }
  await conectarQr(c);
  // o QR (ou a sessão restaurada) chega em alguns segundos
  await esperar(() => c.situacao === 'conectado' || !!c.qrPng || c.conferindo, 12000);
  return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(c, modo) };
}

export async function consultarQr(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  const c = estado(contaId);
  if (GATEWAYS.includes(modo)) {
    await statusDoGateway(contaId, modo, cfg, { forcar: true });
    if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(c, modo) };
    // QR do gateway troca a cada ~20 s: renova quando o anterior venceu
    if (!c.qrExpira || Date.now() > c.qrExpira - 30000) await qrDoGateway(contaId, modo, cfg).catch((e) => { c.erro = e.message; });
    return { status: c.qrPng || c.qrTexto ? 'aguardando' : 'erro', ...retrato(c, modo) };
  }
  if (modo === 'simulador' && c.situacao === 'aguardando_qr' && Date.now() - c.iniciadoEm >= simuladorEscaneiaEm()) {
    Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null });
    gravar(c);
  }
  if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(c, modo) };
  if (c.situacao === 'aguardando_qr') return { status: Date.now() > c.qrExpira + 5000 ? 'expirado' : 'aguardando', ...retrato(c, modo) };
  if (c.situacao === 'conectando') return { status: 'aguardando', ...retrato(c, modo) };
  return { status: c.erro ? 'erro' : 'nao_iniciado', ...retrato(c, modo) };
}

export async function sair(contaId) {
  const { modo } = await provedorDaConta(contaId);
  if (modo === 'painel') soNoPainel();
  if (GATEWAYS.includes(modo)) throw Object.assign(new Error(modo === 'meta' ? 'Na API oficial, o número é desligado no painel da Meta.' : 'Desconecte o número no painel do gateway (o Rito não desliga a instância de lá).'), { status: 409 });
  await encerrar(estado(contaId));
  return retrato(estado(contaId), modo);
}

// ---------- números por QR Code fora a Organização (src/wa-numeros.js confere quem pode antes de chamar) ----------
const AVISO_PESSOAL = 'WhatsApp por QR Code (não oficial): o WhatsApp pode bloquear o número, que é o seu. Só você vê as conversas e só você responde por ele.';
export const AVISO_EXTRA = 'WhatsApp por QR Code (não oficial): o WhatsApp pode bloquear o número. Nada é enviado automaticamente por ele: só a equipe responde.';
/** O que a PRÓPRIA pessoa vê, com o QR. Nunca mandar para outra pessoa, registro ou auditoria. */
export const situacaoDoNumero = (contaId, numeroId) => ({ ...retrato(estado(contaId, numeroId), 'qr'), aviso: AVISO_PESSOAL });
/** Para a lista de números: sem o QR. */
export function resumoDoNumero(contaId, numeroId) {
  const { situacao, erro } = estado(contaId, numeroId);
  return { situacao, conectado: situacao === 'conectado', erro };
}
// ---------- foto de perfil dos contatos (src/wa-fotos.js) ----------
/** Conexões por QR abertas agora. O simulador não tem socket e não entra. */
export const conexoesDeQrConectadas = () => [...conexoes.values()].filter((c) => c.situacao === 'conectado' && c.sock).map(({ contaId, numeroId }) => ({ contaId, numeroId }));
/** O endereço da foto, sempre pela conexão DAQUELE número. null: conexão fechada. url vazia: o contato não tem foto. */
export async function enderecoDaFoto(contaId, numeroId, jid) {
  const c = estado(contaId, numeroId);
  if (c.situacao !== 'conectado' || !c.sock) return null;
  return { url: await c.sock.profilePictureUrl(jid, 'preview', 10000) };
}

/** Clique em conectar. Com a sessão salva, religa sem QR; sem ela, devolve o QR (ou "conectando": a tela consulta de novo). */
export async function conectarNumero(contaId, numeroId, usuario) {
  const c = estado(contaId, numeroId);
  if (c.situacao !== 'conectado') {
    const quem = { id: usuario.id, nome: usuario.nome };
    try {
      if (!c.sock) c.tentativas = 0;
      const abrindo = conectarQr(c, { conferido: true });
      c.pedidoPor = quem;
      await abrindo;
    } catch (e) {
      if (e.status) throw e;
      console.error(`WhatsApp (${rotulo(c)}):`, e.message);
      Object.assign(c, { situacao: 'desconectado', desejada: false, erro: 'Não foi possível abrir a conexão salva deste número. Desconecte e leia um novo QR Code.' });
      await gravar(c);
    }
    // conferindo: já leu e falta o banco dizer de quem é o celular; não segura o pedido
    await esperar(() => c.situacao === 'conectado' || c.situacao === 'aguardando_qr' || c.conferindo || !c.sock, 12000);
  }
  return situacaoDoNumero(contaId, numeroId);
}
/** Encerra o número pessoal: sai do WhatsApp, fecha e apaga as credenciais. Vale sempre, mesmo com o interruptor desligado. */
export async function sairDoNumero(contaId, numeroId) {
  if (!Number.isInteger(numeroId) || numeroId <= 0) throw new Error('Número inválido.'); // null seria a Organização
  return encerrar(estado(contaId, numeroId));
}
/** A pessoa saiu do escritório: encerra o WhatsApp pessoal dela. Dentro do escritório.
 *  Devolve false se algum aparelho NÃO confirmou a saída (o Rito pode continuar na lista de aparelhos do celular). */
export async function encerrarDeQuemSaiu(contaId, usuarioId) {
  let confirmado = true;
  for (const n of await linhas("SELECT id FROM wa_numeros WHERE usuario_id = $1 AND funcao = 'pessoal' AND provedor = 'baileys'", [usuarioId])) {
    try { if ((await sairDoNumero(contaId, n.id)) === false) confirmado = false; } catch (e) {
      confirmado = false;
      console.error('WhatsApp (saída da pessoa, desconectar):', e.message);
    }
  }
  return confirmado;
}
/** Conferência do próprio motor, a cada minuto: número desativado ou pessoa que saiu por outro caminho não fica conectado. */
export async function conferirPessoais() {
  for (const c of [...conexoes.values()]) {
    if (ehOrganizacao(c) || !(c.sock || c.religar || c.desejada)) continue;
    try { if (!(await comConta(c.contaId, () => numeroElegivel(c.numeroId)))) await encerrar(c); } catch (e) { console.error(`WhatsApp (${rotulo(c)}, conferir):`, e.message); }
  }
}

const exigirConectado = (c) => {
  if (c.situacao !== 'conectado' || !c.sock && !ehOrganizacao(c)) throw Object.assign(new Error(ehOrganizacao(c) ? 'WhatsApp do escritório desconectado. Conecte pelo QR code.' : 'O WhatsApp deste número está desconectado do Rito. Conecte pelo QR Code e mande de novo.'), { status: 409 });
};
/** Texto ou arquivo por um número extra por QR: só pela conexão DELE. Desconectado é erro, nunca sai por outra. */
export async function enviarPeloQrDoNumero(contaId, numeroId, jid, { texto = null, midia = null }) {
  const c = estado(contaId, numeroId);
  exigirConectado(c);
  return enviarPeloQr(c, jid, midia ? conteudoDaMidia(midia) : { text: texto });
}

// número da conversa: a Organização sai por aqui (a conexão principal); os outros, por src/wa-numeros.js
const porOutroNumero = async (contaId, numeroId) => !!numeroId && !(await comConta(contaId, () => ehPrincipal(numeroId)));

// Envia texto. Devolve { wa_id } ou lança erro (quem chama grava a falha na mensagem).
export async function enviarTexto(contaId, jid, texto, { mensagemId = null, numeroId = null, modelo = null } = {}) {
  // conversa do Direct do Instagram (src/meta.js): sai pela Send API da página, não pelo WhatsApp
  if (String(jid).startsWith('ig:')) return (await import('./meta.js')).enviarInstagram(contaId, jid, texto);
  // conversa que chegou por outro número do escritório: a resposta sai por ele (src/wa-numeros.js)
  if (await porOutroNumero(contaId, numeroId)) return (await import('./wa-numeros.js')).enviarPeloNumero(contaId, numeroId, jid, { texto, modelo });
  const { modo, cfg } = await provedorDaConta(contaId);
  // Meta e gateways: o próprio provedor diz se está desconectado (a resposta vira o erro gravado na mensagem)
  if (GATEWAYS.includes(modo)) {
    const numero = numeroDoJid(jid);
    if (!numero) throw Object.assign(new Error('Contato sem telefone conhecido (endereço @lid): responda pelo celular.'), { status: 409 });
    if (modelo && modo === 'meta') return enviarModeloGateway(modo, cfg, numero, modelo);
    return enviarGateway(modo, cfg, numero, texto);
  }
  const c = modo === 'painel' ? await situacaoDoPainel(contaId) : estado(contaId);
  if (c.situacao !== 'conectado') throw Object.assign(new Error(modo === 'painel' ? 'WhatsApp do escritório desconectado no painel (Conexões).' : 'WhatsApp do escritório desconectado. Conecte pelo QR code.'), { status: 409 });
  if (modo === 'simulador') return { wa_id: null, simulado: true };
  // o painel busca a fila de saída e envia (src/integracao.js)
  if (modo === 'painel') { await query('INSERT INTO wa_saida (jid, texto, mensagem_id) VALUES ($1, $2, $3)', [jid, texto, mensagemId]); return { wa_id: null, na_fila: true }; }
  return enviarPeloQr(c, jid, { text: texto });
}

// Envia mídia (src/wa-midia.js já conferiu tipo e tamanho). midia: { tipo, mime, nome, buf, legenda, voz }.
// Devolve { wa_id } ou lança erro (quem chama grava a falha na mensagem).
export async function enviarMidia(contaId, jid, midia, { numeroId = null } = {}) {
  if (String(jid).startsWith('ig:')) throw Object.assign(new Error('No Instagram, por enquanto, a resposta pelo Rito é só texto: mande o arquivo pelo app do Instagram.'), { status: 409 });
  if (await porOutroNumero(contaId, numeroId)) return (await import('./wa-numeros.js')).enviarPeloNumero(contaId, numeroId, jid, { midia });
  const { modo, cfg } = await provedorDaConta(contaId);
  if (GATEWAYS.includes(modo)) {
    const numero = numeroDoJid(jid);
    if (!numero) throw Object.assign(new Error('Contato sem telefone conhecido (endereço @lid): responda pelo celular.'), { status: 409 });
    return enviarMidiaGateway(modo, cfg, numero, midia);
  }
  if (modo === 'painel') throw Object.assign(new Error('O painel do escritório (integração) só envia texto. Mande o arquivo pelo celular ou troque o provedor em Conexões.'), { status: 409 });
  const c = estado(contaId);
  exigirConectado(c);
  if (modo === 'simulador') return { wa_id: null, simulado: true };
  return enviarPeloQr(c, jid, conteudoDaMidia(midia));
}
function conteudoDaMidia(midia) {
  // Baileys: áudio OGG/Opus marcado como voz (ptt) aparece como mensagem de voz no celular
  const legenda = midia.legenda || undefined;
  return midia.tipo === 'imagem' ? { image: midia.buf, mimetype: midia.mime, caption: legenda }
    : midia.tipo === 'video' ? { video: midia.buf, mimetype: midia.mime, caption: legenda }
      : midia.tipo === 'audio' ? { audio: midia.buf, mimetype: midia.mime, ptt: !!midia.voz && midia.mime.startsWith('audio/ogg') }
        : { document: midia.buf, mimetype: midia.mime, fileName: midia.nome, caption: legenda };
}

// ---------- subida e desligamento ----------
const INTERVALO_SUBIDA_MS = () => Number(process.env.WA_SUBIDA_INTERVALO_MS ?? 3000);
const ESPERA_SUBIDA_MS = 15000;
let relogio = null;

// "conta-3" (Organização) ou "conta-3-n12" (número 12). A versão anterior ignora a segunda forma.
function sessaoDaPasta(nome) {
  const r = nome.match(/^conta-([1-9]\d{0,8})(?:-n([1-9]\d{0,8}))?$/);
  return r && { contaId: Number(r[1]), numeroId: r[2] ? Number(r[2]) : null };
}

// Religa só quem continua no QR (no servidor ou escolhido na tela de Conexões) e, no pessoal, quem ainda pode
async function deveReligar(c) {
  const ativa = (await banco().query('SELECT 1 FROM contas WHERE id = $1 AND ativo', [c.contaId])).rowCount;
  if (!ativa) return false;
  if (ehOrganizacao(c)) return (await provedorDaConta(c.contaId)).modo === 'qr';
  if (!qrPessoalLigado()) return false; // a pasta fica guardada
  return comConta(c.contaId, async () => {
    if (await numeroElegivel(c.numeroId)) return true;
    const existe = await linha('SELECT 1 FROM wa_numeros WHERE id = $1', [c.numeroId]);
    if (existe) apagarPasta(c); // desativado (ou a pessoa saiu) sem dar tempo de apagar as credenciais
    console.warn(`WhatsApp (${rotulo(c)}): ${existe ? 'número desativado, credenciais apagadas' : 'pasta de sessão sem número cadastrado, não conectada'}.`);
    return false;
  });
}

// depois de uma queda do servidor, o banco ainda diria "conectado"
async function zerarSituacoes() {
  try {
    for (const { id } of (await banco().query('SELECT id FROM contas WHERE ativo')).rows) {
      await comConta(id, () => query("UPDATE wa_numeros SET conectado = false, situacao = 'desconectado' WHERE provedor = 'baileys' AND (conectado OR situacao <> 'desconectado')"));
    }
  } catch (e) { console.error('WhatsApp (situação na subida):', e.message); }
}

// No início do servidor: religa as sessões salvas (ninguém precisa escanear de novo a cada reinício). Uma de cada vez, a
// Organização primeiro, com intervalo; a falha de uma não impede as outras.
export async function iniciarWhatsapp(receber, doCelular, editada) {
  definirAoReceber(receber, doCelular, editada);
  desligando = false;
  if (!relogio && process.env.MONITOR !== '0') { relogio = setInterval(() => { conferirPessoais(); }, 60000); relogio.unref(); }
  await zerarSituacoes();
  const existe = fs.existsSync(pastaSessoes());
  const sessoes = (existe ? fs.readdirSync(pastaSessoes()) : []).map(sessaoDaPasta).filter(Boolean)
    .sort((a, b) => (a.numeroId ?? 0) - (b.numeroId ?? 0) || a.contaId - b.contaId);
  let abriu = false;
  for (const s of sessoes) {
    const c = estado(s.contaId, s.numeroId);
    try {
      if (desligando) return;
      if (!temSessaoSalva(c) || !(await deveReligar(c))) continue;
      if (abriu) await esperar(() => desligando, INTERVALO_SUBIDA_MS());
      if (desligando) return;
      if (c.sock || !temSessaoSalva(c)) continue; // a pessoa conectou ou saiu enquanto esperava a vez
      abriu = true;
      await conectarQr(c);
      await esperar(() => desligando || c.situacao === 'conectado' || !c.sock, ESPERA_SUBIDA_MS);
    } catch (e) {
      if (!ehOrganizacao(c)) Object.assign(c, { situacao: 'desconectado', erro: 'Não foi possível abrir a conexão salva deste número. Desconecte e leia um novo QR Code.' });
      console.error(`WhatsApp (${rotulo(c)}):`, e.message);
    }
  }
}

// Ao desligar o servidor: fecha TODAS as conexões ANTES do banco (o que chegar daqui em diante fica na fila do WhatsApp e é
// recuperado na volta), cancela as que iam abrir e espera gravar o que já foi dado como entregue, dentro do mesmo prazo. Não
// encerra as sessões: não pede QR de novo.
export async function pausarWhatsapp({ ms = 5000 } = {}) {
  desligando = true;
  clearInterval(relogio);
  relogio = null;
  const todas = [...conexoes.values()];
  const fechando = todas.map((c) => {
    c.vez++;
    clearTimeout(c.religar);
    Object.assign(c, { religar: null, desejada: false });
    try { c.sock?.ev?.flush?.(); return Promise.resolve(c.sock?.end?.(undefined)).catch(() => {}); } catch { return null; /* já caiu */ }
  });
  const terminar = async () => {
    await Promise.all(fechando);
    for (;;) {
      const faltam = todas.flatMap((c) => [...c.gravando, ...c.anotando]);
      if (!faltam.length) return;
      await Promise.all(faltam);
    }
  };
  await Promise.race([terminar(), new Promise((r) => { setTimeout(r, ms).unref(); })]);
}

const QR_SIMULADOR = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 28 28">
<rect width="28" height="28" fill="#fff"/>${Array.from({ length: 160 }, (_, i) => { const x = (i * 7) % 24 + 2; const y = Math.floor((i * 11) % 24) + 2; return (x * y + i) % 3 ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''; }).join('')}
<rect x="1" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="20" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="1" y="20" width="7" height="7" fill="none" stroke="#000"/>
<rect x="7" y="11" width="14" height="6" fill="#fff"/><text x="14" y="15.3" font-size="3" text-anchor="middle" font-family="sans-serif">SIMULADOR</text></svg>`)}`;
