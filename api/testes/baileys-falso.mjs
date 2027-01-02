// "Baileys" de mentira para os testes do WhatsApp por QR: nada sai do computador e nenhuma credencial é lida.
// O teste troca o import('baileys') por este arquivo (module.registerHooks) e controla o que "chega" por `falso`.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
// a cifra das edições é a de verdade (só conta, sem rede): foi o que o teste com edição "aberta" não pegou
import { decryptMessageAddon, getMessageAddonEnvelope, getMessageSecret } from '../node_modules/baileys/lib/Utils/message-addon.js';

export { decryptMessageAddon, getMessageAddonEnvelope, getMessageSecret };

export const falso = {
  sock: null,             // o último socket criado
  enviados: [],           // tudo o que o Rito mandou enviar: { jid, conteudo, id }
  arquivos: new Map(),    // id da mensagem → Buffer (ou Error: o download falha)
  baixados: [],           // ids baixados
  antesDeBaixar: null,    // async (id): segura o download, para testar o que acontece no meio
  presencas: [],          // "digitando…": { jid, tipo }, na ordem
  aoDigitar: null,        // async ({ jid, tipo }): roda no meio do aviso de "digitando…" (pode falhar)
  eco: 'antes',           // o Baileys devolve o envio próprio como 'append': 'antes' ou 'depois' de sendMessage responder, ou 'nao'
  falhaAoEnviar: null,    // Error: o próximo sendMessage falha
  telefoneDoLid: {},      // '...@lid' → '55...@s.whatsapp.net'
  fotos: new Map(),       // jid → endereço da foto de perfil, ou Error (sem foto, escondida, falha); sem nada: undefined
  fotosPedidas: [],       // { pasta, jid }, na ordem

  // Vários celulares (testes/wa-varias-sessoes.test.js). Ligado: cada conexão usa a PASTA dela. Com creds.json (inventado) ela
  // abre no telefone guardado ali; sem ele, pede QR até o teste chamar sock.ler(telefone).
  varios: false,
  socks: [],              // todos os criados, na ordem
  segurarAbertura: null,  // async (pasta): segura a leitura das credenciais (a abertura fica no meio)
  aoAbrir: null,          // (sock): logo depois de abrir, no mesmo fio de quem pediu a conexão (como a biblioteca de verdade)
  naoAbrir: null,         // (pasta) => true: a conexão com sessão salva não chega a abrir
  da(pasta) { return falso.socks.findLast((s) => s.pasta === pasta) || null; },
  abertas() { return falso.socks.filter((s) => !s.encerrado); },
};

export const generateMessageIDV2 = () => `3EB0${crypto.randomBytes(9).toString('hex').toUpperCase()}`;
export const useMultiFileAuthState = async (dir) => {
  if (!falso.varios) return { state: {}, saveCreds: async () => {} };
  await falso.segurarAbertura?.(path.basename(dir));
  return { state: { dir }, saveCreds: async () => { if (fs.existsSync(dir)) fs.appendFileSync(path.join(dir, 'salvas.txt'), 'x'); } };
};
export const DisconnectReason = { loggedOut: 401 };
export const Browsers = { ubuntu: (nome) => ['Ubuntu', nome, '1'] };

