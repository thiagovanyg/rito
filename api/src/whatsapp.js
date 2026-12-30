// Conexão do WhatsApp do escritório: login por QR code, sessão salva em disco, envio e recebimento.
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
import { comConta, query, banco, linha } from './db.js';
import { SQL_PRINCIPAL, ehPrincipal, garantirPrincipal } from './wa-principal.js';
import { GATEWAYS, contextoProvedor, camposDecifrados, situacao as situacaoGateway, pegarQr, enviar as enviarGateway, enviarMidia as enviarMidiaGateway, enviarModelo as enviarModeloGateway } from './wa-provedores.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pastaSessoes = () => path.resolve(PASTA_API, process.env.WA_PASTA || '.whatsapp-sessoes');
const pastaSessao = (contaId) => path.join(pastaSessoes(), `conta-${Number(contaId)}`);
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
  if (c.sock && novo !== 'baileys') {
    c.desejada = false;
    try { c.sock.end?.(undefined); } catch { /* já caiu */ }
    c.sock = null;
  }
  if (novo === 'baileys' && c.sock) return;
  Object.assign(c, { situacao: 'desconectado', qr: null, qrPng: null, qrTexto: null, qrExpira: 0, gateway: null, gatewayAte: 0, erro: null });
  await gravar(contaId, c);
}
// simulador da tela de Atendimento: "escaneia" na hora (só no modo simulador; nada sai do computador)
export async function conectarSimulador(contaId) {
  if ((await provedorDaConta(contaId)).modo !== 'simulador') throw Object.assign(new Error('Simulador desligado neste escritório.'), { status: 409 });
  const c = estado(contaId);
  if (c.situacao === 'conectado') return retrato(contaId, 'simulador');
  Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null, erro: null });
  await gravar(contaId, c);
  return retrato(contaId, 'simulador');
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

// estado em memória, por escritório
const conexoes = new Map();
const estado = (contaId) => {
  if (!conexoes.has(contaId)) conexoes.set(contaId, { situacao: 'desconectado', sock: null, qr: null, qrPng: null, qrExpira: 0, numero: null, nome: null, erro: null, desejada: false, iniciadoEm: 0,
    enviados: new Set(), edicoes: new Set(), recuperando: Promise.resolve(), porContato: new Map(), baixando: Promise.resolve(), gravando: new Set() });
  return conexoes.get(contaId);
};

// quem grava o que passa pelo número (src/atendimento.js): o que o contato escreveu e o que a equipe escreveu no celular.
// Recebem (contaId, mensagem, { aoGravar }); aoGravar é chamado assim que a mensagem está no banco (antes de baixar o arquivo).
let aoReceber = async () => {};
let aoEscreverNoCelular = async () => {};
let aoEditar = async () => {}; // (contaId, { jid, numero, waId, doCelular, texto, quando }): alguém editou uma mensagem no WhatsApp
export function definirAoReceber(receber, doCelular, editada) {
  aoReceber = receber;
  if (doCelular) aoEscreverNoCelular = doCelular;
  if (editada) aoEditar = editada;
}

async function gravar(contaId, c) {
  await comConta(contaId, async () => {
    await query(`INSERT INTO wa_conexoes (provedor, situacao, numero, nome, ultimo_erro, conectado_em)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $2 = 'conectado' THEN now() END)
    ON CONFLICT (conta_id) DO UPDATE SET provedor = EXCLUDED.provedor, situacao = EXCLUDED.situacao,
      numero = COALESCE(EXCLUDED.numero, wa_conexoes.numero), nome = COALESCE(EXCLUDED.nome, wa_conexoes.nome),
      ultimo_erro = EXCLUDED.ultimo_erro,
      conectado_em = CASE WHEN EXCLUDED.situacao = 'conectado' AND wa_conexoes.situacao <> 'conectado' THEN now() ELSE wa_conexoes.conectado_em END,
      atualizado_em = now()`, [provedor(), c.situacao, c.numero, c.nome, c.erro]);
    // conectou: a Organização aparece na lista de números
    if (c.situacao === 'conectado') await garantirPrincipal();
  }).catch((e) => console.error('WhatsApp (gravar):', e.message));
}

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

