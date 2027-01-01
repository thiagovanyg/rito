// Sigilo antes da IA (na linha do Presidio, da Microsoft): antes de o texto sair para um provedor de IA na nuvem, os
// dados pessoais viram marcadores ([CPF_1], [EMAIL_2]...); a resposta volta com os dados no lugar. O provedor nunca
// vê CPF, CNPJ, RG, OAB, e-mail, telefone, CEP, cartão, conta bancária nem chave Pix. O mesmo dado vira sempre o
// mesmo marcador numa chamada, para a IA continuar entendendo que é a mesma pessoa.
//
// Fica de fora de propósito: o número CNJ do processo (público, e as conferências da resposta dependem dele) e datas e
// valores (são o conteúdo que a IA precisa). Nomes de pessoas não são detectados por padrão (sem modelo de linguagem
// aqui): quem chama pode passar `nomes` para ocultar também.
//
// Só por padrão de texto, com dígito verificador onde existe (CPF, CNPJ, cartão): número solto que não confere não é
// tratado como documento. É uma camada de proteção, não uma garantia: o aviso na tela diz isso.

const so = (s) => String(s).replace(/\D/g, '');

export function cpfValido(d) {
  d = so(d);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
export function cnpjValido(d) {
  d = so(d);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n) => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0); const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const luhn = (d) => { let s = 0; for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } s += n; } return s % 10 === 0; };

// número que não encosta em outro dígito (não pega pedaço do número do processo nem de um valor maior)
const N = (corpo) => new RegExp(`(?<![\\d.\\-/])${corpo}(?![\\d]|[.\\-/]\\d)`, 'g');

