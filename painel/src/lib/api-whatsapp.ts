// Cliente tipado do WhatsApp (secretária + assistente). Formatos conferidos em api/src/rotas-whatsapp.js,
// api/src/secretaria.js, api/src/whatsapp.js, api/src/ia.js e api/src/chatgpt-conta.js.
import { api } from './api';

// ---------------------------------------------------------------- conexão
export type ProvedorWhatsapp = 'simulador' | 'qr' | 'painel';
export type SituacaoConexao = 'desconectado' | 'aguardando_qr' | 'conectando' | 'conectado' | string;

export interface ConexaoWhatsapp {
  provedor: ProvedorWhatsapp;
  situacao: SituacaoConexao;
  conectado: boolean;
  numero: string | null;
  nome: string | null;
  erro: string | null;
  /** imagem do QR (data URL) enquanto espera a leitura */
  qr_png: string | null;
  qr_expira_em: string | null;
  aviso: string;
}

export interface StatusWhatsapp {
  conexao: ConexaoWhatsapp;
  /** números cadastrados e ligados do escritório */
  numeros?: { total: number; conectados: number };
  assistente: { ligado: boolean; ia: string };
  /** há alguma mensagem que pode sair sozinha (a bolinha da aba Mensagens automáticas) */
  automaticas_ligadas?: boolean;
}

/** resposta de qr/iniciar e qr/consultar */
export interface PassoQr extends ConexaoWhatsapp {
  status: 'aguardando' | 'ja_conectado' | 'conectado' | 'expirado' | 'erro' | 'nao_iniciado';
}

// ---------------------------------------------------------------- conversas
export type AutorMensagem = 'contato' | 'ia' | 'modelo' | 'equipe' | 'sistema';

export interface ConversaResumo {
  id: number;
  jid: string;
  numero: string | null;
  nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  whatsapp_autorizado: boolean | null;
  lead_id: number | null;
  ia_pausada: boolean;
  aguardando_equipe_desde: string | null;
  ultima_entrada_em: string | null;
  ultima_saida_em: string | null;
  ultima_mensagem: string | null;
  ultimo_autor: AutorMensagem | null;
}

export interface Conversa {
  id: number;
  jid: string;
  numero: string | null;
  nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  whatsapp_autorizado: boolean | null;
  lead_id: number | null;
  ia_pausada: boolean;
  aguardando_equipe_desde: string | null;
  ultima_entrada_em: string | null;
  ultima_saida_em: string | null;
  aviso_lead_em: string | null;
  pausado_ate: string | null;
  criado_em: string;
}

export interface MensagemWhatsapp {
  id: number;
  conversa_id: number;
  direcao: 'entrada' | 'saida';
  autor: AutorMensagem;
  usuario_id: number | null;
  texto: string;
  wa_id: string | null;
  /** falha no envio */
  erro: string | null;
  criado_em: string;
}

// ---------------------------------------------------------------- secretária
export type ConsultaProcessos = 'todos' | 'nenhum' | 'alguns';
export type ChaveModelo =
  | 'confirmacao'
  | 'instrucoes'
  | 'instrucoes_presencial'
  | 'instrucoes_online'
  | 'confirmou'
  | 'remarcar'
  | 'remarcar_audiencia'
  | 'sair'
  | 'fora_expediente'
  // editados em WhatsApp › Mensagens automáticas
  | 'saudacao_lead'
  | 'cliente_menu'
  | 'cliente_atendente'
  | 'cliente_sem_consulta'
  | 'cliente_sem_compromisso'
  | 'cliente_recebida';

export type ModoAviso = 'automatico' | 'revisar' | 'desligado';

/** ritmo das respostas automáticas da Organização, em segundos (api/src/wa-ritmo.js) */
export interface RitmoRespostas { espera_min_s: number; espera_max_s: number; digitando: boolean; intervalo_s: number }
export type LimitesRitmo = Record<'espera_min_s' | 'espera_max_s' | 'intervalo_s', [number, number]>;

