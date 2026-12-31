// Chamadas dos quadros de trabalho (fluxos e cartões). Rotas em api/src/rotas-fluxos.js.
import { api } from './api';

export type TipoCampo = 'texto_curto' | 'texto_longo' | 'email' | 'telefone' | 'selecao' | 'lista_verificacao'
  | 'checklist_horizontal' | 'opcoes' | 'data' | 'mes_ano' | 'data_hora' | 'vencimento' | 'numero' | 'moeda' | 'arquivo'
  | 'cpf' | 'cnpj' | 'cpf_cnpj' | 'link' | 'responsavel' | 'tag' | 'declaracao' | 'vinculo_cliente' | 'vinculo_processo' | 'vinculo_caso';

export type Valor = string | number | boolean | string[] | number[] | null;
export type Valores = Record<string, Valor>;

export interface CampoFluxo {
  id: number;
  chave: string;
  rotulo: string;
  tipo: TipoCampo;
  opcoes: { lista?: string[] };
  ajuda: string | null;
  ativo: boolean;
}

export type Operador = 'igual' | 'diferente' | 'contem' | 'preenchido' | 'vazio';
export interface ItemFormulario {
  campo_id: number;
  obrigatorio: boolean;
  visivel_se: { campo_id: number; operador: Operador; valor: string | null } | null;
  /** título escrito acima do primeiro campo do grupo */
  grupo?: string;
  posicao: number;
}
export interface Formulario { fase_id: number | null; itens: ItemFormulario[] }

export interface Fase {
  id: number;
  fluxo_id: number;
  nome: string;
  descricao: string | null;
  cor: string | null;
  posicao: number;
  conclusao: boolean;
  prazo_dias: number | null;
  exige?: 'peca' | 'peca_aprovada' | 'protocolo' | null;
  mover_ao_vencer_para: number | null;
  ativo: boolean;
  cartoes?: number;
}

export interface ConfigFluxo {
  cargos?: number[];
  motivos_de_perda?: string[];
  fases_ganho?: number[];
  fases_perda?: number[];
  campo_valor?: string | null;
  restringir_movimento?: boolean;
  layout_card?: { campos?: string[] };
  /** ícone do quadro no menu; null = o Rito sugere */
  icone?: string | null;
}

export type Setor = 'comercial' | 'operacional' | 'juridico' | 'controladoria';

export interface Fluxo {
  id: number;
  nome: string;
  descricao: string | null;
  cor: string | null;
  setor: Setor;
  ativo: boolean;
  config: ConfigFluxo;
}
export type FluxoComFases = Fluxo & { fases: Fase[] };

export interface DetalheFluxo {
  fluxo: Fluxo;
  fases: Fase[];
  transicoes: Array<{ de: number; para: number }>;
  formularios: Formulario[];
  campos: CampoFluxo[];
}

export interface Card {
  id: number;
  fluxo_id: number;
  fluxo_nome: string;
  fase_id: number;
  fase_nome: string;
  titulo: string;
  valores: Valores;
  tags: string[];
  responsavel_id: number | null;
  responsavel_nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  caso_id: number | null;
  processo_id: number | null;
  lead_id: number | null;
  conversa_id: number | null;
  prazo: string | null;
  vence_na_fase_em: string | null;
  motivo_perda: string | null;
  arquivado: boolean;
  criado_em: string;
  atualizado_em: string;
  entrou_na_fase_em: string;
  formulario_pendente?: boolean;
  /** veio de uma publicação (o prazo pode precisar de conferência) */
  publicacao?: boolean;
  /** a data que vale para a cor, a ordem e a contagem */
  prazo_efetivo?: string | null;
  prazo_a_conferir?: boolean;
  /** o prazo do cartão, sem o limite de dias da fase */
  prazo_fatal?: string | null;
  prazo_conferido?: boolean;
  /** há prazo registrado, mas quem está vendo não tem acesso a prazos */
  prazo_reservado?: boolean;
  /** a tarefa aberta que vence primeiro, e quantas abertas há */
  tarefa?: { id: number; titulo: string; vencimento: string | null; responsavel_nome: string | null; abertas: number } | null;
  /** o que propor no campo de "Confirmar prazo" */
  prazo_sugerido?: string | null;
  /** a data da publicação foi corrigida: o prazo que está no cartão contou da data errada */
  prazo_refazer?: boolean;
  fase_fechada?: boolean;
}