export function makeWASocket({ auth } = {}) {
  const ev = new EventEmitter();
  const emitir = ev.emit.bind(ev);
  const sock = {
    ev,
    user: { id: '559230001000:7@s.whatsapp.net', lid: '777000:7@lid', name: 'Escritório de Teste' },
    signalRepository: { lidMapping: { getPNForLID: async (lid) => falso.telefoneDoLid[lid] || null } },
    async sendMessage(jid, conteudo, opcoes = {}) {
      if (falso.falhaAoEnviar) { const e = falso.falhaAoEnviar; falso.falhaAoEnviar = null; throw e; }
      const id = opcoes.messageId || generateMessageIDV2();
      falso.enviados.push({ jid, conteudo, id, ...(falso.varios ? { pasta: sock.pasta } : {}) });
      const m = { key: { remoteJid: jid, fromMe: true, id }, message: conteudo.text ? { extendedTextMessage: { text: conteudo.text } } : { imageMessage: { caption: conteudo.caption } },
        messageTimestamp: Math.floor(Date.now() / 1000) };
      m.message.messageContextInfo = { messageSecret: crypto.randomBytes(32) };
      falso.enviados.at(-1).chave = m.message.messageContextInfo.messageSecret;
      // edição: o envelope não é mensagem nova, e a troca do texto volta como 'messages.update' na chave da original
      if (conteudo.edit) m.message = { protocolMessage: { type: 14, key: conteudo.edit, editedMessage: m.message } };
      const eco = () => {
        ev.emit('messages.upsert', { messages: [m], type: 'append' });
        if (conteudo.edit) ev.emit('messages.update', [{ key: { ...m.key, id: conteudo.edit.id }, update: { message: { editedMessage: { message: m.message.protocolMessage.editedMessage } }, messageTimestamp: m.messageTimestamp } }]);
      };
      if (falso.eco === 'antes') { eco(); await new Promise((r) => setTimeout(r, 60)); }
      if (falso.eco === 'depois') setTimeout(eco, 20);
      return m;
    },
    async sendPresenceUpdate(tipo, jid) { falso.presencas.push({ jid, tipo }); await falso.aoDigitar?.({ jid, tipo }); },
    async updateMediaMessage(m) { return m; },
    async profilePictureUrl(jid) {
      falso.fotosPedidas.push({ pasta: sock.pasta ?? null, jid });
      const f = falso.fotos.get(jid);
      if (f instanceof Error) throw f;
      return f;
    },
    async logout() { sock.saiu = (sock.saiu || 0) + 1; },
    end() { if (sock.encerrado && falso.varios) return; sock.encerrado = true; sock.guardados = []; ev.emit('connection.update', { connection: 'close' }); },
  };
  falso.sock = sock;
  if (falso.varios) return variosCelulares(sock, auth.dir, emitir);
  setImmediate(() => ev.emit('connection.update', { connection: 'open' }));
  return sock;
}

function variosCelulares(sock, dir, emitir) {
  const creds = path.join(dir, 'creds.json');
  const usuario = (fone) => ({ id: `${fone}:7@s.whatsapp.net`, lid: `9${fone}:7@lid`, name: `Celular ${fone.slice(-4)}` });
  Object.assign(sock, {
    pasta: path.basename(dir), user: undefined, guardados: [],
    // o celular leu o QR: grava as credenciais e o WhatsApp manda reiniciar (515), como de verdade
    ler(fone) {
      fs.writeFileSync(creds, JSON.stringify({ ficticio: true, fone }));
      emitir('creds.update', {});
      emitir('connection.update', { isNewLogin: true });
      sock.cair(515);
    },
    cair(codigo) { sock.encerrado = true; emitir('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: codigo } } } }); },
    abrir(fone) { sock.user = usuario(fone); emitir('connection.update', { connection: 'open' }); },
    pedirQr() { emitir('connection.update', { qr: `QR-${sock.pasta}-${crypto.randomBytes(4).toString('hex')}` }); },
    // chega do WhatsApp; guardar: a biblioteca já deu como entregue, mas ainda segura (só solta no flush)
    chega(m, { type = 'notify', guardar = false } = {}) { const x = { messages: [m].flat(), type }; if (guardar) sock.guardados.push(x); else emitir('messages.upsert', x); },
  });
  sock.ev.flush = () => { for (const x of sock.guardados.splice(0)) emitir('messages.upsert', x); return true; };
  falso.socks.push(sock);
  setImmediate(() => {
    if (sock.encerrado) return;
    if (!fs.existsSync(creds)) sock.pedirQr();
    else if (!falso.naoAbrir?.(sock.pasta)) { sock.abrir(JSON.parse(fs.readFileSync(creds, 'utf8')).fone); falso.aoAbrir?.(sock); }
  });
  return sock;
}

export async function downloadMediaMessage(m) {
  await falso.antesDeBaixar?.(m.key.id);
  falso.baixados.push(m.key.id);
  const a = falso.arquivos.get(m.key.id);
  if (a instanceof Error) throw a;
  if (!a) throw new Error('arquivo não encontrado');
  return a;
}
