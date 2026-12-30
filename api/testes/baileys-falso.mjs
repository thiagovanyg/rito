// "Baileys" de mentira para os testes do WhatsApp por QR: nada sai do computador e nenhuma credencial é lida.
// O teste troca o import('baileys') por este arquivo (module.registerHooks) e controla o que "chega" por `falso`.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
// a cifra das edições é a de verdade (só conta, sem rede): foi o que o teste com edição "aberta" não pegou
import { decryptMessageAddon, getMessageAddonEnvelope, getMessageSecret } from '../node_modules/baileys/lib/Utils/message-addon.js';

export { decryptMessageAddon, getMessageAddonEnvelope, getMessageSecret };

export const falso = {
  sock: null,             // o último socket criado
  enviados: [],           // tudo o que o Rito mandou enviar: { jid, conteudo, id }
  arquivos: new Map(),    // id da mensagem → Buffer (ou Error: o download falha)
  baixados: [],           // ids baixados
  antesDeBaixar: null,    // async (id): segura o download, para testar o que acontece no meio
  eco: 'antes',           // o Baileys devolve o envio próprio como 'append': 'antes' ou 'depois' de sendMessage responder, ou 'nao'
  falhaAoEnviar: null,    // Error: o próximo sendMessage falha
  telefoneDoLid: {},      // '...@lid' → '55...@s.whatsapp.net'
};

export const generateMessageIDV2 = () => `3EB0${crypto.randomBytes(9).toString('hex').toUpperCase()}`;
export const useMultiFileAuthState = async () => ({ state: {}, saveCreds: async () => {} });
export const DisconnectReason = { loggedOut: 401 };
export const Browsers = { ubuntu: (nome) => ['Ubuntu', nome, '1'] };

export function makeWASocket() {
  const ev = new EventEmitter();
  const sock = {
    ev,
    user: { id: '559230001000:7@s.whatsapp.net', lid: '777000:7@lid', name: 'Escritório de Teste' },
    signalRepository: { lidMapping: { getPNForLID: async (lid) => falso.telefoneDoLid[lid] || null } },
    async sendMessage(jid, conteudo, opcoes = {}) {
      if (falso.falhaAoEnviar) { const e = falso.falhaAoEnviar; falso.falhaAoEnviar = null; throw e; }
      const id = opcoes.messageId || generateMessageIDV2();
      falso.enviados.push({ jid, conteudo, id });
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
    async updateMediaMessage(m) { return m; },
    async logout() {},
    end() { sock.encerrado = true; ev.emit('connection.update', { connection: 'close' }); },
  };
  falso.sock = sock;
  setImmediate(() => ev.emit('connection.update', { connection: 'open' }));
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
