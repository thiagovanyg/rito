// Fluxos de trabalho (os "quadros", antigos POPs): as regras puras, sem banco, para serem testadas sozinhas.
// Um cartão anda pelas fases de um fluxo e pode passar para outro fluxo (o mesmo cartão, com todos os valores).
// Os campos vêm de um catálogo do escritório e o cartão guarda `valores` = { chave do campo: valor }.
// Quem vê cada fluxo: `config.cargos` (ids de cargo); vazio = todos com acesso a quadros.
//
// Como cada tipo é guardado: moeda em CENTAVOS (número inteiro, como no resto do Rito; um texto "1.234,56" é lido como
// reais e convertido); CPF/CNPJ e telefone só com dígitos; datas AAAA-MM-DD; mês AAAA-MM; data e hora AAAA-MM-DDTHH:MM;
// arquivo = lista de ids de documentos anexados ao cartão; vínculos = id do cliente, processo ou caso.
import { data, falha } from './http.js';
import { cpfValido, cnpjValido } from './sigilo.js';
import { comCargo, pode, temEspecial } from './cargos.js';

export const TIPOS_CAMPO = ['texto_curto', 'texto_longo', 'email', 'telefone', 'selecao', 'lista_verificacao',
  'checklist_horizontal', 'opcoes', 'data', 'mes_ano', 'data_hora', 'vencimento', 'numero', 'moeda', 'arquivo',
  'cpf', 'cnpj', 'cpf_cnpj', 'link', 'responsavel', 'tag', 'declaracao', 'vinculo_cliente', 'vinculo_processo', 'vinculo_caso'];
export const TIPOS_COM_LISTA = ['selecao', 'opcoes', 'lista_verificacao', 'checklist_horizontal'];
export const SETORES = ['comercial', 'operacional', 'juridico', 'controladoria'];
export const OPERADORES = ['igual', 'diferente', 'contem', 'preenchido', 'vazio'];
// vínculos que também são colunas do cartão (para filtrar e para a visibilidade de processo)
export const VINCULOS = { vinculo_cliente: 'cliente_id', vinculo_processo: 'processo_id', vinculo_caso: 'caso_id' };

const CHAVE = /^[a-z][a-z0-9_]{0,59}$/;
const RESERVADAS = ['constructor', 'prototype'];

/** "Número do processo" → numero_do_processo */
export function chaveDe(rotulo) {
  const c = String(rotulo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, 60);
  return c || 'campo';
}
export const chaveValida = (c) => typeof c === 'string' && CHAVE.test(c) && !RESERVADAS.includes(c);

export function normalizarOpcoes(tipo, opcoes) {
  if (!TIPOS_COM_LISTA.includes(tipo)) return {};
  const lista = Array.isArray(opcoes?.lista) ? opcoes.lista.map((x) => String(x).trim()).filter(Boolean) : [];
  const unicos = [...new Set(lista)];
  if (!unicos.length) falha(400, 'Informe as opções da lista.');
  if (unicos.length > 100 || unicos.some((x) => x.length > 200)) falha(400, 'A lista aceita até 100 opções de até 200 caracteres.');
  return { lista: unicos };
}

export const vazio = (v, tipo) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)
  || (tipo === 'declaracao' && v !== true);

const somenteDigitos = (s) => String(s).replace(/\D/g, '');

function lerNumero(v, rotulo) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const t = String(v).trim();
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  return falha(400, `${rotulo}: número inválido.`);
}

function lerMoeda(v, rotulo) {
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) falha(400, `${rotulo}: valor em centavos precisa ser um número inteiro.`);
    return v;
  }
  const t = String(v).replace(/R\$/g, '').trim();
  if (!/^-?(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) falha(400, `${rotulo}: valor inválido (use, por exemplo, 1.234,56).`);
  const centavos = Math.round(Number(t.replace(/\./g, '').replace(',', '.')) * 100);
  if (!Number.isSafeInteger(centavos)) falha(400, `${rotulo}: valor grande demais.`);
  return centavos;
}

function textoLimitado(v, rotulo, max) {
  if (typeof v !== 'string') falha(400, `${rotulo}: precisa ser texto.`);
  const t = v.trim();
  if (t.length > max) falha(400, `${rotulo}: passa do limite de ${max} caracteres.`);
  return t;
}

