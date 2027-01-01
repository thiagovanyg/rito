import type { RespostaQr, SituacaoQr } from './numeros-whatsapp';
import type { ConfigPecas, Documento, Timbrado } from './pecas/documento';
import { definirFusoEscritorio } from './format';
import { urlArtigo, urlBusca, type ArtigoLei, type BuscaLeis, type Conferencia, type EscopoBusca, type Tribunal } from './pecas/legislacao';

export type Papel = 'dono' | 'advogado' | 'assistente' | 'estagiario' | 'secretaria';

export interface SessaoRito {
  usuario: {
    id: number;
    nome: string;
    email: string;
    papel: Papel;
    papel_rotulo: string;
    oab: string | null;
    telefone?: string | null;
    /** data URL (PNG/JPEG/WebP, até 256 px) ou null */
    foto?: string | null;
  };
  conta: {
    id: number;
    nome: string;
    /** fuso do escritório (não vem na resposta do login, só em /api/eu) */
    fuso?: string;
  };
  permissoes: {
    juridico: boolean;
    advogado: boolean;
    /** aprova a versão final de peça e petição (só advogado inscrito) */
    aprova: boolean;
    admin: boolean;
    processos: 'todos' | 'selecionados';
    /** vê as tarefas dos colegas (o dono sempre; os demais com a autorização dele) */
    tarefas_equipe: boolean;
    faturamento?: Array<'aprovar_horas' | 'aprovar_horas_todos' | 'faturar' | 'gerir_cobranca'>;
  };
  /** cargo da pessoa (Recepcionista, Estagiário...): o painel esconde telas; a API confere de novo */
  cargo?: { id: number; nome: string; cor: string; nivel: number; permissoes: PermissoesCargo } | null;
}

export type AcaoCargo = 'ver' | 'criar' | 'editar' | 'apagar';
export type ModuloCargo = 'radar' | 'whatsapp' | 'agenda' | 'clientes' | 'documentos' | 'processos' | 'intimacoes' | 'pecas'
  | 'financeiro' | 'relatorios' | 'chat' | 'equipe' | 'configuracoes' | 'fluxos';
export interface PermissoesCargo {
  modulos: Partial<Record<ModuloCargo, AcaoCargo[]>>;
  especiais: string[];
  alcance: 'meus' | 'equipe' | 'escritorio';
}
export { cargoPode } from './permissoes';
export const cargoEspecial = (s: SessaoRito, id: string) => !s.cargo || s.usuario.papel === 'dono' || s.cargo.permissoes.especiais.includes(id);

export interface Cargo {
  id: number;
  nome: string;
  cor: string;
  descricao: string | null;
  papel_base: 'advogado' | 'assistente' | 'estagiario' | 'secretaria';
  nivel: number;
  permissoes: PermissoesCargo;
  pessoas: number;
}
export interface CatalogoCargos {
  modulos: Array<{ id: ModuloCargo; nome: string; grupo: string }>;
  acoes: AcaoCargo[];
  especiais: Array<{ id: string; nome: string; dica: string }>;
  alcances: Array<{ id: PermissoesCargo['alcance']; nome: string }>;
}
export type ModeloCargo = Omit<Cargo, 'id' | 'pessoas' | 'descricao'> & { descricao: string };

/** Onde entram os contatos novos de um número (WhatsApp, etapa 8). Os campos vazios significam "usar o geral". */
export interface DestinoNumero {
  fluxo_id: number | null; fase_id: number | null; auto: boolean | null;
  cria: boolean; onde: string | null; proprio: boolean; aviso: string | null;
  geral: { cria: boolean; onde: string | null };
}
export interface NumeroWhatsapp {
  destino?: DestinoNumero; // não vem no número pessoal de outra pessoa
  id: number;
  principal?: boolean; // a "Organização": o número principal, conectado em Integrações › WhatsApp
  nome: string;
  cor: string;
  telefone: string | null;
  provedor: string;
  provedor_nome: string;
  ativo: boolean;
  conectado: boolean | null; // null: número pessoal de outra pessoa
  setores: number[];
  conversas_abertas: number | null; // null: a pessoa não vê todas
  funcao?: 'geral' | 'pessoal' | 'campanhas' | 'posvenda';
  /** só por QR Code, para a própria pessoa: situação da conexão agora e o motivo da última queda */
  situacao?: SituacaoQr;
  motivo?: string | null;
  conectado_em?: string | null;
  /** só no número pessoal: de quem é, e se é de quem está vendo */
  pessoa?: string | null;
  meu?: boolean;
  limite_hora?: number | null;
  limite_hora_efetivo?: number;
  max_textos_iguais?: number | null;
  envia_automacao?: boolean;
  campos?: Record<string, string | { definido: boolean; fim?: string }>;
  webhook?: string | null;
}
export interface ListaNumeros {
  numeros: NumeroWhatsapp[]; provedores: ProvedorNumero[]; pode_cadastrar: boolean;
  /** só com o QR Code liberado no servidor, para quem cadastra números */
  limite_pessoais_qr?: number; pessoais_qr_em_uso?: number;
}
/** o próprio número pessoal por QR Code. liberado: o servidor permite; pode: a pessoa tem a permissão */
export interface MeuNumero { liberado: boolean; pode: boolean; limite_atingido: boolean; numeros: NumeroWhatsapp[] }
/** o que sobrou a fazer no celular depois de desconectar, desativar ou trocar de provedor */
export interface SaidaNumero { aparelho_encerrado?: boolean | null; aviso?: string | null }
export type RespostaConectar = Partial<RespostaQr> & { conectado: boolean; detalhe: string | null };

export interface ProvedorNumero {
  id: string;
  nome: string;
  dica: string;
  campos: Array<{ key: string; label: string; secret: boolean; required: boolean; placeholder?: string }>;
}

export interface SalaChat {
  sala: string;
  tipo: 'escritorio' | 'equipe' | 'pessoa';
  nome: string;
  cor?: string;
  pessoa_id?: number;
  nao_lidas: number;
  ultima: MensagemChat | null;
}
export interface MensagemChat {
  id: number;
  sala: string;
  autor_id: number;
  autor_nome: string;
  criado_em: string;
  texto: string;
  apagada: boolean;
  minha: boolean;
  pode_apagar: boolean;
}

