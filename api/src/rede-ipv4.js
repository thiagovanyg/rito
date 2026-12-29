// Busca na internet usando SÓ IPv4 (GET, sem seguir redirecionamento). Devolve uma Response, como o fetch.
// O fetch do Node não serve: com IPv4 e IPv6 disponíveis, ele passa para o outro quando o primeiro demora 250 ms a conectar.
// O DJEN recusa (HTTP 403) quem parece estar fora do Brasil, e o IPv6 de um servidor brasileiro pode estar cadastrado em
// outro país. Aqui não há reserva: IPv4 lento ou fora do ar vira erro, e a rotina tenta de novo mais tarde.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

export function buscarIpv4(url, { headers = {}, signal, lookup } = {}) {
  return new Promise((ok, erro) => {
    const u = new URL(url);
    // endereço IPv6 escrito direto na URL não passa pelo DNS: o family: 4 não o barraria
    if (net.isIPv6(u.hostname.replace(/^\[|\]$/g, ''))) throw new Error('endereço IPv6 não é usado aqui');
    signal?.throwIfAborted();
    let res;
    // o motivo do corte (ex.: TimeoutError) chega a quem pediu, também se a resposta parar no meio
    const cortar = () => { res?.destroy(signal.reason); req.destroy(signal.reason); };
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      headers: { 'User-Agent': 'Rito', ...headers },
      family: 4, autoSelectFamily: false, // só endereços IPv4, sem corrida com o IPv6
      agent: false, // conexão nova: não reaproveita uma aberta por outra parte do sistema
      ...(lookup ? { lookup } : {}),
    }, (r) => {
      res = r;
      try {
        const cab = new Headers();
        for (let i = 0; i < r.rawHeaders.length; i += 2) cab.append(r.rawHeaders[i], r.rawHeaders[i + 1]);
        const semCorpo = [204, 205, 304].includes(r.statusCode);
        if (semCorpo) r.resume();
        ok(new Response(semCorpo ? null : Readable.toWeb(r), { status: r.statusCode, headers: cab }));
      } catch (e) { r.destroy(); erro(e); }
    });
    signal?.addEventListener('abort', cortar, { once: true });
    req.on('close', () => signal?.removeEventListener('abort', cortar));
    req.on('error', erro);
    req.end();
  });
}
