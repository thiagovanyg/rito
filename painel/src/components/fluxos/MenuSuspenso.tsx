// Botão de filtro que abre uma caixinha logo abaixo; fecha clicando fora ou com Esc.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

export function MenuSuspenso({ rotulo, icone: Icone, valor, children }: {
  rotulo: string; icone: LucideIcon; /** o que está filtrando agora */ valor?: string; children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', tecla); };
  }, [aberto]);
  return (
    <div className="fx-menu" ref={ref}>
      <button type="button" className="fx-menu-botao" data-ativo={!!valor} aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
        <Icone className="w-4 h-4" strokeWidth={1.8} />{rotulo}{valor && <b>{valor}</b>}<ChevronDown className="w-3.5 h-3.5" />
      </button>
      {aberto && <div className="fx-menu-caixa">{children(() => setAberto(false))}</div>}
    </div>
  );
}
