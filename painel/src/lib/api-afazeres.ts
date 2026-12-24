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

export const afazeresApi = {
  listar: () => api<Afazeres>('/api/afazeres', { porEquipe: true }),
  numeros: () => api<NumerosDoDia>('/api/afazeres/numeros', { porEquipe: true }),
};
