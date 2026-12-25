import { useEffect, useState } from 'react';
import { Ban, Eye, FileText, Pencil, Plus } from 'lucide-react';
import { arquivosApi, honorariosApi, type DocumentoArquivo, type Honorario, type SessaoRito } from '../lib/api';
import { lerReais, reaisParaCampo } from '../lib/api-faturamento';
import { comoCobra } from '../lib/parcelas';
import { cargoPode, podeFaturar } from '../lib/permissoes';
import { Botao, Campo, dataBr, Modal, reais } from '../ui/kit';
import { SituacaoContrato } from './financeiro/Contratos';
import { ErroForm, exigir, Rodape, useForm, type Feito } from './financeiro/form';
import { lerPercentual } from './financeiro/FormContrato';
import { FormRecebimento } from './financeiro/FormRecebimento';
import { Parcelas } from './financeiro/Parcelas';
import { podeVer, VerDocumento } from './VerDocumento';
import { dataDoMomento } from '../lib/format';

/** null = o cargo não vê valores: nunca "R$ 0,00" */
const quantia = (v: number | null) => (v === null || v === undefined ? '—' : reais(v));

// Ficha do contrato de honorários + o arquivo assinado (quando está no cofre do cliente).
export function VerContrato({ contrato, sessao, onFechar, onMudou }: {
  contrato: Honorario; sessao: SessaoRito; onFechar: () => void;
  /** algo mudou no contrato: a tela de trás se atualiza */
  onMudou: (msg: string) => Promise<void> | void;
}) {
  const [h, setH] = useState(contrato);
  const [janela, setJanela] = useState<{ tipo: 'receber'; parcela?: number } | { tipo: 'alterar' | 'cancelar' } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const fatura = podeFaturar(sessao);
  const recebe = fatura && cargoPode(sessao, 'financeiro', 'criar') && h.situacao === 'aberto';
  const edita = fatura && cargoPode(sessao, 'financeiro', 'editar') && h.modalidade !== 'fatura' && h.situacao !== 'cancelado';
  const feito: Feito = async (msg) => {
    setJanela(null); setAviso(msg);
    // a mudança já foi gravada: se a releitura falhar, fecha em vez de mostrar o contrato antigo
    try { setH((await honorariosApi.obter(h.id)).honorario); } catch { onFechar(); }
    await onMudou(msg);
  };

  const [arquivos, setArquivos] = useState<DocumentoArquivo[] | null>(null);
  const [vendo, setVendo] = useState<DocumentoArquivo | null>(null);

  useEffect(() => {
    arquivosApi.listar(h.cliente_id)
      .then((r) => {
        const todos = r.documentos.filter((d) => !d.documento_pai_id);
        const doContrato = todos.filter((d) => /contrato|honor/i.test(d.titulo + ' ' + d.nome_arquivo));
        setArquivos(doContrato.length ? doContrato : todos.filter((d) => h.processo_id && d.processo_id === h.processo_id));
      })
      .catch(() => setArquivos([]));
  }, [h.cliente_id, h.processo_id]);

  // êxito puro: não há valor combinado em dinheiro, há o percentual
  const soExito = h.modalidade === 'exito' && h.valor_total_centavos === 0;
  const pct = h.valor_total_centavos ? Math.min(100, Math.round((h.recebido_centavos / h.valor_total_centavos) * 100)) : 0;
  const linhas: Array<[string, string]> = [
    ['Cliente', h.cliente_nome || '—'],
    ['Processo', h.numero_cnj || 'sem processo'],
    ['Modalidade', comoCobra(h)],
    [h.cobrancas ? 'Próximo vencimento' : 'Vencimento', dataBr(h.cobrancas ? h.proximo_vencimento : h.vencimento)],
    ['Pagamentos', String(h.pagamentos_qtd)],
    ['Criado em', dataDoMomento(h.criado_em)],
  ];

  return (
    <>
      <Modal titulo={h.descricao} sub="Contrato de honorários" onFechar={onFechar} largura={620}>
        <div className="space-y-4">
          {aviso && <div className="k-aviso" data-tom="ok">{aviso}</div>}
          <div className="k-contrato-topo">
            <div>
              <span className="k-suave text-[13px]">Combinado</span>
              <div className="text-[28px] tracking-[-0.03em] tabular-nums">{soExito ? `Só no êxito${h.percentual_exito ? ` · ${h.percentual_exito}%` : ''}` : quantia(h.valor_total_centavos)}</div>
            </div>
            <SituacaoContrato h={h} />
          </div>
          <div>
            <div className="flex justify-between text-[13px] mb-1.5"><span>Recebido {quantia(h.recebido_centavos)}</span>{!soExito && <span className="k-suave">falta {quantia(h.em_aberto_centavos)}</span>}</div>
            {!soExito && h.valor_total_centavos !== null && <div className="k-rank-trilho"><i style={{ width: `${pct}%` }} data-tom={h.atrasado ? 'urgente' : undefined} /></div>}
          </div>
          <dl className="k-ficha">
            {linhas.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {h.cobrancas && <Parcelas contrato={h} recebe={recebe} edita={edita} onReceber={(parcela) => setJanela({ tipo: 'receber', parcela })} onFeito={feito} />}
          {(edita || (recebe && !h.cobrancas)) && (
            <div className="flex flex-wrap gap-2">
              {recebe && !h.cobrancas && <Botao escuro icone={Plus} onClick={() => setJanela({ tipo: 'receber' })}>Receber</Botao>}
              {edita && <Botao icone={Pencil} onClick={() => setJanela({ tipo: 'alterar' })}>Alterar</Botao>}
              {edita && h.situacao === 'aberto' && <Botao icone={Ban} onClick={() => setJanela({ tipo: 'cancelar' })}>Cancelar contrato</Botao>}
            </div>
          )}
          {h.observacoes && <p className="text-[13.5px] rounded-2xl bg-[var(--k-campo)] p-3.5">{h.observacoes}</p>}
          <div>
            <div className="text-[13px] k-suave mb-2">Arquivo do contrato</div>
            {arquivos === null ? <div className="k-suave text-[13px]">Procurando…</div>
              : !arquivos.length ? <div className="k-suave text-[13px]">Nenhum arquivo no cofre do cliente. Suba em Clientes → Documentos.</div>
              : (
                <div className="space-y-2">
                  {arquivos.map((d) => (
                    <div key={d.id} className="k-contrato-arq">
                      <FileText className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                      <span className="flex-1 min-w-0 truncate">{d.titulo}</span>
                      {podeVer(d.mime)
                        ? <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setVendo(d)}><Eye className="w-3.5 h-3.5" /> Ver</button>
                        : <a className="sl-btn-escuro sl-btn-mini" href={arquivosApi.urlDownload(d.id)}>Baixar</a>}
                    </div>
                  ))}
                </div>
              )}
          </div>
        </div>
      </Modal>
      {janela?.tipo === 'receber' && <FormRecebimento contratos={[h]} contratoId={h.id} parcelaId={janela.parcela} onFechar={() => setJanela(null)} onFeito={feito} />}
      {janela?.tipo === 'alterar' && <FormAlterar h={h} onFechar={() => setJanela(null)} onFeito={feito} />}
      {janela?.tipo === 'cancelar' && <FormCancelar h={h} onFechar={() => setJanela(null)} onFeito={feito} />}
      {vendo && <VerDocumento doc={vendo} onFechar={() => setVendo(null)} />}
    </>
  );
}

