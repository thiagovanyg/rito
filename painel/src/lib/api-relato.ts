// Relato do caso a partir da conversa (WhatsApp, etapa 9). Rotas em api/src/rotas-relato.js.
import { api } from './api';

export interface OrigemFato { tipo: 'mensagem' | 'audio' | 'imagem' | 'pdf'; rotulo: string; mensagem_id?: number; midia_id?: number | null; pagina?: number | null }
export interface FatoRelato {
  id: string; data: string | null; texto: string; origem: OrigemFato | null;
  corrigido_por: string | null; acrescentado_por: string | null; texto_ia: { data: string | null; texto: string } | null;
}
export interface DocumentoRelato { midia_id: number; tipo_arquivo: string; nome: string; tipo: string | null; marcado: boolean }
export interface NaoLido { tipo: string; nome: string | null; motivo: string; quando: string }
export interface VersaoRelato {
  id: number; versao: number; situacao: 'rascunho' | 'substituido' | 'aprovado'; revisao: number; fatos: FatoRelato[]; faltas: string[]; prescricao: string[];
  documentos: Array<{ nome: string; tipo: string | null }>; apontamentos: string; apontamentos_por: string | null; apontamentos_em: string | null;
  modelo_nome: string; custo_usd: number | null; analisado_em: string; aprovado_por: string | null; aprovado_em: string | null;
  /** só para quem pode abrir a conversa de onde veio */
  privado: { apagados: FatoRelato[]; nao_lidos: NaoLido[]; documentos: DocumentoRelato[] } | null;
}
export interface AnaliseRelato {
  id: number; situacao: 'fila' | 'rodando' | 'falhou' | 'interrompida' | 'cancelada'; etapa: string; parte: number | null; partes: number | null; transcrever: boolean;
  etapa_em: string | null; motivo: string | null; pedida_por: string | null; custo_usd: number | null; cobrada: boolean;
}
export interface TelaRelato {
  tem_conversa: boolean; pessoal: boolean; pode_analisar: boolean; pode_mexer_rascunho: boolean; pode_editar_aprovado: boolean;
  limites: { fato: number; falta: number; apontamentos: number };
  analise: AnaliseRelato | null; rascunho: VersaoRelato | null; aprovado: VersaoRelato | null; mensagens_novas: number;
  peticao: PeticaoDoRelato | null; pode_usar_na_peticao: boolean;
  versoes: Array<{ id: number; versao: number; situacao: VersaoRelato['situacao']; criado_em: string; criado_por: string | null; aprovado_em: string | null; aprovado_por: string | null }>;
}
/** o último pedido de peça feito a partir do relato aprovado deste cartão */
export interface PeticaoDoRelato {
  id: number; situacao: 'fila' | 'rodando' | 'pronta' | 'falhou' | 'interrompida' | 'cancelada'; etapa: string; motivo: string | null; avisos: string[]; relato_versao: number;
  pedida_por: string | null; peca: { id: number; titulo: string } | null; custo_usd: number | null; cobrada: boolean;
}
export interface PreviaPeticao {
  agentes: Array<{ id: number; nome: string; modelo_nome: string }>; desligados: string[]; limite: LimiteIa; max_tese: number;
  agente: { id: number; nome: string; nuvem: boolean } | null; jusratio?: { agente_usa: boolean; pesquisa: boolean };
  custo_estimado?: number | null; cabe?: boolean; aviso?: string | null; vazio?: boolean;
}
/** quais fatos, e não o texto deles: a API lê o relato aprovado no banco */
interface PedidoPeticao { agente_id?: number; relato_id: number; fatos: string[]; apontamentos: boolean }
export interface LimiteIa { teto_usd: number; gasto_usd: number; reservado_usd: number; resta_usd: number; sem_preco: number }
export interface PreviaRelato {
  pessoal: boolean; conversa: { nome: string | null; numero_wa: string | null }; agentes: Array<{ id: number; nome: string }>; limite: LimiteIa;
  transcricao: { pronta: boolean; motivo: string | null; por_vez: number };
  agente: { id: number; nome: string; provedor: string; modelo_nome: string; enviar_arquivos: boolean; le_fotos: boolean; le_pdf: boolean; nuvem: boolean } | null;
  ate_mensagem_id?: number; mensagens?: { textos: number; de?: string; ate?: string }; audios?: { com_texto: number; a_transcrever: number };
  arquivos?: Array<{ midia_id: number; tipo: 'pdf' | 'imagem'; nome: string; paginas: number | null; quando: string; marcado: boolean }>;
  fora?: NaoLido[]; partes?: number; custo_estimado?: number | null; cabe?: boolean; aviso?: string | null; vazio?: boolean;
}
export interface PedidoRelato { agente_id?: number; desmarcados?: number[]; transcrever?: boolean; ate_mensagem_id?: number }
/** qual rascunho a tela está mostrando, e em que revisão: a API recusa se já não for o atual */
type Mudanca = { relato_id: number; revisao: number };

const rota = (card: number, resto = '') => `/api/cards/${card}/relato${resto}`;
const enviar = (card: number, resto: string, body: object, method: 'POST' | 'PATCH' = 'POST') => api<TelaRelato>(rota(card, resto), { method, body });
export const relatoApi = {
  ver: (card: number) => api<TelaRelato>(rota(card)),
  previa: (card: number, d: PedidoRelato) => api<PreviaRelato>(rota(card, '/previa'), { method: 'POST', body: d }),
  analisar: (card: number, d: PedidoRelato) => enviar(card, '/analisar', d),
  cancelar: (card: number) => enviar(card, '/cancelar', {}),
  acrescentar: (card: number, d: Mudanca & { data: string | null; texto: string }) => enviar(card, '/fatos', d),
  mudarFato: (card: number, fato: string, d: Mudanca & { data?: string | null; texto?: string; apagado?: boolean }) => enviar(card, `/fatos/${fato}`, d, 'PATCH'),
  salvar: (card: number, d: Mudanca & { faltas?: string[]; apontamentos?: string; documentos?: Array<{ midia_id: number; marcado: boolean; tipo?: string }> }) => enviar(card, '', d, 'PATCH'),
  aprovar: (card: number, d: Mudanca) => enviar(card, '/aprovar', d),
  descartar: (card: number, d: Mudanca) => enviar(card, '/descartar', d),
  editar: (card: number) => enviar(card, '/editar', {}),
  previaPeticao: (card: number, d: PedidoPeticao & { com_tese: boolean }) => api<PreviaPeticao>(rota(card, '/peticao/previa'), { method: 'POST', body: d }),
  pedirPeticao: (card: number, d: PedidoPeticao & { tese?: string }) => enviar(card, '/peticao', d),
  cancelarPeticao: (card: number) => enviar(card, '/peticao/cancelar', {}),
  versao: (card: number, id: number) => api<{ relato: VersaoRelato }>(rota(card, `/versoes/${id}`)),
  limite: () => api<{ limite: LimiteIa }>('/api/agentes/limite'),
  salvarLimite: (teto_dia_usd: number) => api<{ limite: LimiteIa }>('/api/agentes/limite', { method: 'PUT', body: { teto_dia_usd } }),
};