function tratarMensagem(contaId, c, sock, m, { daFila, chegouEm }) {
  const { remoteJid: jid, fromMe, id } = m.key || {};
  if (!ehConversaIndividual(jid)) return;
  // o que o próprio Rito enviou já está gravado; conversa do número consigo mesmo é anotação, não atendimento
  if (fromMe && (c.enviados.has(id) || ehONossoNumero(sock, jid))) return;
  const cifrada = baileys?.envelopeCifrado?.(m.message);
  if (cifrada?.kind === 'messageEdit') { tratarEdicaoCifrada(contaId, c, sock, m, cifrada.targetKey?.id); return; }
  const texto = textoDaMensagem(abrirMensagem(m.message).msg);
  if (!texto) return;
  const chave = baileys?.chaveDaMensagem?.(m.message) || null; // abre as edições que vierem depois
  const escritaEm = Number(m.messageTimestamp || 0) * 1000;
  const idade = escritaEm ? chegouEm - escritaEm : 0;
  if (idade > RECUPERAR_ATE_MS) { console.warn(`WhatsApp (conta ${contaId}): mensagem com mais de 30 dias ignorada na recuperação.`); return; }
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
    insistir(async () => (fromMe ? aoEscreverNoCelular : aoReceber)(contaId, {
      jid, numero: await telefoneDoContato(sock, m.key), nome: fromMe ? null : m.pushName || null, texto: texto.replaceAll('\u0000', '').slice(0, 4000), waId: id,
      quando: recuperada && escritaEm ? new Date(Math.min(escritaEm, chegouEm)) : new Date(chegouEm), recuperada, unirPeloTelefone: true, anexo, chave,
    }, { aoGravar }), () => gravou).catch((e) => console.error('WhatsApp (receber):', e.message)).finally(avisar);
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
function tratarEdicao(contaId, c, sock, { key, update }) {
  if (!update?.message?.editedMessage || !ehConversaIndividual(key?.remoteJid)) return;
  const { remoteJid: jid, fromMe, id } = key;
  if (fromMe && ehONossoNumero(sock, jid)) return;
  const texto = textoDaMensagem(abrirMensagem(update.message).msg)?.replaceAll('\u0000', '').slice(0, 4000);
  if (!texto || (fromMe && c.edicoes.delete(marcaDaEdicao(id, texto)))) return;
  depoisDeGravar(c, () => entregarEdicao(contaId, sock, key, id, texto, update.messageTimestamp));
}

// O celular manda a edição cifrada com a chave que veio na mensagem original. O Baileys só a abre se receber essa mensagem de
// volta (getMessage) e, sem ela, descarta a edição calado. Abrimos aqui: o getMessage também serve para REENVIAR mensagens,
// e devolver nele só a chave mandaria mensagem vazia.
function tratarEdicaoCifrada(contaId, c, sock, m, id) {
  if (!id) return;
  depoisDeGravar(c, async () => {
    const original = await comConta(contaId, () => linha(`SELECT k.chave, floor(extract(epoch FROM w.criado_em))::float8 AS em
      FROM wa_mensagens w JOIN wa_mensagens_chaves k ON k.mensagem_id = w.id JOIN wa_conversas v ON v.id = w.conversa_id
      WHERE w.wa_id = $1 AND v.numero_id = ${SQL_PRINCIPAL}`, [id])); // entre dois números do escritório, o mesmo id está nos dois lados
    const r = await baileys.abrirCifrada({ key: m.key, message: m.message, messageTimestamp: m.messageTimestamp }, {
      me: { id: sock.user?.id, lid: sock.user?.lid }, lidMapping: sock.signalRepository?.lidMapping, logger: MUDO,
      getParent: async () => original && { messageSecret: original.chave, timestampS: original.em },
    });
    const texto = r.ok && textoDaMensagem(abrirMensagem(r.message.protocolMessage?.editedMessage).msg)?.replaceAll('\u0000', '').slice(0, 4000);
    if (!texto) { console.warn(`WhatsApp (conta ${contaId}): edição de mensagem não aplicada (${r.reason || 'sem texto'}).`); return; }
    await entregarEdicao(contaId, sock, m.key, id, texto, m.messageTimestamp);
  });
}

async function entregarEdicao(contaId, sock, key, waId, texto, segundos) {
  const agora = Date.now();
  await aoEditar(contaId, { jid: key.remoteJid, numero: await telefoneDoContato(sock, key), waId, doCelular: !!key.fromMe, texto,
    quando: new Date(Math.min(Number(segundos || 0) * 1000 || agora, agora)) });
}

function depoisDeGravar(c, fazer) {
  const feita = Promise.all([...c.gravando]).then(() => insistir(fazer, () => false))
    .catch((e) => console.error('WhatsApp (mensagem editada):', e.message)).finally(() => c.gravando.delete(feita));
  c.gravando.add(feita);
}

async function conectarQr(contaId) {
  const B = await carregarBaileys();
  const c = estado(contaId);
  if (c.sock) return;
  c.desejada = true;
  c.situacao = 'conectando';
  c.erro = null;
  fs.mkdirSync(pastaSessao(contaId), { recursive: true, mode: 0o700 }); // credenciais do WhatsApp: só o dono do processo
  const { state, saveCreds } = await B.authArquivos(pastaSessao(contaId));
  const sock = B.criar({ auth: state, logger: MUDO, printQRInTerminal: false, browser: B.navegador?.ubuntu ? B.navegador.ubuntu('Rito') : undefined, markOnlineOnConnect: false, syncFullHistory: false });
  c.sock = sock;
  // nenhum evento da biblioteca derruba a API (gravar credenciais numa pasta já apagada, erro de arquivo no Windows...)
  sock.ev.on('creds.update', () => Promise.resolve(saveCreds()).catch((e) => { c.erro = `Credenciais do WhatsApp: ${e.message}`; }));
  sock.ev.on('connection.update', (u) => tratarConexao(u).catch((e) => { c.erro = e.message; console.error('WhatsApp (conexão):', e.message); }));
  async function tratarConexao(u) {
    if (u.qr) {
      c.qr = u.qr;
      c.qrPng = await B.qrPng(u.qr).catch(() => null);
      c.qrExpira = Date.now() + QR_VALIDADE_MS;
      c.situacao = 'aguardando_qr';
      gravar(contaId, c);
    }
    if (u.connection === 'open') {
      c.tentativas = 0;
      comConta(contaId, () => query("DELETE FROM wa_mensagens_chaves WHERE criado_em < now() - interval '31 days'")).catch((e) => console.error('WhatsApp (chaves antigas):', e.message));
      Object.assign(c, { situacao: 'conectado', qr: null, qrPng: null, erro: null, numero: numeroDoJid(sock.user?.id?.replace(/:\d+@/, '@')) || soDigitos(sock.user?.id?.split(':')[0]), nome: sock.user?.name || null });
      gravar(contaId, c);
    }
    if (u.connection === 'close') {
      c.sock = null;
      const codigo = u.lastDisconnect?.error?.output?.statusCode;
      if (codigo === B.motivos?.loggedOut) {
        // saiu no celular (ou removeu o aparelho): a sessão salva não vale mais
        fs.rmSync(pastaSessao(contaId), { recursive: true, force: true });
        Object.assign(c, { situacao: 'desconectado', desejada: false, numero: null, nome: null, erro: 'Sessão encerrada pelo WhatsApp (saiu no celular). Gere um novo QR para reconectar.' });
        gravar(contaId, c);
      } else if (codigo === 403 || codigo === 440) {
        // número bloqueado (403) ou sessão aberta em outro lugar (440): reconectar sozinho não resolve
        Object.assign(c, { situacao: 'desconectado', desejada: false, erro: codigo === 403 ? 'O WhatsApp recusou este número (bloqueio).' : 'A sessão foi aberta em outro lugar. Gere um novo QR se quiser voltar.' });
        gravar(contaId, c);
      } else if (c.desejada) {
        // queda de rede ou "reinicie" logo depois de escanear (código 515): reconecta, esperando cada vez mais (até 5 min)
        c.situacao = 'conectando';
        c.tentativas = (c.tentativas || 0) + 1;
        const espera = Math.min(300000, 3000 * 2 ** Math.min(c.tentativas - 1, 7));
        setTimeout(() => conectarQr(contaId).catch((e) => { c.erro = e.message; }), espera).unref();
      } else {
        c.situacao = 'desconectado';
        gravar(contaId, c);
      }
    }
  }
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    const chegouEm = Date.now();
    for (const m of [...messages].sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0))) {
      try { tratarMensagem(contaId, c, sock, m, { daFila: type !== 'notify', chegouEm }); } catch (e) { console.error('WhatsApp (receber):', e.message); }
    }
  });
  sock.ev.on('messages.update', (lista) => {
    for (const m of lista || []) {
      try { tratarEdicao(contaId, c, sock, m); } catch (e) { console.error('WhatsApp (mensagem editada):', e.message); }
    }
  });
}

