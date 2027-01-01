import type { ResultadoExclusao, ResumoExclusao } from './lixeira';
import { api } from './api';

export interface WaSetor {
  id: number;
  nome: string;
  cor: string;
  descricao: string | null;
  ordem: number;
  ativo: boolean;
  abertas?: number;
}

export interface WaConexaoResumo {
  provedor: string;
  situacao: string;
  conectado: boolean;
  numero: string | null;
  nome: string | null;
}

export interface WaConversaInbox {
  id: number;
  jid: string;
  /** Direct do Instagram entra na mesma caixa (jid "ig:<id>", sem telefone) */
  canal?: 'whatsapp' | 'instagram';
  numero: string | null;
  nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  whatsapp_autorizado?: boolean;
  lead_id: number | null;
  ia_pausada: boolean;
  /** o assistente de atendimento está conduzindo (fora das filas da equipe) */
  com_assistente?: boolean;
  aguardando_equipe_desde: string | null;
  ultima_entrada_em: string | null;
  ultima_saida_em: string | null;
  status: 'aberta' | 'resolvida';
  resolvida_em: string | null;
  setor_id: number | null;
  setor_nome: string | null;
  numero_id?: number | null;
  numero_nome?: string | null;
  numero_cor?: string | null;
  setor_cor: string | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  nao_lidas: number;
  ultima_mensagem: string | null;
  ultimo_autor: string | null;
  vez: 'escritorio' | 'cliente' | null;
  /** a última mensagem é nossa e não saiu ('falhou') ou o WhatsApp não confirmou ('incerta') */
  ultima_falha?: 'falhou' | 'incerta' | null;
  notas_qtd?: number;
  /** nos resultados da busca: o pedaço da mensagem achada, quando foi e qual é */
  trecho?: string | null;
  trecho_em?: string | null;
  trecho_mensagem_id?: number | null;
  /** muda quando a foto do contato muda; sem foto, nada */
  foto_versao?: number | null;
  /** fixada no alto por quem está vendo */
  fixada?: boolean;
  /** conversa do número pessoal de quem está vendo */
  pessoal?: boolean;
  /** exclusão pedida, esperando o histórico ser guardado no cartão; e o motivo, quando não deu certo */
  exclusao_pedida_em?: string | null;
  exclusao_aviso?: string | null;
}

export interface WaMensagem {
  id: number;
  conversa_id: number;
  direcao: 'entrada' | 'saida';
  autor: 'contato' | 'ia' | 'modelo' | 'equipe' | 'sistema';
  usuario_id: number | null;
  usuario_nome?: string | null;
  /** saída escrita no celular (ou em outro aparelho ligado ao número), fora do Rito: sem autor conhecido */
  pelo_celular?: boolean;
  texto: string;
  erro: string | null;
  /** com erro: true = o WhatsApp não confirmou, a mensagem pode ter chegado */
  envio_incerto?: boolean;
  criado_em: string;
  /** áudio, imagem, vídeo ou documento enviado na mensagem (o texto é a legenda ou "[áudio]"...) */
  midia?: WaMidia | null;
  /** o texto foi trocado depois de enviado (pelo Rito ou no WhatsApp) */
  editada_em?: string | null;
  /** os textos de antes, do mais antigo ao mais novo; por = quem editou pelo Rito (vazio: editada no WhatsApp) */
  edicoes?: Array<{ texto: string; trocado_em: string; por: string | null }> | null;
  /** só na mensagem que quem está vendo ainda pode editar: até quando, e o texto sem a assinatura */
  edicao?: { ate: string; texto: string } | null;
}

export interface WaMidia {
  id: number;
  tipo: 'imagem' | 'audio' | 'video' | 'documento';
  mime: string;
  nome: string;
  tamanho: number;
  voz: boolean;
  /** só em áudio recebido: a transcrição automática (OpenAI) */
  transcricao?: { situacao: 'pendente' | 'pronta' | 'falhou' | 'indisponivel'; texto: string | null; aviso: string | null } | null;
}

