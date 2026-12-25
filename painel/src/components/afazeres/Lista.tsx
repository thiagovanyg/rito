// As linhas de "Prazos e tarefas": completas na tela Prazos, curtas na Home.
import type { ReactNode } from 'react';
import { detalheDe, etiquetaDe, type Afazer } from '../../lib/afazeres';
import { Avatar, dataBr, Pilula } from '../../ui/kit';
import { abrirProcesso, Acao, TIPOS } from './Comum';

export function ListaAfazeres({ itens, hoje, curta, concluindo, onCumprir, onAbrir, onReabrir, podeReabrir, extra }: {
  itens: Afazer[]; hoje: string; curta?: boolean; concluindo: Set<string>; onCumprir: (i: Afazer) => void; onAbrir: (i: Afazer) => void;
  onReabrir?: (i: Afazer) => void;
  podeReabrir?: (i: Afazer) => boolean;
  /** vai embaixo da linha (no calendário: adiar e histórico) */
  extra?: (i: Afazer) => ReactNode;
}) {
  return (
    <ul className="k-afazeres" data-curta={curta}>
      {!curta && (
        <li className="k-afazer k-afazer-cab" aria-hidden="true">
          <span>Situação</span><span>O que fazer</span><span>Tipo</span><span>Vence</span><span>Responsável</span><span />
        </li>
      )}
      {itens.map((i) => {
        const e = etiquetaDe(i, hoje);
        const tipo = TIPOS[i.tipo];
        return (
          <li key={i.chave} className="k-afazer" data-feito={i.feito || concluindo.has(i.chave)}>
            <span className="k-afazer-situacao"><Pilula prazo tom={e.tom} completo={e.completo}>{e.rotulo}</Pilula></span>
            <div className="k-afazer-oque">
              <button type="button" onClick={() => onAbrir(i)}><b>{i.titulo}</b></button>
              <small>
                {i.processo?.numero_cnj
                  ? <><button type="button" className="k-afazer-proc" title="Abrir o processo" onClick={() => abrirProcesso(i.processo!.id)}>{i.processo.numero_cnj}</button>{detalheDe(i).slice(i.processo.numero_cnj.length)}</>
                  : detalheDe(i)}
              </small>
            </div>
            {!curta && <span className="k-afazer-tipo"><tipo.icone className="w-4 h-4" strokeWidth={1.7} />{tipo.rotulo}</span>}
            {!curta && <span className="k-afazer-data">{i.data ? dataBr(i.data) : '—'}</span>}
            <span className="k-afazer-quem">
              {i.responsavel ? <><Avatar nome={i.responsavel.nome} tamanho={28} />{!curta && <span>{i.responsavel.nome}</span>}</> : !curta && <span className="k-suave">Sem responsável</span>}
            </span>
            <span className="k-afazer-acao"><Acao item={i} concluindo={concluindo.has(i.chave)} onCumprir={onCumprir} onAbrir={onAbrir} onReabrir={podeReabrir?.(i) ? onReabrir : undefined} /></span>
            {extra && <div className="k-afazer-extra">{extra(i)}</div>}
          </li>
        );
      })}
    </ul>
  );
}
