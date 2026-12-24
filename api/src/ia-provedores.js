// IA dos agentes (E11): cada agente escolhe o provedor. Uma chave por provedor e por escritório (cifrada), o aceite do
// dono POR provedor (o do Claude não vale para o DeepSeek) e uma única função de chamada, `chamarModelo`.
// Tudo por HTTP, sem SDK. Coisas só do Claude (pensamento adaptativo, esforço, "refusal") ficam em `chamarClaude`.
// Quem manda texto para cá já passou o conteúdo pelo sigilo (ocultar); aqui só se trata de provedor, chave e rede.
import dns from 'node:dns/promises';
import net from 'node:net';
import { linha, query, ctx } from './db.js';
import { falha } from './http.js';
import { cifrar, decifrar, CONTEXTO, podeGuardarSegredos } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';
import { chamarClaude, falhaHttp, json, lerIa, iaDoAmbiente, MODELOS_CLAUDE } from './ia.js';
import { ipInterno } from './webhooks.js';
import { requisitar, ErroProvedor } from './wa-provedores.js';

const modoTeste = () => process.env.NODE_ENV !== 'production';

export const PROVEDORES_AGENTE = {
  claude: { nome: 'Claude (Anthropic)', nuvem: true, modelo: 'claude-opus-5-5', modelos: Object.keys(MODELOS_CLAUDE), url: 'https://api.anthropic.com/v1/messages',
    ondeChave: 'platform.claude.com' },
  openai: { nome: 'ChatGPT (OpenAI)', nuvem: true, modelo: 'gpt-5-mini', modelos: ['gpt-5', 'gpt-5-mini'], url: 'https://api.openai.com/v1/chat/completions',
    ondeChave: 'platform.openai.com' },
  gemini: { nome: 'Gemini (Google)', nuvem: true, modelo: 'gemini-2.5-flash', modelos: ['gemini-2.5-pro', 'gemini-2.5-flash'], ondeChave: 'aistudio.google.com',
    aviso: 'No plano gratuito o Google pode usar o conteúdo para melhorar os produtos dele.' },
  deepseek: { nome: 'DeepSeek', nuvem: true, modelo: 'deepseek-chat', modelos: ['deepseek-chat', 'deepseek-reasoner'], url: 'https://api.deepseek.com/chat/completions',
    ondeChave: 'platform.deepseek.com',
    aviso: 'Atenção: os dados enviados ao DeepSeek vão para servidores na China. O sigilo continua valendo (CPF, nomes e contatos viram marcadores antes de sair), mas pense bem antes de autorizar.' },
  grok: { nome: 'Grok (xAI)', nuvem: true, modelo: 'grok-4', modelos: ['grok-4', 'grok-3-mini'], url: 'https://api.x.ai/v1/chat/completions', ondeChave: 'console.x.ai' },
  ollama: { nome: 'Ollama (no próprio servidor)', nuvem: false, modelo: 'qwen3:4b', modelos: ['qwen3:4b', 'qwen3:8b'], semChave: true },
  compativel: { nome: 'Outra compatível com ChatGPT', nuvem: true, modelo: '', modelos: [], precisaUrl: true,
    aviso: 'Informe o endereço da API (https://…/v1). Só o responsável pelo escritório define o endereço e a chave.' },
};
export const IDS_PROVEDOR = Object.keys(PROVEDORES_AGENTE);

export function modeloValido(provedor, modelo) {
  const m = String(modelo || '').trim();
  if (provedor === 'claude') return Object.keys(MODELOS_CLAUDE).includes(m);
  return /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/.test(m);
}

// ---------- endereço do provedor "compatível" ----------
/** https obrigatório, sem usuário/senha, sem IP interno (localhost, rede privada, link-local, metadados de nuvem). */
export async function validarUrlCompativel(valor) {
  let u;
  try { u = new URL(String(valor || '').trim()); } catch { falha(400, 'O endereço da API não parece um endereço válido (use https://…).'); }
  const liberadoTeste = modoTeste() && process.env.IA_COMPATIVEL_TESTE === '1';
  if (u.protocol !== 'https:' && !(liberadoTeste && u.protocol === 'http:')) falha(400, 'O endereço da API precisa começar com https://.');
  if (u.username || u.password) falha(400, 'O endereço da API não pode ter usuário e senha.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!liberadoTeste) {
    if (/^localhost$|\.local$|\.internal$/i.test(host)) falha(400, 'Esse endereço aponta para a própria máquina ou para a rede interna e não é permitido.');
    const ips = net.isIP(host) ? [host] : await dns.lookup(host, { all: true }).then((l) => l.map((x) => x.address)).catch(() => falha(400, 'Não consegui encontrar esse endereço na internet.'));
    if (ips.some((ip) => ipInterno(ip))) falha(400, 'Esse endereço aponta para a rede interna e não é permitido.');
  }
  u.hash = ''; u.search = '';
  return u.toString().replace(/\/+$/, '');
}

