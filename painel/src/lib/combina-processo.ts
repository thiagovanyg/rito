import type { ProcessoResumo } from './api';
import { contem } from './busca.ts';

const soDigitos = (v: string) => v.replace(/\D/g, '');

/** número (4 algarismos ou mais, com ou sem pontuação), classe, tribunal ou nome do cliente */
export function combina(p: Pick<ProcessoResumo, 'numero_cnj' | 'classe' | 'tribunal' | 'clientes'>, busca: string): boolean {
  const t = busca.trim();
  if (!t) return true;
  const digitos = soDigitos(t);
  return contem(t, `${p.numero_cnj} ${p.classe || ''} ${p.tribunal || ''} ${p.clientes.map((c) => c.nome).join(' ')}`)
    || (digitos.length >= 4 && soDigitos(p.numero_cnj).includes(digitos));
}
