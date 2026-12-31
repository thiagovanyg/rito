// Rito de mentira para ver as TELAS do WhatsApp por QR Code, sem WhatsApp e sem internet: no lugar da biblioteca entra o
// testes/baileys-falso.mjs, e as fotos de perfil são desenhos feitos aqui. Só roda no banco local de desenvolvimento.
//
// Em três terminais, todos com dados inventados:
//   BANCO_LOCAL_PORTA=5443 npm run banco-local
//   DATABASE_URL='postgres://postgres@127.0.0.1:5443/postgres?sslmode=disable' DB_PAPEL=rito_app npm run seed
//   PORT=3110 DATABASE_URL='...' DB_PAPEL=rito_app WA_QR_PESSOAL=1 WA_PASTA=$(mktemp -d) WA_MIDIA_PASTA=$(mktemp -d) node testes/servidor-de-telas.mjs
// e o painel: VITE_API_TARGET=http://127.0.0.1:3110 npx vite --port 5183 --strictPort
//
// Comandos (digitados no terminal deste programa; "pasta" é conta-1 para a Organização, conta-1-n3 para o número 3):
//   abertas                              quais conexões existem
//   ler <pasta> <telefone>               o celular "leu o QR Code"
//   cair <pasta> [codigo]                derruba (401 = saiu no celular)
//   chega <pasta> <telefone> <nome>|<texto>   chega uma mensagem
//   foto <telefone> [cor]                o contato passa a ter foto de perfil
//   fotos                                busca as fotos agora, sem esperar o ritmo
//   travar <pasta>                       o WhatsApp deixa de confirmar a saída daquele aparelho
import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { falso } from './baileys-falso.mjs';

function recusar(motivo) { console.error(`Não vou subir: ${motivo}`); process.exit(1); }
let banco;
try { banco = new URL(process.env.DATABASE_URL); } catch { recusar('falta DATABASE_URL.'); }
if (banco.hostname !== '127.0.0.1' || banco.port !== '5443') recusar('o banco precisa ser o local de telas, em 127.0.0.1:5443.');
if (!process.env.WA_PASTA || !process.env.WA_MIDIA_PASTA) recusar('faltam WA_PASTA e WA_MIDIA_PASTA (pastas temporárias).');
if (process.env.NODE_ENV === 'production') recusar('isto não é para produção.');
Object.assign(process.env, { WHATSAPP_PROVEDOR: 'qr', IA_PROVEDOR: 'nenhum' });

registerHooks({
  resolve(nome, contexto, proximo) {
    return nome === 'baileys' ? { url: new URL('./baileys-falso.mjs', import.meta.url).href, shortCircuit: true } : proximo(nome, contexto);
  },
});
falso.varios = true;

// ---------- fotos inventadas: um boneco simples (cabeça e ombros) sobre uma cor ----------
function boneco([r, g, b]) {
  const L = 96;
  const linhas = Buffer.alloc(L * (L * 3 + 1));
  for (let y = 0; y < L; y++) {
    for (let x = 0; x < L; x++) {
      const figura = (x - 48) ** 2 + (y - 36) ** 2 < 17 ** 2 || ((x - 48) / 33) ** 2 + ((y - 94) / 34) ** 2 < 1;
      linhas.set(figura ? [245, 240, 230] : [r, g, b], y * (L * 3 + 1) + 1 + x * 3);
    }
  }
  const bloco = (tipo, dados) => {
    const corpo = Buffer.concat([Buffer.from(tipo), dados]);
    const n = Buffer.alloc(8); n.writeUInt32BE(dados.length, 0); n.writeUInt32BE(zlib.crc32(corpo), 4);
    return Buffer.concat([n.subarray(0, 4), corpo, n.subarray(4)]);
  };
  const cab = Buffer.alloc(13); cab.writeUInt32BE(L, 0); cab.writeUInt32BE(L, 4); cab.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', cab), bloco('IDAT', zlib.deflateSync(linhas)), bloco('IEND', Buffer.alloc(0))]);
}
const CORES = { verde: [46, 125, 90], azul: [52, 88, 140], vinho: [128, 52, 72], ocre: [176, 128, 48], cinza: [90, 94, 104] };
const fotos = new Map();
const fetchDeVerdade = globalThis.fetch;
globalThis.fetch = (u, opcoes) => {
  const url = new URL(u instanceof Request ? u.url : u);
  if (url.hostname.endsWith('.whatsapp.net')) return Promise.resolve(fotos.has(url.href) ? new Response(fotos.get(url.href)) : new Response('', { status: 404 }));
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') return fetchDeVerdade(u, opcoes);
  return Promise.reject(new Error(`sem internet nas telas: ${url.hostname}`));
};

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = await import('../src/db.js');
db.abrirBanco();
await db.ajustarConexoesDoBancoLocal?.();
await (await import('../src/migrar.js')).migrar(path.join(API, 'migracoes'));
const porta = Number(process.env.PORT) || 3110;
const servidor = (await import('../server.js')).criarServidor().listen(porta, '127.0.0.1', () => console.log(`Rito de telas em http://127.0.0.1:${porta}`));
const wa = await import('../src/whatsapp.js');
const atendimento = await import('../src/atendimento.js');
const rotina = await import('../src/wa-fotos.js');
await wa.iniciarWhatsapp(atendimento.receber, atendimento.registrarDoCelular, atendimento.registrarEdicao);
(await import('../src/wa-lixeira.js')).iniciarLixeira();
rotina.iniciarFotos();

async function sair() {
  rotina.pararFotos();
  await wa.pausarWhatsapp({ ms: 1000 });
  servidor.close();
  await db.fecharBanco();
  process.exit(0);
}
process.on('SIGTERM', sair);
process.on('SIGINT', sair);

const COMANDOS = {
  abertas: () => console.log(falso.abertas().map((s) => `${s.pasta}${s.user ? ` (${s.user.id.split(':')[0]})` : ' (esperando o QR)'}`).join(', ') || 'nenhuma'),
  ler: ([pasta, fone]) => falso.da(pasta).ler(fone),
  cair: ([pasta, codigo]) => falso.da(pasta).cair(Number(codigo) || 428),
  chega: ([pasta, fone, ...resto]) => {
    const [nome, texto] = resto.join(' ').split('|');
    falso.da(pasta).chega({ key: { remoteJid: `${fone}@s.whatsapp.net`, fromMe: false, id: `TL${crypto.randomBytes(6).toString('hex').toUpperCase()}` }, pushName: nome.trim(),
      messageTimestamp: Math.floor(Date.now() / 1000), message: { conversation: (texto ?? 'oi').trim() } });
  },
  foto: ([fone, cor]) => {
    const url = `https://pps.whatsapp.net/v/${fone}-${Date.now()}.png`;
    fotos.set(url, boneco(CORES[cor] ?? CORES.cinza));
    falso.fotos.set(`${fone}@s.whatsapp.net`, url);
  },
  fotos: async () => { for (let i = 0; i < 30; i++) { rotina.esquecerRitmo(); await rotina.passoDasFotos(); } },
  travar: ([pasta]) => { falso.da(pasta).logout = async () => { throw new Error('sem resposta'); }; },
  sair,
};
readline.createInterface({ input: process.stdin }).on('line', async (linha) => {
  const [comando, ...resto] = linha.trim().split(/\s+/);
  if (!comando) return;
  try {
    if (!COMANDOS[comando]) throw new Error('comando desconhecido');
    await COMANDOS[comando](resto);
    console.log(`ok: ${linha.trim()}`);
  } catch (e) { console.log(`erro em "${linha.trim()}": ${e.message}`); }
});