// ---------- configuração guardada ----------
const contaAtual = () => ctx()?.contaId;

/** Configuração pronta do provedor no escritório atual (dentro de comConta). Claude/ChatGPT/Gemini herdam a chave e o aceite
 *  que já existiam em Configurações › WhatsApp › IA quando a tela nova ainda não tem nada para aquele provedor. */
export async function lerProvedor(provedor) {
  if (!PROVEDORES_AGENTE[provedor]) falha(400, 'Provedor de IA desconhecido.');
  const p = PROVEDORES_AGENTE[provedor];
  const contaId = contaAtual();
  const salvo = await linha('SELECT * FROM ia_provedores WHERE provedor = $1', [provedor]);
  const cfg = { provedor, nuvem: p.nuvem, modelo: p.modelo, tempoMs: Number(process.env.IA_TEMPO_MS) || 120000,
    chave: salvo?.chave_cifrada ? decifrar(salvo.chave_cifrada, CONTEXTO.iaProvedor(contaId, provedor)) : null,
    chave_fim: salvo?.chave_fim || null, url: salvo?.url || null, aceite_nuvem: !!salvo?.aceite_nuvem, aceite_em: salvo?.aceite_em || null, origem: salvo ? 'agentes' : 'nenhuma' };
  if (provedor === 'ollama') { cfg.url = iaDoAmbiente('ollama').url; cfg.chave = null; cfg.aceite_nuvem = true; return cfg; }
  if (!salvo && ['claude', 'openai', 'gemini'].includes(provedor)) {
    const ia = await lerIa();
    if (ia.provedor === provedor) {
      Object.assign(cfg, { chave: ia.chave, chave_fim: ia.chave_fim, aceite_nuvem: !!ia.aceite_nuvem, origem: 'whatsapp_ia' });
    } else if (provedor === 'claude' && process.env.ANTHROPIC_API_KEY) cfg.chave = process.env.ANTHROPIC_API_KEY;
  }
  return cfg;
}

const mascara = (cfg) => (cfg.chave_fim ? `••••${cfg.chave_fim}` : cfg.chave ? '••••' : null);

export function apresentarProvedor(cfg) {
  const p = PROVEDORES_AGENTE[cfg.provedor];
  const temChave = !!cfg.chave;
  const completo = p.semChave || (temChave && (!p.precisaUrl || !!cfg.url));
  return { id: cfg.provedor, nome: p.nome, nuvem: p.nuvem, aviso: p.aviso || null, modelo_padrao: p.modelo, modelos: p.modelos, sem_chave: !!p.semChave,
    precisa_url: !!p.precisaUrl, onde_chave: p.ondeChave || null, chave: p.semChave ? null : mascara(cfg), url: p.precisaUrl ? cfg.url : null,
    aceite_nuvem: !p.nuvem || cfg.aceite_nuvem, pronto: completo && (!p.nuvem || cfg.aceite_nuvem) };
}

export async function listarProvedores() {
  const lista = [];
  for (const id of IDS_PROVEDOR) lista.push(apresentarProvedor(await lerProvedor(id)));
  return lista;
}