function FormAlterar({ h, onFechar, onFeito }: { h: Honorario; onFechar: () => void; onFeito: Feito }) {
  const exito = h.modalidade === 'exito';
  const [descricao, setDescricao] = useState(h.descricao);
  const [percentual, setPercentual] = useState(h.percentual_exito ? String(h.percentual_exito).replace('.', ',') : '');
  const [valor, setValor] = useState(h.valor_total_centavos ? reaisParaCampo(h.valor_total_centavos) : '');
  const [vencimento, setVencimento] = useState(h.vencimento || '');
  const f = useForm(onFeito);
  return (
    <Modal titulo="Alterar contrato" sub={h.cliente_nome || undefined} onFechar={onFechar} largura={520}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(descricao.trim(), 'Descreva o contrato.');
        const dados: Parameters<typeof honorariosApi.editar>[1] = {};
        if (descricao.trim() !== h.descricao) dados.descricao = descricao.trim();
        if (exito) {
          const pct = percentual.trim() ? lerPercentual(percentual) : null;
          exigir(pct === null || (pct > 0 && pct <= 100), 'O percentual de êxito vai de 0 a 100.');
          if (pct !== h.percentual_exito) dados.percentual_exito = pct;
        }
        if (!h.cobrancas) {
          const v = exito && !valor.trim() ? 0 : lerReais(valor);
          exigir(v !== null && (exito || v > 0), 'Informe o valor combinado.');
          if (v !== h.valor_total_centavos) dados.valor_total_centavos = v!;
          if ((vencimento || null) !== h.vencimento) dados.vencimento = vencimento || null;
        }
        exigir(Object.keys(dados).length, 'Nada foi mudado.');
        await honorariosApi.editar(h.id, dados);
        return 'Contrato alterado.';
      })}>
        <Campo rotulo="Descrição"><input className="k-input" value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
        {h.cobrancas ? <p className="k-suave text-[13px]">Valor e data se mudam em cada parcela, pelo lápis.</p> : (
          <div className="k-form k-form-2">
            {exito && <Campo rotulo="Percentual de êxito (%)"><input className="k-input" inputMode="decimal" value={percentual} onChange={(e) => setPercentual(e.target.value)} /></Campo>}
            <Campo rotulo={exito ? 'Valor fixo, ganhando ou não' : 'Valor combinado (R$)'}><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Campo>
            <Campo rotulo="Vencimento"><input className="k-input" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
          </div>
        )}
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Salvar" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormCancelar({ h, onFechar, onFeito }: { h: Honorario; onFechar: () => void; onFeito: Feito }) {
  const f = useForm(onFeito);
  return (
    <Modal titulo="Cancelar este contrato?" sub={h.descricao} onFechar={onFechar} largura={460}>
      <form className="k-form" onSubmit={f.enviar(async () => { await honorariosApi.editar(h.id, { situacao: 'cancelado' }); return 'Contrato cancelado.'; })}>
        <p className="text-[13.5px]">{h.modalidade === 'exito' && !h.valor_total_centavos ? 'Ele deixa de contar no êxito possível.' : `Deixa de contar o que falta receber${h.em_aberto_centavos ? ` (${reais(h.em_aberto_centavos)})` : ''}.`} O contrato fica guardado em “Cancelados”.</p>
        {h.cobrancas && h.recebido_centavos > 0 && <p className="text-[13.5px]">Para tirar só os próximos meses e manter o resto, use “Encerrar”.</p>}
        <ErroForm erro={f.erro} />
        <div className="k-modal-rodape">
          <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={onFechar}>Voltar</button>
          <button type="submit" className="sl-btn-escuro" disabled={f.salvando}>{f.salvando ? 'Cancelando…' : 'Cancelar contrato'}</button>
        </div>
      </form>
    </Modal>
  );
}
