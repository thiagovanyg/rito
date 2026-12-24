// Dentro do processo: as peças e as intimações dele (antes ficavam em telas separadas).
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FileSignature, Gavel, Plus } from 'lucide-react';
import { ErroApi, pecasApi, type PecaResumo } from '../lib/api';
import { intimacoesApi, type IntimacaoResumo } from '../lib/api-intimacoes';
import { Botao, FalhaAoCarregar, Grupo, Pilula } from '../ui/kit';
import { corDaPeca, TOM_DA_COR } from '../lib/semaforo';

const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const SITUACAO_PECA: Record<string, string> = { rascunho: 'Rascunho', revisao: 'Em revisão', pronta: 'Pronta', protocolada: 'Protocolada' };
const abrirPeca = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-peca', { detail: id }));

export function TrabalhoDoProcesso({ processoId, numeroCnj, juridico, onMudou }: { processoId: number; numeroCnj: string | null; juridico: boolean; onMudou?: () => void }) {
  const [pecas, setPecas] = useState<PecaResumo[] | null>([]); // nulo: não carregou
  const [intimacoes, setIntimacoes] = useState<IntimacaoResumo[] | null>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  const carregar = useCallback(async () => {
    if (!juridico) return;
    const [p, i] = await Promise.all([
      pecasApi.listar().then((r) => r.pecas.filter((x) => numeroCnj && x.numero_cnj === numeroCnj)).catch(() => null),
      intimacoesApi.listar({ processo: processoId, limite: 50 }).then((r) => r.intimacoes.filter((x) => !x.cancelada)).catch(() => null),
    ]);
    setPecas(p); setIntimacoes(i);
  }, [processoId, numeroCnj, juridico]);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!juridico) return null;

  async function novaPeca() {
    setCriando(true); setErro(null);
    try { const r = await pecasApi.criar({ processo_id: processoId }); abrirPeca(r.peca.id); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível criar a peça.'); }
    finally { setCriando(false); }
  }
  async function lida(id: number) {
    try { await intimacoesApi.marcarLida(id); await carregar(); onMudou?.(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível marcar como lida.'); }
  }

  return (
    <>
      <Grupo icone={FileSignature} titulo={<>Peças <span className="k-suave">({pecas ? pecas.length : '—'})</span></>}
        extra={<Botao escuro icone={Plus} onClick={() => void novaPeca()} disabled={criando}>{criando ? 'Criando…' : 'Nova peça'}</Botao>}>
        {erro && <p className="k-aviso" data-tom="urgente" role="alert">{erro}</p>}
        {!pecas ? <FalhaAoCarregar oQue="as peças" onTentar={() => void carregar()} /> : pecas.length === 0 ? <p className="k-suave">Nenhuma peça deste processo ainda.</p> : (
          <div className="k-lista">
            {pecas.map((p) => (
              <button key={p.id} type="button" onClick={() => abrirPeca(p.id)} className="k-linha k-linha-clicavel w-full text-left">
                <span className="k-linha-corpo"><b>{p.titulo}</b><small>atualizada {dataBr(p.atualizado_em)}{p.atualizado_por_nome ? ` por ${p.atualizado_por_nome}` : ''}</small></span>
                <Pilula tom={TOM_DA_COR[corDaPeca(p.situacao)]}>{SITUACAO_PECA[p.situacao] || p.situacao}</Pilula>
              </button>
            ))}
          </div>
        )}
      </Grupo>

      <Grupo icone={Gavel} titulo={<>Intimações <span className="k-suave">({intimacoes ? intimacoes.length : '—'})</span></>}>
        {!intimacoes ? <FalhaAoCarregar oQue="as intimações" onTentar={() => void carregar()} /> : intimacoes.length === 0 ? <p className="k-suave">Nenhuma intimação deste processo.</p> : (
          <div className="k-lista">
            {intimacoes.slice(0, 12).map((i) => (
              <div key={i.id} className="k-linha">
                <div className="min-w-0 flex-1">
                  <div className="k-tempo-topo">
                    <b>{dataBr(i.data_disponibilizacao)}</b>
                    {i.nova && <Pilula tom="azul">nova</Pilula>}
                    {i.tem_prazo && <Pilula semPonto tom="suave">com prazo</Pilula>}
                  </div>
                  <p className="k-tempo-mais line-clamp-3">{i.resumo || i.tipo_comunicacao}</p>
                  <div className="k-tempo-acoes">
                    {i.nova && <Botao icone={CheckCircle2} onClick={() => void lida(i.id)}>Marcar lida</Botao>}
                    {i.link && <a href={i.link} target="_blank" rel="noopener noreferrer" className="k-link">Publicação <ExternalLink className="w-3.5 h-3.5" /></a>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Grupo>
    </>
  );
}
