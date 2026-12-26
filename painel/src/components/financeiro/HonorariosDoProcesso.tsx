// Honorários na tela do processo: os contratos (os mesmos do Financeiro) e o estimado. Só aparece para quem vê o Financeiro.
import { useCallback, useEffect, useState } from 'react';
import { honorariosApi, type Honorario, type ProcessoResumo, type SessaoRito } from '../../lib/api';
import { processosExtraApi } from '../../lib/api-processos-extra';
import { lerReais, reaisParaCampo } from '../../lib/api-faturamento';
import { comoCobra } from '../../lib/parcelas';
import { cargoPode } from '../../lib/permissoes';
import { Botao, Campo, FalhaAoCarregar, Modal, reais, Blocos } from '../../ui/kit';
import { VerContrato } from '../VerContrato';
import { SituacaoContrato } from './Contratos';
import { ErroForm, exigir, Rodape, useForm, type Feito } from './form';
import { FormContrato } from './FormContrato';

export function HonorariosDoProcesso({ processo, sessao, podeEditar, onAlterado }: {
  processo: ProcessoResumo; sessao: SessaoRito; podeEditar: boolean; onAlterado: () => Promise<void> | void;
}) {
  const [contratos, setContratos] = useState<Honorario[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [janela, setJanela] = useState<'novo' | 'estimado' | null>(null);
  const [aberto, setAberto] = useState<Honorario | null>(null);
  const carregar = useCallback(async () => {
    try { setContratos((await honorariosApi.doProcesso(processo.id)).honorarios); setFalhou(false); } catch { setFalhou(true); }
  }, [processo.id]);
  useEffect(() => { void carregar(); }, [carregar]);
  const feito: Feito = async () => { setJanela(null); await Promise.all([carregar(), onAlterado()]); };
  const valem = (contratos || []).filter((h) => h.situacao !== 'cancelado');
  const estimado = processo.honorarios_estimados_centavos ?? null;
  const cria = cargoPode(sessao, 'financeiro', 'criar');
  return (
    <>
      {falhou ? <FalhaAoCarregar oQue="os honorários deste processo" onTentar={() => void carregar()} /> : (<>
        {valem.map((h) => (
          <div key={h.id} className="k-linha">
            <span className="k-linha-corpo">
              <small>Honorários contratuais{h.cliente_nome ? ` · ${h.cliente_nome}` : ''}</small>
              <b className="tabular-nums">{comoCobra(h)}{h.valor_total_centavos ? ` · ${reais(h.valor_total_centavos)}` : ''}</b>
            </span>
            <SituacaoContrato h={h} />
            <Botao onClick={() => setAberto(h)}>Ver ou alterar</Botao>
          </div>
        ))}
        {!contratos && <Blocos tipo="texto" linhas={2} />}
        {contratos && !valem.length ? (
          <div className="k-linha">
            <span className="k-linha-corpo"><small>Honorários contratuais</small><b>Não preenchidos</b></span>
            {cria && <Botao onClick={() => setJanela('novo')}>Preencher</Botao>}
          </div>
        ) : contratos && cria && <div><Botao onClick={() => setJanela('novo')}>Acrescentar outro contrato</Botao></div>}
      </>)}
      <div className="k-linha">
        <span className="k-linha-corpo">
          <small>Honorários estimados</small>
          <b className="tabular-nums">{estimado === null ? 'Não preenchidos' : reais(estimado)}</b>
        </span>
        {podeEditar && cargoPode(sessao, 'financeiro', 'editar') && <Botao onClick={() => setJanela('estimado')}>{estimado === null ? 'Preencher' : 'Alterar'}</Botao>}
      </div>
      {janela === 'novo' && (
        <FormContrato processo={{ id: processo.id, numero: processo.numero_cnj, clientes: processo.clientes }} onFechar={() => setJanela(null)} onFeito={feito} />
      )}
      {janela === 'estimado' && <FormEstimado id={processo.id} atual={estimado} onFechar={() => setJanela(null)} onFeito={feito} />}
      {aberto && <VerContrato contrato={aberto} sessao={sessao} onFechar={() => setAberto(null)} onMudou={feito} />}
    </>
  );
}

function FormEstimado({ id, atual, onFechar, onFeito }: { id: number; atual: number | null; onFechar: () => void; onFeito: Feito }) {
  const [valor, setValor] = useState(reaisParaCampo(atual));
  const f = useForm(onFeito);
  return (
    <Modal titulo="Honorários estimados" sub="Quanto o escritório espera receber neste processo, na prática." onFechar={onFechar} largura={460}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        const v = valor.trim() ? lerReais(valor) : null;
        exigir(!valor.trim() || (v !== null && v > 0), 'Informe um valor, ou deixe vazio para apagar.');
        await processosExtraApi.editar(id, { honorarios_estimados_centavos: v });
        return 'Estimativa salva.';
      })}>
        <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Ex.: 3.000,00" /></Campo>
        <p className="k-suave text-[13px]">Aparece no Financeiro como “Êxito estimado”. Não entra no “a receber”.</p>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Salvar" onFechar={onFechar} />
      </form>
    </Modal>
  );
}
