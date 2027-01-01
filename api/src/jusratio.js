// Jusratio (jurisprudência) pelo servidor MCP oficial, por HTTP e sem SDK (E11 do plano).
//   • O dono cadastra a chave de integração (jusmcp_...) no painel; ela fica cifrada (src/segredos.js) e nunca volta.
//   • O Rito fala o protocolo MCP "Streamable HTTP": initialize → notifications/initialized → tools/list → tools/call,
//     reenviando o Mcp-Session-Id e aceitando resposta em JSON ou em SSE. Os parâmetros de cada ferramenta vêm do
//     inputSchema que o próprio servidor devolve (não ficam fixos aqui).
//   • SÓ a tese jurídica sai do Rito (sempre pelo sigilo.js), nunca nome, CPF ou fato do cliente.
//   • Cada pesquisa gasta 1 crédito do Jusratio: há um teto de consultas por peça (o dono configura). Acabou o crédito
//     ou o servidor falhou: a peça segue SEM julgados e as citações ficam "não verificadas". Nunca se inventa julgado.
// O endereço é fixo (não vem de configuração do escritório). Em testes, JUSRATIO_URL_TESTE aponta para um servidor falso.
import { linha, query } from './db.js';
import { falha, inteiro } from './http.js';
import { cifrar, decifrar, CONTEXTO, podeGuardarSegredos } from './segredos.js';
import { ocultar, novoMapa } from './sigilo.js';

const URL_MCP = 'https://mcp.jusratio.com.br/mcp';
const urlMcp = () => (process.env.NODE_ENV !== 'production' && process.env.JUSRATIO_URL_TESTE) || URL_MCP;
const TEMPO_MS = 40000;
const VERSAO_PROTOCOLO = '2025-06-18';
export const TETO_PADRAO = 5;

// ---------- configuração ----------
export const lerConfigJusratio = async () => (await linha('SELECT * FROM jusratio_config')) || { ativo: false, token_cifrado: null, token_fim: null, teto_por_peca: TETO_PADRAO };
const tokenDe = (contaId, cfg) => (cfg.token_cifrado ? decifrar(cfg.token_cifrado, CONTEXTO.jusratio(contaId)) : null);

export async function salvarConfigJusratio(contaId, corpo) {
  const atual = await lerConfigJusratio();
  let cifrado = atual.token_cifrado; let fim = atual.token_fim;
  const novo = corpo.token === undefined ? '' : String(corpo.token || '').trim();
  if (novo) {
    if (novo.length < 12 || novo.length > 300 || /\s/.test(novo)) falha(400, 'A chave do Jusratio parece errada (sem espaços; ela começa com "jusmcp_").');
    if (!podeGuardarSegredos()) falha(409, 'Defina RITO_CHAVE_SEGREDOS no servidor antes de guardar a chave do Jusratio.');
    cifrado = cifrar(novo, CONTEXTO.jusratio(contaId)); fim = novo.slice(-4);
  }
  if (corpo.apagar_token === true) { cifrado = null; fim = null; }
  const teto = corpo.teto_por_peca === undefined ? atual.teto_por_peca : inteiro(corpo.teto_por_peca, { campo: 'o teto de consultas por peça', min: 1, max: 30, obrigatorio: true });
  const ativo = corpo.ativo === undefined ? !!atual.ativo : corpo.ativo === true;
  if (ativo && !cifrado) falha(400, 'Cadastre a chave do Jusratio antes de ligar a pesquisa.');
  await query(`INSERT INTO jusratio_config (ativo, token_cifrado, token_fim, teto_por_peca, atualizado_em) VALUES ($1, $2, $3, $4, now())
    ON CONFLICT (conta_id) DO UPDATE SET ativo = $1, token_cifrado = $2, token_fim = $3, teto_por_peca = $4, atualizado_em = now()`,
  [ativo, cifrado, fim, teto]);
}

