// Bases de clientes e processos (E09): campos personalizados, importação de outro sistema (Infinitum) e cadastro por OAB.
// Este arquivo tem as regras puras (sem rota): validar valores, ler o arquivo de importação e juntar o resultado da
// busca por OAB. As rotas ficam em src/rotas-bases.js.
//
// Arquivo de importação (formato "rito-importacao", versão 1), gerado fora do Rito a partir da exportação:
//   { formato, versao, clientes: [{ origem_id, nome, tipo_pessoa?, cpf_cnpj?, telefone?, email?, observacoes?, valores? }],
//     processos: [{ origem_id, numero_cnj, titulo?, cliente_origem_ids?, responsavel_email?, orgao_julgador?, valor_causa?,
//                   data_ajuizamento?, anotacoes?, valores? }] }
// "valores" usa as chaves dos campos personalizados já cadastrados (alvo cliente ou processo).
import { cpfValido, cnpjValido } from './sigilo.js';
import { lerNumeroCnj } from './cnj.js';
import { falha } from './http.js';
import { validarValor, vazio } from './fluxos.js';

export const FORMATO_IMPORTACAO = 'rito-importacao';
export const LIMITE_REGISTROS = 20000;

const somenteDigitos = (s) => String(s ?? '').replace(/\D/g, '');
const limpo = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
const ehObjeto = (o) => o && typeof o === 'object' && !Array.isArray(o);

/**
 * Valida {chave: valor} contra os campos do alvo. Devolve só valores preenchidos (valor vazio = apagar).
 * campos: linhas de fluxo_campos (do alvo). soLeitura: chaves que a pessoa não pode mexer (moeda sem permissão).
 */
export function validarValores(campos, entrada, { bloquear = [] } = {}) {
  if (!ehObjeto(entrada)) falha(400, 'Informe os valores como um objeto {campo: valor}.');
  const porChave = new Map(campos.map((c) => [c.chave, c]));
  const out = {}; const apagar = [];
  for (const [chave, v] of Object.entries(entrada)) {
    const campo = porChave.get(chave);
    if (!campo || !campo.ativo) falha(400, `Campo desconhecido ou desativado: ${String(chave).slice(0, 60)}.`);
    if (bloquear.includes(chave)) falha(403, `Seu cargo não permite alterar o campo "${campo.rotulo}".`);
    if (vazio(v, campo.tipo)) { apagar.push(chave); continue; }
    const val = validarValor(campo, v);
    if (val === null || val === undefined) apagar.push(chave); else out[chave] = val;
  }
  return { definir: out, apagar };
}

// "0000123-45.2020.8.04.0001" salvo como número perde os zeros da esquerda: com 18 ou 19 dígitos, tenta recompor
export function lerNumeroDaBase(entrada) {
  const d = somenteDigitos(entrada);
  if (!d) return { erro: 'sem número' };
  let cnj = lerNumeroCnj(d);
  if (!cnj.erro) return cnj;
  if (d.length >= 15 && d.length < 20) {
    const c2 = lerNumeroCnj(d.padStart(20, '0'));
    if (!c2.erro) return { ...c2, recomposto: true };
  }
  return cnj;
}

/**
 * Lê o arquivo de importação e confere o formato. Não consulta o banco.
 * Devolve { clientes, processos, problemas } com registros já limpos; o que não presta vai para "problemas".
 */