export interface WaNotaInterna {
  id: number;
  conversa_id: number;
  usuario_id: number | null;
  usuario_nome?: string | null;
  texto: string;
  criado_em: string;
}

/** Resposta rápida: do escritório (todos usam, só o responsável edita) ou pessoal (só quem criou vê). */
export interface WaRespostaRapida {
  id: number;
  usuario_id: number | null;
  do_escritorio: boolean;
  titulo: string;
  texto: string;
  categoria: string | null;
  /** sem a barra: digitado como /atalho na caixa de mensagem */
  atalho: string | null;
  usos: number;
  ultimo_uso_em: string | null;
}

export type WaRespostaDados = { titulo: string; texto: string; categoria?: string | null; atalho?: string | null; do_escritorio?: boolean };

/** Detalhe do contato (clicar no nome): cliente e processos em correlação. */
export interface ProcessoDoContato {
  id: number;
  numero_cnj: string;
  tribunal: string | null;
  classe: string | null;
  orgao_julgador: string | null;
  nivel_sigilo: number | null;
  arquivado_em: string | null;
  /** vinculado = ligado ao cliente; documento = CPF/CNPJ do cliente nas partes; nome = nome completo nas partes (pode ser homônimo) */
  correlacao: 'vinculado' | 'documento' | 'nome';
  polo?: string | null;
  polo_mni?: string | null;
  whatsapp_consulta?: boolean;
  ultima_movimentacao: { data: string; nome: string } | null;
  prazos_abertos: number;
  proximo_prazo: string | null;
  intimacoes_novas: number;
}
export interface EsperaResposta { mensagens: number; sair_em: string }

export interface DetalheContato {
  contato: { nome: string | null; numero: string | null; desde: string; mensagens: number };
  cliente: {
    id: number; nome: string; tipo_pessoa: string; cpf_cnpj: string | null; telefone: string | null; email: string | null;
    endereco: string | null; observacoes: string | null; whatsapp_autorizado: boolean; ativo: boolean; criado_em: string;
  } | null;
  lead: { id: number; nome: string | null; situacao: string; origem: string; mensagem: string | null; criado_em: string } | null;
  mesmo_telefone: Array<{ id: number; nome: string }>;
  processos: ProcessoDoContato[];
  compromissos: Array<{ id: number; tipo: string; titulo: string | null; inicio: string; local: string | null; situacao: string; processo_id: number | null }>;
  ve_processos: boolean;
}

export interface ConferenciaExclusao extends ResumoExclusao { pode_ignorar: boolean; ate_mensagem: number | null }
export interface ConversaNaLixeira {
  id: number; nome: string | null; numero: string | null; canal: string; numero_id: number | null; numero_nome: string | null; pessoal: boolean; cliente_nome: string | null;
  excluida_em: string; excluida_por_nome: string | null; apagar_em: string; mensagens: number;
}
export interface ContatoIgnorado { id: number; nome: string | null; numero: string | null; numero_nome: string; pessoal: boolean; mensagens: number; ultima_em: string | null; criado_em: string }

/** Excluir conversa: sai do Rito, nunca do celular (api/src/rotas-lixeira.js) */
export const lixeiraApi = {
  conferir: (ids: number[]) => api<ConferenciaExclusao>('/api/whatsapp/lixeira/conferir', { method: 'POST', body: { ids } }),
  /** ateMensagem: a última que existia ao abrir a janela; conversa com mensagem mais nova não sai */
  excluir: (ids: number[], ignorar: boolean, ateMensagem: number | null) => api<ResultadoExclusao>('/api/whatsapp/lixeira', { method: 'POST', body: { ids, ate_mensagem: ateMensagem, ...(ignorar ? { ignorar } : {}) } }),
  listar: () => api<{ conversas: ConversaNaLixeira[]; dias: number }>('/api/whatsapp/lixeira'),
  restaurar: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/lixeira/${id}/restaurar`, { method: 'POST', body: {} }),
  apagarAgora: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/lixeira/${id}`, { method: 'DELETE' }),
  fecharAviso: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/lixeira/${id}/aviso`, { method: 'DELETE' }),
  ignorados: () => api<{ ignorados: ContatoIgnorado[] }>('/api/whatsapp/ignorados'),
  desfazerIgnorado: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/ignorados/${id}`, { method: 'DELETE' }),
};

