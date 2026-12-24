// O que a tela Prazos e a Home têm em comum: carregar a lista, cumprir ou concluir com "Desfazer" e abrir o item.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CalendarClock, Check, ListChecks, SquareKanban, X } from 'lucide-react';
import { equipeApi, ErroApi, prazosApi, type SessaoRito } from '../../lib/api';
import { tarefasApi } from '../../lib/api-agenda';
import { afazeresApi, type FiltroAfazeres } from '../../lib/api-afazeres';
import { fluxosApi, type DetalheCard, type DetalheFluxo, type FluxoComFases } from '../../lib/api-fluxos';
import { adiados } from '../../lib/adiados';
import { abrirItem } from '../../lib/endereco';
import type { Afazer, Afazeres, TipoAfazer } from '../../lib/afazeres';
import { diaLocal } from '../../lib/format';
import { CardDetalhe } from '../fluxos/CardDetalhe';
import { MoverCard } from '../fluxos/Modais';
import type { Opcao } from '../fluxos/CamposFormulario';

export const TIPOS: Record<TipoAfazer, { rotulo: string; icone: typeof Check }> = {
  prazo: { rotulo: 'Prazo', icone: CalendarClock },
  cartao: { rotulo: 'Cartão', icone: SquareKanban },
  tarefa: { rotulo: 'Tarefa', icone: ListChecks },
};

export const ir = (secao: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: secao }));
/** abre o processo na tela de Processos (?processo=ID) */
export const abrirProcesso = (id: number) => abrirItem('processo', id, 'processos');

/** Todo item abre a si mesmo: o cartão e o prazo por cima da tela; a tarefa, na janela dela em Tarefas. */
export function abrirAfazer(i: Afazer) {
  if (i.card_id) abrirItem('cartao', i.card_id);
  else if (i.tipo === 'tarefa') abrirItem('tarefa', i.tarefa_id!, 'tarefas');
  else if (i.prazo_id) abrirItem('prazo', i.prazo_id);
  else if (i.processo) abrirProcesso(i.processo.id); // prazo de um quadro que a pessoa não vê: só o processo
}

/** algo mudou num prazo ou cartão aberto por cima da tela: quem lista relê */
export const EVENTO_PRAZOS_MUDARAM = 'rito:prazos-mudaram';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

/** A lista inteira do servidor. `dados` null = ainda não respondeu; `falha` nunca vira lista vazia. */
export function useAfazeres(aoMudar?: () => void, filtro?: FiltroAfazeres) {
  const { processo, cliente } = filtro ?? {};
  const [dados, setDados] = useState<Afazeres | null>(null);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const avisar = useRef(aoMudar);
  avisar.current = aoMudar;
  const pedido = useRef(0);
  const carregar = useCallback(async () => {
    const este = ++pedido.current;
    try { const r = await afazeresApi.listar({ processo, cliente }); if (este === pedido.current) { setDados(r); setFalha(null); } }
    catch (e) { if (este === pedido.current) setFalha({ motivo: e instanceof ErroApi && e.status === 403 ? e.message : null }); }
  }, [processo, cliente]);
  const mudou = useCallback(async () => { await carregar(); avisar.current?.(); }, [carregar]);
  useEffect(() => { setDados(null); setFalha(null); void carregar(); }, [carregar]);
  // mover cartão espera o "Desfazer" antes de gravar: quando grava, a lista é relida
  useEffect(() => { const parar = adiados.aoGravar(mudou); return () => { parar(); }; }, [mudou]);
  // o que mudou na janela aberta por cima (cartão ou prazo)
  useEffect(() => {
    window.addEventListener(EVENTO_PRAZOS_MUDARAM, mudou);
    return () => window.removeEventListener(EVENTO_PRAZOS_MUDARAM, mudou);
  }, [mudou]);
  return { dados, falha, carregar, mudou };
}

interface Aviso { id: number; texto: string; desfazer: () => Promise<unknown>; erro?: string; ocupado?: boolean }

/**
 * "Cumprir" (prazo fatal) e "Concluir" (tarefa), com "Desfazer". O aviso de prazo fica até fechar ou sair da tela; o de
 * tarefa, 5 segundos.
 */
