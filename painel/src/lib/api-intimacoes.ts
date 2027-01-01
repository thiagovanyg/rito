// Cliente tipado das rotas do DJEN: intimações, OABs monitoradas, consulta avulsa e nomes de cliente monitorados.
// Contrato: api/README.md e api/src/rotas-intimacoes.js, rotas-consultas.js, rotas-processos.js.
import { api, type Prazo, type ProcessoResumo } from './api';

// ---------------------------------------------------------------- intimações

/** Linha da lista (`GET /api/intimacoes`): resumo do texto (até 300 caracteres). */
export interface IntimacaoResumo {
  id: number;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  tipo_comunicacao: string | null;
  tipo_documento: string | null;
  nome_orgao: string | null;
  nome_classe: string | null;
  data_disponibilizacao: string;
  data_publicacao: string | null;
  processo_id: number | null;
  oab_id: number | null;
  cancelada: boolean;
  nova: boolean;
  destinatarios: Array<{ nome?: string; polo?: string }>;
  link: string | null;
  resumo: string;
  tem_prazo: boolean;
  /** preenchido quando é uma cópia (só aparece com `?copias=1`) */
  principal_id: number | null;
  /** quem captou: 'djen' e/ou a chave de outra fonte */
  fontes: string[];
  possivel_repetida_de: number | null;
  juntada_por: number | null;
  data_a_conferir: boolean;
  copias: number;
  republicada: boolean;
}

/** Registro completo (`GET /api/intimacoes/:id`), como está na tabela `intimacoes`. */
export interface IntimacaoCompleta {
  id: number;
  djen_id: number | string | null;
  numero_comunicacao: number | string | null;
  processo_id: number | null;
  oab_id: number | null;
  numero_limpo: string;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  tipo_comunicacao: string | null;
  tipo_documento: string | null;
  nome_orgao: string | null;
  nome_classe: string | null;
  meio: string | null;
  data_disponibilizacao: string;
  data_publicacao: string | null;
  texto: string | null;
  link: string | null;
  destinatarios: Array<{ nome?: string; polo?: string }> | null;
  advogados: Array<{ nome?: string; numero_oab?: string; uf_oab?: string }> | null;
  cancelada: boolean;
  lida_em: string | null;
  principal_id?: number | null;
  fontes: string[];
  possivel_repetida_de: number | null;
  juntada_por: number | null;
  data_a_conferir: boolean;
  ia_sugestao: { erro?: boolean; resumo?: string; tipo_ato?: string; dias?: number | null; dias_uteis?: boolean; vencimento?: string | null; fase?: string } | null;
  ia_conferida_em: string | null;
  criado_em: string;
}

export interface PrazoSugerido {
  dias: number;
  dias_uteis: boolean;
  descricao: string;
  base?: string;
  /** data de publicação (AAAA-MM-DD): o prazo começa no 1º dia útil seguinte */
  inicio: string | null;
}

export interface DetalheIntimacao {
  intimacao: IntimacaoCompleta;
  prazos: Array<{ id: number; descricao: string; vencimento: string; situacao: string }>;
  /** null quando a intimação já tem prazo */
  prazo_sugerido: PrazoSugerido | null;
}

export interface FiltrosIntimacoes {
  novas?: boolean;
  processo?: number;
  oab?: number;
  sem_processo?: boolean;
  /** AAAA-MM-DD (data de disponibilização) */
  desde?: string;
  /** AAAA-MM-DD; só na linha do tempo (período de no máximo 1 ano) */
  ate?: string;
  copias?: boolean;
  /** até 500; padrão 100 */
  limite?: number;
  tudo?: boolean;
}

function montarQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    q.set(k, v === true ? '1' : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

/** publicações de antes do período pedido: nada fica escondido sem a tela avisar */
export interface AntesDoPeriodo { total: number; novas: number; ultima: string | null; nova_mais_antiga: string | null }

export const intimacoesApi = {
  /** certidão oficial (PDF) no DJEN: o servidor baixa do CNJ na 1ª vez, arquiva e envia (download autenticado) */
  urlCertidao: (id: number) => `/api/intimacoes/${id}/certidao`,
  linhaDoTempo: (f: FiltrosIntimacoes = {}) =>
    api<{ hoje: string; antes: AntesDoPeriodo; depois: { total: number; novas: number }; intimacoes: IntimacaoResumo[] }>(`/api/intimacoes${montarQuery({ ...f, tudo: true })}`),
  listar: (f: FiltrosIntimacoes = {}) =>
    api<{ intimacoes: IntimacaoResumo[] }>(`/api/intimacoes${montarQuery({ ...f })}`),
  detalhe: (id: number) => api<DetalheIntimacao>(`/api/intimacoes/${id}`),
  marcarLida: (id: number) =>
    api<{ id: number; saiu_do_radar: boolean }>(`/api/intimacoes/${id}/lida`, { method: 'POST', body: {} }),
  /** até 500 por vez; a API recusa sem a lista */
  marcarLidas: (ids: number[]) =>
    api<{ marcadas: number; saiu_do_radar: boolean }>('/api/intimacoes/lidas', {
      method: 'POST',
      body: { ids },
    }),
  /** advogado. Tudo opcional: o servidor usa o prazo sugerido e a data de publicação. */
  criarPrazo: (
    id: number,
    dados: { dias?: number; dias_uteis?: boolean; inicio?: string; descricao?: string; responsavel_id?: number } = {},
  ) =>
    api<{ prazo: Prazo; base_sugerida?: string; observacao: string }>(`/api/intimacoes/${id}/prazo`, {
      method: 'POST',
      body: dados,
    }),
  /** advogado. Intimação de processo que o escritório ainda não tinha: cadastra e passa a monitorar. */
  cadastrarProcesso: (
    id: number,
    dados: { cliente_ids?: number[]; polo?: 'ativo' | 'passivo' | 'terceiro'; responsavel_id?: number } = {},
  ) =>
    api<{ processo: ProcessoResumo; sincronizacao?: unknown }>(`/api/intimacoes/${id}/cadastrar-processo`, {
      method: 'POST',
      body: dados,
    }),
  situacao: () =>
    api<{ rotina: { rodando: boolean; ultima_rodada: string | null; processadas: number } }>(
      '/api/intimacoes/situacao',
    ),
};

// ---------------------------------------------------------------- OABs monitoradas

export interface OabMonitorada {
  id: number;
  numero: string;
  uf: string;
  usuario_id: number | null;
  usuario_nome: string | null;
  ativo: boolean;
  ultima_data: string | null;
  consultado_em: string | null;
  proxima_consulta: string;
  falhas_seguidas: number;
  ultimo_erro: string | null;
  criado_em: string;
  /** contagem do Postgres (pode vir como texto) */
  novas: number | string;
  consultando: boolean;
}

export const oabsApi = {
  listar: () => api<{ oabs: OabMonitorada[] }>('/api/oabs'),
  /** advogado. `oab` como "123456/SP"; o dono pode cadastrar para outro membro (`usuario_id`). */
  adicionar: (oab: string, usuario_id?: number) =>
    api<{ oab: OabMonitorada; consultando: boolean }>('/api/oabs', {
      method: 'POST',
      body: usuario_id ? { oab, usuario_id } : { oab },
    }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/oabs/${id}`, { method: 'DELETE', body: {} }), // corpo {}: escrita só com JSON (415 sem Content-Type)
  /** advogado. Responde 202; 429 se consultada há menos de 5 minutos. */
  consultar: (id: number) =>
    api<{ em_andamento: boolean; mensagem?: string }>(`/api/oabs/${id}/consultar`, { method: 'POST', body: {} }),
};

// ---------------------------------------------------------------- consulta avulsa no DJEN (advogado)

export type ConsultaDjenPor =
  | { oab: string }
  | { parte: string }
  | { processo: string };

export interface ProcessoConsultaDjen {
  numero_cnj: string;
  tribunal: string | null;
  publicacoes: number;
  primeira_publicacao: string;
  ultima_publicacao: string;
  ultimo_tipo: string | null;
  /** só na consulta por nome de parte */
  polo?: 'ativo' | 'passivo' | null;
  /** quando o escritório já tem o processo */
  processo_id: number | null;
}

export interface RespostaConsultaDjen {
  consulta: {
    tipo: 'oab' | 'parte' | 'processo';
    termo: string;
    de: string | null;
    ate: string | null;
    fonte: string;
    completo: boolean;
  };
  processos: ProcessoConsultaDjen[];
  aviso: string | null;
}

export interface RegistroConsulta {
  id: number;
  tipo: 'oab' | 'parte' | 'processo';
  termo: string;
  periodo_de: string | null;
  periodo_ate: string | null;
  resultados: number;
  criado_em: string;
  usuario: string | null;
}

export const consultasApi = {
  /** advogado. `de`/`ate` em AAAA-MM-DD (até 366 dias; padrão: últimos 90). Ignorados na consulta por processo. */
  djen: (por: ConsultaDjenPor, periodo: { de?: string; ate?: string } = {}) =>
    api<RespostaConsultaDjen>(`/api/consultas/djen${montarQuery({ ...por, de: periodo.de, ate: periodo.ate })}`),
  /** registro das consultas; o responsável vê as de todos com `todos = true` */
  registro: (todos = false) =>
    api<{ consultas: RegistroConsulta[] }>(`/api/consultas${todos ? '?de=todos' : ''}`),
};

// ---------------------------------------------------------------- nomes de cliente monitorados

export interface TermoMonitorado {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  termo: string;
  ativo: boolean;
  ultima_data: string | null;
  proxima_consulta: string;
  consultado_em: string | null;
  falhas_seguidas: number;
  ultimo_erro: string | null;
  criado_por: number | null;
  criado_em: string;
  novas: number;
  consultando: boolean;
}

export interface AparicaoTermo {
  id: number;
  termo_id: number;
  termo: string;
  cliente_id: number;
  cliente_nome: string;
  numero_limpo: string;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  /** A (ativo) / P (passivo), como o DJEN informa */
  polo: string | null;
  primeira_data: string;
  ultima_data: string;
  publicacoes: number;
  tipo_documento: string | null;
  processo_id: number | null;
  vista_em: string | null;
  criado_em: string;
}

export const termosApi = {
  listar: () => api<{ termos: TermoMonitorado[] }>('/api/termos'),
  /** advogado. Sem `termo`, usa o nome do cliente (precisa ter nome e sobrenome). */
  adicionar: (cliente_id: number, termo?: string) =>
    api<{ termo: TermoMonitorado; consultando: boolean }>('/api/termos', {
      method: 'POST',
      body: termo ? { cliente_id, termo } : { cliente_id },
    }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/termos/${id}`, { method: 'DELETE', body: {} }), // corpo {}: escrita só com JSON (415 sem Content-Type)
  /** advogado. 202; 429 se consultado há menos de 5 minutos. */
  consultar: (id: number) =>
    api<{ em_andamento: boolean }>(`/api/termos/${id}/consultar`, { method: 'POST', body: {} }),
  aparicoes: (novas = false) =>
    api<{ aparicoes: AparicaoTermo[] }>(`/api/termos/aparicoes${novas ? '?novas=1' : ''}`),
  /** advogado. Cadastra e monitora o processo, ligado ao cliente no polo certo. */
  cadastrarAparicao: (id: number) =>
    api<{ processo_id: number; novo: boolean; saiu_do_radar: boolean }>(`/api/termos/aparicoes/${id}/cadastrar`, {
      method: 'POST',
      body: {},
    }),
  ignorarAparicao: (id: number) =>
    api<{ ok: boolean; saiu_do_radar: boolean }>(`/api/termos/aparicoes/${id}/ignorar`, { method: 'POST', body: {} }),
  voltar: (id: number) => api<{ ok: boolean }>(`/api/termos/aparicoes/${id}/ignorar`, { method: 'POST', body: { desfazer: true } }),
};

// ---------------------------------------------------------------- conferência entre as fontes (E07)

export interface FontePublicacao {
  id: number;
  nome: string;
  chave: string;
  mapa: Record<string, string>;
  ativa: boolean;
  ultimo_envio: string | null;
  com_falhas: number;
}
export interface PublicacaoConferida { id: number; numero_cnj: string; tribunal: string | null; data: string; duvida: boolean }
export interface ConferenciaFonte {
  fonte: string;
  nome: string;
  desde: string;
  total: number;
  ambas: number;
  duvidas: number;
  so_djen: PublicacaoConferida[];
  so_fonte: PublicacaoConferida[];
  meses: Array<{ mes: string; total: number; ambas: number; so_djen: number; so_fonte: number }>;
}
export interface EnvioNaoLido {
  id: number;
  fonte: string;
  recebido_em: string;
  problemas: Array<{ item: number; motivo: string }>;
  corpo: string;
}
export interface ConfigControladoria { fluxo_id: number | null; fase_id: number | null; criar_processo: boolean; usar_ia: boolean }

/** o DJEN está sendo consultado? Por OAB vigiada, o período já coberto (desde/até). */
export interface Vigilancia {
  automatica: boolean;
  oabs: Array<{ id: number; numero: string; uf: string; consultado_em: string | null; erro: string | null; desde: string | null; ate: string | null }>;
}

export const publicacoesApi = {
  vigilancia: () => api<{ vigilancia: Vigilancia }>('/api/publicacoes/vigilancia'),
  fontes: () => api<{ fontes: FontePublicacao[] }>('/api/publicacoes/fontes'),
  criarFonte: (nome: string) => api<{ fonte: FontePublicacao; endereco: string }>('/api/publicacoes/fontes', { method: 'POST', body: { nome } }),
  novoEndereco: (id: number) => api<{ endereco: string }>(`/api/publicacoes/fontes/${id}/endereco`, { method: 'POST', body: {} }),
  editarFonte: (id: number, ativa: boolean) => api<{ id: number }>(`/api/publicacoes/fontes/${id}`, { method: 'PATCH', body: { ativa } }),
  conferencia: () => api<{ de: string; ate: string; fontes: ConferenciaFonte[]; datas_a_conferir: PublicacaoConferida[] }>('/api/publicacoes/conferencia'),
  naoLidos: () => api<{ recebidas: EnvioNaoLido[] }>('/api/publicacoes/recebidas'),
  reprocessar: (id: number) => api<{ novas: number }>(`/api/publicacoes/recebidas/${id}/reprocessar`, { method: 'POST', body: {} }),
  resolver: (id: number) => api<{ id: number }>(`/api/publicacoes/recebidas/${id}/resolver`, { method: 'POST', body: {} }),
  config: () => api<{ config: ConfigControladoria }>('/api/controladoria'),
  salvarConfig: (c: Partial<ConfigControladoria>) => api<{ config: ConfigControladoria }>('/api/controladoria', { method: 'PUT', body: c }),
  juntar: (id: number, com: number) => api<{ id: number }>(`/api/intimacoes/${id}/juntar`, { method: 'POST', body: { com } }),
  separar: (id: number) => api<{ id: number }>(`/api/intimacoes/${id}/separar`, { method: 'POST', body: {} }),
  conferirData: (id: number, data?: string) => api<{ id: number }>(`/api/intimacoes/${id}/data-conferida`, { method: 'POST', body: data ? { data } : {} }),
  naoRepetida: (id: number) => api<{ id: number }>(`/api/intimacoes/${id}/nao-repetida`, { method: 'POST', body: {} }),
};

// ---------------------------------------------------------------- monitoramento (E07b)
export interface ConsultaFeita { id: number; tipo: 'oab' | 'termo' | 'processo'; rotulo: string; manual: boolean; ok: boolean; novas: number | null; erro: string | null; criado_em: string }
export interface SituacaoAlvo { id: number; consultado_em: string | null; ultimo_erro: string | null; proxima_consulta: string | null; consultando: boolean }
export interface RelatorioConsultas {
  rotina: { ligada: boolean; rodando: boolean; ultima_rodada: string | null };
  oabs: Array<SituacaoAlvo & { numero: string; uf: string }>;
  termos: Array<SituacaoAlvo & { termo: string }>;
  processos: { monitorados: number; ultima_consulta: string | null; com_erro: number };
  fontes: Array<{ id: number; nome: string; ativa: boolean; ultimo_envio: string | null; com_falhas: number }>;
  historico: ConsultaFeita[];
}
export const monitoramentoApi = {
  consultarAgora: () => api<{ iniciadas: number; em_andamento: number; recentes: number }>('/api/publicacoes/consultar-agora', { method: 'POST', body: {} }),
  relatorio: (erros = false) => api<RelatorioConsultas>(`/api/publicacoes/relatorio${erros ? '?erros=1' : ''}`),
};
