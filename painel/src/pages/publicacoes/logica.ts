// Contas da tela Publicações que não dependem do navegador: datas curtas, cor do prazo, busca e filtros.
import type { ItemFila } from './api.ts';

const dias = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400000);
export const diasAte = (data: string, hoje: string) => dias(hoje, data);

export const br = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
/** com o ano, quando não é o de hoje */
export const brAno = (d: string, hoje: string) => br(d) + (d.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${d.slice(0, 4)}`);

const plural = (n: number, um: string) => (n === 1 ? `1 ${um}` : `${n} ${um}s`);
export function falta(d: string, hoje: string) {
  const n = diasAte(d, hoje);
  return n < 0 ? `atrasado há ${plural(-n, 'dia')}` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `${n} dias`;
}

export type Tom = 'hoje' | 'amanha' | 'atencao' | null;
export function tom(d: string | null, hoje: string): Tom {
  if (!d) return null;
  const n = diasAte(d, hoje);
  return n <= 0 ? 'hoje' : n === 1 ? 'amanha' : n <= 3 ? 'atencao' : null;
}

/** A data da linha: a do prazo criado, senão a sugerida. Lida sem prazo e palpite genérico não têm data. */
export function diaDa(p: ItemFila): string | null {
  if (p.prazos.length) return p.prazos.map((z) => z.vencimento.slice(0, 10)).sort()[0];
  if (p.lida_em || p.prazo_sugerido?.certeza === 'generica') return null;
  return p.prazo_sugerido?.vencimento ?? null;
}

/** Até que dia uma data digitada é aceita: hoje ou o dia da publicação (o útil seguinte, ou depois do recesso), o que for maior. */
export const limiteDaData = (hoje: string, ...publicacoes: Array<string | null | undefined>) =>
  [hoje, ...publicacoes.map((d) => d?.slice(0, 10) ?? '')].sort().at(-1)!;
export const dataAceita = (d: string, limite: string) => !!d && d <= limite;

export const resolvida = (p: ItemFila) => !!(p.lida_em || p.prazos.length);

export const liso = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** sem acento, palavra por palavra, em tudo o que aparece; o número do processo também sem pontuação */
export function acha(p: ItemFila, busca: string) {
  const q = liso(busca).trim();
  if (!q) return true;
  const dia = diaDa(p);
  const datas = [p.data_disponibilizacao, p.data_publicacao, dia].filter((x): x is string => !!x).map((x) => x.slice(0, 10).split('-').reverse().join('/'));
  const digitada = q.match(/^(\d{1,2})\/(\d{1,2})(\/\d{4})?$/);
  if (digitada) {
    const alvo = `${digitada[1].padStart(2, '0')}/${digitada[2].padStart(2, '0')}${digitada[3] ?? ''}`;
    return datas.some((x) => x.startsWith(alvo)) || p.busca.includes(alvo);
  }
  const numero = q.replace(/\D/g, '');
  if (numero.length >= 4 && /^[\d.\-/\s]+$/.test(q)) {
    return [p.numero_cnj, p.oab ?? ''].some((x) => x.replace(/\D/g, '').includes(numero));
  }
  const tudo = liso([p.clientes.map((c) => c.nome).join(' '), p.contraria, p.partes.join(' '), p.busca, p.nome_orgao, p.nome_classe,
    p.tipo_documento, p.tipo_comunicacao, p.sigla_tribunal, p.numero_cnj, p.oab, ...datas,
    ...p.prazos.map((z) => `${z.descricao} ${z.responsavel_nome ?? ''}`)].filter(Boolean).join(' '));
  return q.split(/\s+/).every((w) => tudo.includes(w));
}

export interface Filtros { tribunais: string[]; oab: string; ate: 'todos' | '3' | '15'; desde: 'todos' | '7' | '30'; conferir: boolean; semProcesso: boolean }
export const SEM_FILTRO: Filtros = { tribunais: [], oab: 'todas', ate: 'todos', desde: 'todos', conferir: false, semProcesso: false };

export const quantosFiltros = (f: Filtros) => [f.tribunais.length, f.oab !== 'todas', f.ate !== 'todos', f.desde !== 'todos', f.conferir, f.semProcesso].filter(Boolean).length;

export function passa(p: ItemFila, f: Filtros, hoje: string) {
  const d = diaDa(p);
  if (f.tribunais.length && !f.tribunais.includes(p.sigla_tribunal ?? '')) return false;
  if (f.oab !== 'todas' && p.oab !== f.oab) return false;
  if (f.ate !== 'todos' && !(d && diasAte(d, hoje) <= Number(f.ate))) return false;
  if (f.desde !== 'todos' && p.resolvida_em && diasAte(p.resolvida_em, hoje) < -Number(f.desde)) return false;
  if (f.semProcesso && p.processo_id) return false;
  if (f.conferir && !(p.situacao || (!resolvida(p) && p.prazo_sugerido?.certeza === 'generica'))) return false;
  return true;
}

/** O recorte que vem dos Dashboards (?ver=novas, periodo-90, mes-2026-10), pela data de disponibilização. */
export function lerRecorte(ver: string | null, hoje: string): { desde: string; ate?: string; soPendentes: boolean; texto: string } | null {
  const menos = (n: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  if (ver === 'novas') return { desde: menos(364), soPendentes: true, texto: 'Mostrando só as publicações não lidas do último ano' };
  const n = Number(/^periodo-(\d{1,3})$/.exec(ver || '')?.[1]) || 0;
  if (n) { const d = Math.min(n, 366); return { desde: menos(d - 1), soPendentes: false, texto: `Mostrando só as publicações dos últimos ${d} dias` }; }
  const mes = /^mes-(\d{4})-(\d{2})$/.exec(ver || '');
  if (!mes) return null;
  const fim = new Date(Date.UTC(Number(mes[1]), Number(mes[2]), 0)).toISOString().slice(0, 10);
  return { desde: `${mes[1]}-${mes[2]}-01`, ate: fim, soPendentes: false, texto: `Mostrando só as publicações de ${mes[2]}/${mes[1]}` };
}