export interface DadosMover { fase_id: number; valores?: Valores; motivo_perda?: string; simular?: boolean }

// "ao sair": o pedido continua mesmo se a página for fechada (o navegador só permite isso em pedidos pequenos)
function escrever<T>(caminho: string, corpo: unknown, aoSair?: boolean) {
  const pequeno = new TextEncoder().encode(JSON.stringify(corpo)).length < 60000;
  return api<T>(caminho, { method: 'POST', body: corpo, ...(aoSair && pequeno ? { keepalive: true } : {}) });
}

export interface EventoCard {
  id: number;
  tipo: string;
  de: string | null;
  para: string | null;
  dados: Record<string, unknown> | null;
  usuario_nome: string | null;
  automacao_id: number | null;
  automacao_nome?: string | null;
  criado_em: string;
}
export interface TarefaCard {
  id: number;
  titulo: string;
  descricao: string | null;
  vencimento: string | null;
  situacao: 'aberta' | 'concluida' | 'cancelada';
  responsavel_id: number | null;
  responsavel_nome: string | null;
  /** o prazo fatal mudou depois de este vencimento ter sido definido */
  conferir_vencimento?: boolean;
}
export interface AnexoCard { id: number; titulo: string; nome_arquivo: string; mime: string; tamanho_bytes: number; criado_em: string; no_drive?: boolean; drive_link?: string | null }
export interface DetalheCard {
  card: Card;
  eventos: EventoCard[];
  comentarios: Array<{ id: number; texto: string; usuario_nome: string | null; automacao_nome?: string | null; criado_em: string }>;
  tarefas: TarefaCard[];
  /** o que propor ao criar a tarefa do prazo (dias antes do fatal) */
  vencimento_sugerido?: string | null;
  anexos: AnexoCard[];
  /** há relato aprovado: a aba aparece mesmo para quem não abre a conversa */
  tem_relato?: boolean;
}

export interface DadosCard {
  titulo?: string;
  valores?: Valores;
  tags?: string[];
  responsavel_id?: number | null;
  prazo?: string | null;
  cliente_id?: number | null;
  caso_id?: number | null;
  processo_id?: number | null;
  fase_id?: number;
}

export interface DadosFase {
  nome?: string;
  descricao?: string | null;
  cor?: string | null;
  conclusao?: boolean;
  prazo_dias?: number | null;
  exige?: string | null;
  mover_ao_vencer_para?: number | null;
  ativo?: boolean;
}

export interface GrupoDuplicado { por: string; valor: string; cards: Array<{ id: number; titulo: string }> }
export interface ResumoImportacao { linhas: number; importados: number; possiveis_duplicados: number; simulado?: boolean }

const post = <T>(c: string, body: unknown = {}) => api<T>(c, { method: 'POST', body });
const patch = <T>(c: string, body: unknown) => api<T>(c, { method: 'PATCH', body });
const put = <T>(c: string, body: unknown) => api<T>(c, { method: 'PUT', body });
const apagar = <T>(c: string) => api<T>(c, { method: 'DELETE' });

export interface ResumoModelo {
  quadros: Array<{ nome: string; fases: number; automacoes: number }>;
  campos_novos: number;
  campos_reaproveitados: number;
  cargos_criados: string[];
  avisos: string[];
}

