// Um quadro de trabalho: colunas por fase (arrastar ou "Mover") ou lista, com filtros e ações em massa.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  AlertCircle, Archive, ArrowRightLeft, CalendarClock, CalendarDays, Columns3, Copy, Download, FileText, FileUp, Layers, List,
  MessageCircle, MoreHorizontal, Plus, Settings, Tag, TextCursorInput, User, X, Zap,
} from 'lucide-react';
import type { SessaoRito } from '../lib/api';
import { fluxosApi, type CampoFluxo, type Card, type DetalheFluxo, type Fase, type FluxoComFases, type GrupoDuplicado } from '../lib/api-fluxos';
import { mostrarValor, prazoDoCard, reaisDe } from '../lib/fluxos';
import { diffDiasIso } from '../lib/format';
import { semaforoDoCard } from '../lib/semaforo';
import { Avatar, baixarCsv, Botao, Busca, Campo, dataBr, Modal, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';
import { EntradaCampo, type Opcao } from '../components/fluxos/CamposFormulario';
import { CardDetalhe } from '../components/fluxos/CardDetalhe';
import { mensagem, MoverCard, NovoCard } from '../components/fluxos/Modais';
import { MenuSuspenso } from '../components/fluxos/MenuSuspenso';
import { COR_PADRAO, FaseModal } from '../components/fluxos/FaseModal';
import type { AbaConfig } from './FluxoConfig';

const POR_COLUNA = 30;
const FILTROS_VAZIOS: Record<string, string> = {};

interface ColunaCards { cards: Card[]; quantidade: number; soma?: number }

function PrazoPilula({ card, conclusao, perda }: { card: Card; conclusao?: boolean; perda?: boolean }) {
  const prazo = prazoDoCard(card);
  if (!prazo) return null;
  const s = semaforoDoCard(diffDiasIso(prazo), { conclusao, perda });
  return <Pilula tom={s.tom} completo={s.completo}>{s.rotulo}</Pilula>;
}

function somaEmTexto(soma: number | undefined, campo: CampoFluxo | undefined) {
  if (soma === undefined || !campo) return '';
  return campo.tipo === 'moeda' ? reaisDe(soma) : soma.toLocaleString('pt-BR');
}

export function PaginaFluxo({ id, fluxos, pessoas, sessao, onConfigurar, onMudouQuadros }: {
  id: number; fluxos: FluxoComFases[]; pessoas: Opcao[]; sessao: SessaoRito; onConfigurar: (aba?: AbaConfig, fase?: number) => void; onMudouQuadros: () => void;
}) {
  const [detalhe, setDetalhe] = useState<DetalheFluxo | null>(null);
  const [colunas, setColunas] = useState<Record<number, ColunaCards>>({});
  const [lista, setLista] = useState<{ cards: Card[]; quantidade: number }>({ cards: [], quantidade: 0 });
  const [visao, setVisao] = useState<'kanban' | 'lista'>('kanban');
  const [texto, setTexto] = useState('');
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [editarFase, setEditarFase] = useState<Fase | 'nova' | null>(null);
  const [arquivados, setArquivados] = useState(false);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState<number | null>(null);
  const [novo, setNovo] = useState(false);
  const [mover, setMover] = useState<{ card: Card; fase?: number } | null>(null);
  const [alvo, setAlvo] = useState<number | null>(null);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [duplicados, setDuplicados] = useState<GrupoDuplicado[] | null>(null);
  const [importar, setImportar] = useState(false);
  const quadroRef = useRef<HTMLDivElement>(null);
  const arrastou = useRef(false);
  const pedido = useRef(0);
  const podeConfigurar = sessao.permissoes.advogado;

  const parametros = useCallback((extra: Record<string, string>) => {
    const p = new URLSearchParams(extra);
    if (texto.trim()) p.set('texto', texto.trim());
    for (const [k, v] of Object.entries(filtros)) if (v) p.set(k, v);
    if (arquivados) p.set('arquivados', '1');
    return p;
  }, [texto, filtros, arquivados]);

  /** quantas páginas já abertas em cada fase ("ver mais") */
  const paginas = useRef<Record<number, number>>({});
  const carregar = useCallback(async () => {
    const meu = ++pedido.current;
    try {
      const d = await fluxosApi.detalhe(id);
      if (meu !== pedido.current) return;
      setDetalhe(d);
      if (visao === 'kanban' && !arquivados) {
        const pares = await Promise.all(d.fases.filter((f) => f.ativo).map(async (f) => {
          const limite = String(POR_COLUNA * (paginas.current[f.id] || 1));
          return [f.id, await fluxosApi.cards(id, parametros({ fase: String(f.id), limite }))] as const;
        }));
        if (meu === pedido.current) setColunas(Object.fromEntries(pares));
      } else {
        const r = await fluxosApi.cards(id, parametros({ limite: '1000' }));
        if (meu === pedido.current) setLista(r);
      }
      if (meu === pedido.current) setErro('');
    } catch (e) { if (meu === pedido.current) setErro(mensagem(e)); }
  }, [id, visao, arquivados, parametros]);

  useEffect(() => {
    const t = window.setTimeout(carregar, 250);
    return () => window.clearTimeout(t);
  }, [carregar]);
  useEffect(() => { setMarcados(new Set()); }, [visao, arquivados, filtros, texto]);

  const atualizar = useCallback(() => { carregar(); onMudouQuadros(); }, [carregar, onMudouQuadros]);

  const campos = useMemo(() => new Map((detalhe?.campos || []).map((c) => [c.chave, c])), [detalhe]);
  const nomes = useMemo(() => new Map(pessoas.map((p) => [p.id, p.nome])), [pessoas]);

  useLayoutEffect(() => {
    const ajustar = () => {
      const q = quadroRef.current;
      if (q) q.style.height = `${Math.max(360, window.innerHeight - (q.getBoundingClientRect().top + window.scrollY) - 8)}px`;
    };
    ajustar();
    window.addEventListener('resize', ajustar);
    return () => window.removeEventListener('resize', ajustar);
  });

  if (!detalhe) return erro ? <p className="k-modal-erro">{erro}</p> : <p>Carregando…</p>;
  const { fluxo } = detalhe;
  const fases = detalhe.fases.filter((f) => f.ativo);
  const noLayout = (fluxo.config.layout_card?.campos || []).map((c) => campos.get(c)).filter((c): c is CampoFluxo => !!c).slice(0, 3);
  const campoValor = campos.get(fluxo.config.campo_valor || '');
  const emLista = visao === 'lista' || arquivados;
  const valorDe = (card: Card, campo: CampoFluxo) => mostrarValor(campo, card.valores[campo.chave], { pessoas: nomes, cliente: card.cliente_nome });

  /** muda o cartão de coluna na tela na hora; a gravação vem depois */
  function moverNaTela(card: Card, para: number) {
    setColunas((cols) => {
      const origem = cols[card.fase_id];
      const destino = cols[para];
      if (!origem || !destino) return cols;
      const valor = typeof card.valores[fluxo.config.campo_valor || ''] === 'number' ? Number(card.valores[fluxo.config.campo_valor || '']) : 0;
      const somar = (c: ColunaCards, n: number) => (c.soma === undefined ? undefined : c.soma + n);
      return {
        ...cols,
        [card.fase_id]: { cards: origem.cards.filter((c) => c.id !== card.id), quantidade: origem.quantidade - 1, soma: somar(origem, -valor) },
        [para]: { cards: [{ ...card, fase_id: para, vence_na_fase_em: null, formulario_pendente: false }, ...destino.cards], quantidade: destino.quantidade + 1, soma: somar(destino, valor) },
      };
    });
  }

  /** soltar numa fase: move direto; se a API pedir algo (obrigatório ou motivo), o cartão volta e abre o formulário */
  async function soltar(card: Card, faseId: number) {
    if (card.fase_id === faseId) return;
    if (fluxo.config.fases_perda?.includes(faseId)) { setMover({ card, fase: faseId }); return; }
    pedido.current += 1; // uma carga antiga não pode desfazer o que está na tela
    moverNaTela(card, faseId);
    setErro('');
    try {
      await fluxosApi.mover(card.id, { fase_id: faseId });
      atualizar();
    } catch (e) {
      await carregar();
      if ((e as { dados?: { faltando?: string[] } }).dados?.faltando) setMover({ card, fase: faseId });
      else setErro(mensagem(e));
    }
  }

  /** o cartão acompanha o mouse (no celular o toque rola a tela: lá se usa o botão "Mover") */
  function segurar(e: PointerEvent<HTMLDivElement>, card: Card) {
    arrastou.current = false;
    if (e.button !== 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('button')) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const inicio = { x: e.clientX, y: e.clientY };
    const ponto = { ...inicio };
    let copia: HTMLElement | null = null;
    let alvoAtual: number | null = null;
    let quadro = 0;
    const posicionar = () => {
      if (!copia) return;
      copia.style.transform = `translate(${ponto.x - inicio.x}px, ${ponto.y - inicio.y}px) rotate(2deg)`;
      const coluna = document.elementFromPoint(ponto.x, ponto.y)?.closest<HTMLElement>('[data-fase]');
      alvoAtual = coluna ? Number(coluna.dataset.fase) : null;
      setAlvo(alvoAtual);
    };
    // perto da borda, o quadro rola sozinho
    const rolar = () => {
      const q = quadroRef.current;
      if (q) {
        const b = q.getBoundingClientRect();
        const passo = ponto.x > b.right - 70 ? 14 : ponto.x < b.left + 70 ? -14 : 0;
        if (passo) { const antes = q.scrollLeft; q.scrollLeft += passo; if (q.scrollLeft !== antes) posicionar(); }
      }
      quadro = requestAnimationFrame(rolar);
    };
    const andar = (ev: globalThis.PointerEvent) => {
      ponto.x = ev.clientX; ponto.y = ev.clientY;
      if (!copia) {
        if (Math.hypot(ponto.x - inicio.x, ponto.y - inicio.y) < 5) return;
        arrastou.current = true;
        copia = el.cloneNode(true) as HTMLElement;
        copia.classList.add('fx-fantasma');
        Object.assign(copia.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
        el.parentElement!.appendChild(copia); // no mesmo lugar, para manter as cores das etiquetas
        el.classList.add('fx-origem');
        document.body.classList.add('fx-arrastando');
        quadro = requestAnimationFrame(rolar);
      }
      posicionar();
    };
    const terminar = (ev: Event) => {
      window.removeEventListener('pointermove', andar);
      window.removeEventListener('pointerup', terminar);
      window.removeEventListener('pointercancel', terminar);
      window.removeEventListener('keydown', tecla);
      cancelAnimationFrame(quadro);
      const moveu = !!copia;
      copia?.remove();
      el.classList.remove('fx-origem');
      document.body.classList.remove('fx-arrastando');
      setAlvo(null);
      if (moveu && ev.type === 'pointerup' && alvoAtual) soltar(card, alvoAtual);
    };
    const tecla = (ev: KeyboardEvent) => { if (ev.key === 'Escape') terminar(ev); };
    window.addEventListener('pointermove', andar);
    window.addEventListener('pointerup', terminar);
    window.addEventListener('pointercancel', terminar);
    window.addEventListener('keydown', tecla);
  }

  async function emMassa(rotulo: string, f: (cardId: number) => Promise<unknown>) {
    if (!window.confirm(`${rotulo}: ${marcados.size} cartão(ões). Confirmar?`)) return;
    const falhas: string[] = [];
    for (const card of lista.cards.filter((c) => marcados.has(c.id))) {
      try { await f(card.id); } catch (e) { falhas.push(`${card.titulo}: ${mensagem(e)}`); }
    }
    setMarcados(new Set());
    atualizar();
    if (falhas.length) window.alert(`Não deu certo em ${falhas.length}:\n${falhas.slice(0, 10).join('\n')}`);
  }

  function exportar() {
    const extras = (detalhe?.campos || []).filter((c) => c.ativo && lista.cards.some((card) => card.valores[c.chave] !== undefined));
    baixarCsv(`${fluxo.nome}.csv`, ['titulo', 'fase', 'responsavel', 'tags', 'prazo', ...extras.map((c) => c.rotulo)],
      lista.cards.map((c) => [c.titulo, c.fase_nome, c.responsavel_nome, c.tags.join('|'), c.prazo ? dataBr(c.prazo) : '',
        // o que vier começando com = + - @ é texto, nunca fórmula da planilha
        ...extras.map((x) => (c.valores[x.chave] === undefined ? '' : valorDe(c, x)))]
        .map((v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v))));
  }

  const desfecho = (faseId: number) => ({
    conclusao: detalhe.fases.find((f) => f.id === faseId)?.conclusao, perda: fluxo.config.fases_perda?.includes(faseId),
  });

  const colunasTabela: Coluna<Card>[] = [
    { id: 'sel', titulo: '', largura: 36, celula: (c) => (
      <input type="checkbox" aria-label={`Selecionar ${c.titulo}`} checked={marcados.has(c.id)} onClick={(e) => e.stopPropagation()}
        onChange={(e) => setMarcados((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} />) },
    { id: 'titulo', titulo: 'Título', celula: (c) => c.titulo, ordem: (c) => c.titulo },
    { id: 'fase', titulo: 'Fase', celula: (c) => c.fase_nome, ordem: (c) => fases.findIndex((f) => f.id === c.fase_id) },
    { id: 'resp', titulo: 'Responsável', celula: (c) => c.responsavel_nome || '—', ordem: (c) => c.responsavel_nome || '' },
    { id: 'prazo', titulo: 'Prazo', celula: (c) => <PrazoPilula card={c} {...desfecho(c.fase_id)} />, ordem: (c) => prazoDoCard(c) || '9999' },
    ...noLayout.map((campo): Coluna<Card> => ({ id: campo.chave, titulo: campo.rotulo, celula: (c) => valorDe(c, campo), ordem: (c) => valorDe(c, campo) })),
    { id: 'atualizado', titulo: 'Atualizado', celula: (c) => new Date(c.atualizado_em).toLocaleDateString('pt-BR'), ordem: (c) => c.atualizado_em },
  ];

  const filtro = (chave: string, v: string) => setFiltros((f) => ({ ...f, [chave]: v }));
  const nFiltros = Object.values(filtros).filter(Boolean).length;
  const datas = (chave: string, rotulo: string) => (
    <Campo rotulo={rotulo}><input className="k-input" type="date" value={filtros[chave] || ''} onChange={(e) => filtro(chave, e.target.value)} /></Campo>
  );
  const periodo = (p: string) => [filtros[`${p}_de`] && `de ${dataBr(filtros[`${p}_de`])}`, filtros[`${p}_ate`] && `até ${dataBr(filtros[`${p}_ate`])}`]
    .filter(Boolean).join(' ') || undefined;
  const campoFiltro = campos.get((Object.keys(filtros).find((k) => k.startsWith('campo.')) || '').slice(6));

  return (
    <>
      <Topo titulo={fluxo.nome} sub={fluxo.descricao || undefined} acoes={(
        <>
          <Botao escuro icone={Plus} onClick={() => setNovo(true)} disabled={!fluxo.ativo || !fases.length}>Novo</Botao>
        </>
      )} />

      {/* tudo à vista: como ver e o que configurar */}
      <nav className="fx-nav" aria-label="Visualização e configuração do quadro">
        {([['kanban', 'Quadro', Columns3], ['lista', 'Lista', List], ['arquivados', 'Arquivados', Archive]] as const).map(([v, rotulo, Icone]) => {
          const ativo = v === (arquivados ? 'arquivados' : visao);
          return (
            <button key={v} type="button" data-ativo={ativo} aria-pressed={ativo}
              onClick={() => { setArquivados(v === 'arquivados'); if (v !== 'arquivados') setVisao(v); }}>
              <Icone className="w-4 h-4" strokeWidth={1.8} />{rotulo}
            </button>
          );
        })}
        {podeConfigurar && (
          <>
            <i aria-hidden />
            {([['formularios', 'Formulários', FileText], ['fases', 'Fases', Layers], ['movimentos', 'Movimentos', ArrowRightLeft],
              ['campos', 'Campos', TextCursorInput], ['automacoes', 'Automações', Zap], ['geral', 'Ajustes', Settings]] as const).map(([v, rotulo, Icone]) => (
                <button key={v} type="button" onClick={() => onConfigurar(v)}><Icone className="w-4 h-4" strokeWidth={1.8} />{rotulo}</button>
            ))}
          </>
        )}
        <span className="fx-fim" />
        <button type="button" onClick={() => fluxosApi.duplicados(id).then((r) => setDuplicados(r.grupos)).catch((e) => setErro(mensagem(e)))}>
          <Copy className="w-4 h-4" strokeWidth={1.8} />Duplicados
        </button>
        {sessao.usuario.papel === 'dono' && <button type="button" onClick={() => setImportar(true)}><FileUp className="w-4 h-4" strokeWidth={1.8} />Importar</button>}
        {emLista && <button type="button" onClick={exportar} disabled={!lista.cards.length}><Download className="w-4 h-4" strokeWidth={1.8} />Exportar</button>}
      </nav>

      <div className="fx-filtros" role="group" aria-label="Busca e filtros">
        <Busca valor={texto} onChange={setTexto} placeholder="Buscar neste quadro…" />
        <MenuSuspenso rotulo="Responsável" icone={User} valor={pessoas.find((p) => String(p.id) === filtros.responsavel)?.nome}>
          {(fechar) => [{ id: '', nome: 'Todos' }, ...pessoas].map((p) => (
            <button key={p.id} type="button" className="fx-opcao" data-ativo={(filtros.responsavel || '') === String(p.id)}
              onClick={() => { filtro('responsavel', String(p.id)); fechar(); }}>{p.nome}</button>
          ))}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Prazo" icone={CalendarClock} valor={periodo('prazo')}>
          {() => (
            <>
              {datas('prazo_de', 'Prazo do cartão a partir de')}
              {datas('prazo_ate', 'Até')}
            </>
          )}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Data" icone={CalendarDays} valor={periodo('criado') || periodo('atualizado')}>
          {() => (
            <>
              {datas('criado_de', 'Criado a partir de')}
              {datas('criado_ate', 'Criado até')}
              {datas('atualizado_de', 'Atualizado a partir de')}
              {datas('atualizado_ate', 'Atualizado até')}
            </>
          )}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Etiquetas" icone={Tag} valor={filtros.tags}>
          {() => <Campo rotulo="Etiquetas (separe por vírgula)"><input className="k-input" autoFocus value={filtros.tags || ''} onChange={(e) => filtro('tags', e.target.value)} /></Campo>}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Campos" icone={TextCursorInput} valor={campoFiltro?.rotulo}>
          {() => (
            <>
              <Campo rotulo="Campo">
                <select value={campoFiltro?.chave || ''} onChange={(e) => setFiltros((f) => ({
                  ...Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith('campo.'))), ...(e.target.value ? { [`campo.${e.target.value}`]: '' } : {}),
                }))}>
                  <option value="">—</option>
                  {detalhe.campos.filter((c) => c.ativo && c.tipo !== 'arquivo').map((c) => <option key={c.id} value={c.chave}>{c.rotulo}</option>)}
                </select>
              </Campo>
              {campoFiltro && (
                <div className="k-campo"><span>Igual a</span>
                  {campoFiltro.tipo === 'declaracao'
                    ? <select className="k-input" value={filtros[`campo.${campoFiltro.chave}`] || ''} onChange={(e) => filtro(`campo.${campoFiltro.chave}`, e.target.value)}><option value="">—</option><option value="true">Sim</option><option value="false">Não</option></select>
                    : <EntradaCampo key={campoFiltro.chave} campo={['lista_verificacao', 'checklist_horizontal'].includes(campoFiltro.tipo) ? { ...campoFiltro, tipo: 'selecao' } : campoFiltro.tipo === 'tag' ? { ...campoFiltro, tipo: 'texto_curto' } : campoFiltro}
                        valor={filtros[`campo.${campoFiltro.chave}`] || ''} pessoas={pessoas} onChange={(v) => filtro(`campo.${campoFiltro.chave}`, v === null ? '' : String(v))} />}
                </div>
              )}
            </>
          )}
        </MenuSuspenso>
        {nFiltros > 0 && <button type="button" className="fx-limpar" onClick={() => setFiltros(FILTROS_VAZIOS)}><X className="w-3.5 h-3.5" />Limpar filtros</button>}
      </div>

      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {!fases.length && <Vazio titulo="Este quadro ainda não tem fases">{podeConfigurar && <Botao onClick={() => onConfigurar('fases')}>Criar as fases</Botao>}</Vazio>}

      {emLista ? (
        <>
          {marcados.size > 0 && (
            <div className="fx-barra">
              <b>{marcados.size} selecionado(s)</b>
              {!arquivados && (
                <select className="k-select" value="" aria-label="Mover selecionados" onChange={(e) => {
                  const fase = Number(e.target.value);
                  if (fase) emMassa('Mover de fase', (c) => fluxosApi.mover(c, { fase_id: fase }));
                }}>
                  <option value="">Mover para…</option>{fases.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              )}
              {!arquivados && (
                <select className="k-select" value="" aria-label="Atribuir selecionados" onChange={(e) => {
                  const resp = Number(e.target.value);
                  if (resp) emMassa('Trocar o responsável', (c) => fluxosApi.editarCard(c, { responsavel_id: resp }));
                }}>
                  <option value="">Atribuir a…</option>{pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              )}
              <Botao onClick={() => emMassa(arquivados ? 'Desarquivar' : 'Arquivar', (c) => fluxosApi.arquivar(c, !arquivados))}>{arquivados ? 'Desarquivar' : 'Arquivar'}</Botao>
              <Botao onClick={() => setMarcados(new Set())}>Limpar seleção</Botao>
            </div>
          )}
          {lista.quantidade > lista.cards.length && <p className="k-campo-dica">Mostrando {lista.cards.length} de {lista.quantidade}. Use os filtros para ver o restante.</p>}
          <div className="fx-barra">
            <Botao onClick={() => setMarcados(new Set(lista.cards.map((c) => c.id)))} disabled={!lista.cards.length}>Selecionar todos</Botao>
          </div>
          <Tabela colunas={colunasTabela} linhas={lista.cards} chave={(c) => c.id} onLinha={(c) => setAberto(c.id)} porPagina={20}
            reiniciarCom={`${texto}|${arquivados}|${JSON.stringify(filtros)}`} rotulo="cartões" />
        </>
      ) : (
        <div className="fx-colunas" ref={quadroRef}>
          {fases.map((f) => {
            const col = colunas[f.id];
            return (
              <section key={f.id} className="fx-coluna" data-alvo={alvo === f.id} aria-label={f.nome} data-fase={f.id}
                style={{ '--fase': f.cor || COR_PADRAO } as CSSProperties}>
                <div className="fx-coluna-cab">
                  <i />
                  <span className="truncate" title={f.descricao || f.nome}>{f.nome}</span>
                  <small>{col?.quantidade ?? '—'}</small>
                  {podeConfigurar && (
                    <>
                      <button type="button" title="Configurar o formulário desta fase" aria-label={`Formulário da fase ${f.nome}`}
                        onClick={() => onConfigurar('formularios', f.id)}><Settings className="w-4 h-4" /></button>
                      <button type="button" title="Editar a fase" aria-label={`Editar a fase ${f.nome}`}
                        onClick={() => setEditarFase(f)}><MoreHorizontal className="w-4 h-4" /></button>
                    </>
                  )}
                </div>
                {col?.soma !== undefined && campoValor && <div className="fx-soma">{somaEmTexto(col.soma, campoValor)}</div>}
                <div className="fx-coluna-corpo">
                  {col?.cards.map((c) => (
                    <div key={c.id} className="fx-card" role="button" tabIndex={0} draggable={false}
                      onPointerDown={(e) => segurar(e, c)}
                      onClick={() => { if (!arrastou.current) setAberto(c.id); }} onKeyDown={(e) => { if (e.key === 'Enter') setAberto(c.id); }}>
                      <b>{c.titulo}</b>
                      {noLayout.length > 0 && (
                        <dl>{noLayout.filter((x) => c.valores[x.chave] !== undefined).map((x) => <div key={x.chave}><dt>{x.rotulo}:</dt><dd>{valorDe(c, x)}</dd></div>)}</dl>
                      )}
                      {(c.tags.length > 0 || c.formulario_pendente || prazoDoCard(c)) && (
                        <div className="fx-linha">
                          <PrazoPilula card={c} {...desfecho(c.fase_id)} />
                          {c.formulario_pendente && <Pilula tom="alerta"><AlertCircle className="w-3 h-3 inline" /> Formulário pendente</Pilula>}
                          {c.tags.map((t) => <Pilula key={t} tom="suave" semPonto>{t}</Pilula>)}
                        </div>
                      )}
                      <div className="fx-linha">
                        {c.responsavel_nome && <span title={c.responsavel_nome}><Avatar nome={c.responsavel_nome} tamanho={24} /></span>}
                        {c.conversa_id && <MessageCircle className="w-4 h-4" aria-label="Tem conversa no WhatsApp" />}
                        <button type="button" className="k-pilula fx-fim" data-sem-ponto="true" onClick={(e) => { e.stopPropagation(); setMover({ card: c }); }}>Mover</button>
                      </div>
                    </div>
                  ))}
                  {col && col.quantidade > col.cards.length && (
                    <Botao onClick={() => { paginas.current[f.id] = (paginas.current[f.id] || 1) + 1; carregar(); }}>Ver mais ({col.quantidade - col.cards.length})</Botao>
                  )}
                </div>
              </section>
            );
          })}
          {podeConfigurar && fases.length > 0 && <button type="button" className="fx-nova-fase" onClick={() => setEditarFase('nova')}><Plus className="w-4 h-4" />Nova fase</button>}
        </div>
      )}

      {editarFase && <FaseModal detalhe={detalhe} fase={editarFase === 'nova' ? null : editarFase} onFechar={() => setEditarFase(null)}
        onSalva={() => { setEditarFase(null); atualizar(); }} />}
      {novo && <NovoCard detalhe={detalhe} pessoas={pessoas} onFechar={() => setNovo(false)} onCriado={() => { setNovo(false); atualizar(); }} />}
      {mover && <MoverCard detalhe={detalhe} card={mover.card} faseInicial={mover.fase} pessoas={pessoas}
        onFechar={() => setMover(null)} onMovido={() => { setMover(null); atualizar(); }} />}
      {aberto && <CardDetalhe cardId={aberto} fluxos={fluxos} pessoas={pessoas} sessao={sessao} onFechar={() => setAberto(null)} onMudou={atualizar} />}
      {duplicados && (
        <Modal titulo="Possíveis duplicados" sub="Mesmo título, telefone ou CPF/CNPJ neste quadro" onFechar={() => setDuplicados(null)} largura={620}>
          {!duplicados.length && <Vazio titulo="Nenhum duplicado encontrado" />}
          {duplicados.map((g) => (
            <div key={`${g.por}:${g.valor}`} className="fx-item"><div>
              <small>Mesmo {g.por === 'titulo' ? 'título' : g.por === 'telefone' ? 'telefone' : 'CPF/CNPJ'}: {g.valor}</small>
              <div className="fx-linha">{g.cards.map((c) => <Botao key={c.id} onClick={() => { setDuplicados(null); setAberto(c.id); }}>{c.titulo}</Botao>)}</div>
            </div></div>
          ))}
        </Modal>
      )}
      {importar && <Importar id={id} onFechar={() => setImportar(false)} onImportado={atualizar} />}
    </>
  );
}

/** Planilha CSV: primeiro confere (não grava nada) e só depois importa. */
function Importar({ id, onFechar, onImportado }: { id: number; onFechar: () => void; onImportado: () => void }) {
  const [csv, setCsv] = useState('');
  const [conferido, setConferido] = useState<string>('');
  const [aviso, setAviso] = useState('');
  const [erros, setErros] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(simular: boolean) {
    setOcupado(true);
    setErros([]);
    try {
      const r = await fluxosApi.importar(id, csv, simular);
      if (simular) {
        setConferido(csv);
        setAviso(`Conferido: ${r.linhas} linha(s) prontas para importar${r.possiveis_duplicados ? `, ${r.possiveis_duplicados} possivelmente repetida(s)` : ''}.`);
      } else {
        setConferido('');
        setAviso(`${r.importados} cartão(ões) importado(s).`);
        onImportado();
      }
    } catch (e) {
      const linhas = (e as { dados?: { erros?: Array<{ linha: number; erro: string }> } }).dados?.erros || [];
      setErros([mensagem(e), ...linhas.slice(0, 20).map((x) => `Linha ${x.linha}: ${x.erro}`)]);
      setAviso('');
    }
    setOcupado(false);
  }
  return (
    <Modal titulo="Importar planilha" sub="Arquivo CSV com uma coluna “titulo”. Outras colunas: fase, responsavel (e-mail), tags (separadas por |), prazo e o nome de cada campo."
      onFechar={onFechar} largura={620}>
      <div className="k-form">
        <input type="file" accept=".csv,text/csv" onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) { setCsv(await f.text()); setConferido(''); setAviso(''); setErros([]); }
        }} />
        {aviso && <p className="k-texto-ok" role="status">{aviso}</p>}
        {erros.map((x, n) => <p key={n} className="k-texto-urgente">{x}</p>)}
        <div className="k-modal-rodape">
          <Botao onClick={onFechar}>Fechar</Botao>
          <Botao disabled={!csv || ocupado} onClick={() => enviar(true)}>Conferir</Botao>
          <Botao escuro disabled={!csv || conferido !== csv || ocupado} onClick={() => enviar(false)}>Importar</Botao>
        </div>
      </div>
    </Modal>
  );
}