export interface EtapaCronograma {
  id: number;
  ordem: number;
  nome: string;
  duracao_dias: number;
  paralela: boolean;
  status: 'pendente' | 'andamento' | 'concluida';
  motivo: string | null;
  data_planejada: string | null;
  data_prevista: string | null;
  data_realizada: string | null;
  data_prometida: string | null;
  prevista_fixada: boolean;
  atrasada: boolean;
  desvio_dias: number;
}
export interface Cronograma {
  inicio: string | null;
  etapas: EtapaCronograma[];
  resumo: { total: number; concluidas: number; atrasadas: number; atual: EtapaCronograma | null; fim_previsto: string | null; fim_planejado: string | null };
  modelos: Array<{ id: string; nome: string; etapas: number }>;
}

export interface ItemRadar {
  /** aba do cartão que o aviso abre, quando não é a primeira */
  aba?: string;
  id: string;
  tipo: string;
  urgencia: 'critica' | 'alta' | 'media' | 'baixa';
  motivo?: string;
  quando?: string | null;
  titulo: string;
  resumo?: string | null;
  origem?: string;
  acoes?: string[];
  cliente?: { id: number; nome: string } | string | null;
  processo?: { id: number | null; numero_cnj: string } | string | null;
  /** prazo que está num cartão de quadro: abre o cartão */
  card_id?: number | null;
  responsavel?: { id: number; nome: string } | string | null;
  /** lembretes do faturamento (#58): seção do painel que resolve o item */
  destino?: 'faturamento' | 'horas' | 'despesas';
}

export interface RespostaRadar {
  gerado_em?: string;
  hoje?: string;
  fuso?: string;
  de?: 'eu' | 'todos';
  dias?: number;
  contagem?: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
  por_tipo?: Record<string, number>;
  itens: ItemRadar[];
}

export interface Cliente {
  id: number;
  nome: string;
  tipo_pessoa: 'PF' | 'PJ';
  cpf_cnpj: string | null;
  telefone: string | null;
  email: string | null;
  endereco?: string | null;
  nacionalidade?: string | null;
  estado_civil?: string | null;
  profissao?: string | null;
  rg?: string | null;
  data_nascimento?: string | null;
  observacoes?: string | null;
  responsavel_id: number | null;
  ativo: boolean;
  whatsapp_autorizado?: boolean;
  criado_em?: string;
  /** só na lista: números do cliente (vêm conforme a permissão) */
  responsavel_nome?: string | null;
  processos_ativos?: number;
  prazos_abertos?: number;
  prazos_atrasados?: number;
  a_receber_centavos?: number;
}

export interface FichaCliente {
  cliente: Cliente;
  processos: Array<{
    id: number;
    numero_cnj: string;
    tribunal: string | null;
    polo: string;
    arquivado: boolean;
  }>;
  documentos_pendentes: Array<{
    id: number;
    descricao: string;
    ate: string | null;
    situacao: string;
    pedido_em: string;
  }>;
  tarefas: Array<{
    id: number;
    titulo: string;
    vencimento: string | null;
    situacao: string;
  }>;
}

export interface Lead {
  id: number;
  nome: string | null;
  telefone: string | null;
  email: string | null;
  mensagem: string | null;
  origem: 'site' | 'whatsapp' | 'indicacao' | 'outro' | 'meta_ads' | 'instagram';
  situacao: 'novo' | 'em_atendimento' | 'virou_cliente' | 'arquivado';
  /** Lead Ads (Meta): campanha, anúncio e de onde veio o formulário */
  campanha_nome?: string | null;
  anuncio_nome?: string | null;
  plataforma?: string | null;
  responsavel_id: number | null;
  responsavel_nome?: string | null;
  cliente_id?: number | null;
  ultima_entrada_em: string;
  ultima_resposta_em?: string | null;
}

export interface ProcessoResumo {
  id: number;
  /** só vem na tela do processo, para quem vê o valor; null = ninguém preencheu */
  valor_causa_centavos?: number | null;
  /** só vem na tela do processo, para quem vê o Financeiro; null = ninguém preencheu */
  honorarios_estimados_centavos?: number | null;
  /** equipe do escritório (setor) em que o processo está; null = sem equipe */
  equipe_id?: number | null;
  /** o mais recente entre o DataJud e a publicação no DJEN (só na lista) */
  ultimo_andamento?: {
    origem: 'datajud' | 'djen';
    id: number;
    data: string;
    data_hora: string | null;
    nome: string;
    relevante: boolean;
    tipo: string | null;
    rotulo: string | null;
    novo: boolean;
  } | null;
  numero_cnj: string;
  tribunal: string | null;
  segmento: string | null;
  clientes: Array<{
    id: number;
    nome: string;
    polo: string;
    whatsapp_consulta?: boolean;
  }>;
  responsavel: { id: number; nome: string } | null;
  arquivado: boolean;
  /** caso (pasta) do faturamento a que o processo pertence (#58) */
  caso_id?: number | null;
  classe?: string | null;
  assuntos?: string[] | null;
  orgao_julgador?: string | null;
  grau?: string | null;
  data_ajuizamento?: string | null;
  nivel_sigilo?: number | null;
  anotacoes?: string | null;
  monitoramento?: {
    ligado: boolean;
    sincronizando: boolean;
    encontrado: boolean | null;
    sincronizado_em: string | null;
    aviso: string | null;
  };
  movimentacoes_novas?: number | string;
  intimacoes_novas?: number | string;
  prazos_abertos?: number | string;
  prazos_atrasados?: number;
}

export interface Movimentacao {
  id: number;
  grau: string | null;
  data_hora: string;
  codigo: number | null;
  nome: string;
  complementos: unknown;
  orgao: string | null;
  relevante: boolean;
  nova: boolean;
  tipo?: string;
  tem_prazo?: boolean;
  prazo_sugerido?: {
    dias: number;
    dias_uteis: boolean;
    descricao: string;
    base?: string;
  } | null;
}

export interface Prazo {
  id: number;
  processo_id: number | null;
  cliente_id: number | null;
  descricao: string;
  inicio: string | null;
  dias: number | null;
  dias_uteis: boolean;
  vencimento: string;
  situacao: 'aberto' | 'cumprido' | 'perdido';
  responsavel_id: number | null;
  numero_cnj?: string | null;
  cliente_nome?: string | null;
  responsavel_nome?: string | null;
  cumprido_em?: string | null;
}

