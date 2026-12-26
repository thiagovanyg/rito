// A Agenda no mês inteiro: cada dia mostra os prazos fatais e os compromissos; tocar no dia abre embaixo tudo o que há nele.
import { Plus } from 'lucide-react';
import type { Compromisso } from '../../lib/api-agenda';
import { etiquetaDe } from '../../lib/afazeres';
import type { PrazosNaAgenda } from '../../lib/agenda-prazos';
import { diaLocal, gradeCalendarioMes, horaLocal } from '../../lib/format';
import { dataBr, Blocos } from '../../ui/kit';
import { abrirAfazer } from '../afazeres/Comum';
import { FichaPrazo } from './Prazos';

const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const POR_DIA = 4;

export function MesAgenda({ ano, mes, hoje, dia, compromissos, prazos, rotuloDe, selecionado, onDia, onAbrir, onNovo, carregando, falhou }: {
  ano: number; mes: number; hoje: string;
  /** o dia aberto embaixo da grade */
  dia: string;
  compromissos: Compromisso[]; prazos: (PrazosNaAgenda & { hoje: string }) | null;
  rotuloDe: (c: Compromisso) => string; selecionado: number | null;
  onDia: (iso: string) => void; onAbrir: (id: number) => void; onNovo: (iso: string) => void;
  /** sem resposta (ainda ou de vez): nada de "nada marcado" */
  carregando?: boolean; falhou?: boolean;
}) {
  const doDia = (iso: string) => ({
    prazos: prazos?.porDia.get(iso) || [],
    compromissos: compromissos.filter((c) => diaLocal(c.inicio) === iso).sort((a, b) => a.inicio.localeCompare(b.inicio)),
  });
  const aberto = doDia(dia);
  const hora = (c: Compromisso) => horaLocal(c.inicio);
  const encerrado = (c: Compromisso) => c.situacao === 'cancelado' || c.situacao === 'realizado';
  return (
    <div className="k-mes">
      <div className="k-cal-dias" data-visao="mes">
        {SEMANA.map((s) => <div key={s} className="k-cal-semana">{s}</div>)}
        {gradeCalendarioMes(ano, mes).map((c) => {
          const d = doDia(c.iso);
          const total = d.prazos.length + d.compromissos.length;
          const itens = [
            ...d.prazos.map((i) => {
              const e = etiquetaDe(i, prazos!.hoje);
              return <button key={i.chave} type="button" className="k-cal-item" data-cor={e.cor} data-feito={i.feito} title={`Prazo: ${i.titulo}. ${e.completo}`} onClick={() => abrirAfazer(i)}>{i.titulo}</button>;
            }),
            ...d.compromissos.map((x) => (
              <button key={x.id} type="button" className="k-cal-item" data-compromisso={x.tipo} data-feito={encerrado(x)} data-sel={selecionado === x.id}
                title={`${hora(x)} · ${rotuloDe(x)}${x.cliente_nome ? ` · ${x.cliente_nome}` : ''}`} onClick={() => { onDia(c.iso); onAbrir(x.id); }}>
                <span className="tabular-nums">{hora(x)}</span> {x.titulo || rotuloDe(x)}
              </button>
            )),
          ];
          return (
            <div key={c.iso} className="k-cal-dia" data-fora={!c.mesAtual} data-hoje={c.iso === hoje} data-escolhido={c.iso === dia}>
              <button type="button" className="k-cal-numero" aria-pressed={c.iso === dia} onClick={() => onDia(c.iso)}
                aria-label={`${dataBr(c.iso)}: ${total === 0 ? (carregando ? 'carregando' : falhou ? 'não consegui carregar' : 'nada marcado') : total === 1 ? '1 item' : `${total} itens`}`}>{c.dia}</button>
              {itens.slice(0, total > POR_DIA ? POR_DIA - 1 : POR_DIA)}
              {total > POR_DIA && <button type="button" className="k-cal-mais" onClick={() => onDia(c.iso)}>+{total - POR_DIA + 1} mais</button>}
            </div>
          );
        })}
      </div>

      <section className="k-mes-dia" aria-label={`O que há em ${dataBr(dia)}`}>
        <div className="k-mes-dia-cab">
          <h3>{dia === hoje ? `Hoje, ${dataBr(dia)}` : dataBr(dia)}</h3>
          <button type="button" className="k-botao" onClick={() => onNovo(dia)}><Plus className="w-4 h-4" />Novo compromisso neste dia</button>
        </div>
        {carregando ? <Blocos linhas={2} />
          : !falhou && !aberto.prazos.length && !aberto.compromissos.length && <p className="k-suave text-[14px]">Nada marcado neste dia.</p>}
        {aberto.prazos.map((i) => <FichaPrazo key={i.chave} item={i} hoje={prazos!.hoje} comData />)}
        {aberto.compromissos.map((x) => (
          <button key={x.id} type="button" className="k-agenda-item" data-sel={selecionado === x.id} onClick={() => onAbrir(x.id)}>
            <span className="k-mes-hora tabular-nums">{hora(x)}</span>
            <span className="k-linha-corpo"><b className={x.situacao === 'cancelado' ? 'line-through' : ''}>{rotuloDe(x)}{x.titulo ? ` · ${x.titulo}` : ''}</b><small>{x.cliente_nome || 'sem cliente'}</small></span>
          </button>
        ))}
      </section>
    </div>
  );
}
