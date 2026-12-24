// Abas de um item do menu que reúne mais de uma tela (ex.: Documentos | Peças | Modelos). O agrupamento está em lib/menu.ts.
import type { SecaoDestino } from '../lib/menu';

export function AbasDaArea({ abas, atual, onTrocar }: {
  abas: Array<{ id: SecaoDestino; rotulo: string }>;
  atual: SecaoDestino;
  onTrocar: (s: SecaoDestino) => void;
}) {
  if (abas.length < 2) return null;
  return (
    <nav aria-label="Telas desta área" className="abas-area mb-5 flex flex-wrap gap-1">
      {abas.map((a) => (
        <button
          key={a.id}
          type="button"
          aria-current={a.id === atual ? 'page' : undefined}
          onClick={() => onTrocar(a.id)}
          className="abas-area-item px-4 py-2 text-[13px] font-medium cursor-pointer"
        >
          {a.rotulo}
        </button>
      ))}
    </nav>
  );
}