/** a conta única de "prazos em dia" (Radar, Jurimetria e Relatórios) */
export interface PrazosEmDia {
  percentual: number | null; // null: nenhum prazo para medir
  meta: number;
  abaixo_da_meta: boolean;
  no_prazo: number;
  com_atraso: number;
  perdidos: number;
  vencidos_abertos: number;
  total: number;
  dias: number;
  definicao: string;
}

export interface HistoricoPrazo {
  vencimento_antes: string;
  vencimento_depois: string;
  motivo: string;
  em: string;
  usuario: string | null;
}

export interface DocumentoPendente {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  ate: string | null;
  situacao: 'pendente' | 'recebido' | 'cancelado';
  pedido_em: string;
  vezes_cobrado?: number;
}

export interface MembroEquipe {
  id: number;
  nome: string;
  email: string;
  papel: Papel;
  papel_rotulo: string;
  oab: string | null;
  ativo: boolean;
  ultimo_acesso: string | null;
  acesso_processos: 'todos' | 'selecionados';
  processos_liberados: number;
  /** vê e altera as tarefas dos colegas (o dono sempre) */
  ver_tarefas_equipe: boolean;
  cargo_id?: number | null;
  cargo_nome?: string | null;
  cargo_cor?: string | null;
}

/** uma parcela do contrato parcelado ou um mês do mensal; valores nulos quando o cargo não vê dinheiro */
export interface Cobranca {
  id: number;
  ordem: number;
  valor_centavos: number;
  vencimento: string | null;
  pago_centavos: number;
  falta_centavos: number;
  situacao: 'paga' | 'aberta' | 'atrasada' | 'cancelada';
}

export interface Honorario {
  id: number;
  cliente_id: number;
  cliente_nome: string | null;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  modalidade: 'fixo' | 'parcelado' | 'mensal' | 'exito' | 'fatura';
  valor_total_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  parcelas: number;
  pagamentos_qtd: number;
  percentual_exito: number | null;
  vencimento: string | null;
  situacao: 'aberto' | 'quitado' | 'cancelado';
  atrasado: boolean;
  /** só o que já venceu (num parcelado, não é o saldo todo) */
  atrasado_centavos: number;
  proximo_vencimento: string | null;
  /** só parcelado e mensal */
  cobrancas: Cobranca[] | null;
  observacoes: string | null;
  criado_em: string;
}

export interface ResumoHonorarios {
  combinado_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  atrasado_centavos: number;
  percentual_recebido: number;
  /** há mais contratos do que os que vieram na lista */
  lista_incompleta?: boolean;
}

export interface DocumentoArquivo {
  id: number;
  cliente_id: number | null;
  cliente_nome?: string | null;
  processo_id: number | null;
  numero_cnj?: string | null;
  documento_pai_id: number | null;
  titulo: string;
  nome_arquivo: string;
  mime: string;
  tamanho_bytes: number;
  sha256: string;
  assinado: boolean;
  observacoes: string | null;
  criado_em: string;
  criado_por_nome?: string | null;
  /** já está no Google Drive (e o endereço do arquivo lá) */
  no_drive?: boolean;
  drive_link?: string | null;
}

export interface RegistroAuditoria {
  id: number;
  usuario_id: number | null;
  usuario_nome: string | null;
  acao: string;
  entidade: string;
  entidade_id: string | null;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  /** nome do item mexido e dos citados nos detalhes (buscados na hora) */
  alvo?: string | null;
  nomes?: { antes?: Record<string, string>; depois?: Record<string, string> };
  ip: string | null;
  criado_em: string;
}

// por valor da causa: `total` e `valor` vêm nulos para quem não vê valores em R$
export interface ConcentracaoJurimetria {
  entidades: number;
  total: number | null;
  top: Array<{ posicao: number; valor: number | null; parcela: number }>;
  parcela_top: number;
}
// por nº de processos: é contagem (chave `n`), todo cargo vê
export interface ContagemConcentracao {
  entidades: number;
  n: number;
  top: Array<{ posicao: number; n: number; parcela: number }>;
  parcela_top: number;
}

export interface Jurimetria {
  gerado_em: string;
  hoje: string;
  volume: {
    n: number;
    ativos: number;
    arquivados: number;
    sigilosos: number;
    por_tribunal: Array<{ tribunal: string; n: number; ativos: number }>;
    por_classe: Array<{ classe_codigo: number | null; n: number }>;
    por_area: Array<{ area: string; n: number }>;
  };
  valor_causa: {
    com_valor: number;
    total: number | null;
    valor_mediana: number | null;
    por_tribunal: Array<{ tribunal: string; total: number | null; valor_mediana: number | null }>;
  };
  prazos: {
    n: number;
    cumpridos: number;
    perdidos: number;
    abertos: number;
    concluidos: number;
    pct_no_prazo: number | null; // null: nenhum prazo para medir
    em_dia: PrazosEmDia; // a mesma conta do Radar e dos Relatórios
    vencidos_abertos?: number;
    a_vencer_7: number;
    a_vencer_30: number;
  };
  tempo: {
    idade_media_dias_ativos: number | null;
    tempo_medio_dias_arquivamento: number | null;
  };
  clientes: {
    com_processo: number;
    por_processos: ContagemConcentracao;
    por_valor: ConcentracaoJurimetria;
  };
  parados: { dias: number; n: number };
}

/** para o FalhaAoCarregar: o motivo só quando é recusa de acesso (aí não adianta tentar de novo) */
export const falhaDe = (e: unknown): { motivo: string | null } => ({ motivo: e instanceof ErroApi && e.status === 403 ? e.message : null });

export class ErroApi extends Error {
  status: number;
  /** corpo da resposta de erro (ex.: 409 da peça traz quem salvou antes) */
  dados: unknown;

  constructor(mensagem: string, status: number, dados: unknown = null) {
    super(mensagem);
    this.name = 'ErroApi';
    this.status = status;
    this.dados = dados;
  }
}

