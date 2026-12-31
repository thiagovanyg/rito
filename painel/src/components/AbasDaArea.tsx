// Abas de um item do menu que reúne mais de uma tela (ex.: Documentos | Peças | Modelos). O agrupamento está em lib/menu.ts.
import type { SecaoDestino } from '../lib/menu';

export function AbasDaArea({ abas, atual, onTrocar }: {
  /** ponto: bolinha de situação ao lado do nome (verde = há algo ligado); sem ele, nada aparece */
  abas: Array<{ id: SecaoDestino; rotulo: string; ponto?: boolean }>;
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
          {a.ponto !== undefined && (
            <>
              <span aria-hidden="true" className={`ml-2 inline-block h-2 w-2 rounded-full ${a.ponto ? 'bg-verde' : 'bg-contorno'}`} />
              <span className="sr-only">{a.ponto ? ' (há mensagens ligadas)' : ' (nenhuma ligada nesta tela)'}</span>
            </>
          )}
        </button>
      ))}
    </nav>
  );
}
