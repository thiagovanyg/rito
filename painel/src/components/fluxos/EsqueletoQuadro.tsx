import { Botao, Osso, Topo } from '../../ui/kit';

/** o quadro antes de chegar: título, botões e colunas no lugar dos de verdade, em blocos cinza */
export function EsqueletoQuadro({ nome }: { nome?: string }) {
  return (
    <>
      {/* no celular, o lugar do botão "Trocar de quadro", que fica acima do título */}
      {!nome && <div className="fx-nav fx-trocar md:hidden! invisible" aria-hidden="true"><Botao disabled>Trocar de quadro</Botao></div>}
      <Topo titulo={nome ?? <Osso largura="12ch" />} />
      <span className="sr-only" role="status">Carregando…</span>
      <div className="fx-quadro-vindo" aria-hidden="true">
        <i /><i />
        <div>{[1, 2, 3, 4].map((n) => <div key={n}><i /><i /><i /></div>)}</div>
      </div>
    </>
  );
}
