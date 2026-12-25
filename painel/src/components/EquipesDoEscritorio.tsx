// Aba "Equipes" (Escritório): cada equipe com quem faz parte e o que ela tem aberto.
// O dono cria, renomeia, desativa e escolhe os membros; os outros só veem. São as mesmas equipes do WhatsApp (wa_setores):
// o que muda aqui já vale lá.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Pencil, Plus, Users, X } from 'lucide-react';
import { equipeApi, type MembroEquipe, type SessaoRito } from '../lib/api';
import { equipesApi, EVENTO_EQUIPES_MUDARAM, type Equipe } from '../lib/api-equipes';
import { atendimentoWhatsappApi } from '../lib/api-atendimento';
import { iniciais } from '../lib/format';
import { AvisoErro, Botao, Campo, Modal } from '../ui/kit';
import { confirmar } from '../ui/perguntas';

const CORES = ['#4f46e5', '#0d9488', '#d97706', '#db2777', '#2563eb', '#16a34a', '#7c3aed', '#64748b'];

/** nome, descrição e cor da equipe (nova ou existente) */
function JanelaEquipe({ equipe, onFechar, onSalvo }: { equipe: Equipe | null; onFechar: () => void; onSalvo: () => void }) {
  const [nome, setNome] = useState(equipe?.nome ?? '');
  const [descricao, setDescricao] = useState(equipe?.descricao ?? '');
  const [cor, setCor] = useState(equipe?.cor ?? CORES[4]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (salvando || !nome.trim()) return;
    setSalvando(true);
    setErro(null);
    const dados = { nome: nome.trim(), descricao: descricao.trim(), cor };
    try {
      await (equipe ? atendimentoWhatsappApi.editarSetor(equipe.id, dados) : atendimentoWhatsappApi.criarSetor(dados));
      onSalvo();
    } catch (x) {
      setErro(x instanceof Error ? x.message : 'Não foi possível salvar a equipe.');
      setSalvando(false);
    }
  }
  return (
    <Modal titulo={equipe ? 'Editar equipe' : 'Nova equipe'} sub="Vale para o escritório todo e para o WhatsApp." onFechar={onFechar} largura={460}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" form="form-equipe" disabled={salvando || !nome.trim()}>{salvando ? 'Salvando…' : 'Salvar'}</Botao></>}>
      <form id="form-equipe" onSubmit={(e) => void salvar(e)} className="space-y-4">
        {erro && <AvisoErro texto={erro} />}
        <Campo rotulo="Nome"><input className="k-input" value={nome} maxLength={60} required autoFocus onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Consumidor" /></Campo>
        <Campo rotulo="Do que ela cuida"><input className="k-input" value={descricao} maxLength={200} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Ações cíveis, contratos e consumidor" /></Campo>
        <p className="text-[13px] text-apoio">O WhatsApp usa o nome e essa descrição para sugerir a equipe de cada conversa nova.</p>
        <div className="k-campo"><span>Cor</span>
          <div className="flex flex-wrap items-center gap-2">
            {[...new Set([...CORES, cor])].map((c) => (
              <button key={c} type="button" onClick={() => setCor(c)} aria-label={`Cor ${c}`} aria-pressed={c === cor} className="w-9 h-9 rounded-full grid place-items-center text-white" style={{ backgroundColor: c }}>
                {c === cor && <Check className="w-4 h-4" />}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function EquipesDoEscritorio({ sessao, alvoAcoes }: { sessao: SessaoRito; alvoAcoes?: HTMLElement | null }) {
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const dono = sessao.usuario.papel === 'dono';
  const [equipes, setEquipes] = useState<Equipe[] | null>(null);
  const [semEquipe, setSemEquipe] = useState(0);
  const [pessoas, setPessoas] = useState<MembroEquipe[]>([]);
  const [desativadas, setDesativadas] = useState<Equipe[]>([]);
  const [janela, setJanela] = useState<Equipe | 'nova' | null>(null);
  const [editando, setEditando] = useState<number | null>(null);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    try {
      const r = await equipesApi.listar();
      setEquipes(r.equipes.filter((e) => e.ativo));
      setDesativadas(r.equipes.filter((e) => !e.ativo));
      setSemEquipe(r.processos_sem_equipe);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar as equipes.');
      setEquipes([]);
    }
  }

  useEffect(() => {
    void carregar();
    if (dono) equipeApi.listar().then((r) => setPessoas(r.equipe.filter((p) => p.ativo))).catch(() => setPessoas([]));
  }, [dono]);

  function editar(e: Equipe) {
    setEditando(e.id);
    setMarcados(e.membros.map((m) => m.id));
  }

  async function salvar(id: number) {
    setSalvando(true);
    setErro(null);
    try {
      await equipesApi.definirMembros(id, marcados);
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setSalvando(false);
    }
  }

  async function mudarAtiva(e: Equipe, ativo: boolean) {
    if (!ativo) {
      const tem = [[e.processos, 'processo', 'processos'], [e.conversas_abertas, 'conversa aberta', 'conversas abertas']].filter(([n]) => n)
        .map(([n, um, varios]) => `${n} ${n === 1 ? um : varios}`).join(' e ');
      if (!await confirmar({ titulo: `Desativar a equipe ${e.nome}?`, botao: 'Desativar', cancelar: 'Voltar',
        texto: `${tem ? `Ela tem ${tem}, que continuam ligados a ela. ` : ''}A equipe some das listas de escolha, no painel e no WhatsApp. Nada é apagado, e dá para reativar depois.` })) return;
    }
    setErro(null);
    try {
      await atendimentoWhatsappApi.editarSetor(e.id, { ativo });
      await mudou();
    } catch (x) {
      setErro(x instanceof Error ? x.message : 'Não foi possível mudar a equipe.');
    }
  }
  async function mudou() {
    setJanela(null);
    await carregar();
    window.dispatchEvent(new Event(EVENTO_EQUIPES_MUDARAM)); // o seletor do topo relê os nomes
  }

  if (equipes === null) return <div className="k-cartao text-sm text-apoio">Carregando equipes…</div>;

  return (
    <div className="space-y-4">
      {(semEquipe > 0 || dono) && acoes(
        <>
          {semEquipe > 0 && <span className="k-pilula" data-tom="alerta">{semEquipe} {semEquipe === 1 ? 'processo sem equipe' : 'processos sem equipe'}</span>}
          {dono && <Botao escuro icone={Plus} onClick={() => setJanela('nova')}>Nova equipe</Botao>}
        </>,
      )}
      {janela && <JanelaEquipe equipe={janela === 'nova' ? null : janela} onFechar={() => setJanela(null)} onSalvo={() => void mudou()} />}

      {erro && <div className="rounded-[var(--rito-canto)] bg-vermelho/10 border border-vermelho/30 p-3 text-sm text-vermelho">{erro}</div>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {equipes.map((e) => (
          <article key={e.id} className="k-cartao gap-4">
            <header className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: e.cor }} aria-hidden="true" />
              <h3 className="text-[15px] font-medium tracking-[-0.01em] truncate flex-1">{e.nome}</h3>
              {e.minha && <span className="text-[13px] text-apoio">sua equipe</span>}
              {dono && <button type="button" className="sl-icone-btn" onClick={() => setJanela(e)} aria-label={`Editar a equipe ${e.nome}`} title="Editar nome, descrição e cor"><Pencil className="w-4 h-4" /></button>}
            </header>
            {e.descricao && <p className="text-[13px] text-apoio -mt-2">{e.descricao}</p>}

            <dl className="grid grid-cols-3 gap-2">
              {[
                ['processos', e.processos],
                ['prazos', e.prazos_abertos],
                ['conversas', e.conversas_abertas],
              ].map(([rotulo, n]) => (
                <div key={rotulo} className="rounded-[var(--rito-canto)] bg-recuo px-3 py-2.5">
                  <dd className="text-[24px] font-light tracking-[-0.03em] tabular-nums leading-none">{n}</dd>
                  <dt className="mt-1.5 text-[13px] text-apoio">{rotulo}</dt>
                </div>
              ))}
            </dl>

            {editando === e.id ? (
              <div className="space-y-2">
                <div className="max-h-[220px] overflow-y-auto scroll-suave space-y-0.5 -mx-1 px-1">
                  {pessoas.map((p) => {
                    const ok = marcados.includes(p.id);
                    return (
                      <label key={p.id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px] cursor-pointer hover:bg-recuo">
                        <input
                          type="checkbox"
                          className="accent-[var(--rito-tinta)]"
                          checked={ok}
                          onChange={() => setMarcados((m) => (ok ? m.filter((x) => x !== p.id) : [...m, p.id]))}
                        />
                        <span className="truncate flex-1">{p.nome}</span>
                        <span className="text-[13px] text-apoio">{p.papel_rotulo}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={salvando} onClick={() => void salvar(e.id)} className="k-botao k-botao-escuro k-botao-mini flex-1 justify-center">
                    <Check className="w-3.5 h-3.5" /> Salvar
                  </button>
                  <button type="button" onClick={() => setEditando(null)} className="k-botao k-botao-mini flex-1 justify-center">
                    <X className="w-3.5 h-3.5" /> Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 mt-auto">
                <div className="flex -space-x-2 min-w-0">
                  {e.membros.length === 0 && <span className="text-[13px] text-apoio">Ninguém ainda</span>}
                  {e.membros.slice(0, 6).map((m) => (
                    <span key={m.id} title={m.nome} className="w-8 h-8 rounded-full grid place-items-center text-[13px] font-medium bg-recuo ring-2 ring-solido">
                      {iniciais(m.nome)}
                    </span>
                  ))}
                  {e.membros.length > 6 && (
                    <span className="w-8 h-8 rounded-full grid place-items-center text-[13px] bg-recuo ring-2 ring-solido">+{e.membros.length - 6}</span>
                  )}
                </div>
                {dono && (
                  <button type="button" onClick={() => editar(e)} aria-label={`Escolher quem é da equipe ${e.nome}`} className="k-botao k-botao-mini shrink-0">
                    <Users className="w-3.5 h-3.5" /> Pessoas
                  </button>
                )}
              </div>
            )}
            {dono && editando !== e.id && (
              <button type="button" className="k-link self-start text-[13px]" onClick={() => void mudarAtiva(e, false)}>Desativar equipe</button>
            )}
          </article>
        ))}
      </div>

      {dono && desativadas.length > 0 && (
        <section className="k-cartao gap-3">
          <h3 className="text-[15px] font-medium">Equipes desativadas</h3>
          <ul className="space-y-2">
            {desativadas.map((e) => (
              <li key={e.id} className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: e.cor }} aria-hidden="true" />
                <span className="flex-1 min-w-0 truncate">{e.nome}</span>
                <Botao onClick={() => void mudarAtiva(e, true)}>Reativar</Botao>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
