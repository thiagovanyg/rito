// Os formatos e as chamadas da tela Publicações (rotas /api/intimacoes/fila, desfazer e limpeza).
import { api } from '../../lib/api';

export interface PrazoCriado { id: number; descricao: string; vencimento: string; situacao: string; dias: number | null; dias_uteis: boolean | null; responsavel_id: number | null; responsavel_nome: string | null }
export interface AcaoIa { o_que: string; dias: number | null; dias_uteis: boolean; base: string; vencimento: string | null; verificado: boolean | null }
export type Analise =
  | { estado: 'desligada' | 'aguardando' | 'sem' | 'falhou' }
  | { estado: 'pronta'; titulo: string | null; resumo: string | null; analise: string | null; acoes: AcaoIa[]; atencao: string[];
      destinatario: { para: 'nosso' | 'ambas' | 'contraria' | 'incerto'; quem: string; porque: string } | null;
      conferida_em: string | null; conferida_por: string | null };
export interface Leitura { publicacao: string; vencimento: string | null }
export interface ItemFila {
  id: number;
  numero_cnj: string;
  sigla_tribunal: string | null;
  tribunal: string | null;
  tipo_comunicacao: string | null;
  tipo_documento: string | null;
  nome_orgao: string | null;
  nome_classe: string | null;
  data_disponibilizacao: string;
  data_publicacao: string | null;
  processo_id: number | null;
  processo_responsavel: number | null;
  oab: string | null;
  cancelada: boolean;
  fontes: string[];
  possivel_repetida_de: number | null;
  juntada_por: number | null;
  principal_id: number | null;
  data_a_conferir: boolean;
  leituras: {
    disponibilizacao: Leitura | null; publicacao: (Leitura & { refaz_ia?: boolean }) | null;
    /** o que passa a valer se a data for corrigida */
    corrigida: { dias: number; dias_uteis: boolean; generica: boolean; primeira_publicacao: string | null };
  } | null;
  link: string | null;
  tem_certidao: boolean;
  lida_em: string | null;
  lida_por_nome: string | null;
  situacao: 'data' | 'repetida' | 'processo' | null;
  resumo: string;
  busca: string;
  clientes: Array<{ id: number; nome: string; polo: string | null }>;
  contraria: string | null;
  partes: string[];
  prazos: PrazoCriado[];
  prazo_sugerido: { dias: number; dias_uteis: boolean; descricao: string; base?: string; certeza: 'regra' | 'generica'; ia?: boolean; inicio: string | null; vencimento: string | null; tribunal: string | null } | null;
  republicada: { primeira_disponibilizacao: string; primeira_publicacao: string | null } | null;
  ia: Analise;
  resolvida_em?: string | null;
}
export interface Fila { hoje: string; total: number; itens: ItemFila[] }
export interface PreviaLimpeza { antes: string; total: number; mantidas: { data_a_conferir: number; repetida: number; vence_de_hoje_em_diante: number; sem_sugestao_recente: number } }

export const filaApi = {
  ler: (situacao: 'pendentes' | 'resolvidas', recorte?: { desde: string; ate?: string } | null, busca: string[] = []) =>
    api<Fila>(`/api/intimacoes/fila?situacao=${situacao}${recorte ? `&desde=${recorte.desde}${recorte.ate ? `&ate=${recorte.ate}` : ''}` : ''}${busca.map((b) => `&busca=${encodeURIComponent(b)}`).join('')}`),
  uma: (id: number) => api<Fila>(`/api/intimacoes/fila?id=${id}`),
  naoLida: (id: number) => api(`/api/intimacoes/${id}/nao-lida`, { method: 'POST', body: {} }),
  desfazerPrazo: (prazoId: number) => api(`/api/prazos/${prazoId}/desfazer-criacao`, { method: 'POST', body: {} }),
  conferirAnalise: (id: number, desfazer = false) => api(`/api/intimacoes/${id}/analise-conferida`, { method: 'POST', body: { desfazer } }),
  voltarRepetida: (id: number, com: number) => api(`/api/intimacoes/${id}/nao-repetida`, { method: 'POST', body: { desfazer: true, com } }),
  dataDaPublicacao: (id: number, publicacao: string) => api(`/api/intimacoes/${id}/data-conferida`, { method: 'POST', body: { publicacao } }),
  calcular: (dados: { inicio: string; dias: number; dias_uteis: boolean; tribunal?: string }) =>
    api<{ vencimento: string; avisos?: string[] }>('/api/prazos/calcular', { method: 'POST', body: dados }),
  previaLimpeza: (antes: string) => api<PreviaLimpeza>(`/api/intimacoes/fila-antiga?antes=${antes}`),
  limpar: (antes: string) => api<{ marcadas: number }>('/api/intimacoes/fila-antiga', { method: 'POST', body: { antes } }),
};
