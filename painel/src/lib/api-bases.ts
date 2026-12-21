// Chamadas das bases de clientes e processos (E09). Rotas em api/src/rotas-bases.js.
import { api } from './api';
import type { CampoFluxo, Valores } from './api-fluxos';

export type AlvoBase = 'cliente' | 'processo';

export interface PreviaImportacao {
  clientes: { no_arquivo: number; novos: number; ja_existem: number; com_aviso: number; com_problema: number };
  processos: { no_arquivo: number; novos: number; ja_existem: number; sem_cliente_ligado: number; responsavel_nao_achado: number; numero_recomposto: number; com_problema: number };
  campos_faltando: { cliente: string[]; processo: string[] };
  problemas: { clientes: Array<{ ref: string; motivo: string }>; processos: Array<{ ref: string; motivo: string }> };
  pode_gravar: boolean;
  motivo_bloqueio: string | null;
}

export interface ProcessoDaBusca {
  numero_limpo: string; numero_cnj: string; tribunal: string | null; orgao: string | null; classe: string | null;
  publicacoes: number; ultima: string | null; ja_cadastrado: boolean;
}
export interface BuscaOab {
  id: string; estado: 'buscando' | 'pronta' | 'erro'; oab: { numero: string; uf: string }; periodo: { inicio: string; fim: string }; erro: string | null;
  completo?: boolean; oab_monitorada?: boolean; anterior?: { inicio: string; fim: string }; processos?: ProcessoDaBusca[]; cortado?: boolean;
}

const post = <T>(c: string, body: unknown = {}) => api<T>(c, { method: 'POST', body });
const patch = <T>(c: string, body: unknown) => api<T>(c, { method: 'PATCH', body });

export const basesApi = {
  campos: (alvo: AlvoBase) => api<{ campos: CampoFluxo[] }>(`/api/bases/campos?alvo=${alvo}`),
  camposDoCatalogo: (alvo: AlvoBase) => api<{ campos: CampoFluxo[] }>(`/api/fluxo-campos?alvo=${alvo}`),
  criarCampo: (dados: { rotulo: string; tipo: string; alvo: AlvoBase; opcoes?: { lista: string[] }; ajuda?: string }) => post<{ campo: CampoFluxo }>('/api/fluxo-campos', dados),
  atualizarCampo: (id: number, dados: { rotulo?: string; ativo?: boolean }) => patch<{ campo: CampoFluxo }>(`/api/fluxo-campos/${id}`, dados),
  valores: (alvo: AlvoBase, id: number) => api<{ valores: Valores }>(`/api/${alvo === 'cliente' ? 'clientes' : 'processos'}/${id}/valores`),
  salvarValores: (alvo: AlvoBase, id: number, valores: Valores) => patch<{ valores: Valores }>(`/api/${alvo === 'cliente' ? 'clientes' : 'processos'}/${id}/valores`, { valores }),
  previaImportacao: (arquivo: unknown) => post<{ previa: PreviaImportacao }>('/api/bases/importar-infinitum/previa', { arquivo }),
  importar: (arquivo: unknown) => post<{ importado: { clientes: number; processos: number }; previa: PreviaImportacao }>('/api/bases/importar-infinitum', { arquivo, confirmar: true }),
  buscarOab: (dados: { numero: string; uf: string; inicio: string; fim: string }) => post<{ busca: BuscaOab }>('/api/bases/oab/buscar', dados),
  busca: () => api<{ busca: BuscaOab | null }>('/api/bases/oab/busca'),
  cadastrarDaBusca: (numeros: string[]) => post<{ cadastrados: Array<{ id: number; numero: string }>; repetidos: string[]; fora_da_busca: string[] }>('/api/bases/oab/cadastrar', { numeros }),
};