export interface ConfigSecretaria {
  consulta_processos: ConsultaProcessos;
  confirmar_atendimento: { ativo: boolean; horas: number };
  instrucoes_audiencia: { ativo: boolean; horas: number };
  janela: { ini: string; fim: string };
  /** dias: 0 (domingo) a 6 (sábado) */
  expediente: { dias: number[]; ini: string; fim: string };
  pausa_horas: number;
  intervalo_s: number;
  limite_dia: number;
  saudacao_lead: { ativo: boolean };
  ritmo: RitmoRespostas;
  atualizar_cliente: { modo: ModoAviso; ia: boolean };
  modelos: Record<ChaveModelo, string>;
}

export type MudancaSecretaria = Partial<{
  consulta_processos: ConsultaProcessos;
  confirmar_atendimento: Partial<{ ativo: boolean; horas: number }>;
  instrucoes_audiencia: Partial<{ ativo: boolean; horas: number }>;
  janela: Partial<{ ini: string; fim: string }>;
  expediente: Partial<{ dias: number[]; ini: string; fim: string }>;
  pausa_horas: number;
  intervalo_s: number;
  limite_dia: number;
  saudacao_lead: { ativo: boolean };
  /** null volta ao padrão */
  ritmo: Partial<RitmoRespostas> | null;
  atualizar_cliente: Partial<{ modo: ModoAviso; ia: boolean }>;
  /** null ou '' volta ao texto padrão (nos textos das Mensagens automáticas, só null) */
  modelos: Partial<Record<ChaveModelo, string | null>>;
}>;

export interface ItemFila {
  id: number;
  tipo: 'confirmacao' | 'instrucoes' | 'resposta';
  cliente_id: number | null;
  cliente_nome: string | null;
  compromisso_id: number | null;
  jid: string;
  texto: string;
  /** incerta = o WhatsApp não confirmou: pode ter chegado, e o Rito não repete sozinho */
  situacao: 'pendente' | 'enviada' | 'cancelada' | 'erro' | 'incerta';
  tentativas: number;
  erro: string | null;
  mensagem_id: number | null;
  criado_em: string;
  enviada_em: string | null;
}

// ---------------------------------------------------------------- IA do assistente
export type ProvedorIa = 'ollama' | 'claude' | 'openai' | 'gemini' | 'chatgpt_conta' | 'claude_conta' | 'nenhum';

export interface InfoProvedorIa {
  nome: string;
  modelo: string;
  nuvem: boolean;
  chave: boolean;
  custo: string;
  env?: string;
  conta?: boolean;
  experimental?: boolean;
}

export interface IaAssistente {
  provedor: ProvedorIa;
  modelo: string;
  nuvem: boolean;
  aceite_nuvem: boolean;
  /** só a dica mascarada (ex.: "••••abcd"); a chave inteira nunca volta */
  chave: string | null;
  pronta: boolean;
  conta_chatgpt: { email: string | null; plano: string | null } | null;
  conta_claude: { plano: string | null } | null;
}

export interface RespostaIa {
  ia: IaAssistente;
  provedores: Partial<Record<ProvedorIa, InfoProvedorIa>>;
  pode_guardar_chave: boolean;
}

export type MudancaIa = Partial<{ provedor: ProvedorIa; modelo: string; chave: string; aceite_nuvem: boolean }>;

export interface TesteIa {
  ok: boolean;
  ms?: number;
  texto?: string | null;
  confiavel?: boolean;
  exemplo?: string;
  aviso?: string;
  erro?: string;
}

export interface LoginContaChatgpt {
  situacao: 'nenhum' | 'aguardando' | 'ok' | 'expirado' | 'erro' | string;
  codigo?: string | null;
  url?: string;
  expira_em?: string;
  erro?: string | null;
  email?: string | null;
  plano?: string | null;
}

export interface SituacaoContaChatgpt {
  ligado: boolean;
  login: LoginContaChatgpt;
  conta: { email: string | null; plano: string | null } | null;
}

export interface StatusClaudeCode {
  instalado: boolean;
  logado: boolean;
  assinatura: boolean;
  plano: string | null;
  detalhe: string;
  cli?: string | null;
}

export interface SituacaoContaClaude {
  ligado: boolean;
  status: StatusClaudeCode;
  conta: { plano: string | null; em?: string } | null;
  modelos: string[];
}