export function lerArquivoImportacao(arquivo) {
  if (!ehObjeto(arquivo) || arquivo.formato !== FORMATO_IMPORTACAO || arquivo.versao !== 1) {
    falha(400, 'Arquivo não reconhecido. Use o arquivo gerado pelo script de exportação do plano (formato rito-importacao, versão 1).');
  }
  const cl = Array.isArray(arquivo.clientes) ? arquivo.clientes : [];
  const pr = Array.isArray(arquivo.processos) ? arquivo.processos : [];
  if (cl.length + pr.length > LIMITE_REGISTROS) falha(400, `O arquivo tem registros demais (máximo ${LIMITE_REGISTROS}).`);
  const problemas = { clientes: [], processos: [] };
  const clientes = []; const processos = [];
  const vistosC = new Set(); const vistosP = new Set();

  for (const [i, c] of cl.entries()) {
    const origem = limpo(c?.origem_id, 100);
    const ref = origem || `linha ${i + 1}`;
    if (!ehObjeto(c) || !origem) { problemas.clientes.push({ ref, motivo: 'sem código de origem' }); continue; }
    if (vistosC.has(origem)) { problemas.clientes.push({ ref, motivo: 'código repetido no arquivo' }); continue; }
    vistosC.add(origem);
    const nome = limpo(c.nome, 200);
    if (!nome) { problemas.clientes.push({ ref, motivo: 'sem nome' }); continue; }
    const doc = String(c.cpf_cnpj ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    let tipo = c.tipo_pessoa === 'PJ' || c.tipo_pessoa === 'PF' ? c.tipo_pessoa : (doc.length > 11 ? 'PJ' : 'PF');
    let cpf_cnpj = null; let aviso = null;
    if (doc) {
      if (tipo === 'PJ' ? cnpjValido(doc) : cpfValido(doc)) cpf_cnpj = doc;
      else aviso = 'documento inválido (cadastrado sem ele)';
    }
    clientes.push({
      origem_id: origem, nome, tipo_pessoa: tipo, cpf_cnpj, telefone: limpo(c.telefone, 30), email: limpo(c.email, 200),
      observacoes: limpo(c.observacoes, 5000), valores: ehObjeto(c.valores) ? c.valores : {}, aviso,
    });
  }

  for (const [i, p] of pr.entries()) {
    const origem = limpo(p?.origem_id, 100);
    const ref = origem || `linha ${i + 1}`;
    if (!ehObjeto(p) || !origem) { problemas.processos.push({ ref, motivo: 'sem código de origem' }); continue; }
    if (vistosP.has(origem)) { problemas.processos.push({ ref, motivo: 'código repetido no arquivo' }); continue; }
    vistosP.add(origem);
    const cnj = lerNumeroDaBase(p.numero_cnj);
    if (cnj.erro) { problemas.processos.push({ ref, motivo: cnj.erro === 'sem número' ? 'sem número de processo (extrajudicial?)' : 'número de processo inválido' }); continue; }
    const valor = p.valor_causa == null || p.valor_causa === '' ? null : Number(p.valor_causa);
    processos.push({
      origem_id: origem, cnj, titulo: limpo(p.titulo, 200), cliente_origem_ids: Array.isArray(p.cliente_origem_ids) ? p.cliente_origem_ids.map((x) => String(x)) : [],
      responsavel_email: limpo(p.responsavel_email, 200)?.toLowerCase() ?? null, orgao_julgador: limpo(p.orgao_julgador, 300),
      valor_causa: Number.isFinite(valor) && valor >= 0 ? valor : null,
      data_ajuizamento: /^\d{4}-\d{2}-\d{2}$/.test(String(p.data_ajuizamento || '')) ? p.data_ajuizamento : null,
      anotacoes: limpo(p.anotacoes, 5000), valores: ehObjeto(p.valores) ? p.valores : {},
    });
  }
  return { clientes, processos, problemas };
}

/** Chaves de "valores" que não existem (ou estão desativadas) entre os campos do alvo. */
export function chavesDesconhecidas(registros, campos) {
  const ok = new Set(campos.filter((c) => c.ativo).map((c) => c.chave));
  const falta = new Set();
  for (const r of registros) for (const k of Object.keys(r.valores)) if (!ok.has(k)) falta.add(k);
  return [...falta].sort();
}

// ---------- busca por OAB ----------
export const MAX_DIAS_BUSCA = 366;
const dia = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);

/** Janela de busca: até 12 meses (366 dias), datas AAAA-MM-DD. */
export function validarPeriodo(inicio, fim, hoje) {
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
  if (!ok(inicio) || !ok(fim)) falha(400, 'Informe o período (data de início e de fim).');
  if (inicio > fim) falha(400, 'A data de início é depois da data de fim.');
  if (fim > hoje) falha(400, 'A data de fim não pode estar no futuro.');
  if ((Date.parse(fim) - Date.parse(inicio)) / 86400000 > MAX_DIAS_BUSCA) falha(400, 'Busque no máximo 12 meses por vez. Para ir mais longe, repita a busca para o ano anterior.');
  return { inicio, fim };
}

/** O ano anterior à janela dada (termina um dia antes do início e tem o mesmo tamanho, no máximo 12 meses). */
export function periodoAnterior(inicio) {
  const fim = dia(inicio, -1);
  return { inicio: dia(fim, -365), fim };
}

/** Junta as comunicações do DJEN por número de processo. Não guarda o texto das publicações. */
export function agruparPorProcesso(comunicacoes) {
  const mapa = new Map();
  for (const c of comunicacoes) {
    if (!c.numero_limpo || c.numero_limpo.length !== 20) continue;
    let g = mapa.get(c.numero_limpo);
    if (!g) {
      g = { numero_limpo: c.numero_limpo, numero_cnj: c.numero_cnj, tribunal: c.sigla_tribunal, orgao: c.nome_orgao, classe: c.nome_classe, publicacoes: 0, ultima: null };
      mapa.set(c.numero_limpo, g);
    }
    g.publicacoes++;
    if (c.data_disponibilizacao && (!g.ultima || c.data_disponibilizacao > g.ultima)) { g.ultima = c.data_disponibilizacao; g.orgao = c.nome_orgao || g.orgao; g.classe = c.nome_classe || g.classe; }
  }
  return [...mapa.values()].sort((a, b) => (b.ultima || '').localeCompare(a.ultima || ''));
}
