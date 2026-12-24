// Identidade visual do escritório: leitura, gravação e aplicação das cores no painel (api/src/identidade.js).
import { api } from './api';

export interface Identidade {
  nome_exibido: string | null;
  cor_primaria: string | null;
  cor_primaria_escura: string | null;
  /** data URL (PNG, WebP ou SVG) */
  logo: string | null;
  logo_escura: string | null;
  /** canto do menu, no tema claro e no escuro (sem ele, o símbolo) */
  monograma: string | null;
  monograma_escuro: string | null;
  /** quadrado: ícone da aba do navegador (e do menu, se não houver monograma) */
  simbolo: string | null;
  /** foto da tela de login */
  fundo_login: string | null;
}

export const identidadeApi = {
  obter: () => api<Identidade>('/api/identidade'),
  /** sem login, para a tela de entrada */
  publica: () => api<Identidade>('/api/publico/identidade'),
  salvar: (dados: Partial<Identidade>) => api<Identidade>('/api/identidade', { method: 'PUT', body: dados }),
  restaurar: () => api<Identidade>('/api/identidade', { method: 'DELETE' }),
};

/** A tela de configuração avisa o painel por este evento (detail: a identidade gravada). */
export const EVENTO_IDENTIDADE = 'rito:identidade';

const TITULO_PADRAO = 'Rito · Painel do escritório';

/** A cor gravada vale só na tela de entrada (regras em identidade.css). */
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
  const icone = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icone) {
    if (i?.simbolo) {
      icone.removeAttribute('type');
      icone.href = i.simbolo;
    } else {
      icone.type = 'image/svg+xml';
      icone.href = '/favicon.svg';
    }
  }
  document.title = i?.nome_exibido ? `${i.nome_exibido} · Painel` : TITULO_PADRAO;
}
