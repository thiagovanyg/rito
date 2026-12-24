// Chamadas da tela Prazos e da Home (GET /api/afazeres e /api/afazeres/numeros).
import { api } from './api';
import type { Afazeres } from './afazeres';

export interface NumerosDoDia {
  hoje: string;
  /** null = o cargo não alcança: a tela não mostra, em vez de mostrar zero */
  atendimento: { contatos: number; contatos_ontem: number; mensagens: number; mensagens_ia: number } | null;
  peticoes: { feitas: number; aguardando: number } | null;
  semanas: Array<{ de: string; total: number; atrasados: number; anterior: number }> | null;
  a_protocolar: number | null;
  novidades: { publicacoes: number | null; publicacoes_sem_cartao: number | null; andamentos: number | null; contatos: number | null };
}

export interface FiltroAfazeres { processo?: number; cliente?: number }

export const afazeresApi = {
  /** com filtro (processo ou cliente), vêm só os dele, sem o recorte por equipe */
  listar: (filtro?: FiltroAfazeres) => {
    const q = filtro?.processo ? `?processo=${filtro.processo}` : filtro?.cliente ? `?cliente=${filtro.cliente}` : '';
    return api<Afazeres>(`/api/afazeres${q}`, { porEquipe: !q });
  },
  numeros: () => api<NumerosDoDia>('/api/afazeres/numeros', { porEquipe: true }),
};