// Envio pelo QR com o id escolhido ANTES: o Baileys devolve o envio como mensagem nova, às vezes antes de sendMessage
// responder, e o id já anotado é o que impede gravá-lo de novo como "escrito no celular".
async function enviarPeloQr(c, jid, conteudo) {
  const id = (await carregarBaileys()).novoId(c.sock.user?.id);
  lembrarEnviado(c, id);
  const r = await c.sock.sendMessage(jid, conteudo, { messageId: id });
  return { wa_id: r?.key?.id || null, chave: baileys.chaveDaMensagem?.(r?.message) || null };
}

/** Dá para editar mensagem por esta conexão? Só no QR Code (Baileys) do número principal; o simulador imita. */
export const editaMensagens = async (contaId) => ['qr', 'simulador'].includes((await provedorDaConta(contaId)).modo);

// Troca o texto de uma mensagem que o Rito já enviou (o contato vê "editada"). Quem chama confere o prazo do WhatsApp.
export async function editarTexto(contaId, jid, waId, texto) {
  const { modo } = await provedorDaConta(contaId);
  const c = estado(contaId);
  if (!['qr', 'simulador'].includes(modo)) throw Object.assign(new Error('Só dá para editar mensagens no número conectado por QR Code.'), { status: 409 });
  if (c.situacao !== 'conectado') throw Object.assign(new Error('WhatsApp do escritório desconectado. Conecte pelo QR code.'), { status: 409 });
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
const temSessaoSalva = (contaId) => fs.existsSync(path.join(pastaSessao(contaId), 'creds.json'));

function retrato(contaId, modo = provedor()) {
  const c = estado(contaId);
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
  if (modo === 'painel') { await situacaoDoPainel(contaId); return retrato(contaId, modo); }
  if (GATEWAYS.includes(modo)) { await statusDoGateway(contaId, modo, cfg); return retrato(contaId, modo); }
  const c = estado(contaId);
  // autocorreção: com sessão salva e sem conexão, reconecta sem pedir QR
  if (modo === 'qr' && !c.sock && c.situacao !== 'conectado' && temSessaoSalva(contaId)) {
    await conectarQr(contaId).catch((e) => { c.erro = e.message; });
    await esperar(() => c.situacao === 'conectado' || c.situacao === 'aguardando_qr', 3000);
  }
  return retrato(contaId, modo);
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
  if (c.situacao !== antes) await gravar(contaId, c);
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
    return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(contaId, modo) };
  }
  if (c.situacao === 'conectado') return { status: 'ja_conectado', ...retrato(contaId, modo) };
  if (modo === 'simulador') {
    Object.assign(c, { situacao: 'aguardando_qr', qrPng: QR_SIMULADOR, qrExpira: Date.now() + QR_VALIDADE_MS, iniciadoEm: Date.now(), erro: null });
    gravar(contaId, c);
    return { status: 'aguardando', ...retrato(contaId, modo) };
  }
  await conectarQr(contaId);
  // o QR (ou a sessão restaurada) chega em alguns segundos
  await esperar(() => c.situacao === 'conectado' || !!c.qrPng, 12000);
  return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(contaId, modo) };
}