/** Equipe escolhida no seletor do topo (null = todas). Fica no navegador, por pessoa. */
export const CHAVE_EQUIPE = 'rito-equipe';
export function esquecerEquipe() {
  try { localStorage.removeItem(CHAVE_EQUIPE); } catch { /* navegador sem localStorage */ }
}
export function equipeEscolhida(): number | null {
  try {
    const n = Number(localStorage.getItem(CHAVE_EQUIPE));
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export async function api<T>(
  caminho: string,
  opcoes: Omit<RequestInit, 'body'> & { body?: unknown; porEquipe?: boolean } = {},
): Promise<T> {
  const { headers, porEquipe, ...resto } = opcoes;
  // a API só aceita escrita com JSON (proteção contra CSRF: 415 sem Content-Type); escrita sem corpo vai como {}
  const escrita = !['GET', 'HEAD', 'OPTIONS'].includes(String(resto.method || 'GET').toUpperCase());
  const body = opcoes.body === undefined && escrita ? {} : opcoes.body;
  delete (resto as { body?: unknown }).body;
  const cabecalhos = new Headers(headers);
  // equipe escolhida no topo do painel: só as listas que a tela recorta por equipe pedem (porEquipe) — Radar, lista de
  // prazos, lista de processos e o cadastro de processo (entra na equipe). Os seletores de processo de Agenda,
  // Documentos, Honorários, Intimações e Peças continuam vendo todos (a maioria dos processos não tem equipe).
  const equipe = porEquipe ? equipeEscolhida() : null;
  if (equipe && !cabecalhos.has('X-Rito-Equipe')) cabecalhos.set('X-Rito-Equipe', String(equipe));
  if (body !== undefined && !cabecalhos.has('Content-Type')) {
    cabecalhos.set('Content-Type', 'application/json');
  }

  let resposta: Response;
  try {
    resposta = await fetch(caminho, {
      ...resto,
      credentials: 'include',
      headers: cabecalhos,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ErroApi(
      'Não consegui falar com o Rito. Confira a internet e tente de novo em um minuto; se continuar, avise quem cuida do sistema.',
      0,
    );
  }

  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) {
    const mensagem =
      dados && typeof dados === 'object' && 'erro' in dados && typeof dados.erro === 'string'
        ? dados.erro
        : `O Rito não conseguiu concluir o pedido (código ${resposta.status}). Tente de novo; se continuar, avise quem cuida do sistema.`;
    throw new ErroApi(mensagem, resposta.status, dados);
  }

  return dados as T;
}

export const authApi = {
  eu: () => api<SessaoRito>('/api/eu').then((s) => { definirFusoEscritorio(s.conta.fuso); return s; }),
  /** instalação nova (sem escritório) mostra o passo a passo da primeira conta em vez do login */
  estado: () => api<{ primeira_conta: boolean; cadastro: boolean }>('/api/auth/estado'),
  entrar: (email: string, senha: string) =>
    // a equipe escolhida é de quem estava logado neste navegador: outra pessoa (ou outro escritório) começa em "todas"
    api<SessaoRito>('/api/auth/entrar', { method: 'POST', body: { email, senha } }).then((s) => { esquecerEquipe(); return s; }),
  cadastro: (dados: {
    escritorio: string;
    nome: string;
    email: string;
    senha: string;
    oab?: string;
  }) => api<SessaoRito>('/api/auth/cadastro', { method: 'POST', body: dados }).then((s) => { esquecerEquipe(); return s; }),
  sair: () => api<{ ok: boolean }>('/api/auth/sair', { method: 'POST', body: {} }).finally(esquecerEquipe),
};

export type Notificacao = ItemRadar & { chave: string; lida: boolean };
export const notificacoesApi = {
  listar: () => api<{ itens: Notificacao[]; nao_lidas: number }>('/api/notificacoes', { porEquipe: true }),
  marcar: (chaves?: string[]) => api<{ ok: boolean }>('/api/notificacoes/lidas', { method: 'POST', body: chaves ? { chaves } : {}, porEquipe: true }),
};

export const radarApi = {
  listar: (de: 'eu' | 'todos' = 'todos', dias = 14) =>
    api<RespostaRadar>(`/api/radar?de=${de}&dias=${dias}`, { porEquipe: true }).then((r) => {
      definirFusoEscritorio(r.fuso); // "hoje" do painel passa a ser o do escritório
      return r;
    }),
  resumo: () =>
    api<{
      contagem: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
      por_tipo: Record<string, number>;
      total: number;
    }>('/api/radar/resumo?de=todos', { porEquipe: true }),
};

export interface ContagemNome { nome: string; n: number }
/** Jurimetria jurídica (Monitoramento): api/src/jurimetria-juridica.js */
export interface JurimetriaJuridica {
  hoje: string;
  oabs: Array<{ id: number; numero: string; uf: string; usuario_nome: string | null }>;
  atencao: { prazos_abertos: number; vencem_2_dias: number; vencidos: number; conferidos: number; so_ia: number; nao_lidas: number };
  processos: { n: number; sigilosos: number; por_tribunal: ContagemNome[]; por_classe: ContagemNome[]; orgaos: ContagemNome[] };
  publicacoes: { por_tipo: ContagemNome[]; por_mes: Array<{ mes: string; publicacoes: number; intimacoes: number }> };
  prazos: {
    urgencia: { vencidos: number; hoje: number; amanha: number; ate_3: number; mais_de_3: number; sem_data?: number };
    contagem: { uteis: number; corridos: number };
    origem: { ia_conferida: number; publicacao: number; andamento: number; manual: number; cartao?: number; so_ia: number };
  };
  audiencias: Array<{ mes: string; n: number }>;
  autores: ContagemNome[];
  reus: ContagemNome[];
}

export const jurimetriaApi = {
  carregar: () => api<Jurimetria>('/api/jurimetria'),
  juridica: (oab?: number) => api<JurimetriaJuridica>(`/api/jurimetria/juridica${oab ? `?oab=${oab}` : ''}`),
};

export interface PainelComercial {
  quadros: Array<{ id: number; nome: string }>;
  quadro: { id: number; nome: string; campo_valor: string | null; valor_em_reais: boolean; valores_ocultos: boolean } | null;
  resumo?: { em_andamento: number; ganhos: number; perdas: number; conversao: number | null };
  funil?: Array<{ fase_id: number; nome: string; cor: string | null; tipo: 'andamento' | 'ganho' | 'perda'; n: number; valor: number | null; dias_medios: number | null; passagens: number }>;
  motivos_perda?: Array<{ nome: string; n: number }>;
  origem_leads?: Array<{ nome: string; n: number }>;
  ganhos_por_mes?: Array<{ mes: string; n: number; valor: number | null }>;
}
export interface PainelUso {
  dias: number;
  por_quadro: Array<{ fluxo_id: number; nome: string; criados: number; movidos: number }>;
  automacoes: { n: number; ok: number; erros: number; por_automacao: Array<{ id: number; nome: string; n: number; ok: number; erros: number }> };
  /** só o dono recebe; os demais recebem null */
  equipe: Array<{ usuario_id: number | null; nome: string; criados: number; movidos: number; outros: number; n: number }> | null;
}
export interface ContagemContratos { contratos: number; novas: number; outras: number }
interface LinhaContrato {
  card_id: number | null; fluxo_id: number | null; titulo: string; data: string; cliente: string | null; parte_contraria: string | null;
  tipo: string | null; area: string | null; canal: string | null; responsavel: string | null; tribunal: string | null; processo: string | null;
}
export type DimensaoContratos = 'tipo' | 'area' | 'canal' | 'responsavel' | 'tribunal';
export interface PainelContratos {
  ano: number; mes: number | null; anos: number[];
  /** há quadro comercial com fase de ganho escolhida */
  configurado: boolean;
  resumo: { mes_atual: ContagemContratos & { mes: string }; periodo: ContagemContratos; dias_ate_protocolo: number | null };
  por_mes: Array<ContagemContratos & { mes: string }>;
  por: Record<DimensaoContratos, Array<ContagemContratos & { nome: string }>>;
  esperando: Array<LinhaContrato & { onde: string; dias: number }>;
  /** sem card_id: caso de antes do Rito */
  contratos: Array<LinhaContrato & { onde: string; protocolado_em: string | null }>;
  protocolos: Array<LinhaContrato & { numero: string; acao_nova: boolean }>;
  pode_exportar: boolean;
}
export interface BlocoPainel { id: string; visivel: boolean }

export const paineisApi = {
  comercial: (quadro?: number, meses = 6) => api<PainelComercial>(`/api/paineis/comercial?meses=${meses}${quadro ? `&quadro=${quadro}` : ''}`),
  uso: (dias = 30) => api<PainelUso>(`/api/paineis/uso?dias=${dias}`),
  contratos: (ano?: number, mes?: number) => api<PainelContratos>(`/api/paineis/contratos?${new URLSearchParams({ ...(ano ? { ano: String(ano) } : {}), ...(mes ? { mes: String(mes) } : {}) })}`),
  /** prazos fatais cumpridos pela própria pessoa nos últimos `dias` dias */
  meusPrazos: () => api<{ dias: number; cumpridos: number }>('/api/paineis/meus-prazos'),
  preferencias: () => api<{ blocos: BlocoPainel[]; todos: string[] }>('/api/paineis/preferencias'),
  salvarPreferencias: (blocos: BlocoPainel[]) => api<{ blocos: BlocoPainel[] }>('/api/paineis/preferencias', { method: 'PUT', body: { blocos } }),
};

/** o máximo que a API devolve numa lista de clientes ou de processos */
export const LIMITE_DAS_LISTAS = 500;

export const clientesApi = {
  listar: (
    busca = '',
    situacao: 'ativos' | 'inativos' | 'todos' | boolean = 'ativos',
    limite = LIMITE_DAS_LISTAS,
  ) => {
    const q = new URLSearchParams();
    if (busca.trim()) q.set('busca', busca.trim());
    if (typeof situacao === 'boolean') {
      if (situacao) q.set('inativos', '1');
    } else if (situacao !== 'ativos') {
      q.set('situacao', situacao);
    }
    q.set('limite', String(limite));
    return api<{ clientes: Cliente[] }>(`/api/clientes?${q}`);
  },
  criar: (dados: {
    nome: string;
    tipo_pessoa: 'PF' | 'PJ';
    cpf_cnpj?: string;
    telefone?: string;
    email?: string;
    endereco?: string;
    observacoes?: string;
    whatsapp_autorizado?: boolean;
  } & Partial<Pick<Cliente, 'nacionalidade' | 'estado_civil' | 'profissao' | 'rg' | 'data_nascimento'>>) => api<{ cliente: Cliente }>('/api/clientes', { method: 'POST', body: dados }),
  ficha: (id: number) => api<FichaCliente>(`/api/clientes/${id}`),
  atualizar: (id: number, dados: Partial<Cliente>) =>
    api<{ cliente: Cliente }>(`/api/clientes/${id}`, { method: 'PATCH', body: dados }),
};

export const leadsApi = {
  listar: (situacao = 'abertos') =>
    api<{ leads: Lead[] }>(`/api/leads?situacao=${encodeURIComponent(situacao)}`),
  criar: (dados: { nome?: string; telefone?: string; email?: string; mensagem?: string; origem?: string }) =>
    api<{ lead: Lead }>('/api/leads', { method: 'POST', body: dados }),
  assumir: (id: number) => api<{ lead: Lead }>(`/api/leads/${id}/assumir`, { method: 'POST', body: {} }),
  respondido: (id: number) =>
    api<{ lead: Lead }>(`/api/leads/${id}/respondido`, { method: 'POST', body: {} }),
  arquivar: (id: number) =>
    api<{ id: number }>(`/api/leads/${id}/arquivar`, { method: 'POST', body: {} }),
  virarCliente: (id: number, nome?: string) =>
    api<{ cliente: Cliente }>(`/api/leads/${id}/cliente`, {
      method: 'POST',
      body: nome ? { nome } : {},
    }),
};

export const processosApi = {
  /** porEquipe: só a tela de Processos e o Radar recortam pela equipe do topo; seletores de processo pedem todos */
  listar: (busca = '', opcoes: { porEquipe?: boolean; parados?: boolean } = {}) =>
    api<{ processos: ProcessoResumo[] }>(
      `/api/processos?limite=${LIMITE_DAS_LISTAS}${opcoes.parados ? '&parados=1' : ''}${busca.trim() ? `&busca=${encodeURIComponent(busca.trim())}` : ''}`,
      { porEquipe: opcoes.porEquipe },
    ),
  /** para ligar um contrato ao processo do cliente (arquivados ficam fora) */
  doCliente: (cliente: number) => api<{ processos: ProcessoResumo[] }>(`/api/processos?cliente=${cliente}&limite=500`),
  /** o processo novo entra na equipe escolhida no topo (a API lê o cabeçalho) */
  criar: (dados: {
    numero_cnj: string;
    cliente_ids?: number[];
    polo?: 'ativo' | 'passivo' | 'terceiro';
    anotacoes?: string;
  }) =>
    api<{ processo: ProcessoResumo; aviso: string | null }>('/api/processos', {
      method: 'POST',
      body: dados,
      porEquipe: true,
    }),
  detalhe: (id: number) =>
    api<{
      processo: ProcessoResumo;
      prazos?: Prazo[];
      movimentacoes?: Movimentacao[];
    }>(`/api/processos/${id}`),
  atualizar: (id: number, dados: { anotacoes?: string; monitorar?: boolean }) =>
    api<{ processo: ProcessoResumo }>(`/api/processos/${id}`, { method: 'PATCH', body: dados }),
  sincronizar: (id: number) =>
    api<{ em_andamento: boolean; mensagem: string }>(`/api/processos/${id}/sincronizar`, {
      method: 'POST',
      body: {},
    }),
  movimentacoes: (id: number) =>
    api<{ movimentacoes: Movimentacao[] }>(`/api/processos/${id}/movimentacoes`),
  marcarVistas: (id: number) =>
    api<{ marcadas: number }>(`/api/processos/${id}/movimentacoes/vistas`, {
      method: 'POST',
      body: {},
    }),
  criarPrazoDaMovimentacao: (movId: number) =>
    api<{ prazo: Prazo; observacao: string }>(`/api/movimentacoes/${movId}/prazo`, {
      method: 'POST',
      body: {},
    }),
};

export const prazosApi = {
  listar: (
    situacao: 'aberto' | 'cumprido' | 'perdido' | 'todos' = 'todos',
    clienteId?: number,
    opcoes: { porEquipe?: boolean } = {},
  ) => {
    const q = new URLSearchParams({ situacao });
    if (clienteId !== undefined) q.set('cliente', String(clienteId));
    return api<{ prazos: Prazo[] }>(`/api/prazos?${q.toString()}`, { porEquipe: opcoes.porEquipe });
  },
  /** um prazo só, qualquer que seja a situação; null = não existe ou a pessoa não vê */
  um: (id: number) => api<{ prazos: Prazo[] }>(`/api/prazos?situacao=todos&id=${id}`).then((r) => r.prazos.find((p) => p.id === id) ?? null),
  emDia: () => api<{ em_dia: PrazosEmDia }>('/api/prazos/em-dia', { porEquipe: true }),
  calcular: (dados: { inicio: string; dias: number; dias_uteis: boolean }) =>
    api<{
      vencimento: string;
      nao_contados: Array<{ data: string; motivo: string }>;
      observacao: string;
    }>('/api/prazos/calcular', { method: 'POST', body: dados }),
  criar: (dados: {
    descricao: string;
    processo_id?: number;
    cliente_id?: number;
    vencimento?: string;
    inicio?: string;
    dias?: number;
    dias_uteis?: boolean;
  }) => api<{ prazo: Prazo }>('/api/prazos', { method: 'POST', body: dados }),
  cumprir: (id: number) =>
    api<{ id: number; situacao: string }>(`/api/prazos/${id}/cumprir`, { method: 'POST', body: {} }),
  reabrir: (id: number) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/reabrir`, { method: 'POST', body: {} }),
  desfazerReabertura: (id: number) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/desfazer-reabertura`, { method: 'POST', body: {} }),
  adiar: (id: number, vencimento: string, motivo: string) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/adiar`, {
      method: 'POST',
      body: { vencimento, motivo },
    }),
  historico: (id: number) => api<{ historico: HistoricoPrazo[] }>(`/api/prazos/${id}/historico`),
};

export const documentosApi = {
  listarPendentes: (situacao: 'pendente' | 'recebido' | 'cancelado' | 'todos' = 'todos') =>
    api<{ documentos: DocumentoPendente[] }>(`/api/documentos-pendentes?situacao=${situacao}`),
  criarPendente: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    ate?: string;
  }) => api<{ documentos: DocumentoPendente[] }>('/api/documentos-pendentes', { method: 'POST', body: dados }),
  recebido: (id: number) =>
    api<{ id: number }>(`/api/documentos-pendentes/${id}/recebido`, { method: 'POST', body: {} }),
  cobrar: (id: number) =>
    api<{ mensagem_sugerida: string; cobrados: number }>(
      `/api/documentos-pendentes/${id}/cobrar`,
      { method: 'POST', body: {} },
    ),
};

export const equipeApi = {
  listar: () => api<{ equipe: MembroEquipe[] }>('/api/equipe'),
  criar: (dados: {
    nome: string;
    email: string;
    papel: 'advogado' | 'assistente' | 'estagiario' | 'secretaria';
    oab?: string;
    acesso_processos?: 'todos' | 'selecionados';
  }) =>
    api<{ usuario: MembroEquipe; senha_provisoria: string }>('/api/equipe', {
      method: 'POST',
      body: dados,
    }),
  atualizar: (
    id: number,
    dados: {
      papel?: 'advogado' | 'assistente' | 'estagiario' | 'secretaria';
      acesso_processos?: 'todos' | 'selecionados';
      ativo?: boolean;
      ver_tarefas_equipe?: boolean;
    },
  ) => api<{ usuario: MembroEquipe; numero_pessoal?: { com_historico: number; aparelho_encerrado?: boolean } }>(`/api/equipe/${id}`, { method: 'PATCH', body: dados }),
};

export const honorariosApi = {
  listar: (clienteId?: number) =>
    api<{ honorarios: Honorario[]; resumo: ResumoHonorarios }>(
      `/api/honorarios${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  doProcesso: (processoId: number) => api<{ honorarios: Honorario[] }>(`/api/honorarios?processo=${processoId}`),
  obter: (id: number) => api<{ honorario: Honorario }>(`/api/honorarios/${id}`),
  editar: (id: number, dados: { descricao?: string; percentual_exito?: number | null; valor_total_centavos?: number; vencimento?: string | null; situacao?: 'cancelado' }) =>
    api<{ honorario: Honorario }>(`/api/honorarios/${id}`, { method: 'PATCH', body: dados }),
  mudarParcela: (id: number, parcelaId: number, dados: { valor_centavos?: number; vencimento?: string }) =>
    api<{ honorario: Honorario }>(`/api/honorarios/${id}/parcelas/${parcelaId}`, { method: 'PATCH', body: dados }),
  acrescentarMeses: (id: number, dados: { meses: number; valor_centavos?: number }) =>
    api<{ honorario: Honorario }>(`/api/honorarios/${id}/parcelas`, { method: 'POST', body: dados }),
  encerrar: (id: number, dados: { a_partir_de: string }) => api<{ honorario: Honorario }>(`/api/honorarios/${id}/encerrar`, { method: 'POST', body: dados }),
  criar: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    modalidade: 'fixo' | 'parcelado' | 'mensal' | 'exito';
    valor_total_centavos?: number;
    /** mensal: o valor de cada mês (o total é a soma) */
    valor_parcela_centavos?: number;
    parcelas?: number;
    percentual_exito?: number;
    vencimento?: string;
    observacoes?: string;
  }) => api<{ honorario: Honorario }>('/api/honorarios', { method: 'POST', body: dados }),
  registrarPagamento: (
    id: number,
    dados: {
      valor_centavos: number;
      parcela_id?: number;
      data_pagamento?: string;
      forma?: 'pix' | 'transferencia' | 'boleto' | 'cartao' | 'dinheiro' | 'outro';
      observacoes?: string;
    },
  ) => api<{ honorario: Honorario }>(`/api/honorarios/${id}/pagamentos`, { method: 'POST', body: dados }),
};

export const arquivosApi = {
  listar: (clienteId?: number) =>
    api<{ documentos: DocumentoArquivo[] }>(
      `/api/documentos${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  enviar: (dados: {
    cliente_id?: number;
    processo_id?: number;
    documento_pai_id?: number;
    titulo: string;
    nome_arquivo: string;
    conteudo_base64: string;
    assinado?: boolean;
    observacoes?: string;
  }) => api<{ documento: DocumentoArquivo }>('/api/documentos', { method: 'POST', body: dados }),
  urlDownload: (id: number) => `/api/documentos/${id}/download`,
};

export const auditoriaApi = {
  listar: (entidade = '') =>
    api<{ registros: RegistroAuditoria[] }>(
      `/api/auditoria${entidade ? `?entidade=${encodeURIComponent(entidade)}` : ''}`,
    ),
};

export const lgpdApi = {
  exportarCliente: (id: number) => api<Record<string, unknown>>(`/api/clientes/${id}/exportar`),
  anonimizarCliente: (id: number) =>
    api<{ cliente: Cliente; mensagem: string }>(`/api/clientes/${id}/anonimizar`, {
      method: 'POST',
      body: { confirmar: true },
    }),
};

// ---------------------------------------------------------------- peças (editor ABNT) e legislação
export type SituacaoPeca = 'rascunho' | 'revisao' | 'pronta' | 'protocolada' | 'arquivada';
export interface PecaResumo {
  id: number;
  titulo: string;
  tipo: string;
  situacao: SituacaoPeca;
  numero_cnj: string | null;
  cliente_nome: string | null;
  atualizado_em: string;
  atualizado_por_nome: string | null;
  versao: number;
}
export interface Peca extends PecaResumo {
  processo_id: number | null;
  cliente_id: number | null;
  conteudo: Documento;
}
export interface ModeloPeca {
  id: string | number;
  nome: string;
  tipo?: string;
  descricao?: string | null;
  padrao: boolean;
}
export interface ImportacaoModelo {
  modelo?: ModeloPeca;
  conteudo?: Documento;
  campos: string[];
  trocas: Array<[string, string]>;
  avisos: string[];
  resumo: { paragrafos: number; titulos: number; citacoes: number; listas: number; imagens: number; quebras: number };
}
export interface VersaoPeca {
  versao: number;
  titulo?: string;
  criado_em: string;
  autor: string | null;
}

export type ImportacaoTimbrado = { modo: Timbrado['modo'] | null; imagem_pagina: string | null; imagem_topo: string | null; imagem_rodape: string | null; aparece: Timbrado['aparece']; fontes: string[]; avisos: string[] };

export const pecasApi = {
  timbrado: () => api<{ timbrado: Timbrado | null; pode_mudar: boolean; pdf_servidor: boolean }>('/api/pecas/timbrado'),
  salvarTimbrado: (t: Timbrado) => api<{ timbrado: Timbrado }>('/api/pecas/timbrado', { method: 'PUT', body: t }),
  removerTimbrado: () => api<{ timbrado: null }>('/api/pecas/timbrado', { method: 'DELETE', body: {} }),
  importarTimbrado: (conteudo_base64: string) => api<ImportacaoTimbrado>('/api/pecas/timbrado/importar', { method: 'POST', body: { conteudo_base64 } }),
  listar: () => api<{ pecas: PecaResumo[] }>('/api/pecas'),
  obter: (id: number) => api<{ peca: Peca; pendentes: string[]; config: ConfigPecas }>(`/api/pecas/${id}`),
  criar: (dados: { modelo?: string | number; processo_id?: number; cliente_id?: number; titulo?: string }) =>
    api<{ peca: Peca; pendentes: string[] }>('/api/pecas', { method: 'POST', body: dados }),
  salvar: (id: number, dados: { versao: number; titulo: string; conteudo: Documento; situacao: SituacaoPeca }) =>
    api<{ peca: PecaResumo; versao: number; pendentes: string[] }>(`/api/pecas/${id}`, { method: 'PUT', body: dados }),
  arquivar: (id: number) => api<{ ok: boolean }>(`/api/pecas/${id}`, { method: 'DELETE', body: {} }), // a API só aceita escrita com JSON
  versoes: (id: number) => api<{ atual: number; versoes: VersaoPeca[] }>(`/api/pecas/${id}/versoes`),
  restaurar: (id: number, versao: number, versao_atual: number) =>
    api<{ peca: Peca; versao: number }>(`/api/pecas/${id}/restaurar`, { method: 'POST', body: { versao, versao_atual } }),
  preencher: (id: number, versao: number) =>
    api<{ peca: Peca; versao: number; pendentes: string[] }>(`/api/pecas/${id}/preencher`, { method: 'POST', body: { versao } }),
  urlDocx: (id: number) => `/api/pecas/${id}/docx`,
  urlPdf: (id: number) => `/api/pecas/${id}/pdf`,
  config: () => api<{ config: ConfigPecas; padrao: ConfigPecas }>('/api/pecas/config'),
  salvarConfig: (c: Partial<ConfigPecas>) => api<{ config: ConfigPecas }>('/api/pecas/config', { method: 'PUT', body: c }),
  modelos: () => api<{ modelos: ModeloPeca[] }>('/api/pecas/modelos'),
  importarModelo: (dados: { nome_arquivo: string; conteudo_base64: string; nome?: string; tipo?: string; descricao?: string; converter_marcadores?: boolean; so_previa?: boolean }) =>
    api<ImportacaoModelo>('/api/pecas/modelos/importar', { method: 'POST', body: dados }),
  verModelo: (id: string | number) => api<{ modelo: ModeloPeca & { conteudo: Documento } }>(`/api/pecas/modelos/${id}`),
  atualizarModelo: (id: number | string, dados: { nome?: string; descricao?: string; tipo?: string; de_peca?: number }) =>
    api<{ modelo: ModeloPeca }>(`/api/pecas/modelos/${id}`, { method: 'PUT', body: dados }),
  apagarModelo: (id: number | string) => api<{ ok: boolean }>(`/api/pecas/modelos/${id}`, { method: 'DELETE', body: {} }),
  salvarModelo: (dados: { nome: string; tipo?: string; de_peca: number }) =>
    api<{ modelo: ModeloPeca }>('/api/pecas/modelos', { method: 'POST', body: dados }),
};

export const legislacaoApi = {
  buscar: (q: string, vigentes: boolean, opcoes: { escopo?: EscopoBusca; tribunal?: Tribunal | null } = {}) => api<BuscaLeis>(urlBusca(q, vigentes, opcoes)),
  artigo: (caminho: string, numero: string) => api<ArtigoLei>(urlArtigo(caminho, numero)),
  conferir: (blocos: Array<{ texto: string; citacao: boolean }>) =>
    api<Conferencia>('/api/legislacao/conferir', { method: 'POST', body: { blocos } }),
};

export const cargosApi = {
  listar: () => api<{ cargos: Cargo[]; catalogo: CatalogoCargos; modelos: ModeloCargo[] }>('/api/cargos'),
  criar: (dados: Partial<Cargo>) => api<{ cargo: Cargo }>('/api/cargos', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: Partial<Cargo>) => api<{ cargo: Cargo }>(`/api/cargos/${id}`, { method: 'PATCH', body: dados }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/cargos/${id}`, { method: 'DELETE' }),
  atribuir: (usuario_id: number, cargo_id: number | null) =>
    api<{ ok: boolean; papel?: string }>('/api/cargos/atribuir', { method: 'POST', body: { usuario_id, cargo_id } }),
};

export const numerosApi = {
  listar: () => api<ListaNumeros>('/api/whatsapp/numeros'),
  criar: (dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp }>('/api/whatsapp/numeros', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp } & SaidaNumero>(`/api/whatsapp/numeros/${id}`, { method: 'PATCH', body: dados }),
  desativar: (id: number) => api<{ ok: boolean } & SaidaNumero>(`/api/whatsapp/numeros/${id}`, { method: 'DELETE' }), // as conversas ficam
  conectar: (id: number) => api<RespostaConectar>(`/api/whatsapp/numeros/${id}/conectar`, { method: 'POST' }),
  limite: (limite_pessoais_qr: number) => api<{ limite_pessoais_qr: number; pessoais_qr_em_uso: number }>('/api/whatsapp/numeros/limite', { method: 'PUT', body: { limite_pessoais_qr } }),
  destino: (id: number, dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp }>(`/api/whatsapp/numeros/${id}/destino`, { method: 'PUT', body: dados }),
  // POST também para consultar: a resposta traz o QR Code, que não pode ficar guardado em lugar nenhum
  consultarQr: (id: number) => api<RespostaQr>(`/api/whatsapp/numeros/${id}/qr/consultar`, { method: 'POST' }),
  sair: (id: number) => api<RespostaQr & SaidaNumero>(`/api/whatsapp/numeros/${id}/sair`, { method: 'POST' }),
};

/** o próprio número: não precisa de "Cadastrar números" */
export const meuNumeroApi = {
  ver: () => api<MeuNumero>('/api/whatsapp/meu-numero'),
  criar: (dados: { nome: string; cor: string }) => api<{ numero: NumeroWhatsapp }>('/api/whatsapp/meu-numero', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: { nome?: string; cor?: string; ativo?: true }) => api<{ numero: NumeroWhatsapp }>(`/api/whatsapp/meu-numero/${id}`, { method: 'PATCH', body: dados }),
  destino: (id: number, dados: Record<string, unknown>) => api<{ numero: NumeroWhatsapp }>(`/api/whatsapp/meu-numero/${id}/destino`, { method: 'PUT', body: dados }),
  conectar: (id: number) => api<RespostaConectar>(`/api/whatsapp/meu-numero/${id}/conectar`, { method: 'POST' }),
  desativar: (id: number) => api<{ ok: boolean } & SaidaNumero>(`/api/whatsapp/meu-numero/${id}`, { method: 'DELETE' }),
};

export const chatApi = {
  salas: () => api<{ salas: SalaChat[]; nao_lidas: number }>('/api/chat/salas'),
  mensagens: (sala: string) => api<{ mensagens: MensagemChat[] }>(`/api/chat/salas/${encodeURIComponent(sala)}/mensagens`),
  enviar: (sala: string, texto: string) =>
    api<{ mensagem: MensagemChat }>(`/api/chat/salas/${encodeURIComponent(sala)}/mensagens`, { method: 'POST', body: { texto } }),
  apagar: (id: number) => api<{ ok: boolean }>(`/api/chat/mensagens/${id}`, { method: 'DELETE' }),
};

export const cronogramaApi = {
  ler: (processoId: number) => api<Cronograma>(`/api/processos/${processoId}/cronograma`),
  aplicarModelo: (processoId: number, modelo: string, inicio: string) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/modelo`, { method: 'POST', body: { modelo, inicio } }),
  mudarInicio: (processoId: number, inicio: string) => api<Cronograma>(`/api/processos/${processoId}/cronograma`, { method: 'PATCH', body: { inicio } }),
  novaEtapa: (processoId: number, dados: { nome: string; duracao_dias: number; paralela?: boolean }) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas`, { method: 'POST', body: dados }),
  mudarEtapa: (processoId: number, etapaId: number, dados: Record<string, unknown>) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas/${etapaId}`, { method: 'PATCH', body: dados }),
  apagarEtapa: (processoId: number, etapaId: number) =>
    api<Cronograma>(`/api/processos/${processoId}/cronograma/etapas/${etapaId}`, { method: 'DELETE' }),
};
