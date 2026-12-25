// Faturamento → Configuração (#58): tipos de atividade (com texto modelo) e tipos de despesa do escritório.
// Desativar tira o tipo das opções de lançamento; o que já foi lançado mantém o tipo.
import { useEffect, useState, type FormEvent } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { tiposAtividadeApi, tiposDespesaApi, type TipoAtividade, type TipoDespesa } from '../lib/api-faturamento';
import { Modal } from '../ui/kit';

const CARTAO = 'k-cartao gap-3';
const INPUT = 'k-input k-input-mini w-auto!';
const BOTAO = 'k-botao k-botao-escuro self-start';
// ao lado de um campo: a mesma altura dele
const BOTAO_CAMPO = 'k-botao k-botao-escuro k-botao-mini h-[34px]! self-start';

interface PropsSecao {
  onAviso: (m: string) => void;
  onErro: (e: unknown) => void;
}

export function TiposAtividade({ onAviso, onErro }: PropsSecao) {
  const [tipos, setTipos] = useState<TipoAtividade[]>([]);
  const [editando, setEditando] = useState<TipoAtividade | 'novo' | null>(null);

  const carregar = () => tiposAtividadeApi.listar(true).then((r) => setTipos(r.tipos)).catch(onErro);
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function alternar(t: TipoAtividade) {
    try {
      await tiposAtividadeApi.editar(t.id, { ativo: !t.ativo });
      await carregar();
    } catch (e) {
      onErro(e);
    }
  }

  return (
    <div className={CARTAO}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-tinta">Tipos de atividade</div>
          <p className="text-[13px] text-apoio">Aparecem no lançamento de horas. O texto modelo preenche a descrição ao escolher o tipo.</p>
        </div>
        <button type="button" onClick={() => setEditando('novo')} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Novo tipo</button>
      </div>
      <ul className="divide-y divide-linha rounded-[var(--rito-canto)] border border-linha">
        {tipos.map((t) => (
          <li key={t.id} className={`flex items-start justify-between gap-3 px-4 py-2.5 text-[13px] ${t.ativo ? '' : 'opacity-50'}`}>
            <div className="min-w-0">
              <div className="font-medium text-tinta">{t.nome}</div>
              {t.modelo && <div className="text-apoio truncate">{t.modelo}</div>}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button type="button" onClick={() => setEditando(t)} className="text-apoio hover:text-tinta cursor-pointer" aria-label={`Editar ${t.nome}`}><Pencil className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => void alternar(t)} className="text-[13px] text-apoio hover:text-tinta cursor-pointer">{t.ativo ? 'Desativar' : 'Reativar'}</button>
            </div>
          </li>
        ))}
      </ul>
      {editando && (
        <ModalTipoAtividade
          tipo={editando === 'novo' ? null : editando}
          onFechar={() => setEditando(null)}
          onSalvo={(m) => { setEditando(null); onAviso(m); void carregar(); }}
          onErro={onErro}
        />
      )}
    </div>
  );
}

