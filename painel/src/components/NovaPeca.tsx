import { useCallback, useEffect, useState } from 'react';
import { clientesApi, ErroApi, pecasApi, processosApi, type ModeloPeca, type ProcessoResumo } from '../lib/api';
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
const soDigitos = (v: string) => v.replace(/\D/g, '');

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
  const escolherProcesso = (id: number) => {
    if (pedido.modelo !== undefined) void criar(pedido.modelo, id);
    else setProcesso(id);
  };

  const t = busca.trim().toLowerCase();
  const achados = (processos || []).filter((p) => !t || `${p.numero_cnj} ${p.classe || ''} ${p.clientes.map((c) => c.nome).join(' ')}`.toLowerCase().includes(t)
    || (soDigitos(t).length >= 4 && soDigitos(p.numero_cnj).includes(soDigitos(t))));
  const escolhido = processos?.find((p) => p.id === processo);
  const primeiroPasso = processo === undefined;

  return (
    <Modal titulo="Nova peça" largura={600} onFechar={onFechar}
      sub={primeiroPasso
        ? `1. De qual processo?${pedido.nomeDoModelo ? ` Modelo: ${pedido.nomeDoModelo}.` : ''}`
        : '2. Com qual modelo? Clique em um para criar a peça.'}>
      {erro && <AvisoErro texto={erro} />}
      {primeiroPasso ? (
        <>
          {/* digitar e apertar Enter escolhe o primeiro achado, sem precisar do mouse */}
          <div onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement && t && achados.length) { e.preventDefault(); escolherProcesso(achados[0].id); } }}>
            <Busca valor={busca} onChange={setBusca} placeholder="Número do processo ou nome do cliente" autoFocus />
          </div>
          <div className="k-escolhas mt-3">
            <button type="button" className="k-escolha" disabled={criando} onClick={() => escolherProcesso(0)}>
              <b>Sem processo</b><small>Uma peça solta, sem preenchimento automático do processo.</small>
            </button>
            {falha.processos ? <FalhaAoCarregar oQue="os processos" onTentar={carregar} />
              : !processos ? <p className="k-suave">Carregando processos…</p>
                : achados.map((p) => (
                  <button key={p.id} type="button" className="k-escolha" disabled={criando} onClick={() => escolherProcesso(p.id)}>
                    <b className="k-mono">{p.numero_cnj}</b>
                    <small>{[p.clientes.map((c) => c.nome).join(', ') || 'sem cliente ligado', p.classe].filter(Boolean).join(' · ')}</small>
                  </button>
                ))}
            {processos && t && !achados.length && <p className="k-suave">Nenhum processo com “{busca.trim()}”.</p>}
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
