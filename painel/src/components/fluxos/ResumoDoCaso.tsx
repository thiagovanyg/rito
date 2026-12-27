// Faixa de leitura no alto do cartão, com o que já foi respondido em outras fases, e os botões do cartão.
import type { ReactNode } from 'react';
import { FolderOpen, Pencil, User } from 'lucide-react';
import type { ResumoCaso } from '../../lib/resumo-caso';
import { Botao } from '../../ui/kit';

export function ResumoDoCaso({ resumo, onEditar, onCliente, children }: { resumo: ResumoCaso; onEditar?: () => void; onCliente?: () => void; children?: ReactNode }) {
  return (
    <section className="fx-resumo" aria-label="Resumo do caso">
      {resumo.linhas.length > 0 && <dl>
        {resumo.linhas.map((l) => (
          <div key={l.rotulo} data-largo={l.largo}><dt>{l.rotulo}</dt><dd title={l.largo ? l.texto : undefined}>{l.texto}</dd></div>
        ))}
      </dl>}
      <div className="fx-linha">
        {onEditar && resumo.linhas.length > 0 && <Botao icone={Pencil} onClick={onEditar}>Editar</Botao>}
        {resumo.pasta && <a className="k-botao" href={resumo.pasta} target="_blank" rel="noopener noreferrer"><FolderOpen className="w-4 h-4" />Pasta no Drive</a>}
        {onCliente && <Botao icone={User} onClick={onCliente}>Ficha do cliente</Botao>}
        <span className="fx-fim" />
        {children}
      </div>
    </section>
  );
}