export function useAcoes(mudou: () => Promise<void>) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  /** itens com o "certo" verde na tela enquanto o servidor responde */
  const [concluindo, setConcluindo] = useState<Set<string>>(new Set());
  const [formulario, setFormulario] = useState<{ cardId: number; faseId: number } | null>(null);
  const proximo = useRef(0);
  const relogios = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  useEffect(() => () => relogios.current.forEach(clearTimeout), []);

  const fechar = (id: number) => setAvisos((a) => a.filter((x) => x.id !== id));
  const marcar = (chave: string, sim: boolean) => setConcluindo((s) => { const n = new Set(s); if (sim) n.add(chave); else n.delete(chave); return n; });

  async function cumprir(i: Afazer) {
    if (!i.cumprir || concluindo.has(i.chave)) return;
    setErro(null);
    marcar(i.chave, true);
    try {
      let desfazer: () => Promise<unknown>;
      if (i.cumprir === 'prazo') {
        await prazosApi.cumprir(i.prazo_id!);
        desfazer = () => prazosApi.reabrir(i.prazo_id!);
      } else if (i.cumprir === 'tarefa') {
        await tarefasApi.acao(i.tarefa_id!, 'concluir');
        desfazer = () => tarefasApi.acao(i.tarefa_id!, 'reabrir');
      } else {
        await adiados.gravarDoCartao(i.card_id!);
        await fluxosApi.cumprir(i.card_id!);
        desfazer = () => fluxosApi.desfazerCumprir(i.card_id!);
      }
      const id = ++proximo.current;
      setAvisos((a) => [...a, { id, texto: `${i.tipo === 'tarefa' ? 'Tarefa concluída' : 'Prazo cumprido'}: ${i.titulo}`, desfazer }]);
      if (i.tipo === 'tarefa') relogios.current.push(setTimeout(() => fechar(id), 5000));
      await mudou();
    } catch (e) {
      const dados = (e as { dados?: { faltando?: string[]; fase_id?: number } }).dados;
      if (i.cumprir === 'cartao' && dados?.faltando && dados.fase_id) setFormulario({ cardId: i.card_id!, faseId: dados.fase_id });
      else setErro(mensagem(e, 'Não foi possível concluir. Nada mudou.'));
    } finally {
      marcar(i.chave, false);
    }
  }

  /** desfaz um "feito" (ou um "perdido") depois que o aviso já sumiu */
  async function reabrir(i: Afazer) {
    setErro(null);
    try {
      if (i.tipo === 'tarefa') await tarefasApi.acao(i.tarefa_id!, 'reabrir');
      else if (i.prazo_id) await prazosApi.reabrir(i.prazo_id);
      else await fluxosApi.desfazerCumprir(i.card_id!);
      await mudou();
    } catch (e) { setErro(mensagem(e, 'Não foi possível reabrir.')); }
  }

  async function desfazer(a: Aviso) {
    const com = (extra: Partial<Aviso>) => setAvisos((l) => l.map((x) => (x.id === a.id ? { ...x, ...extra } : x)));
    com({ ocupado: true, erro: undefined });
    try { await a.desfazer(); fechar(a.id); await mudou(); }
    catch (e) { com({ ocupado: false, erro: mensagem(e, 'Não consegui desfazer.') }); }
  }

  const janelas = (
    <>
      {avisos.length > 0 && createPortal(
        <div className="k-feitos">
          {avisos.map((a) => (
            <div key={a.id} className="k-desfazer" role="status">
              <span>{a.erro || a.texto}</span>
              <button type="button" data-acao disabled={a.ocupado} onClick={() => void desfazer(a)}>Desfazer</button>
              <button type="button" aria-label="Fechar aviso" onClick={() => fechar(a.id)}><X className="w-4 h-4" /></button>
            </div>
          ))}
        </div>, document.body,
      )}
      {formulario && <FormularioDoCartao {...formulario} onFechar={() => setFormulario(null)} onMovido={() => { setFormulario(null); void mudou(); }} />}
    </>
  );
  return { cumprir, reabrir, concluindo, erro, janelas };
}

