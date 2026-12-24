// Chamadas das automações dos quadros. Rotas em api/src/rotas-automacoes.js.
import { api } from './api';
import type { CampoFluxo } from './api-fluxos';

export interface Gatilho {
  tipo: string;
  fase_id?: number | null;
  origem?: string | null;
  campos?: string[];
  modo?: 'qualquer' | 'todos';
  dias?: number | string;
  hora?: string;
  dias_semana?: number[];
  numero_id?: number | null;
  oab_id?: number | null;
  buscar_por?: string | null;
  mapa?: Array<{ de: string; para: string }>;
}
export interface Condicao { campo: string; operador: string; valor: string | null }
export interface Condicoes { modo: 'todas' | 'qualquer'; itens: Condicao[] }
export interface Acao {
  tipo: string;
  agente_id?: number | null;
  /** Google (E13): campo que recebe o link da pasta; duração do evento em minutos */
  campo_link?: string;
  duracao_min?: number | string;
  entrada?: string;
  tese?: string;
  saida?: string;
  fase_id?: number | null;
  fluxo_id?: number | null;
  campo?: string;
  valor?: string;
  usuarios?: number[];
  titulo?: string;
  descricao?: string | null;
  responsavel_id?: number | null;
  prazo_dias_uteis?: number | string | null;
  data_do_campo?: string;
  so_sem_tarefa?: boolean;
  dias_antes?: number | string;
  texto?: string;
  tipo_compromisso?: string;
  em_dias_uteis?: number | string;
  hora?: string;
  numero_id?: number | null;
  telefone_campo?: string | null;
  url?: string;
  campos?: string[];
  gravar?: { caminho: string; campo: string } | null;
  quantidade?: number | string;
  unidade?: string;
  valores?: Array<{ campo: string; valor: string }>;
  so_sem_cartao?: boolean;
  modelo_meta?: { nome: string; idioma: string; variaveis: string[] } | null;
}
export interface Definicao { nome: string; descricao: string; ativa: boolean; gatilho: Gatilho; condicoes: Condicoes; acoes: Acao[] }

export type Situacao = 'pendente' | 'aguardando' | 'rodando' | 'ok' | 'erro' | 'ignorada';
export interface Automacao extends Omit<Definicao, 'descricao'> {
  id: number;
  fluxo_id: number;
  descricao: string | null;
  so_responsavel: boolean;
  tem_endereco: boolean;
  ultima_execucao?: { situacao: Situacao; criado_em: string } | null;
  erros?: number;
}
export interface Execucao {
  id: number;
  automacao_id: number;
  automacao_nome: string;
  card_id: number | null;
  card_titulo: string | null;
  situacao: Situacao;
  passos: Array<{ passo: number; ok: boolean | null; texto: string; em: string }>;
  erro: string | null;
  criado_em: string;
  rodar_em: string;
}
export interface NumeroAutomacao { id: number; nome: string; provedor: string; ativo: boolean; envia_automacao: boolean; funcao?: string }
export interface Opcoes {
  gatilhos: Record<string, string>;
  acoes: Record<string, string>;
  em_breve: { gatilhos: Record<string, string>; acoes: Record<string, string> };
  operadores: string[];
  fluxos: Array<{ id: number; nome: string; ativo: boolean; fases: Array<{ id: number; nome: string; ativo: boolean }> }>;
  campos: Array<Pick<CampoFluxo, 'id' | 'chave' | 'rotulo' | 'tipo' | 'opcoes'>>;
  membros: Array<{ id: number; nome: string }>;
  numeros: NumeroAutomacao[];
  oabs: Array<{ id: number; nome: string }>;
  variaveis: string[];
  agentes?: Array<{ id: number; nome: string; tipo: 'peticionamento' | 'atendimento' | 'analise' }>;
  responsavel: boolean;
}
export interface Salva { automacao: Automacao; endereco?: string; segredo?: string }

export const automacoesApi = {
  opcoes: () => api<Opcoes>('/api/automacoes/opcoes'),
  listar: (fluxo: number) => api<{ automacoes: Automacao[] }>(`/api/automacoes?fluxo=${fluxo}`),
  criar: (fluxoId: number, d: Definicao) => api<Salva>('/api/automacoes', { method: 'POST', body: { ...d, fluxo_id: fluxoId } }),
  atualizar: (id: number, d: Partial<Definicao>) => api<Salva>(`/api/automacoes/${id}`, { method: 'PATCH', body: d }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/automacoes/${id}`, { method: 'DELETE' }),
  simular: (fluxoId: number, cardId: number, d: Definicao) => api<{ atende: boolean; passos: string[] }>('/api/automacoes/simular', { method: 'POST', body: { ...d, fluxo_id: fluxoId, card_id: cardId } }),
  endereco: (id: number) => api<{ endereco: string }>(`/api/automacoes/${id}/endereco`, { method: 'POST' }),
  segredo: (id: number) => api<{ segredo: string }>(`/api/automacoes/${id}/segredo`, { method: 'POST' }),
  execucoes: (fluxo: number) => api<{ execucoes: Execucao[] }>(`/api/automacoes/execucoes?fluxo=${fluxo}`),
  rodarDeNovo: (id: number) => api<{ ok: boolean }>(`/api/automacoes/execucoes/${id}/rodar`, { method: 'POST' }),
  liberarNumero: (id: number, liberado: boolean) => api<{ numero: NumeroAutomacao }>(`/api/automacoes/numeros/${id}`, { method: 'PUT', body: { envia_automacao: liberado } }),
};
