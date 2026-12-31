// WhatsApp, etapa 9, parte 1: fotos e PDFs no formato de cada provedor, resposta aos poucos, preços e o que cada modelo lê.
// Nenhuma chamada real: o fetch é falso e guarda o que sairia.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chamarModelo, PROVEDORES_AGENTE } from '../src/ia-provedores.js';
import { MODELOS_CLAUDE } from '../src/ia.js';
import { custoDoUso, custoEstimado, leituraDoModelo, precoConhecido, tokensDoUso } from '../src/ia-modelos.js';

const FOTO = { id: 'D1', tipo: 'imagem', mime: 'image/jpeg', base64: 'Rk9UTw==', rotulo: 'Arquivo D1 (foto)' };
const PDF = { id: 'D2', tipo: 'pdf', mime: 'application/pdf', base64: 'UERG', rotulo: 'Arquivo D2 (PDF)' };
const pedido = (extra = {}) => ({ sistema: 'S', usuario: 'U', esforco: 'medium', maxTokens: 1000, ...extra });
const cfg = (provedor, modelo) => ({ provedor, modelo, chave: 'TESTE', url: 'http://127.0.0.1:9', tempoMs: 5000 });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
// devolve o texto em pedaços que cortam linhas e letras acentuadas no meio, como na rede de verdade
const sse = (eventos) => {
  const b = Buffer.from(eventos.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''));
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < b.length; i += 7) c.enqueue(new Uint8Array(b.subarray(i, i + 7))); c.close(); } }));
};
function gravador(resposta) {
  const saidas = [];
  return { saidas, fn: async (url, o) => { saidas.push({ url, corpo: JSON.parse(o.body) }); return typeof resposta === 'function' ? resposta(o) : resposta; } };
}

test('Claude: foto e PDF em base64, com o rótulo antes e o texto por último', async () => {
  const g = gravador(json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 2 } }));
  const r = await chamarModelo(cfg('claude', 'claude-opus-5-6'), pedido({ anexos: [FOTO, PDF] }), g.fn);
  assert.equal(r.texto, 'ok');
  const c = g.saidas[0].corpo;
  assert.deepEqual(c.messages[0].content, [
    { type: 'text', text: FOTO.rotulo }, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: FOTO.base64 } },
    { type: 'text', text: PDF.rotulo }, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF.base64 } },
    { type: 'text', text: 'U' }]);
  assert.equal(c.output_config.effort, 'medium');
  assert.equal(c.fallbacks, 'default');
  assert.ok(!('tools' in c), 'o agente não recebe ferramenta nenhuma');
});

test('ChatGPT: foto e PDF no formato dele, sem o nome verdadeiro do arquivo', async () => {
  const g = gravador(json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
  await chamarModelo(cfg('openai', 'gpt-6.2-sol'), pedido({ anexos: [FOTO, PDF] }), g.fn);
  assert.deepEqual(g.saidas[0].corpo.messages[1].content, [
    { type: 'text', text: FOTO.rotulo }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,Rk9UTw==' } },
    { type: 'text', text: PDF.rotulo }, { type: 'file', file: { filename: 'D2.pdf', file_data: 'data:application/pdf;base64,UERG' } },
    { type: 'text', text: 'U' }]);
});

test('sem anexos, o pedido dos agentes de hoje não muda', async () => {
  const c = gravador(json({ stop_reason: 'end_turn', content: [] }));
  await chamarModelo(cfg('claude', 'claude-opus-5-5'), pedido(), c.fn);
  assert.deepEqual(c.saidas[0].corpo, { model: 'claude-opus-5-5', max_tokens: 1000, system: 'S', messages: [{ role: 'user', content: 'U' }],
    thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, fallbacks: 'default' });
  const o = gravador(json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
  await chamarModelo(cfg('openai', 'gpt-5-mini'), pedido(), o.fn);
  assert.deepEqual(o.saidas[0].corpo, { model: 'gpt-5-mini', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], max_completion_tokens: 1000 });
});

test('modelo que só lê texto recusa foto e PDF antes de enviar qualquer coisa', async () => {
  for (const [p, m] of [['gemini', 'gemini-2.5-pro'], ['deepseek', 'x'], ['grok', 'x'], ['ollama', 'x'], ['openai', 'gpt-5-mini'], ['claude', 'claude-inventado']]) {
    for (const a of [FOTO, PDF]) {
      const g = gravador(json({}));
      await assert.rejects(chamarModelo(cfg(p, m), pedido({ anexos: [a] }), g.fn), (e) => e.semEnvio === true && /não lê fotos nem PDFs/.test(e.message));
      assert.equal(g.saidas.length, 0, `${p}: nada saiu`);
    }
  }
});

test('resposta aos poucos: junta o texto, com o uso do fim; recusa, corte e queda no meio', async () => {
  const inicio = { type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } };
  const letra = (t) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } });
  const fim = (motivo) => [{ type: 'message_delta', delta: { stop_reason: motivo }, usage: { output_tokens: 50 } }, { type: 'message_stop' }];
  const claude = (ev) => { const g = gravador(sse(ev)); return chamarModelo(cfg('claude', 'claude-opus-5-6'), pedido({ fluxo: true }), g.fn).then((r) => ({ ...r, corpo: g.saidas[0].corpo })); };
  const r = await claude([inicio, letra('rescisão '), { type: 'ping' }, letra('não paga'), ...fim('end_turn')]);
  assert.equal(r.texto, 'rescisão não paga');
  assert.equal(r.corpo.stream, true);
  assert.deepEqual(r.uso, { input_tokens: 100, output_tokens: 50 });
  assert.equal((await claude([inicio, letra('x'), ...fim('refusal')])).recusou, true);
  assert.equal((await claude([inicio, letra('x'), ...fim('max_tokens')])).parou, 'max_tokens');
  await assert.rejects(claude([inicio, letra('x')]), /interrompida antes do fim/);
  await assert.rejects(claude([inicio, { type: 'error', error: { type: 'overloaded_error' } }]), /sobrecarregado/);

  const gpt = (ev) => { const g = gravador(sse(ev)); return chamarModelo(cfg('openai', 'gpt-6.2-sol'), pedido({ fluxo: true }), g.fn).then((x) => ({ ...x, corpo: g.saidas[0].corpo })); };
  const parte = (t, f = null) => ({ choices: [{ delta: { content: t }, finish_reason: f }] });
  const o = await gpt([parte('demissão '), parte('em março'), parte('', 'stop'), { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } }, '[DONE]']);
  assert.equal(o.texto, 'demissão em março');
  assert.deepEqual(o.corpo.stream_options, { include_usage: true });
  assert.deepEqual(o.uso, { prompt_tokens: 7, completion_tokens: 3 });
  assert.equal((await gpt([parte('x', 'length')])).parou, 'max_tokens');
  await assert.rejects(gpt([parte('x')]), /interrompida antes do fim/);
});

