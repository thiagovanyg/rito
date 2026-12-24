// Regras de tela dos quadros: quais campos aparecem, o que falta preencher e como mostrar cada valor.
// A API confere tudo de novo (api/src/fluxos.js); aqui é só para a tela responder na hora.
import type { CampoFluxo, ItemFormulario, TipoCampo, Valor, Valores } from './api-fluxos';

export const NOMES_TIPOS: Record<TipoCampo, string> = {
  texto_curto: 'Texto curto', texto_longo: 'Texto longo', email: 'E-mail', telefone: 'Telefone',
  selecao: 'Lista de seleção', opcoes: 'Botões de opção', lista_verificacao: 'Lista de verificação',
  checklist_horizontal: 'Checklist horizontal', data: 'Data', mes_ano: 'Mês e ano', data_hora: 'Data e hora',
  vencimento: 'Data de vencimento', numero: 'Número', moeda: 'Valor em R$', arquivo: 'Envio de arquivo', cpf: 'CPF',
  cnpj: 'CNPJ', cpf_cnpj: 'CPF ou CNPJ', link: 'Link (endereço da internet)', responsavel: 'Responsável',
  tag: 'Etiquetas', declaracao: 'Declaração (marcar)', vinculo_cliente: 'Cliente cadastrado',
  vinculo_processo: 'Processo cadastrado', vinculo_caso: 'Caso cadastrado',
};
export const TIPOS_COM_LISTA: TipoCampo[] = ['selecao', 'opcoes', 'lista_verificacao', 'checklist_horizontal'];

export const vazio = (v: Valor | undefined, tipo: TipoCampo) => v === undefined || v === null || v === ''
  || (Array.isArray(v) && !v.length) || (tipo === 'declaracao' && v !== true);

/** O item do formulário aparece? (condição olhando o valor de outro campo) */
export function visivel(item: ItemFormulario, valores: Valores, campos: Map<number, CampoFluxo>): boolean {
  const c = item.visivel_se;
  if (!c) return true;
  const outro = campos.get(c.campo_id);
  if (!outro) return true;
  const v = valores[outro.chave] ?? null;
  const preenchido = !vazio(v, outro.tipo);
  if (c.operador === 'preenchido') return preenchido;
  if (c.operador === 'vazio') return !preenchido;
  const alvo = String(c.valor ?? '').toLowerCase();
  const itens = (Array.isArray(v) ? v : [v ?? '']).map((x) => String(x).toLowerCase());
  if (c.operador === 'igual') return itens.includes(alvo);
  if (c.operador === 'diferente') return !itens.includes(alvo);
  return Array.isArray(v) ? itens.includes(alvo) : itens[0].includes(alvo);
}

/** Campos obrigatórios e visíveis ainda vazios. */
export function faltando(itens: ItemFormulario[], campos: Map<number, CampoFluxo>, valores: Valores): CampoFluxo[] {
  const out: CampoFluxo[] = [];
  for (const item of itens) {
    const campo = campos.get(item.campo_id);
    if (!campo || !campo.ativo || !item.obrigatorio || !visivel(item, valores, campos)) continue;
    if (vazio(valores[campo.chave], campo.tipo)) out.push(campo);
  }
  return out;
}

const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
export const reaisDe = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function cpfCnpj(d: string) {
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
}

function telefone(d: string) {
  const n = d.replace(/^55(?=\d{10,11}$)/, '');
  return n.length >= 10 ? n.replace(/(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : d;
}

/** Nomes para os campos que guardam só o número (pessoa, cliente...). */
export interface Nomes { pessoas?: Map<number, string>; cliente?: string | null }

/** O valor guardado em texto de leitura. */
export function mostrarValor(campo: CampoFluxo, v: Valor | undefined, nomes: Nomes = {}): string {
  if (campo.tipo === 'declaracao') return v === true ? 'Sim' : 'Não';
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '—';
  switch (campo.tipo) {
    case 'moeda': return reaisDe(Number(v));
    case 'numero': return Number(v).toLocaleString('pt-BR');
    case 'data': case 'vencimento': return dataBr(String(v));
    case 'data_hora': return `${dataBr(String(v))} ${String(v).slice(11, 16)}`;
    case 'mes_ano': return `${String(v).slice(5, 7)}/${String(v).slice(0, 4)}`;
    case 'cpf': case 'cnpj': case 'cpf_cnpj': return cpfCnpj(String(v));
    case 'telefone': return telefone(String(v));
    case 'responsavel': return nomes.pessoas?.get(Number(v)) || `Pessoa nº ${v}`;
    case 'vinculo_cliente': return nomes.cliente || `Cliente nº ${v}`;
    case 'vinculo_processo': return `Processo nº ${v} do cadastro`;
    case 'vinculo_caso': return `Caso nº ${v} do cadastro`;
    case 'arquivo': return `${(v as number[]).length} arquivo(s)`;
    default: return Array.isArray(v) ? v.join(', ') : String(v);
  }
}

/** Centavos ↔ campo de digitação: 150050 → "1.500,50" */
export const moedaDigitada = (v: Valor | undefined) => (typeof v === 'number'
  ? (v / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v ?? ''));

/** O prazo que conta: o mais próximo entre o prazo do cartão e o da fase. */
export function prazoDoCard(c: { prazo: string | null; vence_na_fase_em: string | null }): string | null {
  const datas = [c.prazo, c.vence_na_fase_em].filter(Boolean).map((d) => String(d).slice(0, 10)).sort();
  return datas[0] || null;
}

/**
 * O prazo que o cartão mostra: o que a API calculou. Nulo quer dizer "sem prazo" (por exemplo, já cumprido) e não pode
 * cair na data antiga guardada no cartão; só sem a resposta da API é que se usa a conta simples.
 */
export const prazoQueVale = (c: { prazo: string | null; vence_na_fase_em: string | null; prazo_efetivo?: string | null }): string | null =>
  (c.prazo_efetivo !== undefined ? c.prazo_efetivo : prazoDoCard(c));

/** Valores que mudaram em relação ao que estava gravado (o que ficou vazio vai como null = apagar). */
export function mudancas(antes: Valores, depois: Valores): Valores {
  const out: Valores = {};
  for (const chave of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
    const a = antes[chave] ?? null;
    let d = depois[chave] ?? null;
    if (d === '' || (Array.isArray(d) && !d.length)) d = null;
    if (JSON.stringify(a) !== JSON.stringify(d)) out[chave] = d;
  }
  return out;
}