// ---------------------------------------------------------------- simulador
export interface ResultadoSimulador {
  acao?: string;
  motivo?: string;
  duplicada?: boolean;
  lead_id?: number;
  compromisso_id?: number;
  resposta?: Partial<MensagemWhatsapp> & { mensagem_id?: number; erro?: string | null };
}

// ---------------------------------------------------------------- chamadas
export const whatsappApi = {
  status: () => api<StatusWhatsapp>('/api/whatsapp'),
  ligarAssistente: (ia_ligada: boolean) =>
    api<{ assistente: { ligado: boolean } }>('/api/whatsapp', { method: 'PATCH', body: { ia_ligada } }),
  iniciarQr: () => api<PassoQr>('/api/whatsapp/qr/iniciar', { method: 'POST', body: {} }),
  consultarQr: () => api<PassoQr>('/api/whatsapp/qr/consultar', { method: 'POST', body: {} }),
  sair: () => api<ConexaoWhatsapp>('/api/whatsapp/sair', { method: 'POST', body: {} }),

  conversas: (aguardando = false) =>
    api<{ conversas: ConversaResumo[] }>(`/api/whatsapp/conversas${aguardando ? '?aguardando=1' : ''}`),
  conversa: (id: number) =>
    api<{ conversa: Conversa; mensagens: MensagemWhatsapp[] }>(`/api/whatsapp/conversas/${id}`),
  responder: (id: number, texto: string) =>
    api<{ mensagem: MensagemWhatsapp; saiu_do_radar: boolean }>(`/api/whatsapp/conversas/${id}/responder`, {
      method: 'POST',
      body: { texto },
    }),
  /** ligado: false = a equipe assume · true = o assistente volta a responder */
  assistenteDaConversa: (id: number, ligado: boolean) =>
    api<{ conversa: { id: number; ia_pausada: boolean } }>(`/api/whatsapp/conversas/${id}/assistente`, {
      method: 'POST',
      body: { ligado },
    }),

  config: () => api<{ config: ConfigSecretaria; padrao: ConfigSecretaria; limites_ritmo: LimitesRitmo }>('/api/whatsapp/config'),
  salvarConfig: (mudanca: MudancaSecretaria) =>
    api<{ config: ConfigSecretaria }>('/api/whatsapp/config', { method: 'PATCH', body: mudanca }),
  fila: () => api<{ fila: ItemFila[] }>('/api/whatsapp/fila'),

  ia: () => api<RespostaIa>('/api/whatsapp/ia'),
  salvarIa: (mudanca: MudancaIa) => api<{ ia: IaAssistente }>('/api/whatsapp/ia', { method: 'PATCH', body: mudanca }),
  testarIa: () => api<TesteIa>('/api/whatsapp/ia/testar', { method: 'POST', body: {} }),
  contaChatgpt: () => api<SituacaoContaChatgpt>('/api/whatsapp/ia/conta'),
  entrarContaChatgpt: () => api<{ login: LoginContaChatgpt }>('/api/whatsapp/ia/conta/entrar', { method: 'POST', body: {} }),
  sairContaChatgpt: () => api<{ ia: IaAssistente }>('/api/whatsapp/ia/conta/sair', { method: 'POST', body: {} }),
  modelosContaChatgpt: () => api<{ modelos: string[] }>('/api/whatsapp/ia/conta/modelos'),
  contaClaude: () => api<SituacaoContaClaude>('/api/whatsapp/ia/conta-claude'),
  entrarContaClaude: () => api<{ conectado: { conectado: boolean; plano: string | null }; ia: IaAssistente }>('/api/whatsapp/ia/conta-claude/entrar', { method: 'POST', body: {} }),
  sairContaClaude: () => api<{ ia: IaAssistente }>('/api/whatsapp/ia/conta-claude/sair', { method: 'POST', body: {} }),

  simularMensagem: (dados: { numero: string; nome?: string; texto: string }) =>
    api<ResultadoSimulador>('/api/whatsapp/simulador/mensagem', { method: 'POST', body: dados }),
};