test('cancelar no meio para a chamada; erro do provedor traz o código para saber se foi cobrado', async () => {
  const c = new AbortController();
  const espera = chamarModelo(cfg('claude', 'claude-opus-5-6'), pedido({ sinal: c.signal }), (u, o) => new Promise((ok, erro) => o.signal.addEventListener('abort', () => erro(o.signal.reason))));
  c.abort();
  await assert.rejects(espera);
  await assert.rejects(chamarModelo(cfg('claude', 'claude-opus-5-6'), pedido(), async () => json({}, 429)), (e) => e.http === 429);
  await assert.rejects(chamarModelo(cfg('openai', 'gpt-6.2-sol'), pedido(), async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }), (e) => e.semEnvio === true);
  await assert.rejects(chamarModelo(cfg('openai', 'gpt-6.2-sol'), pedido(), async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }), (e) => !e.semEnvio);
});

test('o que cada modelo lê: desconhecido é só texto; os novos do Claude estão na lista', () => {
  for (const m of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
    assert.ok(MODELOS_CLAUDE[m] && PROVEDORES_AGENTE.claude.modelos.includes(m));
    assert.deepEqual(leituraDoModelo('claude', m), { imagens: true, pdf: true });
  }
  for (const [p, m] of [['claude', 'outro'], ['gemini', 'gemini-2.5-pro'], ['constructor', 'x'], ['claude', 'constructor']]) assert.deepEqual(leituraDoModelo(p, m), { imagens: false, pdf: false });
});

test('custo: pelo uso real, com cada tentativa cobrada; preço desconhecido é nulo, nunca zero', () => {
  const perto = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  perto(custoDoUso('claude', 'claude-opus-5-6', { input_tokens: 1e6, output_tokens: 1e5 }), 4 + 2);
  perto(custoDoUso('claude', 'claude-sonnet-5-6', { input_tokens: 0, cache_read_input_tokens: 1e6, cache_creation_input_tokens: 1e6, output_tokens: 0 }), 0.1 + 2.5);
  const duas = { input_tokens: 1, output_tokens: 1, iterations: [{ model: 'claude-opus-5-6', input_tokens: 1e6, output_tokens: 0 }, { model: 'claude-opus-4-8', input_tokens: 1e6, output_tokens: 1e5 }] };
  perto(custoDoUso('claude', 'claude-opus-5-6', duas), 4 + 5 + 2.5);
  assert.deepEqual(tokensDoUso('claude', duas), { entrada: 2e6, saida: 1e5 });
  assert.equal(custoDoUso('claude', 'claude-opus-5-6', { iterations: [{ model: 'novo', input_tokens: 5 }] }), null);
  perto(custoDoUso('openai', 'gpt-6.2-sol', { prompt_tokens: 2e5, prompt_tokens_details: { cached_tokens: 1e5 }, completion_tokens: 1e5 }), 0.2 + 0.01 + 1);
  perto(custoDoUso('openai', 'gpt-6.2-sol', { prompt_tokens: 3e5, completion_tokens: 1e5 }), 0.6 * 2 + 1 * 1.5);
  for (const f of [() => custoDoUso('gemini', 'gemini-2.5-pro', { promptTokenCount: 5 }), () => custoDoUso('claude', 'claude-opus-5-6', null), () => custoEstimado('grok', 'x', { letras: 10, saida: 10 })]) assert.equal(f(), null);
  assert.equal(custoDoUso('ollama', 'x', null), 0);
  assert.equal(precoConhecido('deepseek', 'x'), false);
  assert.ok(custoEstimado('claude', 'claude-opus-5-6', { letras: 25000, fotos: 2, paginas: 3, saida: 16000 }) > 0.35);
});
