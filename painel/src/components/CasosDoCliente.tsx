// Casos (pastas) do cliente na ficha de Clientes (#58): lista, novo caso e atalho para a página do caso.
import { HORAS_VISIVEIS } from '../lib/horas';
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, FolderOpen, Plus } from 'lucide-react';
import { ErroApi, equipeApi, type MembroEquipe, type SessaoRito } from '../lib/api';
import { casosApi, type Caso } from '../lib/api-faturamento';
import { Modal } from '../ui/kit';

interface Props {
  sessao: SessaoRito;
  clienteId: number;
  onAbrirCaso?: (id: number) => void;
}

export function CasosDoCliente({ sessao, clienteId, onAbrirCaso }: Props) {
  const [casos, setCasos] = useState<Caso[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);

  async function carregar() {
    try {
      const r = await casosApi.listar({ cliente: clienteId, situacao: 'todos' });
      setCasos(r.casos);
      setErro(null);
    } catch (e) {
      setCasos([]);
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os casos.');
    }
  }
  useEffect(() => {
    setCasos(null);
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-tinta">
          <FolderOpen className="w-3.5 h-3.5 text-apoio" />
          Casos {casos ? `(${casos.length})` : ''}
        </div>
        {sessao.permissoes.advogado && (
          <button type="button" onClick={() => setNovo(true)} className="k-botao k-botao-mini">
            <Plus className="w-3.5 h-3.5" /> Novo caso
          </button>
        )}
      </div>
      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      {casos === null ? (
        <p className="text-[13px] text-apoio">Carregando…</p>
      ) : casos.length === 0 ? (
        <p className="text-[13px] text-apoio">Nenhum caso. O caso agrupa processos e consultoria para {HORAS_VISIVEIS ? 'lançar horas e faturar' : 'faturar'}.</p>
      ) : (
        <ul className="space-y-1.5">
          {casos.map((k) => (
            <li key={k.id}>
              <button
                type="button"
                onClick={() => onAbrirCaso?.(k.id)}
                className="w-full rounded-[var(--rito-canto)] bg-recuo hover:bg-recuo-forte px-3 py-2 flex items-center justify-between gap-2 text-[13px] text-left cursor-pointer"
              >
                <span className="min-w-0">
                  <span className="font-medium text-tinta">{k.codigo ? `${k.codigo} · ` : ''}{k.titulo}</span>
                  <span className="block text-[13px] text-apoio">
                    {k.processos_qtd} processo{k.processos_qtd === 1 ? '' : 's'}
                    {k.responsavel_nome ? ` · ${k.responsavel_nome}` : ''}
                    {k.situacao === 'encerrado' ? ' · encerrado' : ''}
                  </span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-apoio shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {novo && (
        <ModalNovoCaso
          sessao={sessao}
          clienteId={clienteId}
          onFechar={() => setNovo(false)}
          onCriado={(k) => {
            setNovo(false);
            void carregar();
            onAbrirCaso?.(k.id);
          }}
        />
      )}
    </div>
  );
}

export function ModalNovoCaso({
  sessao,
  clienteId,
  onFechar,
  onCriado,
}: {
  sessao: SessaoRito;
  clienteId: number;
  onFechar: () => void;
  onCriado: (k: Caso) => void;
}) {
  const [titulo, setTitulo] = useState('');
  const [codigo, setCodigo] = useState('');
  const [area, setArea] = useState('');
  const [responsavel, setResponsavel] = useState(String(sessao.usuario.id));
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo && m.papel !== 'secretaria'))).catch(() => {});
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return;
    setSalvando(true);
    try {
      const r = await casosApi.criar({
        cliente_id: clienteId,
        titulo: titulo.trim(),
        codigo: codigo.trim() || null,
        area: area.trim() || null,
        responsavel_id: Number(responsavel),
      });
      onCriado(r.caso);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar o caso.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Novo caso" onFechar={onFechar} largura={460}>
      <form onSubmit={salvar} className="space-y-3">
        {erro && <div className="k-aviso" data-tom="urgente">{erro}</div>}
        <label className="block text-[13px] text-apoio space-y-1">
          <span>Título</span>
          <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} placeholder="Ex.: Ação de cobrança contra fornecedor" className="k-input" autoFocus />
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="block text-[13px] text-apoio space-y-1">
            <span>Código da pasta (opcional)</span>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={50} className="k-input" />
          </label>
          <label className="block text-[13px] text-apoio space-y-1">
            <span>Área (opcional)</span>
            <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} placeholder="Cível, Trabalhista…" className="k-input" />
          </label>
        </div>
        <label className="block text-[13px] text-apoio space-y-1">
          <span>Responsável</span>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className="k-input">
            {(equipe.length ? equipe : [{ id: sessao.usuario.id, nome: sessao.usuario.nome }]).map((m) => (
              <option key={m.id} value={m.id}>{m.nome}</option>
            ))}
          </select>
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onFechar} className="k-botao">Cancelar</button>
          <button type="submit" disabled={salvando || !titulo.trim()} className="k-botao k-botao-escuro">
            {salvando ? 'Criando…' : 'Criar caso'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
