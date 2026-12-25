import { diffDiasIso } from '../lib/format';
import { semaforoPorDias } from '../lib/semaforo';
import { Pilula } from '../ui/kit';

/** Situação de um prazo na cor da régua única (lib/semaforo.ts), sempre com o texto junto. */
export function PilulaPrazo({ vencimento, situacao }: { vencimento: string; situacao: string }) {
  if (situacao === 'perdido') return <Pilula prazo tom="urgente">Perdido</Pilula>;
  const s = semaforoPorDias(diffDiasIso(vencimento.slice(0, 10)), { cumprido: situacao === 'cumprido' });
  return <Pilula prazo tom={s.tom} completo={s.completo}>{s.rotulo}</Pilula>;
}
