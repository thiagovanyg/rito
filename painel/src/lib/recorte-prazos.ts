// O recorte da tela Prazos pedido por um número dos Dashboards (?ver=atrasados#prazos): só esconde o que não foi pedido, e a
// tela sempre diz qual é e como tirar.
import { diasAte, type Afazer } from './afazeres.ts';

export interface RecortePrazos {
  titulo: string;
  passa: (i: Afazer, hoje: string) => boolean;
  /** já feitos entram, mesmo os de dias atrás */
  feitos: boolean;
  /** a pessoa responsável (0 = sem responsável); null = todas */
  quem: number | null;
}

const ate = (n: number) => (i: Afazer, hoje: string) => {
  if (i.feito || i.perdido || !i.data) return false;
  const d = diasAte(i.data, hoje);
  return d >= 0 && d <= n;
};

/** null = não é um recorte conhecido (a tela abre como a pessoa deixou) */
export function recorteDosPrazos(ver: string | null, eu: number): RecortePrazos | null {
  if (!ver) return null;
  const abertos = /^abertos(?:-(\d{1,9}))?$/.exec(ver);
  if (abertos) return { titulo: 'em aberto', passa: (i) => !i.feito && !i.perdido, feitos: false, quem: abertos[1] === undefined ? null : Number(abertos[1]) };
  if (ver === 'conferidos') return { titulo: 'em aberto com a data conferida', passa: (i) => !i.feito && !i.perdido && !i.a_conferir, feitos: false, quem: null };
  const dias = /^ate(\d{1,2})$/.exec(ver);
  if (dias) return { titulo: `que vencem em até ${dias[1]} dias`, passa: ate(Number(dias[1])), feitos: false, quem: null };
  if (ver === 'atrasados') return { titulo: 'atrasados', passa: (i, hoje) => !i.feito && !i.perdido && !!i.data && diasAte(i.data, hoje) < 0, feitos: false, quem: null };
  if (ver === 'cumpridos') return { titulo: 'cumpridos nos últimos 30 dias', passa: (i) => i.feito, feitos: true, quem: null };
  if (ver === 'meus') return { titulo: 'cumpridos por você nos últimos 30 dias', passa: (i) => i.feito && i.feito_por === eu, feitos: true, quem: null };
  return null;
}