/** Só o dono (confere na API). `corpo`: { token, apagar_token, url, aceite_nuvem }. A auditoria nunca leva o valor da chave. */
export async function salvarProvedor(u, provedor, corpo, req) {
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório cadastra a chave e autoriza o envio de dados para uma IA.');
  const p = PROVEDORES_AGENTE[provedor];
  if (!p) falha(404, 'Provedor de IA desconhecido.');
  const contaId = u.conta_id;
  const atual = await linha('SELECT * FROM ia_provedores WHERE provedor = $1', [provedor]);
  let cifrada = atual?.chave_cifrada || null; let fim = atual?.chave_fim || null; let url = atual?.url || null;
  let aceite = !!atual?.aceite_nuvem; let aceiteEm = atual?.aceite_em || null; let aceitePor = atual?.aceite_por || null;
  const mudou = [];
  const token = corpo.token === undefined ? '' : String(corpo.token || '').trim();
  if (token) {
    if (p.semChave) falha(400, 'O Ollama roda no servidor e não usa chave.');
    if (token.length < 8 || token.length > 400 || /\s/.test(token)) falha(400, 'A chave parece errada (não pode ter espaços).');
    if (!podeGuardarSegredos()) falha(409, 'Defina RITO_CHAVE_SEGREDOS no servidor antes de guardar a chave.');
    cifrada = cifrar(token, CONTEXTO.iaProvedor(contaId, provedor)); fim = token.slice(-4); mudou.push('chave');
  }
  if (corpo.apagar_token === true && cifrada) { cifrada = null; fim = null; aceite = false; mudou.push('chave_apagada'); }
  if (corpo.url !== undefined) {
    if (!p.precisaUrl) falha(400, 'Só a IA "compatível com ChatGPT" tem endereço próprio.');
    const novo = await validarUrlCompativel(corpo.url);
    if (novo !== url) { url = novo; aceite = false; mudou.push('endereco'); } // trocar o destino exige novo aceite
  }
  if (corpo.aceite_nuvem !== undefined) {
    if (!p.nuvem) falha(400, 'O Ollama roda no próprio servidor: não precisa de autorização.');
    const quer = corpo.aceite_nuvem === true;
    if (quer && !cifrada && !(await lerProvedor(provedor)).chave) falha(400, 'Cadastre a chave antes de autorizar o envio de dados.');
    if (quer && p.precisaUrl && !url) falha(400, 'Informe o endereço da API antes de autorizar.');
    if (quer !== aceite) mudou.push(quer ? 'aceite' : 'aceite_retirado');
    aceite = quer; aceiteEm = quer ? new Date() : null; aceitePor = quer ? u.id : null;
  }
  await query(`INSERT INTO ia_provedores (provedor, chave_cifrada, chave_fim, url, aceite_nuvem, aceite_em, aceite_por, atualizado_em)
    VALUES ($1, $2, $3, $4, $5, $6, $7, now())
    ON CONFLICT (conta_id, provedor) DO UPDATE SET chave_cifrada = $2, chave_fim = $3, url = $4, aceite_nuvem = $5, aceite_em = $6, aceite_por = $7, atualizado_em = now()`,
  [provedor, cifrada, fim, url, aceite, aceiteEm, aceitePor]);
  if (mudou.length) {
    await registrarAuditoria({ usuario: u, acao: 'ia.provedor.alterar', entidade: 'ia_provedores', entidadeId: null,
      depois: { provedor, mudou, ...(url ? { endereco: url } : {}), chave_fim: fim }, req });
  }
  return apresentarProvedor(await lerProvedor(provedor));
}

/** Pronto para chamar? Devolve a configuração ou lança 409/403 com a explicação para quem usa. */
export async function provedorPronto(provedor) {
  const cfg = await lerProvedor(provedor);
  const p = PROVEDORES_AGENTE[provedor];
  if (p.precisaUrl && !cfg.url) falha(409, `${p.nome}: o responsável pelo escritório ainda não informou o endereço da API (Inteligência artificial › Agentes de IA › Provedores).`);
  if (!p.semChave && !cfg.chave) falha(409, `${p.nome}: ainda não há chave cadastrada. Peça ao responsável pelo escritório para cadastrar em Inteligência artificial › Agentes de IA › Provedores.`);
  if (p.nuvem && !cfg.aceite_nuvem) falha(403, `O responsável pelo escritório ainda não autorizou enviar dados para ${p.nome}.`);
  return cfg;
}

// ---------- chamada ----------
const urlTeste = (provedor) => (modoTeste() && process.env[`IA_URL_TESTE_${provedor.toUpperCase()}`]) || null;

function mensagemRede(e, nome) {
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return new Error(`${nome}: demorou demais para responder.`);
  if (e instanceof ErroProvedor) return new Error(`${nome}: ${e.message}`);
  if (e instanceof TypeError || /fetch failed|ECONNREFUSED|ENOTFOUND/.test(e.message)) return new Error(`${nome}: sem conexão com o serviço.`);
  return e;
}

