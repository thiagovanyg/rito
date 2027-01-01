// Regras da conferência dupla de publicações (E07), sem banco: quando duas publicações são a mesma, quando só parecem,
// e como ler o que um sistema de captação manda. Quem decide é sempre esta regra fixa, nunca a IA.
import crypto from 'node:crypto';
import { lerNumeroCnj, soDigitos } from './cnj.js';
import { dataValida } from './datas.js';

export const MIN_PARA_JUNTAR = 40; // texto curto ("Vistos.") não basta para dizer que é a mesma publicação
export const SEMELHANCA = 0.9;

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', sect: '§' };

/** Tira marcação HTML e códigos como &nbsp;, sem mudar as palavras. */
export function textoLimpo(t) {
  return String(t ?? '').replace(/\0/g, '')
    .replace(/<\s*(br|\/p|\/div|\/li|\/tr)\b[^>]*>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n) || 32, 0x10ffff)))
    .replace(/&([a-z]+);/gi, (tudo, e) => ENTIDADES[e.toLowerCase()] ?? tudo)
    .replace(/[^\S\n]+/g, ' ').trim();
}

// letras acentuadas que chegam como código (&atilde;): só para ler na tela, nunca para comparar
const ACENTOS = { agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê',
  iacute: 'í', icirc: 'î', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', uacute: 'ú', ucirc: 'û', uuml: 'ü', deg: '°',
  mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…' };

/**
 * O texto para uma pessoa ler: sem o código de página (<!DOCTYPE>, comentários, <head>, <style>, <script> com o
 * conteúdo) e sem as marcações. Só para mostrar: textoLimpo e normalizar decidem o que é repetido e não mudam.
 */
export function textoParaLer(t) {
  const s = String(t ?? '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<(style|script)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<![^>]*>/g, ' ')
    .replace(/&([a-z]+);/gi, (tudo, e) => { const v = ACENTOS[e.toLowerCase()]; return v ? (e[0] === e[0].toUpperCase() ? v.toUpperCase() : v) : tudo; });
  return textoLimpo(s).replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Para comparar: minúsculas, sem acento, sem espaços dobrados. A pontuação fica (valores e datas dependem dela). */
export const normalizar = (t) => textoLimpo(t).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** 0 a 1: quanto dois textos se parecem (pares de palavras em comum, Dice). */
export function semelhanca(a, b) {
  const x = normalizar(a).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  const y = normalizar(b).replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!x.length || !y.length) return 0;
  if (x.length === 1 || y.length === 1) return x.join(' ') === y.join(' ') ? 1 : 0;
  const pares = new Map();
  for (let i = 1; i < x.length; i++) { const p = `${x[i - 1]} ${x[i]}`; pares.set(p, (pares.get(p) || 0) + 1); }
  let comuns = 0;
  for (let i = 1; i < y.length; i++) {
    const p = `${y[i - 1]} ${y[i]}`;
    if (pares.get(p)) { comuns++; pares.set(p, pares.get(p) - 1); }
  }
  return (2 * comuns) / (x.length - 1 + y.length - 1);
}

/** Os dois textos são o mesmo o bastante para juntar sozinho (junto com mesmo processo e mesma data). */
export const mesmoTexto = (a, b) => { const n = normalizar(a); return n.length >= MIN_PARA_JUNTAR && n === normalizar(b); };

export const marcaDoItem = (i) => crypto.createHash('sha256')
  .update(JSON.stringify([i.numero_limpo, i.data_disponibilizacao, normalizar(i.texto), i.id_externo || '', i.tipo_comunicacao || '', i.tipo_documento || '', i.nome_orgao || '', i.link || '', i.sigla_tribunal || ''])).digest('hex').slice(0, 24);

// ---------- tradução do que o outro sistema manda ----------
export const CAMPOS_DO_MAPA = ['numero', 'data_disponibilizacao', 'data_publicacao', 'data', 'texto', 'tribunal', 'orgao',
  'tipo_comunicacao', 'tipo_documento', 'link', 'id_externo'];
// nomes comuns, sem diferenciar maiúsculas, acentos, "_" ou "-"
const NOMES = {
  numero: ['numeroprocesso', 'processonumero', 'numerocnj', 'cnj', 'npu', 'processnumber', 'numerodoprocesso', 'processo', 'numero'],
  data_disponibilizacao: ['datadisponibilizacao', 'datadedisponibilizacao', 'disponibilizadoem', 'dtdisponibilizacao'],
  data_publicacao: ['datapublicacao', 'datadepublicacao', 'publicadoem', 'dtpublicacao'],
  data: ['data', 'date', 'datadiario'],
  texto: ['texto', 'teor', 'textopublicacao', 'teorpublicacao', 'conteudo', 'publicacao', 'text', 'content'],
  tribunal: ['siglatribunal', 'tribunal', 'sigladotribunal'],
  orgao: ['nomeorgao', 'orgao', 'vara', 'orgaojulgador'],
  tipo_comunicacao: ['tipocomunicacao', 'tipodecomunicacao', 'tipopublicacao', 'tipo'],
  tipo_documento: ['tipodocumento', 'tipodedocumento'],
  link: ['link', 'url', 'linkpublicacao'],
  id_externo: ['idpublicacao', 'publicacaoid', 'id', 'uuid'],
};
const LISTAS = ['publicacoes', 'publications', 'intimacoes', 'items', 'itens', 'results', 'data', 'publicacao', 'publication', 'payload', 'dados'];
const semFeitio = (k) => String(k).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const objeto = (v) => v && typeof v === 'object' && !Array.isArray(v);
const simples = (v) => (typeof v === 'string' && v.trim() !== '') || typeof v === 'number';

/** Acha a lista de publicações dentro do que chegou (aceita uma só, uma lista ou uma lista dentro de um envelope). */
export function listarItens(corpo, fundo = 0) {
  if (Array.isArray(corpo)) return corpo;
  if (!objeto(corpo)) return [];
  // já é uma publicação (tem número e data ou texto): não procurar lista dentro dela
  if (traduzirItem(corpo).item?.texto) return [corpo];
  if (fundo < 3) {
    for (const nome of LISTAS) {
      const [, v] = Object.entries(corpo).find(([k]) => semFeitio(k) === nome) || [];
      if (Array.isArray(v) || objeto(v)) {
        const dentro = listarItens(v, fundo + 1);
        if (dentro.length) return dentro;
      }
    }
  }
  return [corpo];
}

const doCaminho = (obj, caminho) => caminho.split('.').reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);

function achar(item, campo) {
  // primeiro no próprio item, depois um nível dentro (ex.: { processo: { numero: ... } })
  for (const nome of NOMES[campo]) {
    for (const [k, v] of Object.entries(item)) if (semFeitio(k) === nome && simples(v)) return v;
  }
  if (campo === 'id_externo') return undefined;
  for (const [k, v] of Object.entries(item)) {
    if (!objeto(v)) continue;
    for (const nome of NOMES[campo]) {
      for (const [k2, v2] of Object.entries(v)) if (semFeitio(k2) === nome && simples(v2)) return v2;
    }
    if (campo === 'numero' && semFeitio(k) === 'processo' && simples(v.numero)) return v.numero;
  }
  return undefined;
}

const COM_FUSO = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}(:?\d{2})?)$/i;
const emBrasilia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Data com horário e fuso (ex.: 2026-12-19T02:00:00Z) vale o dia de Brasília. Quando esse dia é diferente do escrito,
 * não dá para saber qual a fonte quis dizer: avisa, para uma pessoa conferir.
 */