function ModalTipoAtividade({ tipo, onFechar, onSalvo, onErro }: { tipo: TipoAtividade | null; onFechar: () => void; onSalvo: (m: string) => void; onErro: (e: unknown) => void }) {
  const [nome, setNome] = useState(tipo?.nome ?? '');
  const [modelo, setModelo] = useState(tipo?.modelo ?? '');
  const [salvando, setSalvando] = useState(false);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return;
    setSalvando(true);
    try {
      const dados = { nome: nome.trim(), modelo: modelo.trim() ? modelo : null };
      if (tipo) await tiposAtividadeApi.editar(tipo.id, dados);
      else await tiposAtividadeApi.criar(dados);
      onSalvo(tipo ? 'Tipo de atividade atualizado.' : 'Tipo de atividade criado.');
    } catch (err) {
      onErro(err);
    } finally {
      setSalvando(false);
    }
  }
  return (
    <Modal titulo={tipo ? 'Editar tipo de atividade' : 'Novo tipo de atividade'} onFechar={onFechar} largura={600}>
      <form onSubmit={salvar} className="space-y-3">
        <label className="block space-y-1 text-[13px] font-medium text-apoio">
          <span>Nome</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} className={"k-input k-input-mini"} autoFocus placeholder="Ex.: Audiência de conciliação" />
        </label>
        <label className="block space-y-1 text-[13px] font-medium text-apoio">
          <span>Texto modelo (opcional)</span>
          <textarea value={modelo} onChange={(e) => setModelo(e.target.value)} rows={6} maxLength={2000} className={"k-textarea"} placeholder="Ex.: Participação em audiência de conciliação no processo nº ..., com preparação prévia do cliente." />
          <span className="font-normal text-apoio">Preenche a descrição do lançamento; a pessoa completa o resto.</span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="rounded-[var(--rito-canto)] px-4 py-2 text-[13px] text-apoio hover:bg-recuo cursor-pointer">Cancelar</button>
          <button type="submit" disabled={!nome.trim() || salvando} className={BOTAO}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function TiposDespesa({ onAviso, onErro }: PropsSecao) {
  const [tipos, setTipos] = useState<TipoDespesa[]>([]);
  const [nome, setNome] = useState('');
  const [renomeando, setRenomeando] = useState<{ id: number; nome: string } | null>(null);

  const carregar = () => tiposDespesaApi.listar(true).then((r) => setTipos(r.tipos)).catch(onErro);
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function executar(fn: () => Promise<unknown>, msg?: string) {
    try {
      await fn();
      if (msg) onAviso(msg);
      await carregar();
    } catch (e) {
      onErro(e);
    }
  }
  function criar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return;
    void executar(async () => { await tiposDespesaApi.criar({ nome: nome.trim() }); setNome(''); }, 'Tipo de despesa criado.');
  }

  return (
    <div className={CARTAO}>
      <div>
        <div className="text-sm font-semibold text-tinta">Tipos de despesa</div>
        <p className="text-[13px] text-apoio">Aparecem no lançamento de despesas (custas, cópias, deslocamento…).</p>
      </div>
      <ul className="divide-y divide-linha rounded-[var(--rito-canto)] border border-linha">
        {tipos.map((t) => (
          <li key={t.id} className={`flex items-center justify-between gap-3 px-4 py-2 text-[13px] ${t.ativo ? '' : 'opacity-50'}`}>
            {renomeando?.id === t.id ? (
              <form
                onSubmit={(e) => { e.preventDefault(); const n = renomeando.nome.trim(); if (n) void executar(async () => { await tiposDespesaApi.editar(t.id, { nome: n }); setRenomeando(null); }); }}
                className="flex flex-1 gap-2"
              >
                <input value={renomeando.nome} onChange={(e) => setRenomeando({ id: t.id, nome: e.target.value })} maxLength={80} className={`${INPUT} flex-1`} autoFocus />
                <button type="submit" className="text-[13px] font-medium text-apoio cursor-pointer">Salvar</button>
                <button type="button" onClick={() => setRenomeando(null)} className="text-[13px] text-apoio cursor-pointer">Cancelar</button>
              </form>
            ) : (
              <>
                <span className="font-medium text-tinta">{t.nome}</span>
                <span className="flex items-center gap-3">
                  <button type="button" onClick={() => setRenomeando({ id: t.id, nome: t.nome })} className="text-apoio hover:text-tinta cursor-pointer" aria-label={`Renomear ${t.nome}`}><Pencil className="w-3.5 h-3.5" /></button>
                  <button type="button" onClick={() => void executar(() => tiposDespesaApi.editar(t.id, { ativo: !t.ativo }))} className="text-[13px] text-apoio hover:text-tinta cursor-pointer">{t.ativo ? 'Desativar' : 'Reativar'}</button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <form onSubmit={criar} className="flex gap-2">
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} placeholder="Novo tipo (ex.: Motoboy)" className={`${INPUT} flex-1 min-w-0`} aria-label="Nome do tipo de despesa" />
        <button type="submit" disabled={!nome.trim()} className={BOTAO_CAMPO}><Plus className="w-3.5 h-3.5" /> Adicionar</button>
      </form>
    </div>
  );
}
