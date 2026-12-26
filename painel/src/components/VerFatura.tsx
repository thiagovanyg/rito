// A fatura aberta: o que foi cobrado e o cancelamento com motivo (a API recusa se já houver pagamento).
import { useEffect, useState, type FormEvent } from 'react';
import { ErroApi } from '../lib/api';
import { faturasApi, formatarDuracao, type Fatura } from '../lib/api-faturamento';
import { AvisoErro, dataBr, Modal, Pilula, reais, Blocos } from '../ui/kit';
import { dataDoMomento } from '../lib/format';

const REGIME: Record<string, string> = { por_hora: 'Por hora', fixo: 'Fixo', por_processo: 'Por processo' };
/** null = o cargo não vê valores: nunca "R$ 0,00" */
const quantia = (v: number | string | null | undefined) => (v === null || v === undefined ? '—' : reais(Number(v)));

export function FaturaAberta({ id, onFechar, onCancelada }: { id: number; onFechar: () => void; onCancelada: (f: Fatura) => void }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof faturasApi.ver>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [enviando, setEnviando] = useState(false);
  const mensagem = (e: unknown, p: string) => (e instanceof ErroApi ? e.message : p);

  const carregar = () => {
    setErro(null);
    faturasApi.ver(id).then(setDados).catch((e) => setErro(mensagem(e, 'Não consegui carregar a fatura. Feche e abra de novo.')));
  };
  useEffect(carregar, [id]);

  async function cancelar(e: FormEvent) {
    e.preventDefault();
    if (!motivo.trim()) return;
    setEnviando(true);
    setErro(null);
    try {
      onCancelada((await faturasApi.cancelar(id, motivo.trim())).fatura);
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível cancelar. Nada mudou.'));
      setEnviando(false);
    }
  }

  const f = dados?.fatura;
  const numero = (v: number | string | null | undefined) => (v === null || v === undefined ? null : Number(v));
  const parcelas = f ? ([
    ['Horas', numero(f.valor_horas_centavos) === null ? null : Number(f.valor_horas_centavos) + Number(f.desconto_teto_centavos)],
    ['Corte pelo teto', numero(f.desconto_teto_centavos) === null ? null : -Number(f.desconto_teto_centavos)],
    ['Valor fixo', numero(f.valor_fixo_centavos)],
    ['Excedente da franquia', numero(f.valor_excedente_centavos)],
    ['Por processo', numero(f.valor_processos_centavos)],
    ['Despesas reembolsáveis', numero(f.valor_despesas_centavos)],
  ] as Array<[string, number | null]>).filter(([, v]) => !!v) : [];

  return (
    <Modal titulo={f ? `Fatura nº ${f.numero}` : 'Fatura'} sub={f ? `${f.cliente_nome} · ${f.caso_titulo}` : undefined} onFechar={onFechar} largura={620} semAviso={!motivo.trim()}>
      <div className="space-y-4">
        {erro && <AvisoErro texto={erro} />}
        {!f && !erro && <Blocos tipo="texto" linhas={4} />}
        {f && dados && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span className="k-suave">{REGIME[f.regime] || f.regime} · período {dataBr(f.periodo_de)} a {dataBr(f.periodo_ate)} · vencimento {dataBr(f.vencimento)}</span>
              {f.situacao === 'cancelada' ? <Pilula tom="suave">Cancelada</Pilula> : <Pilula tom="azul">Emitida</Pilula>}
            </div>
            {f.situacao === 'cancelada' && <p className="text-[13px]">Cancelada em {dataDoMomento(f.cancelada_em)}: {f.motivo_cancelamento}</p>}
            <dl className="k-dados" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
              {parcelas.map(([r, v]) => [<dt key={`${r}-r`}>{r}</dt>, <dd key={`${r}-v`} className="tabular-nums text-right">{quantia(v)}</dd>])}
              <dt><b>Total</b></dt><dd className="tabular-nums text-right"><b>{quantia(f.valor_total_centavos)}</b></dd>
            </dl>
            {f.observacoes && <p className="text-[14px]">{f.observacoes}</p>}
            {dados.apontamentos.length > 0 && (
              <Itens titulo={`Horas (${dados.apontamentos.length})`} itens={dados.apontamentos.map((a) => ({
                chave: a.id, topo: `${dataBr(a.data)} · ${a.usuario_nome}`, lado: a.situacao === 'glosado' ? 'glosado' : formatarDuracao(a.minutos_faturados ?? a.minutos), texto: a.descricao,
              }))} />
            )}
            {dados.processos.length > 0 && (
              <Itens titulo={`Processos cobrados (${dados.processos.length})`} itens={dados.processos.map((p) => ({
                chave: `${p.processo_id}-${p.competencia}`, topo: `${p.numero_cnj}${p.competencia ? ` · ${p.competencia.slice(5, 7)}/${p.competencia.slice(0, 4)}` : ''}`, lado: quantia(p.valor_centavos),
              }))} />
            )}
            {dados.despesas.length > 0 && (
              <Itens titulo={`Despesas (${dados.despesas.length})`} itens={dados.despesas.map((d) => ({
                chave: d.id, topo: `${dataBr(d.data)} · ${d.usuario_nome}${d.tipo_despesa_nome ? ` · ${d.tipo_despesa_nome}` : ''}`, lado: quantia(d.valor_centavos), texto: d.descricao,
              }))} />
            )}
            {f.situacao === 'emitida' && (cancelando ? (
              <form onSubmit={cancelar} className="k-form">
                <p className="k-aviso" data-tom="alerta">Cancelar a fatura cancela também a conta a receber dela; as despesas voltam para “aprovada”. Com pagamento já registrado, o Rito não deixa cancelar.</p>
                <label className="k-campo"><span>Motivo do cancelamento</span>
                  <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} className="k-input" autoFocus />
                </label>
                <div className="flex justify-end gap-2">
                  <button type="button" className="k-botao" onClick={() => { setCancelando(false); setMotivo(''); }}>Voltar</button>
                  <button type="submit" className="k-botao k-botao-escuro" disabled={!motivo.trim() || enviando}>Cancelar fatura</button>
                </div>
              </form>
            ) : (
              <button type="button" className="k-botao" onClick={() => setCancelando(true)}>Cancelar fatura…</button>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
}

function Itens({ titulo, itens }: { titulo: string; itens: Array<{ chave: string | number; topo: string; lado: string; texto?: string }> }) {
  return (
    <div>
      <h4 className="text-[14px] font-semibold mb-1">{titulo}</h4>
      {itens.map((i) => (
        <div key={i.chave} className="k-linha">
          <span className="k-linha-corpo"><b>{i.topo}</b>{i.texto && <small>{i.texto}</small>}</span>
          <span className="tabular-nums text-[14px]">{i.lado}</span>
        </div>
      ))}
    </div>
  );
}
