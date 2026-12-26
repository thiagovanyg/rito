// O prazo aberto por cima da tela (?prazo=ID): o que é, até quando, de quem, e o que dá para fazer com ele.
import { useCallback, useEffect, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { ErroApi, prazosApi, type Prazo, type SessaoRito } from '../lib/api';
import { diffDiasIso } from '../lib/format';
import { semaforoPorDias } from '../lib/semaforo';
import { DoPrazo } from '../pages/Prazos';
import { AvisoErro, Botao, dataBr, FalhaAoCarregar, Modal, Pilula, Blocos } from '../ui/kit';

export function PrazoAberto({ id, sessao, onFechar, onMudou }: { id: number; sessao: SessaoRito; onFechar: () => void; onMudou: () => void }) {
  const [prazo, setPrazo] = useState<Prazo | null | undefined>(undefined); // undefined: carregando
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(async () => {
    try { setPrazo(await prazosApi.um(id)); setFalha(null); }
    // sem acesso, repetir não adianta: diz o motivo, sem "Tentar de novo"
    catch (e) { setFalha({ motivo: e instanceof ErroApi && e.status === 403 ? 'Seu acesso não inclui os prazos fatais. Fale com o responsável pelo escritório.' : null }); }
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);
  const mudou = async () => { await carregar(); onMudou(); };

  async function fazer(acao: 'cumprir' | 'reabrir') {
    setOcupado(true); setErro('');
    try { await prazosApi[acao](id); await mudou(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não consegui falar com o servidor. Nada mudou: tente de novo.'); }
    finally { setOcupado(false); }
  }

  const s = prazo ? semaforoPorDias(diffDiasIso(prazo.vencimento.slice(0, 10)), { cumprido: prazo.situacao === 'cumprido' }) : null;
  const perdido = prazo?.situacao === 'perdido';
  return (
    <Modal titulo={prazo ? prazo.descricao : 'Prazo'} sub="Prazo fatal" onFechar={onFechar}
      rodape={prazo && sessao.permissoes.advogado ? (prazo.situacao === 'aberto'
        ? <Botao escuro icone={Check} disabled={ocupado} onClick={() => void fazer('cumprir')}>Cumprir o prazo</Botao>
        : <Botao icone={RotateCcw} disabled={ocupado} onClick={() => void fazer('reabrir')}>Reabrir o prazo</Botao>) : undefined}>
      {falha ? <FalhaAoCarregar oQue="este prazo" motivo={falha.motivo} onTentar={() => void carregar()} />
        : prazo === undefined ? <Blocos tipo="texto" linhas={4} />
          : !prazo ? <p>Este prazo não existe mais, ou você não tem acesso a ele.</p>
            : (
              <div className="k-form">
                {erro && <AvisoErro texto={erro} />}
                <p className="k-proximo-quando">
                  <b>{dataBr(prazo.vencimento)}</b>
                  {s && <Pilula tom={perdido ? 'urgente' : s.tom} completo={perdido ? 'Prazo perdido' : s.completo}>{perdido ? 'Perdido' : s.rotulo}</Pilula>}
                </p>
                <dl className="k-dados">
                  <dt>Processo</dt>
                  <dd>{prazo.processo_id
                    ? <button type="button" className="k-link k-mono" onClick={() => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: prazo.processo_id }))}>{prazo.numero_cnj || 'Abrir o processo'}</button>
                    : 'Sem processo'}</dd>
                  <dt>Cliente</dt>
                  <dd>{prazo.cliente_id
                    ? <button type="button" className="k-link" onClick={() => window.dispatchEvent(new CustomEvent('rito:abrir-cliente', { detail: prazo.cliente_id }))}>{prazo.cliente_nome || 'Abrir o cliente'}</button>
                    : 'Sem cliente ligado ao prazo'}</dd>
                  <dt>Responsável</dt>
                  <dd>{prazo.responsavel_nome || 'Sem responsável'}</dd>
                </dl>
                {!perdido && <DoPrazo item={{ prazo_id: prazo.id, data: prazo.vencimento.slice(0, 10) }}
                  podeAdiar={sessao.permissoes.advogado && prazo.situacao === 'aberto'} aberto={false} onMudou={mudou} />}
              </div>
            )}
    </Modal>
  );
}
