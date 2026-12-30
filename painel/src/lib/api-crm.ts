// CRM, ZapSign e conversa dentro do cartão (E10). Rotas em api/src/rotas-crm.js.
import { api } from './api';

export interface ConfigCrm { ativo: boolean; fluxo_id: number | null; fase_id: number | null; rodizio_ids: number[]; campo_telefone: string; campo_origem: string | null }
export interface ConfigZapsign {
  modo: 'simulado' | 'sandbox' | 'producao';
  modelo_id: string | null;
  variaveis: Array<{ de: string; valor: string }>;
  campos: Record<string, string>;
  token: { definido: boolean; fim?: string };
  webhook: string | null;
  pronto: boolean;
}
export interface ContratoCard { id: number; situacao: 'enviado' | 'assinado' | 'recusado' | 'expirado'; simulado: boolean; documento_id: number | null; criado_em: string; atualizado_em: string }
export interface MensagemCard { id: number; direcao: 'entrada' | 'saida'; autor: string; texto: string; criado_em: string; usuario_nome?: string | null; pelo_celular?: boolean; editada_em?: string | null; erro?: string | null; envio_incerto?: boolean }
export interface CardDaConversa { id: number; titulo: string; fluxo_id: number; fluxo_nome: string; fase_nome: string }

export const crmApi = {
  config: () => api<{ config: ConfigCrm }>('/api/crm/config'),
  salvarConfig: (d: Partial<ConfigCrm>) => api<{ config: ConfigCrm }>('/api/crm/config', { method: 'PUT', body: d }),
  zapsign: () => api<{ config: ConfigZapsign }>('/api/zapsign'),
  salvarZapsign: (d: Record<string, unknown>) => api<{ config: ConfigZapsign }>('/api/zapsign', { method: 'PUT', body: d }),
  modelos: () => api<{ modelos: Array<{ token: string; nome: string }> }>('/api/zapsign/modelos', { method: 'POST', body: {} }),
  trocarEndereco: () => api<{ config: ConfigZapsign }>('/api/zapsign/trocar-endereco', { method: 'POST', body: {} }),
  contratos: (card: number) => api<{ contratos: ContratoCard[]; zapsign: { pronto: boolean; modo: string } }>(`/api/cards/${card}/contrato`),
  gerarContrato: (card: number) => api<{ contrato: ContratoCard; simulado: boolean }>(`/api/cards/${card}/contrato`, { method: 'POST', body: {} }),
  simularContrato: (card: number, acao: 'assinar' | 'recusar') => api<unknown>(`/api/cards/${card}/contrato/simular`, { method: 'POST', body: { acao } }),
  conversaDoCard: (card: number) => api<{ conversa: { id: number; nome: string | null; numero: string | null; numero_wa: { nome: string; funcao: string } | null } | null; mensagens: MensagemCard[] }>(`/api/cards/${card}/conversa`),
  enviarNoCard: (card: number, texto: string) => api<{ mensagem: MensagemCard }>(`/api/cards/${card}/conversa/mensagens`, { method: 'POST', body: { texto } }),
  cardsDaConversa: (conversa: number) => api<{ cards: CardDaConversa[]; pessoal?: boolean }>(`/api/whatsapp/inbox/${conversa}/card`),
  criarCardDaConversa: (conversa: number, d: { fluxo_id?: number; fase_id?: number }) => api<{ card_id: number; criado: boolean }>(`/api/whatsapp/inbox/${conversa}/card`, { method: 'POST', body: d }),
};

export interface ConfigAtivacao { campo_nome: string | null; campo_tipo_cliente: string | null; campo_cpf: string; campo_cnpj: string | null; campo_email: string | null; campo_telefone: string; campo_tipo_acao: string | null; campo_documentos: string | null; listas: Record<string, string[]> }
export interface DocumentoPedido { id: number; nome: string; recebido: boolean; arquivo_id: number | null; recebido_em: string | null }
export const ativacaoApi = {
  config: () => api<{ config: ConfigAtivacao }>('/api/ativacao/config'),
  salvar: (d: Partial<ConfigAtivacao>) => api<{ config: ConfigAtivacao }>('/api/ativacao/config', { method: 'PUT', body: d }),
  documentos: (card: number) => api<{ documentos: DocumentoPedido[] }>(`/api/cards/${card}/documentos-pedidos`),
  marcar: (card: number, id: number, recebido: boolean) => api<{ documentos: DocumentoPedido[] }>(`/api/cards/${card}/documentos-pedidos/${id}`, { method: 'PATCH', body: { recebido } }),
};