export const atendimentoWhatsappApi = {
  contato: (conversaId: number) => api<DetalheContato>(`/api/whatsapp/inbox/${conversaId}/contato`),
  /** liga processos achados por correlação ao cliente (POST /api/clientes/:id/processos) */
  vincularProcessos: (clienteId: number, processoIds: number[]) =>
    api<unknown>(`/api/clientes/${clienteId}/processos`, { method: 'POST', body: { processo_ids: processoIds } }),
  /** libera (ou não) a consulta do processo pelo WhatsApp para o cliente */
  liberarConsulta: (processoId: number, clienteId: number, liberar: boolean) =>
    api<unknown>(`/api/processos/${processoId}/clientes/${clienteId}`, { method: 'PATCH', body: { whatsapp_consulta: liberar } }),
  respostas: () => api<{ respostas: WaRespostaRapida[]; pode_editar_escritorio: boolean }>('/api/whatsapp/respostas'),
  criarResposta: (dados: WaRespostaDados) =>
    api<{ resposta: WaRespostaRapida }>('/api/whatsapp/respostas', { method: 'POST', body: dados }),
  editarResposta: (id: number, dados: Partial<WaRespostaDados>) =>
    api<{ resposta: WaRespostaRapida }>(`/api/whatsapp/respostas/${id}`, { method: 'PATCH', body: dados }),
  apagarResposta: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/respostas/${id}`, { method: 'DELETE', body: {} }),
  /** texto com {nome}, {cliente}, {atendente} e {escritorio} preenchidos para a conversa */
  usarResposta: (id: number, conversaId: number | null) =>
    api<{ texto: string }>(`/api/whatsapp/respostas/${id}/usar`, { method: 'POST', body: { conversa_id: conversaId } }),
  buscar: (termo: string, numero?: number) => api<{ conversas: WaConversaInbox[]; mais: boolean }>(`/api/whatsapp/inbox?${new URLSearchParams({ busca: termo, ...(numero ? { numero: String(numero) } : {}) })}`),
  foto: (c: { id: number; foto_versao?: number | null }) => (c.foto_versao ? `/api/whatsapp/inbox/${c.id}/foto?v=${c.foto_versao}` : null),
  fixar: (id: number, fixada: boolean) => api<{ fixada: boolean }>(`/api/whatsapp/inbox/${id}/fixar`, { method: 'PUT', body: { fixada } }),
  puxar: (id: number) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}/puxar`, { method: 'POST', body: {} }),
  soltar: (id: number) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}/soltar`, { method: 'POST', body: {} }),
  assinatura: (assinar_equipe: boolean) =>
    api<{ assinar_equipe: boolean }>('/api/whatsapp/equipe', { method: 'PATCH', body: { assinar_equipe } }),
  inbox: (filtro: { numero?: number } = {}) =>
    api<{
      conversas: WaConversaInbox[];
      por_numero?: Array<{ numero_id: number | null; aguardando: number }>;
      contadores: { abertas: number; aguardando: number; minhas: number; resolvidas: number; assistente?: number };
      setores: WaSetor[];
      equipe: Array<{ id: number; nome: string; papel: string }>;
      conexao: WaConexaoResumo;
      ia_ligada: boolean;
      assinar_equipe: boolean;
      eu: { id: number; nome: string; dono: boolean; exclui?: boolean };
    }>(`/api/whatsapp/inbox${filtro.numero ? `?numero=${filtro.numero}` : ''}`),
  detalhe: (id: number) =>
    api<{
      conversa: WaConversaInbox & { cliente_email?: string | null; cliente_telefone?: string | null };
      mensagens: WaMensagem[];
      notas: WaNotaInterna[];
      processos: Array<{ id: number; numero_cnj: string; classe: string | null; tribunal: string | null }>;
      /** resposta automática que ainda vai sair: quantas mensagens do contato ela considera */
      espera: EsperaResposta | null;
    }>(`/api/whatsapp/inbox/${id}`),
  cancelarResposta: (id: number) => api<{ ok: boolean; ja_saindo: boolean }>(`/api/whatsapp/inbox/${id}/cancelar-resposta`, { method: 'POST', body: {} }),
  atualizarConversa: (
    id: number,
    dados: {
      status?: 'aberta' | 'resolvida';
      setor_id?: number | null;
      responsavel_id?: number | null;
      cliente_id?: number | null;
      ia_pausada?: boolean;
    },
  ) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}`, { method: 'PATCH', body: dados }),
  /** arquivo em base64; legenda vai assinada; voz = áudio gravado na hora (vira mensagem de voz) */
  enviarMidia: (id: number, dados: { arquivo_base64: string; nome: string; legenda?: string; voz?: boolean }) =>
    api<{ mensagem: WaMensagem }>(`/api/whatsapp/conversas/${id}/midia`, { method: 'POST', body: dados }),
  responder: (id: number, texto: string) =>
    api<{ mensagem: WaMensagem; saiu_do_radar: boolean }>(`/api/whatsapp/conversas/${id}/responder`, {
      method: 'POST',
      body: { texto },
    }),
  editarMensagem: (id: number, mensagemId: number, texto: string) =>
    api<{ mensagem: WaMensagem }>(`/api/whatsapp/conversas/${id}/mensagens/${mensagemId}/editar`, { method: 'POST', body: { texto } }),
  alternarIaConversa: (id: number, ligado: boolean) =>
    api<{ conversa: { id: number; ia_pausada: boolean } }>(`/api/whatsapp/conversas/${id}/assistente`, {
      method: 'POST',
      body: { ligado },
    }),
  adicionarNota: (id: number, texto: string) =>
    api<{ nota: WaNotaInterna }>(`/api/whatsapp/inbox/${id}/notas`, { method: 'POST', body: { texto } }),
  simular: (dados: { numero?: string; nome?: string; texto: string; numero_id?: number }) =>
    api<{
      conversa: WaConversaInbox | null;
      resposta: WaMensagem | null;
      passos: Array<{ tipo: 'entrou' | 'setor' | 'ia' | 'equipe'; texto: string }>;
    }>('/api/whatsapp/inbox/simular', { method: 'POST', body: dados }),
  resumoProcesso: (processoId: number) =>
    api<{ texto: string; aviso: string; sigilo: boolean }>(`/api/processos/${processoId}/resumo-cliente`, {
      method: 'POST',
      body: {},
    }),
  criarSetor: (dados: { nome: string; cor: string; descricao?: string }) =>
    api<{ setor: WaSetor }>('/api/whatsapp/setores', { method: 'POST', body: dados }),
  editarSetor: (id: number, dados: { nome?: string; cor?: string; descricao?: string; ativo?: boolean }) =>
    api<{ setor: WaSetor }>(`/api/whatsapp/setores/${id}`, { method: 'PATCH', body: dados }),
};

/** Transcrição automática dos áudios recebidos (OpenAI). Só o dono liga/desliga e cadastra a chave. */
export interface SituacaoTranscricao {
  ligada: boolean; modelo: string; modelo_padrao: string; modelos_sugeridos: string[];
  chave: boolean; aceite: boolean; pronta: boolean; motivo: string | null;
}
export const transcricaoApi = {
  ler: () => api<{ transcricao: SituacaoTranscricao }>('/api/whatsapp/transcricao'),
  salvar: (d: { ligada?: boolean; modelo?: string }) => api<{ transcricao: SituacaoTranscricao }>('/api/whatsapp/transcricao', { method: 'PUT', body: d }),
  repetir: (midiaId: number) => api<{ ok: boolean }>(`/api/whatsapp/midias/${midiaId}/transcrever`, { method: 'POST', body: {} }),
};
