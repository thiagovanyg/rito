// Nos Dashboards, cada quadro leva à tela da informação, já filtrada. Quem não tem acesso à tela vê o quadro sem o clique.
import { createContext, useContext, type ReactNode } from 'react';
import type { SessaoRito } from '../lib/api';
import { abrirItem } from '../lib/endereco';
import { pode, type SecaoDestino } from '../lib/menu';
import { irParaQuadro } from '../lib/quadros';
import { ir } from './afazeres/Comum';

type Ir = () => void;
interface Destinos {
  /** `ver` é o recorte (ver o começo de cada tela de destino) */
  para: (tela: SecaoDestino, ver?: string) => Ir | undefined;
  quadro: (id: number) => Ir | undefined;
}
const SEM: Destinos = { para: () => undefined, quadro: () => undefined };
const Contexto = createContext<Destinos>(SEM);

export function ComDestinos({ sessao, children }: { sessao: SessaoRito; children: ReactNode }) {
  const para = (tela: SecaoDestino, ver?: string) => (pode(sessao, tela) ? () => (ver ? abrirItem('ver', ver, tela) : ir(tela)) : undefined);
  const quadro = (id: number) => (pode(sessao, 'procedimentos') ? () => { irParaQuadro(id); ir('procedimentos'); } : undefined);
  return <Contexto.Provider value={{ para, quadro }}>{children}</Contexto.Provider>;
}

export const useDestinos = () => useContext(Contexto);
