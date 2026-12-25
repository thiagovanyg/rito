// Indicador do cronômetro de horas na barra do topo: aparece em qualquer tela enquanto há tempo contado (#58).
import { Timer } from 'lucide-react';
import { formatarRelogio, useCronometro } from '../lib/cronometro';

export function ChipCronometro({ usuarioId, onAbrir }: { usuarioId: number; onAbrir: () => void }) {
  const crono = useCronometro(usuarioId);
  if (!crono.ativo) return null;
  return (
    <button
      type="button"
      onClick={onAbrir}
      title={crono.rodando ? 'Cronômetro rodando: abrir Horas' : 'Cronômetro pausado: abrir Horas'}
      className="inline-flex items-center gap-1.5 rounded-full bg-solido border border-linha px-3 h-9 text-[13px] font-semibold tabular-nums text-tinta hover:border-tinta transition cursor-pointer"
    >
      <Timer className={`w-3.5 h-3.5 ${crono.rodando ? 'text-apoio animate-pulse' : 'text-apoio'}`} />
      {formatarRelogio(crono.ms)}
    </button>
  );
}
