// O que cada modelo de IA lê (texto, fotos, PDFs) e quanto custa. Tabela única: preço só se muda aqui.
// Fonte: páginas oficiais de preços e de modelos da Anthropic e da OpenAI, consultadas na data abaixo (dólares por milhão de tokens).
// Modelo que não está aqui: lê SÓ TEXTO e o custo é "não calculado" (null), nunca zero. Gemini, DeepSeek e Grok ficam assim de
// propósito: em 31/12/2026 as páginas deles já não traziam os modelos que o Rito oferece.
export const PRECOS_CONSULTADOS_EM = '2026-12-31';

const TUDO = { imagens: true, pdf: true };
const claude = (entrada, saida, cacheLido) => ({ entrada, saida, cacheLido, cacheGravado: entrada * 1.25, ...TUDO });
// OpenAI: acima de 272 mil tokens de entrada, o pedido inteiro passa a custar 2x na entrada e 1,5x na saída
const openai = (entrada, saida, cacheLido) => ({ entrada, saida, cacheLido, cacheGravado: entrada, longo: { acima: 272000, entrada: 2, saida: 1.5 }, ...TUDO });

const MODELOS = {
  claude: {
    'claude-opus-5-6': claude(4, 20, 0.2), 'claude-opus-5-5': claude(4, 20, 0.2), 'claude-opus-5': claude(5, 25, 0.5), 'claude-opus-4-8': claude(5, 25, 0.5),
    'claude-sonnet-5-6': claude(2, 10, 0.1), 'claude-sonnet-5-5': claude(2, 10, 0.1), 'claude-sonnet-5': claude(2, 10, 0.2),
  },
  openai: {
    'gpt-6.3-astra': openai(8, 40, 0.4), 'gpt-6.2-sol': openai(2, 10, 0.1), 'gpt-6.1-terra': openai(1, 5, 0.05), 'gpt-6-luna': openai(0.1, 0.5, 0.01),
  },
};
const doModelo = (provedor, modelo) => (Object.hasOwn(MODELOS, provedor) && Object.hasOwn(MODELOS[provedor], modelo) ? MODELOS[provedor][modelo] : null);

/** { imagens, pdf }: o que o modelo lê além de texto. Desconhecido = só texto. */
export const leituraDoModelo = (provedor, modelo) => { const m = doModelo(provedor, modelo); return { imagens: !!m?.imagens, pdf: !!m?.pdf }; };
export const precoConhecido = (provedor, modelo) => provedor === 'ollama' || !!doModelo(provedor, modelo);

const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
function conta(p, { entrada = 0, cacheLido = 0, cacheGravado = 0, saida = 0 }) {
  const longo = p.longo && entrada + cacheLido + cacheGravado > p.longo.acima ? p.longo : { entrada: 1, saida: 1 };
  return ((entrada * p.entrada + cacheLido * p.cacheLido + cacheGravado * p.cacheGravado) * longo.entrada + saida * p.saida * longo.saida) / 1e6;
}
const usoClaude = (u) => ({ entrada: n(u.input_tokens), cacheLido: n(u.cache_read_input_tokens), cacheGravado: n(u.cache_creation_input_tokens), saida: n(u.output_tokens) });

/** Quantos tokens entraram e saíram, qualquer que seja o provedor (para o registro). null = o provedor não disse. */
export function tokensDoUso(provedor, uso) {
  if (!uso) return null;
  if (provedor === 'claude') {
    // com outro modelo assumindo depois de uma recusa, "iterations" traz cada tentativa, e todas são cobradas
    const l = (Array.isArray(uso.iterations) && uso.iterations.length ? uso.iterations : [uso]).map(usoClaude);
    return { entrada: l.reduce((s, x) => s + x.entrada + x.cacheLido + x.cacheGravado, 0), saida: l.reduce((s, x) => s + x.saida, 0) };
  }
  if (provedor === 'gemini') return { entrada: n(uso.promptTokenCount), saida: n(uso.candidatesTokenCount) + n(uso.thoughtsTokenCount) };
  return { entrada: n(uso.prompt_tokens), saida: n(uso.completion_tokens) };
}

/** Custo real em dólares, pelo uso que o provedor informou. null = não dá para calcular. Ollama roda no servidor: 0. */
export function custoDoUso(provedor, modelo, uso) {
  if (provedor === 'ollama') return 0;
  if (!uso) return null;
  if (provedor === 'claude' && Array.isArray(uso.iterations) && uso.iterations.length) {
    let soma = 0;
    for (const i of uso.iterations) {
      const p = doModelo('claude', i.model || modelo);
      if (!p) return null;
      soma += conta(p, usoClaude(i));
    }
    return soma;
  }
  const p = doModelo(provedor, modelo);
  if (!p) return null;
  if (provedor === 'claude') return conta(p, usoClaude(uso));
  const lido = n(uso.prompt_tokens_details?.cached_tokens);
  return conta(p, { entrada: Math.max(0, n(uso.prompt_tokens) - lido), cacheLido: lido, saida: n(uso.completion_tokens) });
}

// Estimativa por cima, para o limite do dia não ser furado: português em 2,5 letras por token; foto e página de PDF no máximo que a
// Anthropic documenta (3.000 de texto + 1.568 de imagem por página; até três blocos de 1.568 por foto em alta resolução).
const LETRAS_POR_TOKEN = 2.5;
export const TOKENS_POR_FOTO = 4704;
export const TOKENS_POR_PAGINA = 4568;
export const tokensEstimados = ({ letras = 0, fotos = 0, paginas = 0 }) => Math.ceil(letras / LETRAS_POR_TOKEN) + fotos * TOKENS_POR_FOTO + paginas * TOKENS_POR_PAGINA;
/** Teto do custo de uma chamada (a saída inteira usada), em dólares. null = preço desconhecido. */
export function custoEstimado(provedor, modelo, { letras, fotos, paginas, saida }) {
  if (provedor === 'ollama') return 0;
  const p = doModelo(provedor, modelo);
  return p ? conta(p, { entrada: tokensEstimados({ letras, fotos, paginas }), saida }) : null;
}