function listaDeTextos(v, rotulo) {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) falha(400, `${rotulo}: envie uma lista.`);
  return [...new Set(v.map((x) => x.trim()).filter(Boolean))];
}

const idPositivo = (v, rotulo) => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) falha(400, `${rotulo}: número de identificação inválido.`);
  return n;
};

/**
 * Confere e padroniza o valor de um campo. Vazio vira null. A existência de vínculos, responsável e arquivos é
 * conferida na rota (precisa do banco).
 */
export function validarValor(campo, v) {
  const { tipo, rotulo } = campo;
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return null;
  switch (tipo) {
    case 'texto_curto': return textoLimitado(v, rotulo, 500) || null;
    case 'texto_longo': return textoLimitado(v, rotulo, 20000) || null;
    case 'email': {
      const t = textoLimitado(v, rotulo, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) falha(400, `${rotulo}: e-mail inválido.`);
      return t;
    }
    case 'telefone': {
      const t = String(v).replace(/[\s().+-]/g, '');
      if (!/^\d{8,15}$/.test(t)) falha(400, `${rotulo}: telefone inválido (informe o DDD e o número).`);
      return t;
    }
    case 'selecao': case 'opcoes': {
      const t = textoLimitado(v, rotulo, 200);
      if (!campo.opcoes?.lista?.includes(t)) falha(400, `${rotulo}: escolha uma das opções da lista.`);
      return t;
    }
    case 'lista_verificacao': case 'checklist_horizontal': {
      const l = listaDeTextos(v, rotulo);
      if (l.some((x) => !campo.opcoes?.lista?.includes(x))) falha(400, `${rotulo}: há item fora da lista.`);
      return l.length ? l : null;
    }
    case 'tag': {
      const l = listaDeTextos(v, rotulo);
      if (l.length > 20 || l.some((x) => x.length > 40)) falha(400, `${rotulo}: até 20 etiquetas de 40 caracteres.`);
      return l.length ? l : null;
    }
    case 'data': case 'vencimento': return data(v, { campo: rotulo });
    case 'mes_ano': {
      if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) falha(400, `${rotulo}: use AAAA-MM.`);
      return v;
    }
    case 'data_hora': {
      const m = typeof v === 'string' && v.match(/^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/);
      if (!m) falha(400, `${rotulo}: use AAAA-MM-DDTHH:MM.`);
      data(m[1], { campo: rotulo });
      return v;
    }
    case 'numero': return lerNumero(v, rotulo);
    case 'moeda': return lerMoeda(v, rotulo);
    case 'cpf': case 'cnpj': case 'cpf_cnpj': {
      const d = somenteDigitos(v);
      const ok = tipo === 'cpf' ? cpfValido(d) : tipo === 'cnpj' ? cnpjValido(d) : cpfValido(d) || cnpjValido(d);
      if (!ok) falha(400, `${rotulo}: ${tipo === 'cpf' ? 'CPF' : tipo === 'cnpj' ? 'CNPJ' : 'CPF/CNPJ'} inválido (confira os dígitos).`);
      return d;
    }
    case 'link': {
      const t = textoLimitado(v, rotulo, 2000);
      let url;
      try { url = new URL(t); } catch { falha(400, `${rotulo}: endereço inválido (comece com https://).`); }
      if (!['http:', 'https:'].includes(url.protocol)) falha(400, `${rotulo}: endereço inválido (comece com https://).`);
      return t;
    }
    case 'declaracao': {
      if (typeof v !== 'boolean') falha(400, `${rotulo}: marque ou desmarque.`);
      return v;
    }
    case 'arquivo': {
      const l = Array.isArray(v) ? v : [v];
      return [...new Set(l.map((x) => idPositivo(x, rotulo)))];
    }
    case 'responsavel': case 'vinculo_cliente': case 'vinculo_processo': case 'vinculo_caso': return idPositivo(v, rotulo);
    default: return falha(400, `${rotulo}: tipo de campo desconhecido.`);
  }
}

/** Área do direito de um tipo de ação escrito como "Área - ação"; null quando não dá para saber. */
export function areaDoTipo(tipo, campoArea) {
  const [comeco, resto] = String(tipo).split(' - ');
  if (!campoArea?.ativo || !resto || !Array.isArray(campoArea.opcoes?.lista)) return null;
  const c = comeco.trim().toLowerCase();
  const achadas = campoArea.opcoes.lista.filter((o) => { const a = o.toLowerCase(); return a === c || a.startsWith(`${c} `); });
  return achadas.length === 1 ? achadas[0] : null;
}