export async function consultarQr(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  const c = estado(contaId);
  if (GATEWAYS.includes(modo)) {
    await statusDoGateway(contaId, modo, cfg, { forcar: true });
    if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(contaId, modo) };
    // QR do gateway troca a cada ~20 s: renova quando o anterior venceu
    if (!c.qrExpira || Date.now() > c.qrExpira - 30000) await qrDoGateway(contaId, modo, cfg).catch((e) => { c.erro = e.message; });
    return { status: c.qrPng || c.qrTexto ? 'aguardando' : 'erro', ...retrato(contaId, modo) };
  }
  if (modo === 'simulador' && c.situacao === 'aguardando_qr' && Date.now() - c.iniciadoEm >= simuladorEscaneiaEm()) {
    Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null });
    gravar(contaId, c);
  }
  if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(contaId, modo) };
  if (c.situacao === 'aguardando_qr') return { status: Date.now() > c.qrExpira + 5000 ? 'expirado' : 'aguardando', ...retrato(contaId, modo) };
  if (c.situacao === 'conectando') return { status: 'aguardando', ...retrato(contaId, modo) };
  return { status: c.erro ? 'erro' : 'nao_iniciado', ...retrato(contaId, modo) };
}

export async function sair(contaId) {
  const { modo } = await provedorDaConta(contaId);
  if (modo === 'painel') soNoPainel();
  if (GATEWAYS.includes(modo)) throw Object.assign(new Error(modo === 'meta' ? 'Na API oficial, o número é desligado no painel da Meta.' : 'Desconecte o número no painel do gateway (o Rito não desliga a instância de lá).'), { status: 409 });
  const c = estado(contaId);
  c.desejada = false;
  if (c.sock) {
    try { await c.sock.logout(); } catch { /* já caiu: só limpa */ }
    try { c.sock.end?.(undefined); } catch { /* idem */ }
  }
  fs.rmSync(pastaSessao(contaId), { recursive: true, force: true });
  Object.assign(c, { sock: null, situacao: 'desconectado', qr: null, qrPng: null, numero: null, nome: null, erro: null });
  await gravar(contaId, c);
  return retrato(contaId, modo);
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
  if (c.situacao !== 'conectado') throw Object.assign(new Error('WhatsApp do escritório desconectado. Conecte pelo QR code.'), { status: 409 });
  if (modo === 'simulador') return { wa_id: null, simulado: true };
  // Baileys: áudio OGG/Opus marcado como voz (ptt) aparece como mensagem de voz no celular
  const legenda = midia.legenda || undefined;
  const conteudo = midia.tipo === 'imagem' ? { image: midia.buf, mimetype: midia.mime, caption: legenda }
    : midia.tipo === 'video' ? { video: midia.buf, mimetype: midia.mime, caption: legenda }
      : midia.tipo === 'audio' ? { audio: midia.buf, mimetype: midia.mime, ptt: !!midia.voz && midia.mime.startsWith('audio/ogg') }
        : { document: midia.buf, mimetype: midia.mime, fileName: midia.nome, caption: legenda };
  return enviarPeloQr(c, jid, conteudo);
}

