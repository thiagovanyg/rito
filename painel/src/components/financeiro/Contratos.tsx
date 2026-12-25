// Contratos e honorários: só os contratos. Os números e os lançamentos ficam na Visão geral.
import { useMemo, useState } from 'react';
import { Download, Eye, FileSignature, Plus, X } from 'lucide-react';
import type { Honorario } from '../../lib/api';
import { contem } from '../../lib/busca';
import { hojeIso } from '../../lib/format';
import { comoCobra } from '../../lib/parcelas';
import { Avatar, baixarCsv, Busca, Chips, dataBr, Grupo, Pilula, reais, Tabela, Vazio, type Coluna } from '../../ui/kit';

type Filtro = 'aberto' | 'atraso' | 'quitado' | 'cancelado' | 'todos';
const passa = (h: Honorario, f: Filtro) => f === 'todos' || (f === 'atraso' ? h.atrasado : h.situacao === f);
export const soExito = (h: Honorario) => h.modalidade === 'exito' && h.valor_total_centavos === 0;

export function SituacaoContrato({ h }: { h: Honorario }) {
  if (h.situacao === 'quitado') return <Pilula tom="ok">Quitado</Pilula>;
  if (h.situacao === 'cancelado') return <Pilula tom="suave">Cancelado</Pilula>;
  if (h.atrasado) return <Pilula tom="urgente">Atrasado</Pilula>;
  return soExito(h) ? <Pilula tom="suave">Só se ganhar</Pilula> : <Pilula tom="azul">A receber</Pilula>;
}

