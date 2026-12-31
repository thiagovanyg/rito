// Agentes de IA e Jusratio (E11). Rotas em api/src/rotas-agentes.js.
import { api } from './api';

export type TipoAgente = 'peticionamento' | 'atendimento' | 'analise';
export interface ProvedorIa {
  id: string; nome: string; nuvem: boolean; aviso: string | null; modelo_padrao: string; modelos: string[]; sem_chave: boolean; precisa_url: boolean;
  /** nome, o que o modelo lê e se o preço é conhecido (sem isso o custo não é calculado) */
  modelos_info?: Record<string, { nome: string; imagens: boolean; pdf: boolean; preco: boolean }>;
  onde_chave: string | null; chave: string | null; url: string | null; aceite_nuvem: boolean; pronto: boolean;
}
export interface ConfigAgente {
  provedor?: string; modelo_ia: string; esforco: string;
  // peticionamento
  modulo?: string; modelo_estilo_id?: number | null; modelo_estilo_texto?: string; instrucoes?: string; usar_jurisprudencia?: boolean;
  // atendimento
  avatar?: string; wa_numero_id?: number | null; prompt?: string; acoes?: string[]; modelo?: string | null;
  // análise
  tarefa?: string; campos_saida?: string[]; /** só no relato da conversa */ enviar_arquivos?: boolean;
}
export interface Agente { id: number; tipo: TipoAgente; nome: string; ativo: boolean; arquivado: boolean; versao: number; criado_em: string; atualizado_em: string; config?: ConfigAgente }
export interface VersaoAgente { versao: number; config: ConfigAgente; criado_em: string; criado_por_nome: string | null }
export interface ExecucaoAgente { id: number; versao: number; origem: string; situacao: string; saida_tipo: string | null; peca_id: number | null; erro: string | null; criado_em: string; usuario_nome: string | null; consultas_jusratio: number | null }
export interface ConfigJusratio { ativo: boolean; chave: string | null; teto_por_peca: number }
export interface OpcoesAgentes {
  tipos: Record<string, string>; modulos: Record<string, string>; provedores: ProvedorIa[]; esforcos: string[];
  acoes: Record<string, string>; tarefas: Record<string, string>; modelos_atendimento: Record<string, string>;
  modelos_peca: Array<{ id: number; nome: string; tipo: string }>;
  numeros: Array<{ id: number; nome: string; funcao: string }>;
  jusratio: ConfigJusratio;
}
export interface ResultadoAgente {
  execucao_id: number; agente: { id: number; nome: string; versao: number }; saidaTipo: string; texto: string; pecaId?: number; campos?: Record<string, unknown> | null;
  resultado: {
    peca_id?: number; nao_verificadas?: Array<{ trecho: string; motivo: string }>; julgados?: Array<{ ident: string; tribunal: string | null; numero: string | null; data_julgamento: string | null; link: string | null; superado: boolean | null }>;
    superados?: Array<{ tribunal: string | null; numero: string | null }>; aviso_jusratio?: string | null; cortado?: boolean;
    resposta?: string; acao?: string; motivo?: string | null; acao_pedida?: string | null; acao_permitida?: boolean | null; aviso?: string | null;
  };
}

export const agentesApi = {
  opcoes: () => api<OpcoesAgentes>('/api/agentes/opcoes'),
  listar: (arquivados = false) => api<{ agentes: Agente[] }>(`/api/agentes${arquivados ? '?arquivados=1' : ''}`),
  ver: (id: number) => api<{ agente: Agente }>(`/api/agentes/${id}`),
  criar: (d: { tipo: TipoAgente; nome: string; config: Partial<ConfigAgente> }) => api<{ agente: Agente }>('/api/agentes', { method: 'POST', body: d }),
  editar: (id: number, d: { nome?: string; ativo?: boolean; arquivado?: boolean; config?: Partial<ConfigAgente> }) => api<{ agente: Agente }>(`/api/agentes/${id}`, { method: 'PATCH', body: d }),
  versoes: (id: number) => api<{ versoes: VersaoAgente[] }>(`/api/agentes/${id}/versoes`),
  execucoes: (id: number) => api<{ execucoes: ExecucaoAgente[] }>(`/api/agentes/${id}/execucoes`),
  testar: (id: number, d: { texto: string; tese?: string; telefone?: string }) => api<ResultadoAgente>(`/api/agentes/${id}/testar`, { method: 'POST', body: d }),
  provedores: () => api<{ provedores: ProvedorIa[] }>('/api/agentes/provedores'),
  salvarProvedor: (id: string, d: { token?: string; url?: string; aceite_nuvem?: boolean; apagar_token?: boolean }) => api<{ provedor: ProvedorIa }>(`/api/agentes/provedores/${id}`, { method: 'PUT', body: d }),
  testarProvedor: (id: string) => api<{ ok: boolean; mensagem: string }>(`/api/agentes/provedores/${id}/testar`, { method: 'POST', body: {} }),
  jusratio: () => api<{ config: ConfigJusratio }>('/api/jusratio'),
  salvarJusratio: (d: { token?: string; ativo?: boolean; teto_por_peca?: number; apagar_token?: boolean }) => api<{ config: ConfigJusratio }>('/api/jusratio', { method: 'PUT', body: d }),
  testarJusratio: () => api<{ ok: boolean; mensagem?: string; ferramentas?: number; faltam?: string[]; saldo?: Array<{ nome: string; valor: number }> | null }>('/api/jusratio/testar', { method: 'POST', body: {} }),
};