// No início do servidor: religa as sessões salvas (o escritório não precisa escanear de novo a cada reinício).
export async function iniciarWhatsapp(receber, doCelular, editada) {
  definirAoReceber(receber, doCelular, editada);
  if (!fs.existsSync(pastaSessoes())) return;
  for (const nome of fs.readdirSync(pastaSessoes())) {
    const id = Number(nome.replace('conta-', ''));
    if (!Number.isInteger(id) || !temSessaoSalva(id)) continue;
    const ativa = (await banco().query('SELECT 1 FROM contas WHERE id = $1 AND ativo', [id])).rowCount;
    // religa só quem continua no QR (no servidor ou escolhido na tela de Conexões)
    const modo = ativa ? (await provedorDaConta(id).catch((e) => { console.error(`WhatsApp (conta ${id}):`, e.message); return null; }))?.modo : null;
    if (modo === 'qr') conectarQr(id).catch((e) => console.error(`WhatsApp (conta ${id}):`, e.message));
  }
}

// Ao desligar o servidor: fecha a conexão ANTES do banco (o que chegar daqui em diante fica na fila do WhatsApp e é
// recuperado na volta) e espera gravar o que já foi dado como entregue. Não encerra a sessão: não pede QR de novo.
export async function pausarWhatsapp({ ms = 5000 } = {}) {
  const abertas = [...conexoes.values()].filter((c) => c.sock);
  for (const c of abertas) {
    c.desejada = false;
    try { c.sock?.end?.(undefined); } catch { /* já caiu */ }
  }
  await Promise.race([Promise.all(abertas.flatMap((c) => [...c.gravando])), new Promise((r) => { setTimeout(r, ms).unref(); })]);
}

const QR_SIMULADOR = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 28 28">
<rect width="28" height="28" fill="#fff"/>${Array.from({ length: 160 }, (_, i) => { const x = (i * 7) % 24 + 2; const y = Math.floor((i * 11) % 24) + 2; return (x * y + i) % 3 ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''; }).join('')}
<rect x="1" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="20" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="1" y="20" width="7" height="7" fill="none" stroke="#000"/>
<rect x="7" y="11" width="14" height="6" fill="#fff"/><text x="14" y="15.3" font-size="3" text-anchor="middle" font-family="sans-serif">SIMULADOR</text></svg>`)}`;
