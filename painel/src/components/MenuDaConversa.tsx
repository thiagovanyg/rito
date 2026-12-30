// O menu "⋮" de cada conversa da lista (WhatsApp, etapa 6): fixar e excluir. No computador aparece ao passar o mouse ou
// chegar pelo teclado; no celular fica sempre à vista. A caixa é fixa na tela para a rolagem da lista não a cortar.
import { useEffect, useRef, useState } from 'react';
import { EllipsisVertical, Pin, PinOff, Trash2 } from 'lucide-react';

export function MenuDaConversa({ nome, fixada, podeExcluir, onFixar, onExcluir }: {
  nome: string; fixada: boolean; podeExcluir: boolean; onFixar: () => void; onExcluir: () => void;
}) {
  const [onde, setOnde] = useState<{ top: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const aberto = !!onde;

  function abrir() {
    const r = botao.current!.getBoundingClientRect();
    const altura = podeExcluir ? 100 : 56;
    setOnde({ top: r.bottom + 4 + altura > window.innerHeight ? r.top - 4 - altura : r.bottom + 4, right: window.innerWidth - r.right });
  }
  useEffect(() => {
    if (!aberto) return;
    caixa.current?.querySelector('button')?.focus({ preventScroll: true });
    const fechar = () => setOnde(null);
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) fechar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') { fechar(); botao.current?.focus(); } };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    window.addEventListener('resize', fechar);
    document.addEventListener('wheel', fechar, { passive: true });
    document.addEventListener('touchmove', fechar, { passive: true });
    return () => {
      document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', tecla); window.removeEventListener('resize', fechar);
      document.removeEventListener('wheel', fechar); document.removeEventListener('touchmove', fechar);
    };
  }, [aberto]);

  const item = 'flex w-full items-center gap-2 rounded-[var(--rito-canto)] px-3 min-h-10 text-left text-[14px] text-tinta hover:bg-recuo cursor-pointer';
  return (
    <>
      <button ref={botao} type="button" aria-haspopup="menu" aria-expanded={aberto} aria-label={`Ações da conversa com ${nome}`} title="Fixar ou excluir"
        onClick={() => (aberto ? setOnde(null) : abrir())}
        className={`mr-2 mt-3 flex h-10 w-10 md:h-8 md:w-8 shrink-0 items-center justify-center rounded-full text-apoio hover:text-tinta hover:bg-recuo-forte cursor-pointer focus-visible:opacity-100 ${aberto ? '' : 'md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'}`}>
        <EllipsisVertical className="w-4 h-4" aria-hidden />
      </button>
      {onde && (
        <div ref={caixa} role="menu" style={{ position: 'fixed', top: onde.top, right: onde.right }}
          className="z-50 w-44 rounded-[var(--rito-canto)] border border-linha bg-solido p-1.5 shadow-lg">
          <button type="button" role="menuitem" className={item} onClick={() => { setOnde(null); onFixar(); }}>
            {fixada ? <PinOff className="w-4 h-4" aria-hidden /> : <Pin className="w-4 h-4" aria-hidden />}{fixada ? 'Desafixar' : 'Fixar'}
          </button>
          {podeExcluir && (
            <button type="button" role="menuitem" className={item} onClick={() => { setOnde(null); onExcluir(); }}>
              <Trash2 className="w-4 h-4" aria-hidden />Excluir
            </button>
          )}
        </div>
      )}
    </>
  );
}
