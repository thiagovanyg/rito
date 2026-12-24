import type { ProcessoResumo } from './api';

const soDigitos = (v: string) => v.replace(/\D/g, '');

/** número (4 algarismos ou mais, com ou sem pontuação), classe, tribunal ou nome do cliente */
export function combina(p: Pick<ProcessoResumo, 'numero_cnj' | 'classe' | 'tribunal' | 'clientes'>, busca: string): boolean {
  const t = busca.trim().toLowerCase();
  if (!t) return true;
  const digitos = soDigitos(t);
  return `${p.numero_cnj} ${p.classe || ''} ${p.tribunal || ''} ${p.clientes.map((c) => c.nome).join(' ')}`.toLowerCase().includes(t)
    || (digitos.length >= 4 && soDigitos(p.numero_cnj).includes(digitos));
}