export const fluxosApi = {
  importarModelo: (modelo: unknown, simular: boolean) => post<ResumoModelo>('/api/fluxos/modelo', { modelo, simular }),
  listar: () => api<{ fluxos: FluxoComFases[] }>('/api/fluxos'),
  detalhe: (id: number) => api<DetalheFluxo>(`/api/fluxos/${id}`),
  criar: (dados: { nome: string; setor: Setor; cor?: string | null; descricao?: string }) => post<{ fluxo: Fluxo }>('/api/fluxos', dados),
  atualizar: (id: number, dados: Partial<Omit<Fluxo, 'id' | 'config'>> & { config?: ConfigFluxo }) => patch<{ fluxo: Fluxo }>(`/api/fluxos/${id}`, dados),
  apagar: (id: number) => apagar<{ ok: boolean }>(`/api/fluxos/${id}`),

  criarFase: (id: number, dados: DadosFase) => post<{ fase: Fase }>(`/api/fluxos/${id}/fases`, dados),
  atualizarFase: (id: number, faseId: number, dados: DadosFase) => patch<{ fase: Fase }>(`/api/fluxos/${id}/fases/${faseId}`, dados),
  apagarFase: (id: number, faseId: number) => apagar<{ ok: boolean }>(`/api/fluxos/${id}/fases/${faseId}`),
  ordenarFases: (id: number, ids: number[]) => put<{ ok: boolean }>(`/api/fluxos/${id}/fases/ordem`, { ids }),
  salvarTransicoes: (id: number, transicoes: Array<{ de: number; para: number }>) => put<unknown>(`/api/fluxos/${id}/transicoes`, { transicoes }),
  salvarFormulario: (id: number, fase_id: number | null, itens: ItemFormulario[]) => put<Formulario>(`/api/fluxos/${id}/formularios`, { fase_id, itens }),

  criarCampo: (dados: { rotulo: string; tipo: TipoCampo; opcoes?: { lista: string[] }; ajuda?: string }) => post<{ campo: CampoFluxo }>('/api/fluxo-campos', dados),
  atualizarCampo: (id: number, dados: { rotulo?: string; ajuda?: string | null; opcoes?: { lista: string[] }; ativo?: boolean }) => patch<{ campo: CampoFluxo }>(`/api/fluxo-campos/${id}`, dados),
  apagarCampo: (id: number) => apagar<{ ok: boolean }>(`/api/fluxo-campos/${id}`),

  cards: (id: number, params: URLSearchParams) => api<{ cards: Card[]; quantidade: number; urgentes: number; soma?: number }>(`/api/fluxos/${id}/cards?${params}`),
  criarCard: (id: number, dados: DadosCard) => post<{ card: Card; possiveis_duplicados: number[] }>(`/api/fluxos/${id}/cards`, dados),
  card: (id: number) => api<DetalheCard>(`/api/cards/${id}`),
  /** leva o cartão ao fim do caminho ("Cumprir"); 400 com `faltando` e `fase_id` quando o quadro pede formulário */
  cumprir: (id: number) => post<{ card: Card }>(`/api/cards/${id}/cumprir`, {}),
  desfazerCumprir: (id: number) => post<{ ok: true }>(`/api/cards/${id}/desfazer-cumprir`, {}),
  editarCard: (id: number, dados: DadosCard) => patch<{ card: Card }>(`/api/cards/${id}`, dados),
  mover: (id: number, dados: DadosMover, opcoes: { aoSair?: boolean } = {}) => escrever<{ card: Card; simulado?: boolean }>(`/api/cards/${id}/mover`, dados, opcoes.aoSair),
  conferirPrazo: (id: number, dados: { prazo: string } | { sem_prazo: true }) => post<{ card: Card }>(`/api/cards/${id}/conferir-prazo`, dados),
  enviar: (id: number, dados: { fluxo_id: number; valores?: Valores }) => post<{ card: Card }>(`/api/cards/${id}/enviar`, dados),
  arquivar: (id: number, arquivar: boolean, opcoes: { aoSair?: boolean } = {}) => escrever<unknown>(`/api/cards/${id}/${arquivar ? 'arquivar' : 'desarquivar'}`, {}, opcoes.aoSair),
  comentar: (id: number, texto: string) => post<unknown>(`/api/cards/${id}/comentarios`, { texto }),
  criarTarefa: (id: number, dados: { titulo: string; vencimento?: string | null; responsavel_id?: number }) => post<unknown>(`/api/cards/${id}/tarefas`, dados),
  vencimentoDaTarefa: (id: number, vencimento: string) => patch<unknown>(`/api/tarefas/${id}`, { vencimento }),
  mudarTarefa: (id: number, acao: 'concluir' | 'reabrir') => post<unknown>(`/api/tarefas/${id}/${acao}`),
  anexar: (cardId: number, dados: { titulo: string; nome_arquivo: string; conteudo_base64: string }) =>
    post<{ documento: { id: number } }>('/api/documentos', { ...dados, card_id: cardId }),

  duplicados: (id: number) => api<{ grupos: GrupoDuplicado[] }>(`/api/fluxos/${id}/duplicados`),
  importar: (id: number, csv: string, simular: boolean) => post<ResumoImportacao>(`/api/fluxos/${id}/importar`, { csv, simular }),
};