export function lerDataComAviso(v) {
  const s = String(v ?? '').trim();
  const escrita = lerData(s);
  if (!escrita || !COM_FUSO.test(s)) return { data: escrita, aConferir: false };
  const quando = new Date(s.replace(' ', 'T').replace(/\s+/g, '').replace(/([+-]\d{2})$/, '$1:00'));
  if (Number.isNaN(quando.getTime())) return { data: escrita, aConferir: true };
  const dia = emBrasilia.format(quando);
  return { data: dia, aConferir: dia !== escrita };
}

export function lerData(v) {
  const s = String(v ?? '').trim();
  let r = s.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T ])/);
  if (r) return dataValida(r[1]) ? r[1] : null;
  r = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!r) return null;
  const d = `${r[3]}-${r[2].padStart(2, '0')}-${r[1].padStart(2, '0')}`;
  return dataValida(d) ? d : null;
}

const CNJ_NO_TEXTO = /\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/g;

/**
 * Lê um item. Devolve { item } ou { problema } (o que chegou continua guardado como veio).
 * Data: a de disponibilização vale; só com a de publicação, quem chama calcula o dia anterior (soPublicacao).
 */
export function traduzirItem(bruto, mapa = {}) {
  if (!objeto(bruto)) return { problema: 'Item em formato que o Rito não reconhece.' };
  const v = (campo) => {
    if (mapa[campo]) { const x = doCaminho(bruto, mapa[campo]); return simples(x) ? x : undefined; }
    return achar(bruto, campo);
  };
  const texto = textoLimpo(v('texto')).slice(0, 200000);
  let numero = soDigitos(String(v('numero') ?? ''));
  if (numero.length !== 20) {
    // sem campo de número: usa o do texto só se houver um único (dois números = não dá para saber qual é o processo)
    const achados = [...new Set((texto.match(CNJ_NO_TEXTO) || []).map(soDigitos))];
    numero = achados.length === 1 ? achados[0] : '';
  }
  if (numero.length !== 20) return { problema: 'Não achei o número do processo.' };
  let { data: disp, aConferir: dispDuvida } = lerDataComAviso(v('data_disponibilizacao'));
  const { data: pub, aConferir: pubDuvida } = lerDataComAviso(v('data_publicacao'));
  let soPublicacao = false;
  let dataAConferir = dispDuvida || pubDuvida;
  if (!disp && !pub) {
    // só um campo "data": pode ser a de publicação, e tratá-la como disponibilização atrasaria o prazo
    disp = lerData(v('data')) && lerDataComAviso(v('data')).data;
    dataAConferir = true;
  }
  if (!disp) { if (!pub) return { problema: 'Não achei a data da publicação.' }; soPublicacao = true; }
  const curto = (c, max) => { const x = v(c); return x === undefined ? null : textoLimpo(x).slice(0, max) || null; };
  const link = curto('link', 1000);
  const cnj = lerNumeroCnj(numero);
  return {
    item: {
      numero_limpo: numero, numero_cnj: cnj.formatado || null, data_disponibilizacao: disp, data_publicacao: pub, soPublicacao, dataAConferir, texto,
      sigla_tribunal: curto('tribunal', 30), nome_orgao: curto('orgao', 300), tipo_comunicacao: curto('tipo_comunicacao', 100),
      tipo_documento: curto('tipo_documento', 100), link: link && /^https?:\/\//i.test(link) ? link : null, id_externo: curto('id_externo', 100),
    },
  };
}