export const apresentarConfigJusratio = (cfg) => ({ ativo: !!cfg.ativo, chave: cfg.token_fim ? `••••${cfg.token_fim}` : null, teto_por_peca: cfg.teto_por_peca ?? TETO_PADRAO });

// ---------- cliente MCP ----------
class ErroJusratio extends Error {
  constructor(mensagem, { semCredito = false } = {}) { super(mensagem); this.semCredito = semCredito; }
}

function lerSse(texto, id) {
  for (const evento of texto.split(/\r?\n\r?\n/)) {
    const dados = evento.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!dados) continue;
    try { const j = JSON.parse(dados); if (j.id === id || id === undefined) return j; } catch { /* evento que não é JSON */ }
  }
  return null;
}

async function abrirSessao(token, fetchFn = fetch) {
  let sessao = null; let protocolo = VERSAO_PROTOCOLO; let n = 0;
  async function rpc(metodo, params, { notificacao = false } = {}) {
    const id = notificacao ? undefined : ++n;
    const r = await fetchFn(urlMcp(), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TEMPO_MS),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}`,
        ...(sessao ? { 'Mcp-Session-Id': sessao, 'MCP-Protocol-Version': protocolo } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', ...(notificacao ? {} : { id }), method: metodo, ...(params ? { params } : {}) }),
    });
    const sid = r.headers.get('mcp-session-id');
    if (sid) sessao = sid;
    if (notificacao || !r.ok) await r.arrayBuffer().catch(() => {}); // não deixa a resposta aberta
    if (r.status === 401 || r.status === 403) throw new ErroJusratio('A chave do Jusratio foi recusada (inválida, vencida ou sem acesso).');
    if (r.status === 402 || r.status === 429) throw new ErroJusratio('Os créditos ou o limite do Jusratio acabaram.', { semCredito: true });
    if (!r.ok && r.status !== 202) throw new ErroJusratio(`O Jusratio respondeu com erro ${r.status}.`);
    if (notificacao) return null;
    const bruto = await r.text();
    const j = /text\/event-stream/i.test(r.headers.get('content-type') || '') ? lerSse(bruto, id) : (() => { try { return JSON.parse(bruto); } catch { return null; } })();
    if (!j) throw new ErroJusratio('Resposta do Jusratio não entendida.');
    if (j.error) {
      const msg = String(j.error.message || 'erro');
      throw new ErroJusratio(`Jusratio: ${msg.slice(0, 200)}`, { semCredito: /quota|credit|cr[eé]dito|limite/i.test(msg) });
    }
    return j.result;
  }
  const ini = await rpc('initialize', { protocolVersion: VERSAO_PROTOCOLO, capabilities: {}, clientInfo: { name: 'rito', version: '1.0' } });
  if (ini?.protocolVersion) protocolo = ini.protocolVersion;
  await rpc('notifications/initialized', undefined, { notificacao: true });
  let ferramentas = null;
  return {
    async listar() { if (!ferramentas) ferramentas = (await rpc('tools/list', {}))?.tools || []; return ferramentas; },
    async chamar(nome, valores) {
      const lista = await this.listar();
      const f = lista.find((x) => x.name === nome);
      if (!f) throw new ErroJusratio(`O Jusratio não oferece a ferramenta "${nome}".`);
      const res = await rpc('tools/call', { name: nome, arguments: argumentos(f.inputSchema, valores) });
      return dadoDoResultado(res);
    },
  };
}

// nomes que cada valor pode ter no inputSchema da ferramenta (o schema do servidor manda; aqui só se escolhe entre os que existem)
const APELIDOS = {
  consulta: ['consulta', 'query', 'pergunta', 'texto', 'termo', 'busca', 'tese', 'tema'],
  tema: ['tema', 'assunto', 'consulta', 'query', 'texto', 'termo'],
  job_id: ['job_id', 'jobId'],
  espera: ['wait_seconds', 'waitSeconds'],
};
function argumentos(schema, valores) {
  const props = schema?.properties || {};
  const args = {};
  for (const [chave, valor] of Object.entries(valores)) {
    const nome = (APELIDOS[chave] || [chave]).find((a) => Object.hasOwn(props, a))
      || (chave === 'consulta' || chave === 'tema' ? (schema?.required || []).find((r) => props[r]?.type === 'string') : null);
    if (!nome) { if (chave === 'consulta' || chave === 'tema' || chave === 'job_id') throw new ErroJusratio('Não achei onde pôr a pergunta nesta ferramenta do Jusratio.'); continue; }
    args[nome] = valor;
  }
  return args;
}
function dadoDoResultado(res) {
  if (res?.isError) {
    const t = (res.content || []).map((c) => c.text || '').join(' ').slice(0, 200);
    throw new ErroJusratio(`Jusratio: ${t || 'a ferramenta devolveu erro'}`, { semCredito: /quota|credit|cr[eé]dito|limite/i.test(t) });
  }
  if (res?.structuredContent) return res.structuredContent;
  const texto = (res?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try { return JSON.parse(texto); } catch { return texto; }
}

// ---------- leitura tolerante do resultado ----------
const primeiro = (o, nomes) => { for (const n of nomes) if (o?.[n] !== undefined && o[n] !== null && o[n] !== '') return o[n]; return null; };
const t = (v, max) => (v === null ? null : String(typeof v === 'object' ? JSON.stringify(v) : v).replace(/\s+/g, ' ').trim().slice(0, max));
function achaLista(d, nivel = 0) {
  if (nivel > 4 || d === null || typeof d !== 'object') return null;
  if (Array.isArray(d)) return d.length && d.every((x) => x && typeof x === 'object') && d.some((x) => primeiro(x, ['ementa', 'numero', 'numero_cnj', 'tribunal'])) ? d : null;
  for (const v of Object.values(d)) { const r = achaLista(v, nivel + 1); if (r) return r; }
  return null;
}
export function extrairJulgados(dado, max = 8) {
  const lista = achaLista(dado) || [];
  return lista.slice(0, max).map((x) => {
    const link = t(primeiro(x, ['link', 'url', 'link_inteiro_teor']), 500);
    return {
      tribunal: t(primeiro(x, ['tribunal', 'orgao', 'court']), 40),
      numero: t(primeiro(x, ['numero', 'numero_cnj', 'cnj', 'processo', 'numero_processo']), 80),
      data_julgamento: t(primeiro(x, ['data_julgamento', 'data', 'julgamento', 'data_decisao']), 40),
      ementa: t(primeiro(x, ['ementa', 'resumo', 'trecho', 'texto']), 1500),
      link: link && /^https:\/\//.test(link) ? link : null,
      fonte_id: t(primeiro(x, ['id', 'documento_id', 'doc_id']), 100),
    };
  }).filter((j) => j.numero || j.ementa);
}

const PENDENTE = /^(pending|queued|running|processing|pendente|processando|em_andamento)$/i;

// ---------- operações ----------
/** Orçamento de consultas de UMA peça: pesquisa e conferência de superação gastam do mesmo teto. */
export const novoOrcamento = (teto) => ({ teto, usadas: 0 });

// dada: a configuração já lida por quem chama sem conexão aberta (segundo plano)
async function comSessao(contaId, fn, fetchFn, dada = null) {
  const cfg = dada || await lerConfigJusratio();
  const token = tokenDe(contaId, cfg);
  if (!cfg.ativo || !token) throw new ErroJusratio('A pesquisa no Jusratio está desligada neste escritório.');
  return fn(await abrirSessao(token, fetchFn), cfg);
}

/** Pesquisa a TESE (nunca dado do cliente). Nunca lança: devolve { julgados, aviso } e o aviso explica por que veio vazio. */
export async function pesquisarJulgados(contaId, tese, { orcamento, fetchFn = fetch, max = 6, cfg: dada } = {}) {
  try {
    return await comSessao(contaId, async (s, cfg) => {
      const o = orcamento || novoOrcamento(cfg.teto_por_peca);
      if (o.usadas >= o.teto) return { julgados: [], aviso: 'O teto de consultas ao Jusratio desta peça já foi usado.' };
      o.usadas++;
      const mapa = novoMapa();
      const seguro = ocultar(String(tese || '').slice(0, 600), mapa);
      let dado = await s.chamar('pesquisar_documentos', { consulta: seguro });
      // a pesquisa pode ser assíncrona: consulta o MESMO job_id (nunca refaz a pesquisa, que gastaria outro crédito)
      for (let i = 0; i < 6; i++) {
        const objeto = dado && typeof dado === 'object';
        const jobId = objeto ? primeiro(dado, ['job_id', 'jobId']) : null;
        const pendente = objeto && PENDENTE.test(String(dado.status || ''));
        if (!jobId || (!pendente && (extrairJulgados(dado).length || dado.status))) break;
        dado = await s.chamar('obter_resultado_pesquisa', { job_id: jobId, espera: 25 });
      }
      return { julgados: extrairJulgados(dado, max), aviso: null };
    }, fetchFn, dada);
  } catch (e) {
    if (!(e instanceof ErroJusratio)) console.warn(`Jusratio: ${e.message}`);
    return { julgados: [], aviso: e instanceof ErroJusratio ? e.message : 'Não consegui falar com o Jusratio agora.', semCredito: !!e.semCredito };
  }
}

const soDigitos = (v) => String(v || '').replace(/\D/g, '');

/** Pergunta ao Jusratio quais precedentes do tema foram superados (overruling) e marca os julgados. superado: true | false | null (não deu para conferir). */
export async function conferirSuperacao(contaId, julgados, tese, { orcamento, fetchFn = fetch, cfg: dada } = {}) {
  if (!julgados.length) return julgados;
  try {
    return await comSessao(contaId, async (s, cfg) => {
      const o = orcamento || novoOrcamento(cfg.teto_por_peca);
      if (o.usadas >= o.teto) return julgados.map((j) => ({ ...j, superado: null }));
      o.usadas++;
      const seguro = ocultar(String(tese || '').slice(0, 300), novoMapa());
      const dado = await s.chamar('listar_overruling_por_tema', { tema: seguro });
      const bruto = typeof dado === 'string' ? dado : JSON.stringify(dado);
      const digitos = soDigitos(bruto);
      return julgados.map((j) => {
        const n = soDigitos(j.numero);
        return { ...j, superado: n.length >= 5 && digitos.includes(n) ? true : false };
      });
    }, fetchFn, dada);
  } catch {
    return julgados.map((j) => ({ ...j, superado: null }));
  }
}

/** Botão "Testar conexão": abre a sessão, lista as ferramentas e (se houver) lê o saldo informado pelo Jusratio. */
export async function testarJusratio(contaId, { fetchFn = fetch } = {}) {
  return comSessao(contaId, async (s) => {
    const nomes = (await s.listar()).map((f) => f.name);
    const faltam = ['pesquisar_documentos', 'obter_resultado_pesquisa'].filter((n) => !nomes.includes(n));
    let saldo = null;
    if (nomes.includes('minha_conta')) {
      try {
        const d = await s.chamar('minha_conta', {});
        saldo = [];
        (function varre(o, prefixo, nivel) {
          if (!o || typeof o !== 'object' || nivel > 3) return;
          for (const [k, v] of Object.entries(o)) {
            if (typeof v === 'number' && /cred|saldo|restante|quota|limite|consult|mensal|total|usad/i.test(k)) saldo.push({ nome: `${prefixo}${k}`, valor: v });
            else if (v && typeof v === 'object') varre(v, `${prefixo}${k}.`, nivel + 1);
          }
        })(d, '', 0);
      } catch { saldo = null; }
    }
    return { ferramentas: nomes.length, faltam, saldo };
  }, fetchFn);
}
