// Identidade visual do escritório: leitura, gravação e aplicação das cores no painel (api/src/identidade.js).
import { api } from './api';

export interface Identidade {
  nome_exibido: string | null;
  cor_primaria: string | null;
  cor_primaria_escura: string | null;
  /** data URL (PNG, WebP ou SVG) */
  logo: string | null;
  logo_escura: string | null;
}

export const identidadeApi = {
  obter: () => api<Identidade>('/api/identidade'),
  salvar: (dados: Partial<Identidade>) => api<Identidade>('/api/identidade', { method: 'PUT', body: dados }),
  restaurar: () => api<Identidade>('/api/identidade', { method: 'DELETE' }),
};

/** A tela de configuração avisa o painel por este evento (detail: a identidade gravada). */
export const EVENTO_IDENTIDADE = 'rito:identidade';

const TITULO_PADRAO = 'Rito · Painel do escritório';

/** Sem identidade (ou sem cor) o painel fica exatamente como o padrão do Rito. As regras estão em identidade.css. */
export function aplicarIdentidade(i: Identidade | null) {
  const raiz = document.documentElement;
  if (i?.cor_primaria) {
    raiz.style.setProperty('--id-cor', i.cor_primaria);
    raiz.style.setProperty('--id-cor-escura', i.cor_primaria_escura || i.cor_primaria);
    raiz.setAttribute('data-identidade', '');
  } else {
    raiz.removeAttribute('data-identidade');
    raiz.style.removeProperty('--id-cor');
    raiz.style.removeProperty('--id-cor-escura');
  }
  document.title = i?.nome_exibido ? `${i.nome_exibido} · Painel` : TITULO_PADRAO;
}
