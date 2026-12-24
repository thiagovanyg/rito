// Os prazos fatais dentro da Agenda (E14c, passo 6): não são compromissos, não têm hora e não se arrastam. Mesma lista, cores
// e etiquetas da tela Prazos; tocar abre o próprio prazo ou cartão.
import { etiquetaDe, type Afazer } from '../../lib/afazeres';
import type { PrazosNaAgenda } from '../../lib/agenda-prazos';
import { dataBr } from '../../ui/kit';
import { abrirAfazer } from '../afazeres/Comum';

/** `comData`: onde o dia não está escrito em volta (faixa do topo e lista) */
export function FichaPrazo({ item, hoje, comData }: { item: Afazer; hoje: string; comData?: boolean }) {
  const e = etiquetaDe(item, hoje);
  const de = item.processo?.numero_cnj || item.cliente?.nome || item.quadro;
  return (
    <button type="button" className="k-prazo" data-cor={e.cor} onClick={() => abrirAfazer(item)}
      title={`Prazo: ${item.titulo}. ${e.completo}${item.data ? ` (${dataBr(item.data)})` : ''}`}>
      <span className="k-prazo-quando">{e.rotulo}{comData && item.data ? ` · ${dataBr(item.data)}` : ''}</span>
      <b>{item.titulo}</b>
      {comData && de && <small>{de}</small>}
    </button>
  );
}

const GRUPOS = [
  ['atrasados', 'Atrasados'],
  ['urgentesFora', 'Vencem em até 3 dias'],
  ['definir', 'Definir prazo'],
] as const;

/** O que não pode depender da semana que está na tela. Vazio = não aparece (a falha e a espera são avisadas por quem usa). */
export function FaixaDePrazos({ prazos, hoje }: { prazos: PrazosNaAgenda; hoje: string }) {
  if (!GRUPOS.some(([g]) => prazos[g].length)) return null;
  return (
    <div className="k-prazos-faixa">
      {GRUPOS.map(([g, titulo]) => prazos[g].length > 0 && (
        <section key={g} aria-label={titulo}>
          <h3>{titulo} <span>({prazos[g].length})</span></h3>
          <div>{prazos[g].map((i) => <FichaPrazo key={i.chave} item={i} hoje={hoje} comData />)}</div>
        </section>
      ))}
    </div>
  );
}