/** Resposta do formato ChatGPT (OpenAI, DeepSeek, Grok e as compatíveis). */
function lerChatCompletions(j, nome) {
  const escolha = j?.choices?.[0];
  if (!escolha) throw new Error(`${nome}: a resposta veio sem texto.`);
  if (escolha.message?.refusal || escolha.finish_reason === 'content_filter') return { texto: '', recusou: true, parou: 'refusal', uso: j.usage || null };
  const texto = String(escolha.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return { texto, recusou: false, parou: escolha.finish_reason === 'length' ? 'max_tokens' : escolha.finish_reason || null, uso: j.usage || null };
}

/**
 * Chamada única para os agentes. Devolve { texto, recusou, parou ('max_tokens' = cortou), uso }. Recusa e corte são tratados
 * do jeito de cada provedor; quem chamou decide o que fazer (mensagem clara para a pessoa).
 */
export async function chamarModelo(cfg, { sistema, usuario, esforco = 'low', maxTokens = 4000, modelo = null }, fetchFn = fetch) {
  const p = PROVEDORES_AGENTE[cfg.provedor];
  const nome = p.nome;
  const m = modelo || cfg.modelo || p.modelo;
  if (!m) throw new Error(`${nome}: escolha o modelo do agente.`);
  try {
    if (cfg.provedor === 'claude') return await chamarClaude({ ...cfg, modelo: m }, { sistema, usuario, esforco, maxTokens, modelo: m }, fetchFn);

    if (cfg.provedor === 'gemini') {
      const base = urlTeste('gemini') || 'https://generativelanguage.googleapis.com/v1beta/models';
      const r = await fetchFn(`${base}/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.tempoMs),
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.chave },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: 'user', parts: [{ text: usuario }] }],
          generationConfig: { maxOutputTokens: maxTokens } }),
      });
      if (!r.ok) await falhaHttp(r, nome);
      const j = await json(r);
      if (j.promptFeedback?.blockReason) return { texto: '', recusou: true, parou: 'refusal', uso: j.usageMetadata || null };
      const c = j.candidates?.[0];
      if (!c) throw new Error(`${nome}: a resposta veio sem texto.`);
      if (c.finishReason === 'SAFETY' || c.finishReason === 'PROHIBITED_CONTENT') return { texto: '', recusou: true, parou: 'refusal', uso: j.usageMetadata || null };
      const texto = (c.content?.parts || []).map((x) => x.text || '').join('').trim();
      return { texto, recusou: false, parou: c.finishReason === 'MAX_TOKENS' ? 'max_tokens' : c.finishReason || null, uso: j.usageMetadata || null };
    }

    if (cfg.provedor === 'ollama') {
      const r = await fetchFn(`${urlTeste('ollama') || cfg.url}/api/chat`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.tempoMs), headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: m, stream: false, think: false, options: { temperature: 0.2, num_predict: maxTokens },
          messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] }),
      });
      if (!r.ok) await falhaHttp(r, nome);
      const j = await json(r);
      const texto = String(j?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      return { texto, recusou: false, parou: j.done_reason === 'length' ? 'max_tokens' : j.done_reason || null, uso: null };
    }

    // formato ChatGPT: openai, deepseek, grok e "compatível"
    const corpo = { model: m, messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }],
      ...(cfg.provedor === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }) };
    const cabecalhos = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.chave}` };
    if (cfg.provedor === 'compativel') {
      // endereço do dono: só https, sem IP interno (conferido também na conexão), sem seguir redirecionamento
      const base = urlTeste('compativel') || cfg.url;
      const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
      const r = await requisitar(url, { method: 'POST', headers: cabecalhos, corpo, prazoMs: cfg.tempoMs });
      if (r.status < 200 || r.status >= 300) {
        const motivo = r.status >= 300 && r.status < 400 ? 'o endereço mandou seguir para outro lugar (redirecionamento), o que o Rito não faz' : r.status === 401 || r.status === 403 ? 'chave inválida ou sem acesso ao modelo' : r.status === 429 ? 'limite de uso atingido' : r.status === 404 ? 'modelo ou endereço não encontrado' : `erro ${r.status}`;
        throw new Error(`${nome}: ${motivo}`);
      }
      return lerChatCompletions(r.json, nome);
    }
    const r = await fetchFn(urlTeste(cfg.provedor) || p.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(cfg.tempoMs), headers: cabecalhos, body: JSON.stringify(corpo) });
    if (!r.ok) await falhaHttp(r, nome);
    return lerChatCompletions(await json(r), nome);
  } catch (e) { throw mensagemRede(e, nome); }
}

/** Botão "Testar": uma pergunta curtíssima, sem dado nenhum do escritório. */
export async function testarProvedor(provedor, fetchFn = fetch) {
  const cfg = await provedorPronto(provedor);
  try {
    const r = await chamarModelo(cfg, { sistema: 'Responda apenas: ok', usuario: 'ping', maxTokens: 50 }, fetchFn);
    return { ok: !r.recusou, mensagem: r.recusou ? 'O provedor respondeu, mas recusou o teste.' : 'Conectou e respondeu.' };
  } catch (e) { return { ok: false, mensagem: e.message }; }
}