/** O item do formulário aparece? (condição "visivel_se" olhando o valor de outro campo) */
export function visivel(item, valores, campos) {
  const c = item.visivel_se;
  if (!c) return true;
  const outro = campos.get(c.campo_id);
  if (!outro) return true;
  const v = Object.hasOwn(valores, outro.chave) ? valores[outro.chave] : null;
  const preenchido = !vazio(v, outro.tipo);
  if (c.operador === 'preenchido') return preenchido;
  if (c.operador === 'vazio') return !preenchido;
  const alvo = String(c.valor ?? '').toLowerCase();
  const itens = (Array.isArray(v) ? v : [v ?? '']).map((x) => String(x).toLowerCase());
  if (c.operador === 'igual') return itens.includes(alvo);
  if (c.operador === 'diferente') return !itens.includes(alvo);
  return Array.isArray(v) ? itens.includes(alvo) : itens[0].includes(alvo);
}

/** Rótulos dos campos obrigatórios (e visíveis) que ainda estão vazios. `campos`: Map id → campo. */
export function faltando(itens, campos, valores, filtro = () => true) {
  const out = [];
  for (const item of itens || []) {
    const campo = campos.get(item.campo_id);
    if (!campo || !campo.ativo || !item.obrigatorio || !filtro(campo) || !visivel(item, valores, campos)) continue;
    const v = Object.hasOwn(valores, campo.chave) ? valores[campo.chave] : null;
    if (vazio(v, campo.tipo)) out.push(campo.rotulo);
  }
  return out;
}

/** A pessoa enxerga este fluxo? Vale o cargo dela; sem cargo, fluxo restrito só para advogado e responsável. */
export function podeVerFluxo(u, config) {
  if (u.papel === 'dono') return true;
  if (comCargo(u) && !pode(u.cargo.permissoes, 'fluxos', 'ver')) return false;
  const cargos = Array.isArray(config?.cargos) ? config.cargos : [];
  if (!cargos.length) return true;
  return comCargo(u) ? cargos.includes(u.cargo.id) : u.papel === 'advogado' || u.papel === 'assistente';
}

/**
 * Quem não vê valores em R$ (calculado uma vez por requisição, em src/rotas-fluxos.js): com cargo, vale "ver valores"
 * do cargo; sem cargo, só o responsável e quem tem faturar ou gerir_cobranca (a mesma regra do financeiro).
 */
export const escondeValores = (u) => u.__semValores === true;
export const calcularSemValores = (u, extras) => (comCargo(u) ? !temEspecial(u.cargo.permissoes, 'ver_valores')
  : u.papel !== 'dono' && !extras.has('faturar') && !extras.has('gerir_cobranca'));

/** Texto de um valor, para o histórico. */
export function valorEmTexto(v) {
  if (v === undefined || v === null) return null;
  const t = Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'sim' : 'não') : String(v);
  return t.slice(0, 2000);
}

/** Planilha CSV (separada por ; ou ,) → { cabecalho, linhas }. */
export function lerCsv(texto) {
  const s = String(texto || '').replace(/^﻿/, '');
  const primeira = s.split(/\r?\n/, 1)[0];
  const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ';' : ',';
  const linhas = [];
  let campo = '', linha = [], aspas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (aspas) {
      if (c === '"' && s[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"' && campo === '') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); campo = ''; linha = [];
    } else campo += c;
  }
  if (aspas) falha(400, 'CSV com aspas sem fechar.');
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  const cheias = linhas.filter((l) => l.some((x) => x.trim() !== ''));
  if (!cheias.length) falha(400, 'A planilha está vazia.');
  return { cabecalho: cheias[0].map((x) => x.trim()), linhas: cheias.slice(1) };
}

/** Gancho das automações: chamado depois de gravadas as mudanças de um pedido (lista de eventos dos cartões). */
export async function aoMudarCard(mudancas, opcoes) {
  const motor = await import('./automacoes.js'); // importado aqui: o motor usa estas regras (evita ciclo)
  await motor.aoMudarCard(mudancas, opcoes);
}
