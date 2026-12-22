// "Conectar ao Claude" (E14). Rotas em api/src/rotas-mcp.js.
import { api } from './api';

export interface AcessoClaude {
  id: number; nome: string; fim: string; expira_em: string; ultimo_uso: string | null; criado_em: string; usuario_id: number; pessoa: string;
}
export interface ConfigClaude {
  ligado: boolean;
  aceite_em: string | null;
  pode_criar: boolean;
  endereco: string | null;
  dias_de_validade: number;
  texto_do_aceite: string;
  meus_acessos: AcessoClaude[];
  // só o responsável recebe:
  aceite_por?: string | null;
  papeis?: string[];
  cargos?: number[];
  papeis_do_escritorio?: string[];
  cargos_do_escritorio?: Array<{ id: number; nome: string }>;
  todos_os_acessos?: AcessoClaude[];
}
export interface AcessoCriado { token: string; acesso: { id: number; nome: string; expira_em: string }; endereco: string | null; aviso: string }

export const claudeApi = {
  config: () => api<ConfigClaude>('/api/conectar-claude'),
  salvar: (d: { ligado?: boolean; aceite?: boolean; papeis?: string[]; cargos?: number[] }) =>
    api<{ ok: boolean; ligado: boolean; acessos_revogados: number }>('/api/conectar-claude', { method: 'PUT', body: d }),
  criarAcesso: (nome: string) => api<AcessoCriado>('/api/conectar-claude/acessos', { method: 'POST', body: { nome } }),
  revogar: (id: number) => api<{ ok: boolean }>(`/api/conectar-claude/acessos/${id}`, { method: 'DELETE' }),
};
