// A consulta ao DJEN nunca usa IPv6, nem com o IPv4 lento ou fora do ar. Um servidor "armadilha" em IPv6, na mesma porta,
// responde na hora e conta as visitas: qualquer passagem por ele reprova o teste. Sem banco e sem internet.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { buscarIpv4 } from '../src/rede-ipv4.js';

process.env.DJEN_INTERVALO_MS = '0';
process.env.DJEN_TEMPO_LIMITE_MS = '700';

let v4, v6, porta, semIpv6 = false;
let visitasV4 = 0, visitasV6 = 0;
let responderV4;
const VAZIO = JSON.stringify({ status: 'success', message: 'Sucesso', count: 0, items: [] });

// DNS de mentira: o nome tem os dois endereços, com o IPv6 na frente (como o DJEN no nosso servidor)
const dnsFalso = (ip4) => (_host, opcoes, cb) => {
  const todos = [{ address: '::1', family: 6 }, { address: ip4, family: 4 }].filter((e) => !opcoes.family || e.family === opcoes.family);
  if (opcoes.all) cb(null, todos); else cb(null, todos[0].address, todos[0].family);
};
const url = () => `http://djen.teste:${porta}/`;

before(async () => {
  v4 = http.createServer((q, r) => { visitasV4++; responderV4(q, r); });
  await new Promise((ok) => v4.listen(0, '127.0.0.1', ok));
  porta = v4.address().port;
  v6 = http.createServer((_q, r) => { visitasV6++; r.end('ipv6'); });
  await new Promise((ok) => { v6.once('error', () => { semIpv6 = true; ok(); }); v6.listen({ port: porta, host: '::1', ipv6Only: true }, ok); });
});
after(() => { for (const s of [v4, v6]) { s.closeAllConnections(); s.close(); } });
beforeEach(() => { visitasV4 = 0; visitasV6 = 0; responderV4 = (_q, r) => r.end('ipv4'); });

// Sem a trava, o mesmo cenário cai no IPv6: prova de que a armadilha funciona
const semTrava = (ip4) => new Promise((ok, erro) => {
  http.get(url(), { lookup: dnsFalso(ip4), agent: false, autoSelectFamily: true }, (r) => { r.setEncoding('utf8'); r.once('data', ok); }).on('error', erro);
});

test('conferência da armadilha: a conexão comum do Node vai para o IPv6', async (t) => {
  if (semIpv6) return t.skip('máquina sem IPv6');
  assert.equal(await semTrava('127.0.0.1'), 'ipv6');
  assert.equal(await semTrava('192.0.2.1'), 'ipv6');
  assert.equal(visitasV6, 2);
});

test('com os dois endereços disponíveis, usa o IPv4', async () => {
  const r = await buscarIpv4(url(), { lookup: dnsFalso('127.0.0.1') });
  assert.equal(await r.text(), 'ipv4');
  assert.deepEqual([visitasV4, visitasV6], [1, 0]);
});

test('IPv4 que demora a responder: espera por ele, sem passar pelo IPv6', async () => {
  responderV4 = (_q, r) => setTimeout(() => r.end('ipv4 devagar'), 600); // mais que os 250 ms em que o Node trocaria
  const r = await buscarIpv4(url(), { lookup: dnsFalso('127.0.0.1'), signal: AbortSignal.timeout(5000) });
  assert.equal(await r.text(), 'ipv4 devagar');
  assert.deepEqual([visitasV4, visitasV6], [1, 0]);
});

test('IPv4 que não conecta: dá erro, sem passar pelo IPv6', async () => {
  // 192.0.2.1 é reservado para exemplos: ninguém atende (demora até o limite, ou a rede recusa na hora)
  await assert.rejects(buscarIpv4(url(), { lookup: dnsFalso('192.0.2.1'), signal: AbortSignal.timeout(800) }));
  // endereço local sem ninguém nesta porta: conexão recusada
  await assert.rejects(buscarIpv4(url(), { lookup: dnsFalso('127.0.0.2') }), /ECONNREFUSED/);
  assert.equal(visitasV6, 0);
});

test('nome que só tem IPv6, ou IPv6 escrito na URL: dá erro, não conecta', async () => {
  const soV6 = (_h, o, cb) => (o.family === 4 ? cb(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })) : cb(null, '::1', 6));
  await assert.rejects(buscarIpv4(url(), { lookup: soV6 }), /ENOTFOUND/);
  await assert.rejects(buscarIpv4(`http://[::1]:${porta}/`), /IPv6/);
  assert.equal(visitasV6, 0);
});

test('DJEN: consulta e certidão usam a conexão só IPv4 por padrão', async () => {
  const { consultarComunicacoes, baixarCertidao, ErroDjen } = await import('../src/djen.js');
  const filtro = { numeroOab: '1', ufOab: 'AM', inicio: '2026-12-20', fim: '2026-12-21' };
  const antes = process.env.DJEN_URL;
  try {
    process.env.DJEN_URL = `http://[::1]:${porta}`; // se usassem o fetch comum, chegariam à armadilha
    await assert.rejects(consultarComunicacoes(filtro), (e) => e instanceof ErroDjen && e.temporario && /IPv6/.test(e.message));
    await assert.rejects(baixarCertidao('h1'), (e) => e instanceof ErroDjen && e.temporario && /IPv6/.test(e.message));
    assert.equal(visitasV6, 0);
    process.env.DJEN_URL = `http://127.0.0.1:${porta}`;
    responderV4 = (_q, r) => r.end(VAZIO);
    assert.equal((await consultarComunicacoes(filtro)).completo, true);
  } finally { process.env.DJEN_URL = antes; }
});

test('DJEN lento (sem resposta, ou parado no meio dela) vira "tempo esgotado" e fica para depois', async () => {
  const { consultarComunicacoes, baixarCertidao, ErroDjen } = await import('../src/djen.js');
  const filtro = { numeroOab: '1', ufOab: 'AM', inicio: '2026-12-20', fim: '2026-12-21' };
  const lento = (e) => e instanceof ErroDjen && e.temporario && /tempo esgotado/.test(e.message);
  const antes = process.env.DJEN_URL;
  try {
    process.env.DJEN_URL = `http://127.0.0.1:${porta}`;
    for (const parado of [() => {}, (_q, r) => { r.write('{"status":'); }]) {
      responderV4 = parado;
      await assert.rejects(consultarComunicacoes(filtro), lento);
      await assert.rejects(baixarCertidao('h1'), lento);
    }
    assert.equal(visitasV6, 0);
  } finally { process.env.DJEN_URL = antes; }
});
