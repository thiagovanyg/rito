// Google Drive, Google Agenda e a tela Integrações (E13). Rotas em api/src/rotas-google.js.
import { api } from './api';

export interface ConfigGoogle {
  modo: 'simulado' | 'real';
  conectado: boolean;
  conta_google: string | null;
  conectado_em: string | null;
  cliente: { definido: boolean; fim?: string };
  endereco_de_retorno: string | null;
  raiz_nome: string;
  raiz_fixada?: boolean;
  subpastas: string[];
  agenda: { id: string; nome: string } | null;
  agenda_ativa: boolean;
  envio_automatico: boolean;
  ia_classificar: boolean;
  ia_provedor: string | null;
  escopos: string[];
}
export interface ItemFila {
  id: number; fonte: 'midia' | 'arquivo'; card_id: number | null; cliente_id: number | null; nome_original: string; mime: string | null; tamanho: number | null;
  legenda: string | null; tipo_sugerido: string | null; sugerido_por: 'nome' | 'ia'; tipo: string | null; nome_final: string | null; subpasta: string | null;
  numero_pessoal: boolean; situacao: 'pendente' | 'enviado' | 'erro' | 'descartado'; automatico: boolean; erro: string | null; drive_link: string | null;
  criado_em: string; decidido_em: string | null; card_titulo: string | null; cliente_nome: string | null;
}
export interface LogIntegracao {
  id: number; integracao: string; nivel: 'info' | 'aviso' | 'erro'; etapa: string; mensagem: string; dica: string | null;
  detalhe: Record<string, string | number | boolean>; criado_em: string; usuario_nome: string | null;
}
export interface CartaoIntegracao {
  id: string; nome: string; estado: 'ok' | 'erro' | 'desligada'; conectado: boolean; modo?: string; detalhe?: string | null;
  erros_24h: number; ultimo_em: string | null; ultimo_nivel: string | null;
  pendentes?: number; com_erro?: number; enviados?: number; ultimo_envio?: string | null;
  numeros?: Array<{ id: number; nome: string; funcao: string; conectado: boolean }>;
  provedores?: Array<{ id: string; nome: string; pronto: boolean }>;
}
export interface StatusIntegracoes {
  integracoes: CartaoIntegracao[];
  automacoes: { ativas: number; total: number; erros_24h: number; ok_24h: number; na_fila: number; falhas: Array<{ id: number; erro: string | null; criado_em: string; automacao: string; card_id: number | null }> };
}
export interface ResultadoAgenda { ativo: boolean; criados: number; atualizados: number; removidos: number; erros: number }

export const googleApi = {
  config: () => api<{ google: ConfigGoogle; tipos: string[] }>('/api/google'),
  salvarCliente: (client_id: string, client_secret: string) => api<{ google: ConfigGoogle }>('/api/google/cliente', { method: 'PUT', body: { client_id, client_secret } }),
  modo: (modo: 'simulado' | 'real') => api<{ google: ConfigGoogle }>('/api/google/modo', { method: 'PUT', body: { modo } }),
  opcoes: (d: Partial<Pick<ConfigGoogle, 'raiz_nome' | 'subpastas' | 'envio_automatico' | 'ia_classificar' | 'ia_provedor' | 'agenda_ativa'>>) =>
    api<{ google: ConfigGoogle }>('/api/google/opcoes', { method: 'PUT', body: d }),
  conectar: () => api<{ url?: string; simulado: boolean }>('/api/google/conectar', { method: 'POST', body: {} }),
  desconectar: () => api<{ revogado: boolean }>('/api/google/desconectar', { method: 'POST', body: {} }),
  agendas: () => api<{ agendas: Array<{ id: string; nome: string; principal: boolean }> }>('/api/google/agendas'),
  escolherAgenda: (id: string) => api<{ agenda: { id: string; nome: string } }>('/api/google/agenda', { method: 'PUT', body: { id } }),
  enviarAgenda: () => api<{ resultado: ResultadoAgenda }>('/api/google/agenda/enviar-agora', { method: 'POST', body: {} }),
  fila: (situacao: 'abertos' | 'enviado' = 'abertos') => api<{ itens: ItemFila[]; tipos: string[]; subpastas: string[] }>(`/api/drive/fila?situacao=${situacao}`),
  confirmar: (itens: Array<{ id: number; tipo?: string; nome_final?: string; subpasta?: string }>) =>
    api<{ resultado: Array<{ id: number; ok: boolean; erro?: string; drive_link?: string }> }>('/api/drive/fila/confirmar', { method: 'POST', body: { itens } }),
  descartar: (id: number) => api<{ ok: boolean }>(`/api/drive/fila/${id}/descartar`, { method: 'POST', body: {} }),
  status: () => api<StatusIntegracoes>('/api/integracao-status'),
  logs: (integracao?: string, nivel?: string) => api<{ logs: LogIntegracao[]; integracoes: Record<string, string> }>(
    `/api/integracao-logs?limite=150${integracao ? `&integracao=${integracao}` : ''}${nivel ? `&nivel=${nivel}` : ''}`),
};

// ---------- Botões "Pasta no Drive" e "Enviar ao Drive" ----------
export interface EstadoDrive { ligado: boolean; simulado: boolean; pode_enviar: boolean; pode_processo: boolean; tipos: string[]; subpastas: string[] }
export interface AlvoPasta { card_id?: number | null; cliente_id?: number | null; caso_id?: number | null; processo_id?: number | null }
export interface PastaDrive { pasta_id: string; link: string | null }
export interface ResultadoEnvio { documento_id: number; ok: boolean; ja_estava?: boolean; drive_link?: string; erro?: string; codigo?: string; alvo?: AlvoPasta }
export interface PedidoEnvio { documento_id: number; tipo?: string; subpasta?: string; nome_final?: string }

const aQuery = (a: AlvoPasta) => Object.entries(a).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&');
export const driveApi = {
  estado: () => api<EstadoDrive>('/api/drive/estado'),
  pasta: (alvo: AlvoPasta) => api<{ pasta: PastaDrive | null }>(`/api/drive/pastas?${aQuery(alvo)}`),
  criarPasta: (alvo: AlvoPasta, refazer = false) => api<{ pasta: PastaDrive }>('/api/drive/pastas', { method: 'POST', body: { ...alvo, ...(refazer ? { refazer: true } : {}) } }),
  enviar: (itens: PedidoEnvio[]) => api<{ resultado: ResultadoEnvio[] }>('/api/drive/documentos/enviar', { method: 'POST', body: { itens } }),
  enviarDoCartao: (cardId: number) => api<{ resultado: { enviados: number; ja_enviados: number; sem_acesso: number; erros: string[] } }>(`/api/drive/cartoes/${cardId}/enviar`, { method: 'POST', body: {} }),
};
