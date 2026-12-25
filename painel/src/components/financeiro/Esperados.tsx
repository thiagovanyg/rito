// Honorários esperados e valor das causas (E14c, passo 6). O que está combinado e o que só vem se ganhar ficam lado a lado e
// NUNCA somados. O que não tem base para estimar é contado e dito, nunca vira R$ 0,00.
import { TrendingUp } from 'lucide-react';
import type { ResumoFinanceiro } from '../../lib/api-relatorios';
import { Grupo, reais } from '../../ui/kit';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const quantia = (v: number | null | undefined) => (v === null || v === undefined ? '—' : reais(v));

export function Esperados({ aReceber, esperados }: { aReceber: number | null | undefined; esperados: ResumoFinanceiro['esperados'] }) {
  if (!esperados) return null;
  const { exito, estimado, causas } = esperados;
  const fora = [
    exito.sem_percentual && `${plural(exito.sem_percentual, 'contrato', 'contratos')} sem o percentual`,
    exito.sem_processo && `${plural(exito.sem_processo, 'contrato', 'contratos')} sem processo ligado`,
    exito.sem_valor_causa && `${plural(exito.sem_valor_causa, 'contrato', 'contratos')} em processo sem valor da causa`,
    exito.processo_arquivado && `${plural(exito.processo_arquivado, 'contrato', 'contratos')} em processo arquivado`,
  ].filter(Boolean) as string[];
  return (
    <Grupo cartao icone={TrendingUp} titulo="Honorários esperados e valor das causas">
      <div className="k-grade k-g4">
        <div className="k-esperado">
          <span>A receber (combinado)</span>
          <b>{quantia(aReceber)}</b>
          <small>O que falta dos contratos em aberto, faturas incluídas.</small>
        </div>
        <div className="k-esperado">
          <span>Êxito possível, só se ganhar</span>
          <b>{quantia(exito.valor_centavos)}</b>
          {exito.contratos === 0 ? <small>Nenhum contrato de êxito em aberto.</small> : (
            <small>Estimativa de {exito.estimados} de {plural(exito.contratos, 'contrato', 'contratos')} de êxito: percentual sobre o valor da causa. Não entra no “a receber”.</small>
          )}
          {fora.length > 0 && <small className="k-texto-alerta">Fora da estimativa: {fora.join(' · ')}.</small>}
        </div>
        {/* servidor ainda na versão anterior: sem este quadro, em vez de derrubar a tela */}
        {estimado && <div className="k-esperado">
          <span>Êxito estimado</span>
          <b>{quantia(estimado.valor_centavos)}</b>
          <small>{estimado.processos === 0 ? 'Preencha “Honorários estimados” na tela do processo.' : `O que se espera na prática, em ${plural(estimado.processos, 'processo', 'processos')}. Não entra no “a receber”.`}</small>
          {estimado.sem_estimativa > 0 && <small className="k-texto-alerta">{plural(estimado.sem_estimativa, 'processo', 'processos')} com êxito sem estimativa.</small>}
        </div>}
        <div className="k-esperado">
          <span>Valor das causas</span>
          <b>{quantia(causas.valor_causa_centavos)}</b>
          <small>{causas.processos === 0 ? 'Nenhum processo ativo.' : `Soma de ${causas.com_valor} de ${plural(causas.processos, 'processo', 'processos')} (arquivados ficam fora). Não é honorário.`}</small>
          {causas.sem_valor > 0 && <small className="k-texto-alerta">{plural(causas.sem_valor, 'processo sem valor', 'processos sem valor')} da causa. Dá para preencher na tela do processo, em “Editar”.</small>}
        </div>
      </div>
    </Grupo>
  );
}