export function Contratos({ contratos, cliente, onTirarCliente, onVer, onReceber, onAbrirCliente }: {
  contratos: Honorario[];
  /** só os contratos deste cliente (veio de "Recebido por cliente" ou "A receber por cliente") */
  cliente: { id: number; nome: string } | null; onTirarCliente: () => void;
  onVer: (h: Honorario) => void; onReceber?: (h: Honorario) => void; onAbrirCliente?: (id: number) => void;
}) {
  // vindo de um cliente, aparecem todos: quem já pagou tudo não pode parecer sem contrato
  const [escolhido, setFiltro] = useState<Filtro | null>(null);
  const filtro = escolhido ?? (cliente ? 'todos' : 'aberto');
  const [busca, setBusca] = useState('');
  const base = useMemo(() => (cliente ? contratos.filter((h) => h.cliente_id === cliente.id) : contratos), [contratos, cliente]);
  const lista = useMemo(() => base
    .filter((h) => passa(h, filtro) && contem(busca, `${h.descricao} ${h.cliente_nome || ''} ${h.numero_cnj || ''} ${comoCobra(h)}`))
    .sort((a, b) => (a.proximo_vencimento ?? '9999').localeCompare(b.proximo_vencimento ?? '9999') || b.id - a.id), [base, filtro, busca]);
  const conta = (f: Filtro) => base.filter((h) => passa(h, f)).length;
  const pagas = (h: Honorario) => (h.cobrancas ? `${h.cobrancas.filter((p) => p.situacao === 'paga').length} de ${h.parcelas}` : '');

  const colunas: Coluna<Honorario>[] = [
    { id: 'cli', titulo: 'Cliente', celula: (h) => {
      const quem = <><Avatar nome={h.cliente_nome || '—'} tamanho={28} /><span className="truncate max-w-[150px]">{h.cliente_nome || '—'}</span></>;
      return onAbrirCliente
        ? <button type="button" className="k-celula-nome text-left" title="Abrir a ficha do cliente" onClick={() => onAbrirCliente(h.cliente_id)}>{quem}</button>
        : <span className="k-celula-nome">{quem}</span>;
    } },
    { id: 'contrato', titulo: 'Contrato', celula: (h) => (
      <div className="min-w-0 max-w-[260px] k-celula-nome"><div className="min-w-0"><b>{h.descricao}</b><small>{comoCobra(h)}{h.numero_cnj ? ` · ${h.numero_cnj}` : ''}</small></div></div>
    ) },
    { id: 'parcelas', titulo: 'Parcelas pagas', celula: (h) => <span className="tabular-nums">{pagas(h) || <span className="k-suave">—</span>}</span> },
    { id: 'venc', titulo: 'Próximo vencimento', celula: (h) => <span className={`tabular-nums ${h.atrasado ? 'k-texto-urgente' : h.proximo_vencimento ? '' : 'k-suave'}`}>{dataBr(h.proximo_vencimento)}</span> },
    { id: 'sit', titulo: 'Situação', celula: (h) => <SituacaoContrato h={h} /> },
    { id: 'valor', titulo: 'Falta receber', classe: 'k-num', celula: (h) => (
      <span>{soExito(h) || h.em_aberto_centavos === null ? <span className="k-suave">—</span> : reais(h.em_aberto_centavos)}
        {h.atrasado && h.atrasado_centavos !== null && h.atrasado_centavos < h.em_aberto_centavos && <small className="block k-texto-urgente">{reais(h.atrasado_centavos)} em atraso</small>}</span>
    ) },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (h) => (
      <div className="flex gap-1.5 justify-end">
        <button type="button" className="sl-icone-btn k-icone-borda" title="Ver contrato" aria-label={`Ver contrato: ${h.descricao}`} onClick={() => onVer(h)}><Eye className="w-3.5 h-3.5" /></button>
        {h.situacao === 'aberto' && onReceber && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => onReceber(h)}><Plus className="w-3.5 h-3.5" /> Receber</button>}
      </div>
    ) },
  ];

  return (
    <Grupo pasta icone={FileSignature} titulo="Contratos" meio={<Busca valor={busca} onChange={setBusca} placeholder="Cliente, contrato ou processo" />} extra={
      <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => baixarCsv(`contratos-${hojeIso()}.csv`,
        ['Cliente', 'Contrato', 'Como cobra', 'Processo', 'Parcelas pagas', 'Próximo vencimento', 'Situação', 'Falta receber (R$)'],
        lista.map((h) => [h.cliente_nome, h.descricao, comoCobra(h), h.numero_cnj, pagas(h), h.proximo_vencimento ? dataBr(h.proximo_vencimento) : '',
          h.situacao === 'aberto' ? (h.atrasado ? 'Atrasado' : soExito(h) ? 'Só se ganhar' : 'A receber') : h.situacao === 'quitado' ? 'Quitado' : 'Cancelado',
          h.em_aberto_centavos === null ? '' : (h.em_aberto_centavos / 100).toFixed(2).replace('.', ',')]))}>
        <Download className="w-3.5 h-3.5" /> Exportar
      </button>}>
      <div className="k-barra mb-2">
        <Chips valor={filtro} onChange={setFiltro} opcoes={[
          { id: 'aberto', rotulo: 'Em aberto', qtd: conta('aberto') }, { id: 'atraso', rotulo: 'Em atraso', qtd: conta('atraso') },
          { id: 'quitado', rotulo: 'Quitados', qtd: conta('quitado') }, { id: 'cancelado', rotulo: 'Cancelados', qtd: conta('cancelado') },
          { id: 'todos', rotulo: 'Todos', qtd: base.length },
        ]} />
        {cliente && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => { setFiltro(null); onTirarCliente(); }} title="Voltar a ver todos os clientes">Só {cliente.nome} <X className="w-3.5 h-3.5" /></button>}
      </div>
      <Tabela colunas={colunas} linhas={lista} chave={(h) => h.id} porPagina={20} reiniciarCom={`${filtro}|${busca}|${cliente?.id}`} rotulo="contratos"
        vazio={<Vazio icone={FileSignature} titulo="Nenhum contrato aqui">Use “Novo” para cadastrar um contrato.</Vazio>} />
    </Grupo>
  );
}
