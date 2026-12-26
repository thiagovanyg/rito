// A despesa aberta: os dados, o comprovante, o reembolso e o que a pessoa pode fazer com ela.
import { useRef, useState } from 'react';
import { ErroApi, arquivosApi, type SessaoRito } from '../../lib/api';
import { despesasApi, type Despesa } from '../../lib/api-faturamento';
import { aReembolsar, podeNaDespesa } from '../../lib/despesas';
import { dataDoMomento } from '../../lib/format';
import { AvisoErro, Botao, dataBr, Modal, Pilula, reais } from '../../ui/kit';
import { confirmar } from '../../ui/perguntas';
import { enviarComprovante, FormDespesa, TIPOS_COMPROVANTE } from './FormDespesa';
import { situacaoRevisao } from './situacao';
import { Paperclip, Pencil, RotateCcw, Trash2, Undo2, Wallet } from 'lucide-react';

export function JanelaDespesa({ despesa, sessao, onFechar, onMudou, onExcluida }: {
  despesa: Despesa; sessao: SessaoRito; onFechar: () => void;
  /** recarrega a lista de trás, com a janela aberta */
  onMudou: () => void; onExcluida: () => void;
}) {
  const [d, setD] = useState(despesa);
  const [corrigindo, setCorrigindo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const pode = podeNaDespesa(sessao, d);
  const s = situacaoRevisao(d.situacao);

  async function fazer(acao: () => Promise<{ despesa: Despesa }>, msg: string) {
    setOcupado(true); setErro(null); setAviso(null);
    try { setD((await acao()).despesa); setAviso(msg); onMudou(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir. Confira a lista antes de tentar de novo.'); }
    finally { setOcupado(false); }
  }
  async function excluir() {
    if (!await confirmar({ titulo: 'Excluir esta despesa?', texto: `${d.descricao}${d.valor_centavos == null ? '' : `, ${reais(d.valor_centavos)}`}. Não dá para desfazer.${d.comprovante_id ? ' O comprovante continua nos Documentos do cliente.' : ''}`, botao: 'Excluir' })) return;
    setOcupado(true); setErro(null); setAviso(null);
    try { await despesasApi.excluir(d.id); onExcluida(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível excluir. Confira a lista antes de tentar de novo.'); setOcupado(false); }
  }
  async function reabrir() {
    if (!await confirmar({ titulo: 'Reabrir esta despesa?', texto: 'Ela volta a esperar aprovação e pode ser corrigida ou excluída.', botao: 'Reabrir' })) return;
    await fazer(() => despesasApi.reabrir(d.id), 'Despesa reaberta. Ela espera aprovação de novo.');
  }

  if (corrigindo) {
    return <FormDespesa sessao={sessao} despesa={d} onFechar={() => setCorrigindo(false)} onSalva={setD}
      onFeito={(msg) => { setCorrigindo(false); setErro(null); setAviso(msg); onMudou(); }} />;
  }
  return (
    <Modal titulo={d.descricao} sub={`${d.cliente_nome} · ${d.caso_titulo}`} onFechar={onFechar} largura={600} semAviso>
      <div className="space-y-4">
        {erro && <AvisoErro texto={erro} />}
        {aviso && <p className="k-aviso" data-tom="ok" role="status">{aviso}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b className="text-[20px] tabular-nums">{d.valor_centavos == null ? '—' : reais(d.valor_centavos)}</b>
          <Pilula tom={s.tom}>{s.rotulo}</Pilula>
        </div>
        {d.situacao === 'glosado' && <p className="k-aviso"><span><b>Motivo da glosa:</b> {d.revisao_motivo || 'não informado'}</span></p>}
        <dl className="k-dados">
          <dt>Data</dt><dd>{dataBr(d.data)}</dd>
          <dt>Tipo</dt><dd>{d.tipo_despesa_nome || 'Sem tipo'}</dd>
          <dt>Lançada por</dt><dd>{d.usuario_nome}</dd>
          {d.numero_cnj && <><dt>Processo</dt><dd className="tabular-nums">{d.numero_cnj}</dd></>}
          <dt>Na fatura</dt><dd>{d.reembolsavel ? 'Cobrar do cliente' : 'Não cobrar do cliente'}</dd>
          <dt>Quem pagou</dt><dd>{d.pago_por === 'profissional' ? `${d.usuario_nome}, do próprio bolso` : 'O escritório'}</dd>
          {d.pago_por === 'profissional' && d.situacao !== 'glosado' && (
            <><dt>Reembolso</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {d.reembolso_situacao === 'pago' ? <Pilula tom="ok">Pago{d.reembolsado_em ? ` em ${dataDoMomento(d.reembolsado_em)}` : ''}</Pilula>
                  : aReembolsar(d) ? <Pilula tom="alerta">A reembolsar</Pilula> : <span>Depois de aprovada</span>}
                {pode.reembolsar && (d.reembolso_situacao === 'pago'
                  ? <Botao className="k-botao-mini" icone={Undo2} disabled={ocupado} onClick={() => void fazer(() => despesasApi.reembolso(d.id, false), 'Reembolso desfeito.')}>Desfazer</Botao>
                  : <Botao className="k-botao-mini" icone={Wallet} disabled={ocupado} onClick={() => void fazer(() => despesasApi.reembolso(d.id, true), 'Reembolso marcado como pago.')}>Marcar como pago</Botao>)}
              </dd></>
          )}
          <dt>Comprovante</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {!d.comprovante_id ? <span className="k-suave">Nenhum</span>
              : pode.abrirComprovante ? <a className="k-botao k-botao-mini max-w-full" href={arquivosApi.urlDownload(d.comprovante_id)} target="_blank" rel="noreferrer"><Paperclip className="w-3.5 h-3.5 shrink-0" /><span className="truncate">{d.comprovante_nome || 'Abrir'}</span></a>
                : <span>{d.comprovante_nome || 'Anexado'}</span>}
            {pode.anexar && <>
              <Botao className="k-botao-mini" icone={d.comprovante_id ? undefined : Paperclip} disabled={ocupado} onClick={() => arquivo.current?.click()}>{d.comprovante_id ? 'Trocar' : 'Anexar'}</Botao>
              <input ref={arquivo} type="file" className="hidden" accept={TIPOS_COMPROVANTE} aria-label="Arquivo do comprovante" onChange={(e) => {
                const a = e.target.files?.[0]; e.target.value = '';
                if (a) void fazer(async () => despesasApi.editar(d.id, { comprovante_id: await enviarComprovante(a, d.cliente_id) }),
                  d.comprovante_id ? 'Comprovante trocado. O anterior continua nos Documentos do cliente.' : 'Comprovante anexado.');
              }} />
              <small className="k-suave text-[13px]">PDF ou imagem, até 5 MB</small>
            </>}
          </dd>
        </dl>
        {(pode.corrigir || pode.excluir || pode.reabrir) && (
          <div className="k-modal-rodape">
            {pode.excluir && <Botao icone={Trash2} disabled={ocupado} onClick={() => void excluir()}>Excluir</Botao>}
            {pode.reabrir && <Botao icone={RotateCcw} disabled={ocupado} onClick={() => void reabrir()}>Reabrir</Botao>}
            {pode.corrigir && <Botao escuro icone={Pencil} disabled={ocupado} onClick={() => { setAviso(null); setErro(null); setCorrigindo(true); }}>Corrigir</Botao>}
          </div>
        )}
      </div>
    </Modal>
  );
}
