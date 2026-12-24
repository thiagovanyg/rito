// Carregando: blocos cinza, que só aparecem depois de 0,2 s (resposta rápida não pisca). Nunca "0" nem "vazio".
export function Blocos({ linhas = 3 }: { linhas?: number }) {
  return (
    <div className="k-blocos" role="status">
      <span className="sr-only">Carregando…</span>
      {Array.from({ length: linhas }, (_, i) => <i key={i} />)}
    </div>
  );
}