const usePessoas = () => {
  const [pessoas, setPessoas] = useState<Opcao[]>([]);
  useEffect(() => { equipeApi.listar().then((r) => setPessoas(r.equipe.filter((p) => p.ativo).map((p) => ({ id: p.id, nome: p.nome })))).catch(() => setPessoas([])); }, []);
  return pessoas;
};

/** reabrir prazo ou cartão é de advogado ou assistente jurídico; tarefa, de quem a vê */
export const podeReabrir = (sessao: SessaoRito) => (i: Afazer) => i.tipo === 'tarefa' || sessao.permissoes.advogado;

/** O quadro pede informações antes de concluir: a mesma janela "Mover de fase" do quadro, já na fase certa. */
function FormularioDoCartao({ cardId, faseId, onFechar, onMovido }: { cardId: number; faseId: number; onFechar: () => void; onMovido: () => void }) {
  const [dados, setDados] = useState<{ card: DetalheCard; detalhe: DetalheFluxo } | null>(null);
  const pessoas = usePessoas();
  useEffect(() => {
    fluxosApi.card(cardId).then(async (card) => setDados({ card, detalhe: await fluxosApi.detalhe(card.card.fluxo_id) })).catch(onFechar);
  }, [cardId]);
  if (!dados) return null;
  return <MoverCard detalhe={dados.detalhe} card={dados.card.card} faseInicial={faseId} pessoas={pessoas} onFechar={onFechar} onMovido={onMovido} />;
}

/** O cartão aberto por cima da tela. */
export function CartaoAberto({ cardId, sessao, onFechar, onMudou }: { cardId: number; sessao: SessaoRito; onFechar: () => void; onMudou: () => void }) {
  const [fluxos, setFluxos] = useState<FluxoComFases[] | null>(null);
  const pessoas = usePessoas();
  useEffect(() => { fluxosApi.listar().then((r) => setFluxos(r.fluxos.filter((f) => f.ativo))).catch(() => setFluxos([])); }, []);
  return fluxos ? <CardDetalhe cardId={cardId} fluxos={fluxos} pessoas={pessoas} sessao={sessao} onFechar={onFechar} onMudou={onMudou} /> : null;
}

/** O botão da linha: cumprir/concluir, definir o prazo, abrir o cartão ou o "certo" verde. */
export function Acao({ item, concluindo, onCumprir, onAbrir, onReabrir, curto }: {
  item: Afazer; concluindo: boolean; onCumprir: (i: Afazer) => void; onAbrir: (i: Afazer) => void; curto?: boolean;
  /** só onde há espaço para "Reabrir" e para quem pode (a API confere) */
  onReabrir?: (i: Afazer) => void;
}): ReactNode {
  const reabrir = onReabrir && (
    <button type="button" className="k-reabrir" aria-label={`Reabrir: ${item.titulo}`} onClick={(e) => { e.stopPropagation(); onReabrir(item); }}>Reabrir</button>
  );
  if (item.perdido) return reabrir || null;
  if (item.feito || concluindo) {
    return (
      <>
        {item.feito && reabrir}
        <span className="k-certo" data-novo={concluindo || diaLocal(item.feito_em) === diaLocal(new Date().toISOString())} role="img" aria-label="Feito"><Check className="w-4 h-4" strokeWidth={2.6} /></span>
      </>
    );
  }
  const botao = (texto: string, acao: () => void, rotulo: string) => (
    <button type="button" className="k-cumprir" aria-label={`${rotulo}: ${item.titulo}`} title={rotulo} onClick={(e) => { e.stopPropagation(); acao(); }}>
      {texto === 'Cumprir' || texto === 'Concluir' ? <Check className="w-4 h-4" /> : null}{curto && (texto === 'Cumprir' || texto === 'Concluir') ? null : texto}
    </button>
  );
  if (item.a_conferir) return botao('Definir prazo', () => onAbrir(item), 'Definir o prazo');
  if (item.cumprir) {
    const texto = item.tipo === 'tarefa' ? 'Concluir' : 'Cumprir';
    return botao(texto, () => onCumprir(item), texto === 'Cumprir' ? 'Cumprir o prazo' : 'Concluir a tarefa');
  }
  return item.card_id ? botao('Abrir cartão', () => onAbrir(item), 'Abrir o cartão') : null;
}
