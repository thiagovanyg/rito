// O próximo prazo fatal de um processo ou de um cliente, em destaque, com a cor da régua. Sem resposta do servidor,
// diz que não carregou: nunca "nenhum prazo".
import { CalendarClock } from 'lucide-react';
import { etiquetaDe, proximoFatal, type Afazer, type Afazeres } from '../../lib/afazeres';
import { dataBr, FalhaAoCarregar, Grupo, Pilula, Blocos } from '../../ui/kit';
import { Acao } from './Comum';

export function ProximoPrazo({ dados, falha, onTentar, concluindo, onCumprir, onAbrir }: {
  dados: Afazeres | null; falha: { motivo: string | null } | null; onTentar: () => void;
  concluindo: Set<string>; onCumprir: (i: Afazer) => void; onAbrir: (i: Afazer) => void;
}) {
  const { item, outros, semData } = proximoFatal(dados?.itens ?? []);
  const e = item && dados ? etiquetaDe(item, dados.hoje) : null;
  const notas = [
    semData > 0 && item?.data ? `${semData} sem data definida` : null,
    outros > 0 ? `mais ${outros} ${outros === 1 ? 'prazo fatal' : 'prazos fatais'} em aberto` : null,
  ].filter(Boolean).join(' · ');
  return (
    <Grupo cartao icone={CalendarClock} titulo="Próximo prazo fatal" className="k-proximo">
      {falha ? <FalhaAoCarregar oQue="o prazo fatal" motivo={falha.motivo} onTentar={onTentar} />
        : !dados ? <Blocos tipo="texto" linhas={2} />
          : !item || !e ? <p className="k-proximo-nada">Nenhum prazo fatal em aberto.</p>
            : (
              <div className="k-proximo-corpo" data-cor={e.cor}>
                <p className="k-proximo-quando">
                  <b>{item.data ? dataBr(item.data) : 'Sem data'}</b>
                  <Pilula tom={e.tom} completo={e.completo}>{e.rotulo}</Pilula>
                </p>
                <button type="button" className="k-proximo-titulo" onClick={() => onAbrir(item)}>{item.titulo}</button>
                <div className="k-proximo-pe">
                  <span className="k-suave">{[item.responsavel?.nome ?? 'Sem responsável', notas].filter(Boolean).join(' · ')}</span>
                  <Acao item={item} concluindo={concluindo.has(item.chave)} onCumprir={onCumprir} onAbrir={onAbrir} />
                </div>
              </div>
            )}
    </Grupo>
  );
}