// ordem importa: o mais específico primeiro (cartão antes de telefone, CNPJ antes de CPF)
const REGRAS = [
  { tipo: 'EMAIL', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { tipo: 'PIX', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { tipo: 'CARTAO', re: N('\\d{4}(?:[ -]?\\d{4}){2}[ -]?\\d{1,7}'), aceitar: (m) => { const d = so(m); return d.length >= 13 && d.length <= 19 && luhn(d); } },
  { tipo: 'CNPJ', re: N('\\d{2}\\.?\\d{3}\\.?\\d{3}/?\\d{4}-?\\d{2}'), aceitar: cnpjValido },
  // CPF formatado (com pontos e traço) vale sempre; só dígitos, só se o dígito verificador conferir
  { tipo: 'CPF', re: N('\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}'), aceitar: (m) => /\d{3}\.\d{3}\.\d{3}-\d{2}/.test(m) || cpfValido(m) },
  { tipo: 'OAB', re: /\bOAB\s*(?:\/\s*)?[A-Z]{2}\s*(?:n[º°o.]?\s*)?\d{1,3}(?:\.?\d{3})*(?:-?[A-Z])?\b|\bOAB\s*(?:n[º°o.]?\s*)?\d{1,3}(?:\.?\d{3})*\s*\/\s*[A-Z]{2}\b/gi },
  { tipo: 'RG', re: /\b(?:RG|R\.G\.|registro geral|identidade)\s*(?:n[º°o.]?\s*|sob o n[º°o.]?\s*)?[:]?\s*[\dXx][\dXx.\-/]{4,14}[\dXx](?:\s*[-/]?\s*[A-Z]{2,3}(?:\/[A-Z]{2})?)?/gi },
  { tipo: 'CONTA', re: /\b(?:ag[êe]ncia|ag\.|conta(?:\s+corrente|\s+poupan[çc]a)?|c\/c|cc)\s*(?:n[º°o.]?\s*)?[:]?\s*\d[\d.\-]{2,14}\d(?:-[\dXx])?/gi },
  { tipo: 'CEP', re: N('\\d{5}-\\d{3}') },
  // telefone: com DDD entre parênteses, com +55, ou 10/11 dígitos com traço/espaço; celular começa com 9
  { tipo: 'TELEFONE', re: /(?<![\d.\-/])(?:\+?55\s?)?(?:\(\d{2}\)\s?|\d{2}[\s-])9?\d{4}[\s-]?\d{4}(?![\d]|[.\-/]\d)|(?<![\d.\-/])\+?55\d{10,11}(?!\d)/g },
];

/** Novo mapa de uma chamada (marcador ↔ dado). */
export const novoMapa = () => ({ porDado: new Map(), porMarcador: new Map(), contagem: {} });

const chaveDoNome = (n) => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function marcar(mapa, tipo, dado, chavePropria = null) {
  // peças dos autos: "João", "João Pereira" e o nome inteiro são a mesma pessoa, com o mesmo marcador
  const igual = tipo === 'NOME' && mapa.apelidos ? chaveDoNome(dado) : null;
  const chave = chavePropria ?? (igual !== null ? `NOME:${mapa.apelidos.get(igual) ?? igual}` : `${tipo}:${['NOME', 'ENDERECO'].includes(tipo) ? dado.toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ') : so(dado) || dado.toLowerCase()}`);
  const ja = mapa.porDado.get(chave);
  if (ja) return ja;
  mapa.contagem[tipo] = (mapa.contagem[tipo] || 0) + 1;
  const m = `[${tipo}_${mapa.contagem[tipo]}]`;
  mapa.porDado.set(chave, m);
  mapa.porMarcador.set(m, dado);
  return m;
}

// o cadastro traz "JOSE", a petição traz "José": com ou sem acento, e com quebra de linha no meio, é o mesmo nome
const VARIANTES = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };
const padraoDoNome = (nome) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  .replace(/(\\s\+)|([aeioucn])/gi, (m, espaco, letra) => (espaco ? m : `[${VARIANTES[letra.toLowerCase()]}]`));

/** Troca os dados pessoais por marcadores. `nomes`: nomes de pessoas a ocultar também (ex.: o do cliente). */
export function ocultar(texto, mapa = novoMapa(), { nomes = [] } = {}) {
  let s = String(texto ?? '');
  for (const { tipo, re, aceitar } of REGRAS) {
    s = s.replace(re, (m) => (m.startsWith('[') || (aceitar && !aceitar(m)) ? m : marcar(mapa, tipo, m)));
  }
  // nomes conhecidos (mais longos primeiro: "Maria da Silva" antes de "Maria"), sem diferenciar maiúsculas
  for (const nome of [...new Set(nomes.map((n) => String(n || '').trim()).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<![\\p{L}])${padraoDoNome(nome)}(?![\\p{L}])`, 'giu');
    s = s.replace(re, (m) => marcar(mapa, 'NOME', m));
  }
  return s;
}

// ---------- peças dos autos ----------
// O texto de uma petição traz mais do que o cadastro: a qualificação das partes, testemunhas, endereços. Aqui o Rito
// também procura nomes pelo jeito de escrever. Continua sendo uma camada, não garantia: um nome solto, de quem não é
// parte nem está qualificado, pode passar.
const PALAVRA = "\\p{Lu}[\\p{L}'’-]+";
const LIGACAO = '(?:d[aeo]s?|D[AEO]S?|e|E)';
const NOME = `${PALAVRA}(?:\\s+(?:${LIGACAO}\\s+)?${PALAVRA}){1,7}`;
const NOME_NA_LINHA = NOME.replaceAll('\\s+', '[ \\t]+');
const NOME_MISTO = NOME.replaceAll(PALAVRA, "\\p{Lu}\\p{Ll}[\\p{L}'’-]*"); // sem dois-pontos, "RÉU CONDENO" não é nome
const QUALIFICADO = new RegExp(`(${NOME})\\s*,\\s*(?:brasileir|estrangeir|nacionalidade|solteir|casad|divorciad|separad|vi[úu]v|menor|inscrit|portador|residente|CPF|RG\\b)`, 'gu');
const PAPEL = '(?:autora?|requerente|requerid[oa]|reclamante|reclamad[oa]|exequente|executad[oa]|apelante|apelad[oa]|agravante|agravad[oa]|embargante|embargad[oa]|r[ée]u?|testemunha|informante|perit[oa]|advogad[oa]|genitora?|menor|sr\\.?|sra\\.?|dra?\\.?)(?:\\((?:a|s|es)\\))?';
// o papel vale em maiúsculas ou minúsculas; a opção "i" não serve, porque aceitaria nome sem inicial maiúscula
const PAPEL_QUALQUER = PAPEL.replace(/\[ée\]/g, '[éeÉE]').replace(/\[oa\]/g, '[oaOA]').replace(/(?<![\\\[])\p{Ll}(?![^[]*\])/gu, (c) => `[${c}${c.toUpperCase()}]`);
const COM_PAPEL = [
  new RegExp(`(?<!\\p{L})${PAPEL_QUALQUER}\\s*:\\s*(${NOME_NA_LINHA})`, 'gu'),
  new RegExp(`(?<!\\p{L})${PAPEL_QUALQUER}\\s+(${NOME_MISTO})`, 'gu'),
];
const ENDERECO = (() => {
  const tipos = ['Rua', 'Avenida', 'Av\\.', 'Travessa', 'Alameda', 'Rodovia', 'Estrada', 'Praça', 'Beco', 'Ramal'];
  const titulo = '(?:Dr|Dra|Prof|Profa|Cel|Gen|Pe|Sta|Sto)\\.';
  const parte = `(?:${titulo}|${PALAVRA}|${LIGACAO})`;
  const numero = '(?:\\s*,?\\s*(?:[nN][º°oO.]{0,2}\\s*)?\\d[\\d.]*[A-Za-z]?\\b)?';
  const complemento = `(?:\\s*[,–-]\\s*(?:(?:apto|ap|apartamento|casa|bloco|bl|quadra|qd|lote|lt|sala|conjunto|conj|fundos|torre)\\b\\.?\\s*[\\p{Lu}\\d-]{0,6}|(?:bairro\\s+)?${PALAVRA}(?:\\s+(?:${PALAVRA}|${LIGACAO})){0,4}(?:\\s*[/-]\\s*[A-Z]{2}\\b)?)){0,5}`;
  return new RegExp(`(?<!\\p{L})(?:${[...tipos, ...tipos.map((t) => t.toLocaleUpperCase('pt-BR'))].join('|')})\\s+(?:${LIGACAO}\\s+)?(?:${titulo}|${PALAVRA}|\\d+)(?:\\s+${parte}){0,6}${numero}${complemento}`, 'gu');
})();

// limite de palavra que conhece acento: com \b, "Patrícia" terminaria em "cia"
const PUBLICO = /(?<!\p{L})(munic[ií]pio|prefeitura|estado d[eoa]|uni[ãa]o|inss|instituto nacional|minist[ée]rio|fazenda|defensoria|tribunal|ju[ií]zo|vara|caixa econ[ôo]mica)(?!\p{L})/iu;
const EMPRESA = /(?<!\p{L})(ltda|s\.? ?a\.?|s\/a|eireli|epp|banco|cia|companhia|associa[çc][ãa]o|sociedade|cooperativa|seguros?|seguradora|servi[çc]os|com[ée]rcio|ind[úu]stria|condom[ií]nio)(?![\p{L}])/iu;

// "Autor: JOÃO LIMA" numa linha e "João Lima, brasileiro" na seguinte são dois nomes; "João" + quebra + "Carlos Lima" é um
const porLinha = (achado) => {
  const partes = achado.split(/\s*\n\s*/);
  return partes.every((p) => /\S\s+\S/.test(p)) ? partes : [achado.replace(/\s+/g, ' ')];
};

/** Como `ocultar`, para o texto das peças: mais os nomes qualificados no próprio texto, as formas curtas e os endereços. */
export function ocultarPecas(texto, mapa = novoMapa(), { nomes = [] } = {}) {
  let s = String(texto ?? '');
  const achados = [];
  for (const re of [QUALIFICADO, ...COM_PAPEL]) for (const m of s.matchAll(re)) achados.push(...porLinha(m[1]));
  s = s.replace(ENDERECO, (m) => marcar(mapa, 'ENDERECO', m));
  const todos = [...new Set([...nomes, ...achados].map((n) => String(n || '').replace(/\s+/g, ' ').trim()))].filter((n) => n.length >= 3 && !PUBLICO.test(n));
  const curtos = new Set();
  const inteiros = new Set(todos.map(chaveDoNome));
  const donos = new Map(); // forma curta → de quem pode ser
  const curta = (forma, n) => {
    const c = chaveDoNome(forma);
    if (!inteiros.has(c)) donos.set(c, (donos.get(c) || new Set()).add(chaveDoNome(n)));
    return forma;
  };
  for (const n of [...todos]) {
    if (EMPRESA.test(n)) { todos.push(curta(n.replace(/[\s,-]+(ltda|s\.? ?a|s\/a|eireli|epp|me)\.?$/i, ''), n)); continue; }
    const p = n.split(' ').filter((x) => !/^(d[aeo]s?|e)$/i.test(x));
    if (p.length < 2) continue;
    todos.push(curta(`${p[0]} ${p.at(-1)}`, n), curta(n.split(' ').slice(0, /^(d[aeo]s?|e)$/i.test(n.split(' ')[1]) ? 3 : 2).join(' '), n));
    if (p[0].length >= 4) curtos.add(curta(p[0], n));
  }
  // forma curta que serve a duas pessoas fica com marcador próprio
  mapa.apelidos = new Map([...(mapa.apelidos || []), ...[...donos].filter(([, d]) => d.size === 1).map(([c, d]) => [c, [...d][0]])]);
  s = ocultar(s, mapa, { nomes: todos });
  // só o primeiro nome: exige a inicial maiúscula ("Vitória" a pessoa; "vitória" a palavra)
  for (const c of curtos) {
    s = s.replace(new RegExp(`(?<![\\p{L}[_])${padraoDoNome(c)}(?![\\p{L}_])`, 'giu'), (m) => (/^\p{Lu}/u.test(m) ? marcar(mapa, 'NOME', m) : m));
  }
  return s;
}

// telefone escrito de qualquer jeito numa conversa ("92988887766", "98888-7766"): só o celular, que começa com 9
const CELULAR_SOLTO = /(?<![\d.\-/_])(?:(?:\+?55\s?)?\(?[1-9]\d\)?[\s-]?)?9\d{4}[\s-]?\d{4}(?![\d_]|[.\-/]\d)/g;
/**
 * Como `ocultar`, para as mensagens de uma conversa: mais o celular sem pontuação e os nomes do contato (o da conversa, o do lead, o do
 * cliente), inteiros ou em pedaços. Com inicial maiúscula ("Rosa"), o pedaço é a mesma pessoa e volta como o nome inteiro; em minúsculas
 * ("rosa") também sai como marcador, mas volta como estava, porque pode ser a palavra comum. mapa.contato = os marcadores usados.
 */
export function ocultarConversa(texto, mapa = novoMapa(), { contato = [] } = {}) {
  const nomes = [...new Set(contato.map((n) => String(n || '').replace(/\s+/g, ' ').trim()).filter((n) => n.length >= 3 && /\p{L}/u.test(n)))].sort((a, b) => b.length - a.length);
  const pessoas = new Map(); // primeiro nome → o nome mais completo: "Rosana" e "Rosana Modelo" são a mesma pessoa
  const donos = new Map(); // pedaço → de quem pode ser
  for (const n of nomes) {
    const partes = n.split(' ').filter((p) => /\p{L}/u.test(p));
    const primeiro = chaveDoNome(partes[0]);
    if (!pessoas.has(primeiro)) pessoas.set(primeiro, n);
    for (const p of partes.filter((x) => x.length >= 3 && !/^(d[aeo]s?|e)$/i.test(x))) donos.set(p, (donos.get(p) || new Set()).add(chaveDoNome(pessoas.get(primeiro))));
  }
  mapa.apelidos = new Map([...(mapa.apelidos || []),
    ...nomes.map((n) => [chaveDoNome(n), chaveDoNome(pessoas.get(chaveDoNome(n.split(' ').find((p) => /\p{L}/u.test(p)))))])]);
  mapa.contato ??= new Set();
  for (const n of pessoas.values()) mapa.contato.add(marcar(mapa, 'NOME', n));
  let s = ocultar(texto, mapa, { nomes: nomes.filter((n) => n.includes(' ')) });
  if (donos.size) {
    // "Rosa", "Rosa Silva" e "ROSA DA SILVA" viram um marcador só
    const alguma = `(?:${[...donos.keys()].sort((a, b) => b.length - a.length).map(padraoDoNome).join('|')})`;
    const donoDe = new Map([...donos].map(([p, d]) => [chaveDoNome(p), d]));
    s = s.replace(new RegExp(`(?<![\\p{L}[_])${alguma}(?:\\s+(?:d[aeo]s?\\s+)?${alguma})*(?![\\p{L}_])`, 'giu'), (m) => {
      const partes = m.split(/\s+/).filter((x) => donoDe.has(chaveDoNome(x)));
      const quem = new Set(partes.flatMap((x) => [...donoDe.get(chaveDoNome(x))]));
      const mesma = quem.size === 1 && partes.every((x) => /^\p{Lu}/u.test(x));
      const marcador = marcar(mapa, 'NOME', m, `NOME:${mesma ? [...quem][0] : `como estava:${m}`}`);
      mapa.contato.add(marcador);
      return marcador;
    });
  }
  return s.replace(CELULAR_SOLTO, (m) => marcar(mapa, 'TELEFONE', m));
}

/**
 * Para quem não pode abrir a conversa: o marcador do contato volta só com o nome que a pessoa já enxerga em `vistos` (os textos que ela
 * vê), do jeito mais completo que aparece ali. Só um pedaço à vista ("Rosana", de "Rosana Modelo") não basta: volta `campo`, para uma pessoa
 * completar. Chame depois de ocultarConversa ter reservado os marcadores. Devolve true se algum virou campo.
 */
export function soNomeAVista(mapa, { contato = [], vistos = [], campo }) {
  const pedacos = (n) => String(n || '').split(/\s+/).filter((p) => /\p{L}/u.test(p));
  const texto = vistos.filter(Boolean).join('\n|\n'); // a barra impede que o fim de um texto emende no começo de outro
  let virouCampo = false;
  for (const marcador of mapa.contato || []) {
    const primeiro = chaveDoNome(pedacos(mapa.porMarcador.get(marcador))[0]);
    const formas = contato.map((n) => String(n || '').replace(/\s+/g, ' ').trim()).filter((n) => pedacos(n).length && chaveDoNome(pedacos(n)[0]) === primeiro);
    const partes = new Map(formas.flatMap(pedacos).filter((p) => chaveDoNome(p) === primeiro || (p.length >= 3 && !/^(d[aeo]s?|e)$/i.test(p))).map((p) => [chaveDoNome(p), p]));
    let melhor = ''; let quantas = 0;
    if (partes.size) {
      const alguma = `(?:${[...partes.values()].sort((a, b) => b.length - a.length).map(padraoDoNome).join('|')})`;
      for (const [m] of texto.matchAll(new RegExp(`(?<![\\p{L}])${alguma}(?:\\s+(?:d[aeo]s?\\s+)?${alguma})*(?![\\p{L}])`, 'giu'))) {
        const tem = new Set(pedacos(m).map(chaveDoNome).filter((p) => partes.has(p)));
        // nome de uma palavra só precisa da inicial maiúscula: "rosa" pode ser a cor
        if (!tem.has(primeiro) || (tem.size < 2 && (partes.size > 1 || !/^\p{Lu}/u.test(m)))) continue;
        if (tem.size > quantas) { melhor = m.replace(/\s+/g, ' '); quantas = tem.size; }
      }
    }
    if (!melhor) virouCampo = true;
    mapa.porMarcador.set(marcador, melhor ? formas.find((n) => chaveDoNome(n) === chaveDoNome(melhor)) || melhor : campo);
  }
  return virouCampo;
}

/** os marcadores que aparecem num texto, com ou sem colchetes */
const MARCADOR = /\[?\b(EMAIL|PIX|CARTAO|CNPJ|CPF|OAB|RG|CONTA|CEP|TELEFONE|NOME|ENDERECO)_(\d{1,4})\b\]?/g;
export const marcadoresEm = (texto) => new Set([...String(texto ?? '').matchAll(MARCADOR)].map((m) => `${m[1]}_${m[2]}`));
export const semMarcadores = (texto) => String(texto ?? '').replace(MARCADOR, '');

/** Devolve os dados no lugar dos marcadores (aceita o marcador sem colchetes, que a IA às vezes devolve assim). */
export function revelar(texto, mapa) {
  if (!texto || !mapa?.porMarcador.size) return texto;
  return String(texto).replace(MARCADOR, (todo, tipo, n) => mapa.porMarcador.get(`[${tipo}_${n}]`) ?? todo);
}

/** Quantos dados de cada tipo foram ocultados (para o registro, sem os dados). */
export const resumoDoMapa = (mapa) => ({ ...mapa.contagem });

// instrução para a IA: não tentar "adivinhar" o que há atrás do marcador
export const AVISO_MARCADORES = 'Alguns dados pessoais foram trocados por marcadores como [CPF_1], [NOME_1] ou [TELEFONE_1]. Mantenha os marcadores exatamente como estão quando precisar se referir a esses dados e não tente adivinhar o conteúdo.';
