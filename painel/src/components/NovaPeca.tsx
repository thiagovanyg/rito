import { useCallback, useEffect, useState } from 'react';
import { clientesApi, ErroApi, pecasApi, processosApi, type ModeloPeca, type ProcessoResumo } from '../lib/api';
import { useBuscaDeProcessos } from '../lib/busca-processos';
import { AvisoErro, Busca, Campo, FalhaAoCarregar, Modal } from '../ui/kit';

export interface PedidoDePeca {
  /** vindo de dentro de um processo: o primeiro passo já está feito */
  processo?: number;
  /** vindo do "Usar" de um modelo: o segundo passo já está feito */
  modelo?: string | number;
  nomeDoModelo?: string;
}

export const EVENTO_NOVA_PECA = 'rito:nova-peca';
/** o único caminho para criar uma peça, de qualquer tela */
export const pedirNovaPeca = (p: PedidoDePeca = {}) => window.dispatchEvent(new CustomEvent(EVENTO_NOVA_PECA, { detail: p }));

const EM_BRANCO = { id: '' as const, nome: 'Em branco', descricao: 'Folha vazia, já com a formatação do escritório.', padrao: true };

/** Sempre na mesma ordem: primeiro o processo (ou nenhum), depois o modelo (ou em branco). */
export function NovaPeca({ pedido, onFechar, onCriada, onSubirModelo }: {
  pedido: PedidoDePeca; onFechar: () => void; onCriada: (id: number) => void; onSubirModelo: () => void;
}) {
  /** undefined: ainda não escolheu; 0: sem processo */
  const [processo, setProcesso] = useState<number | undefined>(pedido.processo);
  const [processos, setProcessos] = useState<ProcessoResumo[] | null>(null);
  const [modelos, setModelos] = useState<ModeloPeca[] | null>(null);
  const [clientes, setClientes] = useState<Array<{ id: number; nome: string }> | null>(null);
  const [falha, setFalha] = useState<{ processos?: boolean; modelos?: boolean; clientes?: boolean }>({});
  const [busca, setBusca] = useState('');
  const [escolhido, setEscolhido] = useState<Pick<ProcessoResumo, 'numero_cnj'> | null>(null);
  const [variosPara, setVariosPara] = useState<string | null>(null); // Enter com mais de um achado
  const [cliente, setCliente] = useState('');
  const [titulo, setTitulo] = useState('');
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(() => {
    setFalha({});
    processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => setFalha((f) => ({ ...f, processos: true })));
    pecasApi.modelos().then((r) => setModelos(r.modelos)).catch(() => setFalha((f) => ({ ...f, modelos: true })));
    clientesApi.listar().then((r) => setClientes(r.clientes)).catch(() => setFalha((f) => ({ ...f, clientes: true })));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  // vindo de dentro de um processo: mostra o número dele, esteja ou não na lista
  useEffect(() => {
    if (pedido.processo) processosApi.detalhe(pedido.processo).then((r) => setEscolhido((e) => e ?? r.processo)).catch(() => undefined);
  }, [pedido.processo]);

  const criar = async (modelo: string | number, processoId: number) => {
    if (criando) return;
    setCriando(true); setErro(null);
    try {
      const d = await pecasApi.criar({
        modelo: modelo || undefined, processo_id: processoId || undefined, cliente_id: Number(cliente) || undefined,
        titulo: titulo.trim() || pedido.nomeDoModelo || undefined,
      });
      onCriada(d.peca.id);
    } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível criar a peça.'); setCriando(false); }
  };
  const escolherProcesso = (p: ProcessoResumo | null) => {
    setEscolhido(p);
    if (pedido.modelo !== undefined) void criar(pedido.modelo, p?.id ?? 0);
    else setProcesso(p?.id ?? 0);
  };

  const t = busca.trim();
  const { achados, procurando, falhou, incompleta } = useBuscaDeProcessos(processos || [], busca);
  const primeiroPasso = processo === undefined;

  return (
    <Modal titulo="Nova peça" largura={600} onFechar={onFechar}
      sub={primeiroPasso
        ? `1. De qual processo?${pedido.nomeDoModelo ? ` Modelo: ${pedido.nomeDoModelo}.` : ''}`
        : '2. Com qual modelo? Clique em um para criar a peça.'}>
      {erro && <AvisoErro texto={erro} />}
      {primeiroPasso ? (
        <>
          {/* Enter escolhe quando só há um achado; com mais de um, a pessoa diz qual */}
          <div onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || !t) return;
            e.preventDefault();
            if (procurando || !achados.length) return;
            if (achados.length === 1) escolherProcesso(achados[0]); else setVariosPara(t);
          }}>
            <Busca valor={busca} onChange={setBusca} placeholder="Número do processo ou nome do cliente" autoFocus />
          </div>
          {t && variosPara === t && achados.length > 1 && <p className="k-texto-alerta mt-2" role="status">Há mais de um processo: clique no certo.</p>}
          <div className="k-escolhas mt-3">
            <button type="button" className="k-escolha" disabled={criando} onClick={() => escolherProcesso(null)}>
              <b>Sem processo</b><small>Uma peça solta, sem preenchimento automático do processo.</small>
            </button>
            {falha.processos ? <FalhaAoCarregar oQue="os processos" onTentar={carregar} />
              : !processos ? <p className="k-suave">Carregando processos…</p>
                : achados.map((p) => (
                  <button key={p.id} type="button" className="k-escolha" disabled={criando} onClick={() => escolherProcesso(p)}>
                    <b className="k-mono">{p.numero_cnj}</b>
                    <small>{[p.clientes.map((c) => c.nome).join(', ') || 'sem cliente ligado', p.classe].filter(Boolean).join(' · ')}</small>
                  </button>
                ))}
            {procurando && <p className="k-suave" role="status">Procurando em todos os processos…</p>}
            {falhou && <p className="k-texto-urgente">Não consegui procurar em todos os processos. Mude a busca para tentar de novo.</p>}
            {processos && t && !achados.length && !procurando && !falhou && <p className="k-suave">Nenhum processo com “{t}”.</p>}
            {!t && incompleta && <p className="k-suave">Aqui estão os mais recentes. Digite para achar os outros.</p>}
          </div>
        </>
      ) : (
        <>
          <p className="k-escolhido">
            <span>{processo ? <>Processo <b className="k-mono">{escolhido?.numero_cnj || '…'}</b></> : 'Sem processo'}</span>
            <button type="button" className="k-link" onClick={() => setProcesso(undefined)}>Trocar</button>
          </p>
          <div className="k-form k-form-2 mt-3">
            <Campo rotulo="Título (opcional)"><input className="k-input" value={titulo} maxLength={200} placeholder="usa o nome do modelo" onChange={(e) => setTitulo(e.target.value)} /></Campo>
            <Campo rotulo="Cliente (opcional)">
              <select className="k-input" value={cliente} onChange={(e) => setCliente(e.target.value)}>
                <option value="">{falha.clientes ? 'Não consegui carregar os clientes' : processo ? 'O do processo' : 'Nenhum'}</option>
                {(clientes || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </Campo>
          </div>
          <div className="k-escolhas mt-3">
            {[EM_BRANCO, ...(modelos || [])].map((m) => (
              <button key={String(m.id)} type="button" className="k-escolha" disabled={criando} onClick={() => void criar(m.id, processo)}>
                <b>{m.nome}{!m.padrao && <em>do escritório</em>}</b>
                {m.descricao && <small>{m.descricao}</small>}
              </button>
            ))}
            {falha.modelos ? <FalhaAoCarregar oQue="os modelos" onTentar={carregar} /> : !modelos && <p className="k-suave">Carregando modelos…</p>}
          </div>
          <p className="k-suave mt-3 text-[13px]">{criando ? 'Criando a peça…' : <button type="button" className="k-link" onClick={onSubirModelo}>Subir um modelo do escritório (.docx)</button>}</p>
        </>
      )}
    </Modal>
  );
}
