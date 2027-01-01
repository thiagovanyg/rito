// Relato do caso (WhatsApp, etapa 9): datas dos fatos, dólares e os passos da análise como a tela mostra.
import type { AnaliseRelato } from './api-relato.ts';

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** '2024-03-12' → '12/03/2024'; '2024-03' → 'mar/2024'; '2024' → '2024'; sem data → 'Sem data' */
export function dataDoFato(d: string | null): string {
  if (!d) return 'Sem data';
  const [a, m, dia] = d.split('-');
  return dia ? `${dia}/${m}/${a}` : m ? `${MESES[Number(m) - 1]}/${a}` : a;
}

/** O que a pessoa digitou → data da API; '' = sem data (null); undefined = não entendi */
export function lerData(texto: string): string | null | undefined {
  const t = texto.trim().toLowerCase();
  if (!t || t === 'sem data') return null;
  let r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (r) {
    const iso = `${r[3]}-${r[2].padStart(2, '0')}-${r[1].padStart(2, '0')}`;
    const d = new Date(`${iso}T12:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : undefined;
  }
  r = /^(\d{1,2}|[a-zç]{3,})\/(\d{4})$/.exec(t);
  if (r) {
    const m = /^\d/.test(r[1]) ? Number(r[1]) : MESES.indexOf(r[1].slice(0, 3)) + 1;
    return m >= 1 && m <= 12 ? `${r[2]}-${String(m).padStart(2, '0')}` : undefined;
  }
  return /^\d{4}$/.test(t) ? t : undefined;
}

/** Apontamentos por salvar que vão para o rascunho atual: se alguém mudou os salvos nesse meio tempo, ficam os dois textos. */
export function levarApontamentos(minhas: string, deAntes: string, atuais: string): string {
  const a = atuais.trim();
  return !a || a === deAntes.trim() || a === minhas.trim() ? minhas : `${a}\n\n${minhas}`;
}

/** dólares com duas casas; a estimativa é arredondada para cima, para nunca prometer menos */
export const dolar = (v: number, paraCima = false) => `US$ ${(paraCima ? Math.ceil(v * 100 - 1e-9) / 100 : v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const custo = (v: number | null) => (v === null ? 'custo não calculado' : `custou ${v > 0 && v < 0.01 ? 'menos de US$ 0,01' : dolar(v)}`);

export type Passo = { texto: string; estado: 'ok' | 'agora' | 'erro' | 'depois'; sub?: string };
const minutos = (iso: string, agora: number) => { const n = Math.floor((agora - new Date(iso).getTime()) / 60000); return n < 1 ? 'começou agora' : `começou há ${n} minuto${n > 1 ? 's' : ''}`; };

/** Os passos da análise. Numa que não terminou, o passo em que parou aparece com erro e os seguintes não aparecem. */
export function passosDaAnalise(a: Pick<AnaliseRelato, 'situacao' | 'etapa' | 'parte' | 'partes' | 'transcrever' | 'etapa_em'>, agora = Date.now()): Passo[] {
  const etapas: Array<[string, string]> = [...(a.transcrever ? [['audios', 'Transcrever o áudio que faltava'] as [string, string]] : []), ['preparo', 'Esconder CPF, telefone e nome do contato no texto'],
    ['leitura', 'Ler a conversa, as fotos e os PDFs'], ['gravacao', 'Escrever o relato e ligar cada fato à origem']];
  const viva = a.situacao === 'fila' || a.situacao === 'rodando';
  const aqui = etapas.findIndex(([id]) => id === a.etapa);
  const passos = etapas.map(([id, texto], i): Passo => {
    if (i < aqui) return { texto, estado: 'ok' };
    if (i > aqui) return { texto, estado: 'depois' };
    const partes = id === 'leitura' && !!a.partes && a.partes > 1 && !!a.parte;
    if (!viva) return { texto, estado: 'erro', sub: partes ? `Parou na parte ${a.parte} de ${a.partes}` : undefined };
    return { texto, estado: 'agora', sub: [partes ? `Parte ${a.parte} de ${a.partes}` : '', a.etapa_em ? minutos(a.etapa_em, agora) : ''].filter(Boolean).join(', ').replace(/^c/, 'C') || undefined };
  });
  return viva ? passos : passos.filter((p) => p.estado !== 'depois');
}

const ETAPAS_DA_PETICAO: Record<string, string> = { fila: 'Na fila: a IA atende um pedido por vez', preparo: 'Separando os fatos e escondendo os dados pessoais', tese: 'Definindo a tese para pesquisar',
  pesquisa: 'Pesquisando julgados no Jusratio', redacao: 'Escrevendo o rascunho da peça', gravacao: 'Gravando o rascunho no cartão' };
export const etapaDaPeticao = (etapa: string) => ETAPAS_DA_PETICAO[etapa] || 'Escrevendo o rascunho da peça';
