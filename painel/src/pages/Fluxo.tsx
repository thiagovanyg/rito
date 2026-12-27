// Um quadro de trabalho: colunas por fase (arrastar ou a seta do cartão) ou lista, com filtros e ações em massa.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from 'react';
import {
  Archive, ArrowRightLeft, ArrowUpDown, CalendarClock, CalendarDays, Check, Columns3, Copy, Download, Eye, EyeOff, FileText,
  ChevronDown, FileUp, Layers, List, MoreHorizontal, Plus, Settings, SlidersHorizontal, Tag, TextCursorInput, User, X, Zap,
} from 'lucide-react';
import type { SessaoRito } from '../lib/api';
import { fluxosApi, type CampoFluxo, type Card, type DetalheFluxo, type Fase, type FluxoComFases, type GrupoDuplicado } from '../lib/api-fluxos';
import { mostrarValor, prazoQueVale } from '../lib/fluxos';
import { diffDiasIso, hojeIso, fusoDoEscritorio } from '../lib/format';
import { TOM_DA_COR } from '../lib/semaforo';
import { adiados } from '../lib/adiados';
import { moverComDesfazer, SEM_CONFERENCIA } from '../lib/mover-cartao';
import {
  aplicarMudancas, corDaFase, destinos, escondidasSalvas, ORDENS, ordemSalva, parteDoCartao, prazoNoCartao, proximaFase, tarefaNoCartao,
  salvarEscondidas, salvarOrdem, type Coluna as ColunaCards, type Mudanca, type Ordem,
} from '../lib/quadros-cartao';
import { AvisoErro, baixarCsv, Botao, Busca, Campo, dataBr, Modal, Pilula, Tabela, Topo, Vazio, type Coluna, Blocos } from '../ui/kit';
import { EsqueletoQuadro } from '../components/fluxos/EsqueletoQuadro';
import { CartaoQuadro, type LinhaDoCartao } from '../components/fluxos/CartaoQuadro';
import { EntradaCampo, type Opcao } from '../components/fluxos/CamposFormulario';
import { CardDetalhe } from '../components/fluxos/CardDetalhe';
import { mensagem, MoverCard, NovoCard } from '../components/fluxos/Modais';
import { MenuSuspenso } from '../components/fluxos/MenuSuspenso';
import { FaseModal } from '../components/fluxos/FaseModal';
import type { AbaConfig } from './FluxoConfig';
import { abrirItem, fecharItem, useItem } from '../lib/endereco';
import { avisar, confirmar } from '../ui/perguntas';

const POR_COLUNA = 30;
const FILTROS_VAZIOS: Record<string, string> = {};

function PrazoPilula({ card, conclusao, perda }: { card: Card; conclusao?: boolean; perda?: boolean }) {
  const prazo = prazoQueVale(card);
  const s = prazoNoCartao(prazo ? diffDiasIso(prazo) : null, card, { conclusao, perda });
  if (!s) return null;
  return <Pilula tom={TOM_DA_COR[s.cor]} completo={s.completo}>{s.texto}</Pilula>;
}

export function PaginaFluxo({ id, fluxos, pessoas, sessao, onConfigurar, onMudouQuadros }: {
  id: number; fluxos: FluxoComFases[]; pessoas: Opcao[]; sessao: SessaoRito; onConfigurar: (aba?: AbaConfig, fase?: number) => void; onMudouQuadros: () => void;
}) {
  const [detalhe, setDetalhe] = useState<DetalheFluxo | null>(null);
  /** fase sem entrada = carregando; 'erro' = não deu para ler (nunca aparece como vazia) */
  const [colunas, setColunas] = useState<Record<number, ColunaCards | 'erro'>>({});
  /** null = carregando */
  const [lista, setLista] = useState<{ cards: Card[]; quantidade: number } | null>(null);
  const [ordem, setOrdem] = useState<Ordem>(() => ordemSalva(sessao.usuario.id, id));
  const [escondidas, setEscondidas] = useState<number[]>(() => escondidasSalvas(sessao.usuario.id, id));
  const { fila } = useSyncExternalStore(adiados.assinar, adiados.estado);
  const [visao, setVisao] = useState<'kanban' | 'lista'>('kanban');
  const [opcoes, setOpcoes] = useState(false); // celular: como ver, configurar, busca e filtros ficam recolhidos
  const [texto, setTexto] = useState('');
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS);
  const [editarFase, setEditarFase] = useState<Fase | 'nova' | null>(null);
  const [arquivados, setArquivados] = useState(false);
  const [erro, setErro] = useState(''); // não carregou: cabe tentar de novo
  const [recusa, setRecusa] = useState(''); // a API não deixou: repetir não adianta
  const aberto = useItem('cartao'); // o cartão aberto fica no endereço (?cartao=ID)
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
    const p = new URLSearchParams({ ordem, ...extra });
    if (texto.trim()) p.set('texto', texto.trim());
    for (const [k, v] of Object.entries(filtros)) if (v) p.set(k, v);
    if (arquivados) p.set('arquivados', '1');
    return p;
  }, [texto, filtros, arquivados, ordem]);

  /** quantas páginas já abertas em cada fase ("ver mais") */
  const paginas = useRef<Record<number, number>>({});
  const carregar = useCallback(async () => {
    const meu = ++pedido.current;
    try {
      const d = await fluxosApi.detalhe(id);
      if (meu !== pedido.current) return;
      setDetalhe(d);
      if (visao === 'kanban' && !arquivados) {
        const ativas = d.fases.filter((f) => f.ativo);
        const respostas = await Promise.allSettled(ativas.map((f) => {
          const limite = String(POR_COLUNA * (paginas.current[f.id] || 1));
          return fluxosApi.cards(id, parametros({ fase: String(f.id), limite }));
        }));
        if (meu !== pedido.current) return;
        setColunas(Object.fromEntries(respostas.map((r, n) => [ativas[n].id, r.status === 'fulfilled' ? r.value : 'erro'])));
        const falha = respostas.find((r) => r.status === 'rejected');
        setErro(falha ? mensagem(falha.reason) : '');
      } else {
        const r = await fluxosApi.cards(id, parametros({ limite: '1000' }));
        if (meu === pedido.current) { setLista(r); setErro(''); }
      }
    } catch (e) {
      // o que estava na tela pode estar velho: melhor avisar do que mostrar como se estivesse em dia
      if (meu === pedido.current) { setErro(mensagem(e)); setColunas({}); setLista(null); }
    }
  }, [id, visao, arquivados, parametros]);

  useEffect(() => {
    const t = window.setTimeout(carregar, 250);
    return () => window.clearTimeout(t);
  }, [carregar]);
  useEffect(() => { setMarcados(new Set()); setLista(null); }, [visao, arquivados, filtros, texto]);

  const atualizar = useCallback(() => { carregar(); onMudouQuadros(); }, [carregar, onMudouQuadros]);
  // depois de cada gravação que esperava o "Desfazer"; saindo do quadro, o que esperava é gravado
  useEffect(() => adiados.aoGravar(() => { onMudouQuadros(); return carregar(); }), [carregar, onMudouQuadros]);
  useEffect(() => () => { void adiados.gravarTudo(); }, []);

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

  if (!detalhe) {
    return erro
      ? <div className="k-modal-erro" role="alert">{erro} <Botao onClick={() => { setErro(''); void carregar(); }}>Tentar de novo</Botao></div>
      : <EsqueletoQuadro nome={fluxos.find((f) => f.id === id)?.nome} />;
  }
  const { fluxo } = detalhe;
  const fases = detalhe.fases.filter((f) => f.ativo);
  const noLayout = (fluxo.config.layout_card?.campos || []).map((c) => campos.get(c)).filter((c): c is CampoFluxo => !!c).slice(0, 3);
  const campoValor = campos.get(fluxo.config.campo_valor || '');
  const emLista = visao === 'lista' || arquivados;
  const valorDe = (card: Card, campo: CampoFluxo) => mostrarValor(campo, card.valores[campo.chave], { pessoas: nomes, cliente: card.cliente_nome });
  const ehPerda = (faseId: number) => !!fluxo.config.fases_perda?.includes(faseId);
  const ehFinal = (faseId: number) => ehPerda(faseId) || !!detalhe.fases.find((f) => f.id === faseId)?.conclusao;

  // o que ainda está nos 5 segundos do "Desfazer" já aparece no lugar novo
  const esperando: Mudanca[] = fila.flatMap((a) => a.mudancas).filter((m) => m.card.fluxo_id === id);
  const vistas = aplicarMudancas(colunas, esperando, hojeIso(), {
    fechada: ehFinal,
    valorDe: (c) => (typeof c.valores[fluxo.config.campo_valor || ''] === 'number' ? Number(c.valores[fluxo.config.campo_valor || '']) : 0),
  });
  const naLista = (lista?.cards || []).flatMap((c) => {
    const m = esperando.find((x) => x.card.id === c.id);
    if (m?.arquivar && !arquivados) return [];
    const fase = m?.para ? fases.find((f) => f.id === m.para) : undefined;
    return [fase ? { ...c, fase_id: fase.id, fase_nome: fase.nome } : c];
  });

  async function abrir(cardId: number) {
    setRecusa('');
    await adiados.gravarDoCartao(cardId);
    abrirItem('cartao', cardId);
  }

  /** move com "Desfazer"; se a API pedir algo (obrigatório ou motivo), abre o formulário */
  async function moverPara(card: Card, faseId: number) {
    if (card.fase_id === faseId) return;
    if (ehPerda(faseId)) { setMover({ card, fase: faseId }); return; }
    setRecusa('');
    try {
      await moverComDesfazer(card, fases.find((f) => f.id === faseId)!);
    } catch (e) {
      if ((e as { dados?: { faltando?: string[] } }).dados?.faltando) setMover({ card, fase: faseId });
      else setRecusa(mensagem(e));
    }
  }

  /** o cartão acompanha o mouse (no celular o toque rola a tela: lá se usa a seta do cartão) */
  function segurar(e: PointerEvent<HTMLDivElement>, card: Card) {
    arrastou.current = false;
    if (e.button !== 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('button')) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const inicio = { x: e.clientX, y: e.clientY };
    const ponto = { ...inicio };
    const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
        copia.setAttribute('aria-hidden', 'true');
        Object.assign(copia.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
        document.body.appendChild(copia); // fora da coluna, que corta o que passa da borda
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
      document.body.classList.remove('fx-arrastando');
      setAlvo(null);
      if (!copia) return;
      const solta = copia;
      const mudou = ev.type === 'pointerup' && !!alvoAtual && alvoAtual !== card.fase_id;
      const fim = () => { solta.remove(); el.classList.remove('fx-origem'); };
      if (semMovimento) fim();
      else if (mudou) {
        el.classList.remove('fx-origem');
        solta.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).finished.then(fim, fim);
      } else {
        // soltou fora ou na mesma fase: o cartão volta deslizando para o lugar
        const volta = el.getBoundingClientRect();
        solta.animate([{ transform: solta.style.transform }, { transform: `translate(${volta.left - r.left}px, ${volta.top - r.top}px)` }],
          { duration: 180, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: 'forwards' }).finished.then(fim, fim);
      }
      if (mudou) void moverPara(card, alvoAtual!);
    };
    const tecla = (ev: KeyboardEvent) => { if (ev.key === 'Escape') terminar(ev); };
    window.addEventListener('pointermove', andar);
    window.addEventListener('pointerup', terminar);
    window.addEventListener('pointercancel', terminar);
    window.addEventListener('keydown', tecla);
  }

  /** os títulos do que vai ser afetado, para a pergunta */
  const quais = (cartoes: Array<{ titulo: string }>) => `${cartoes.slice(0, 8).map((c) => `• ${c.titulo}`).join('\n')}${cartoes.length > 8 ? `\n…e mais ${cartoes.length - 8}` : ''}`;
  async function emMassa(rotulo: string, f: (cardId: number) => Promise<unknown>) {
    if (!(await confirmar({ titulo: `${rotulo}: ${marcados.size} cartão(ões)?`, texto: quais((lista?.cards || []).filter((c) => marcados.has(c.id))), botao: 'Confirmar' }))) return;
    const falhas: string[] = [];
    for (const card of (lista?.cards || []).filter((c) => marcados.has(c.id))) {
      try { await f(card.id); } catch (e) { falhas.push(`${card.titulo}: ${mensagem(e)}`); }
    }
    setMarcados(new Set());
    atualizar();
    if (falhas.length) await avisar({ titulo: `Não deu certo em ${falhas.length}`, texto: falhas.slice(0, 10).join('\n') });
  }

  /** mover ou arquivar vários: um só "Desfazer" para todos */
  async function emMassaComDesfazer(rotulo: string, texto: string, para: number | undefined) {
    const escolhidos = (lista?.cards || []).filter((c) => marcados.has(c.id) && c.fase_id !== para);
    if (!escolhidos.length || !(await confirmar({ titulo: `${rotulo}: ${escolhidos.length} cartão(ões)?`, texto: quais(escolhidos), botao: 'Confirmar' }))) return;
    for (const c of escolhidos) await adiados.gravarDoCartao(c.id);
    setMarcados(new Set());
    // o que a API recusaria (falta preencher, passagem não permitida) é avisado agora, não daqui a 5 segundos
    let podem = escolhidos;
    if (para) {
      const r = await Promise.allSettled(escolhidos.map((c) => fluxosApi.mover(c.id, { fase_id: para, simular: true })));
      const falhas = r.flatMap((x, n) => (x.status === 'rejected' ? [`${escolhidos[n].titulo}: ${mensagem(x.reason)}`] : []));
      podem = escolhidos.filter((_, n) => r[n].status === 'fulfilled');
      if (falhas.length) await avisar({ titulo: `Não deu para mover ${falhas.length}`, texto: falhas.slice(0, 10).join('\n') });
    } else {
      podem = escolhidos.filter((c) => !c.prazo_a_conferir);
      const presos = escolhidos.filter((c) => c.prazo_a_conferir);
      if (presos.length) await avisar({ titulo: `Não deu para arquivar ${presos.length}`, texto: `${SEM_CONFERENCIA}\n${quais(presos)}` });
    }
    if (!podem.length) return;
    adiados.adiar({
      texto: `${texto}: ${podem.length} cartão(ões)`,
      mudancas: podem.map((card) => (para ? { card, para } : { card, arquivar: true })),
      // todos de uma vez: se a página for fechada, nenhum pedido fica para depois
      gravar: async () => {
        const r = await Promise.allSettled(podem.map((c) => (para
          ? fluxosApi.mover(c.id, { fase_id: para }, { aoSair: true }) : fluxosApi.arquivar(c.id, true, { aoSair: true }))));
        const falhas = r.flatMap((x, n) => (x.status === 'rejected' ? [`${podem[n].titulo}: ${mensagem(x.reason)}`] : []));
        if (falhas.length) throw new Error(`Não deu certo em ${falhas.length}: ${falhas.slice(0, 5).join('; ')}`);
      },
    });
  }

  function exportar() {
    const extras = (detalhe?.campos || []).filter((c) => c.ativo && naLista.some((card) => card.valores[c.chave] !== undefined));
    baixarCsv(`${fluxo.nome}.csv`, ['titulo', 'fase', 'responsavel', 'tags', 'prazo', ...extras.map((c) => c.rotulo)],
      naLista.map((c) => [c.titulo, c.fase_nome, c.responsavel_nome, c.tags.join('|'), c.prazo ? dataBr(c.prazo) : '',
        // o que vier começando com = + - @ é texto, nunca fórmula da planilha
        ...extras.map((x) => (c.valores[x.chave] === undefined ? '' : valorDe(c, x)))]
        .map((v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v))));
  }

  const desfecho = (faseId: number) => ({
    conclusao: detalhe.fases.find((f) => f.id === faseId)?.conclusao, perda: ehPerda(faseId),
  });

  const colunasTabela: Coluna<Card>[] = [
    { id: 'sel', titulo: '', largura: 36, classe: 'k-marcar-celula', celula: (c) => (
      <input type="checkbox" aria-label={`Selecionar ${c.titulo}`} checked={marcados.has(c.id)} onClick={(e) => e.stopPropagation()}
        onChange={(e) => setMarcados((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} />) },
    { id: 'titulo', titulo: 'Título', classe: 'k-principal', celula: (c) => c.titulo, ordem: (c) => c.titulo },
    { id: 'fase', titulo: 'Fase', celula: (c) => c.fase_nome, ordem: (c) => fases.findIndex((f) => f.id === c.fase_id) },
    { id: 'resp', titulo: 'Responsável', celula: (c) => c.responsavel_nome || '—', ordem: (c) => c.responsavel_nome || '' },
    { id: 'prazo', titulo: 'Prazo', celula: (c) => <PrazoPilula card={c} {...desfecho(c.fase_id)} />, ordem: (c) => prazoQueVale(c) || '9999' },
    ...noLayout.map((campo): Coluna<Card> => ({ id: campo.chave, titulo: campo.rotulo, celula: (c) => valorDe(c, campo), ordem: (c) => valorDe(c, campo) })),
    { id: 'atualizado', titulo: 'Atualizado', celula: (c) => new Date(c.atualizado_em).toLocaleDateString('pt-BR', { timeZone: fusoDoEscritorio() }), ordem: (c) => c.atualizado_em },
  ];

  const linhasDo = (c: Card): LinhaDoCartao[] => {
    if (noLayout.length) return noLayout.filter((x) => c.valores[x.chave] !== undefined).map((x) => ({ rotulo: x.rotulo, texto: valorDe(c, x) }));
    const parte = parteDoCartao(c);
    const processo = String(c.valores.numero_processo ?? '');
    const segunda = campoValor && c.valores[campoValor.chave] !== undefined ? valorDe(c, campoValor)
      : processo && !c.titulo.includes(processo) ? processo : '';
    return [parte, segunda].filter((t): t is string => !!t).map((t) => ({ texto: t }));
  };
  const escolherOrdem = (o: Ordem) => { setOrdem(o); salvarOrdem(sessao.usuario.id, id, o); };
  const esconder = (faseId: number) => setEscondidas((antes) => {
    const novo = antes.includes(faseId) ? antes.filter((x) => x !== faseId) : [...antes, faseId];
    salvarEscondidas(sessao.usuario.id, id, novo);
    return novo;
  });
  const porCriacao = ordem === 'novos' || ordem === 'antigos';

  const filtro = (chave: string, v: string) => setFiltros((f) => ({ ...f, [chave]: v }));
  const nFiltros = Object.values(filtros).filter(Boolean).length;
  const ligados = nFiltros + (texto.trim() ? 1 : 0); // com a busca: o que o botão Ações avisa quando está recolhido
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
          <button type="button" className="k-botao md:hidden!" aria-expanded={opcoes} aria-controls="opcoes-do-quadro" onClick={() => setOpcoes((v) => !v)}>
            Ações{ligados ? ` · ${ligados} ${ligados > 1 ? 'filtros' : 'filtro'}` : arquivados ? ' · Arquivados' : ''}
            <ChevronDown className={`w-4 h-4 ${opcoes ? 'rotate-180' : ''}`} />
          </button>
          <Botao escuro icone={Plus} onClick={() => setNovo(true)} disabled={!fluxo.ativo || !fases.length}>Novo</Botao>
        </>
      )} />

      {/* no computador, tudo à vista: como ver e o que configurar; no celular, abre pelo botão Ações */}
      <div id="opcoes-do-quadro" className={opcoes ? '' : 'max-md:hidden'}>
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
        <span className="fx-fim" />
        <button type="button" onClick={() => fluxosApi.duplicados(id).then((r) => setDuplicados(r.grupos)).catch((e) => setRecusa(mensagem(e)))}>
          <Copy className="w-4 h-4" strokeWidth={1.8} />Duplicados
        </button>
        {sessao.usuario.papel === 'dono' && <button type="button" onClick={() => setImportar(true)}><FileUp className="w-4 h-4" strokeWidth={1.8} />Importar</button>}
        {emLista && <button type="button" onClick={exportar} disabled={!naLista.length}><Download className="w-4 h-4" strokeWidth={1.8} />Exportar</button>}
        {podeConfigurar && (
          <MenuSuspenso rotulo="Configurar quadro" icone={SlidersHorizontal}>
            {(fechar) => ([['formularios', 'Formulários', FileText], ['fases', 'Fases', Layers], ['movimentos', 'Movimentos', ArrowRightLeft],
              ['campos', 'Campos', TextCursorInput], ['automacoes', 'Automações', Zap], ['geral', 'Ajustes', Settings]] as const).map(([v, rotulo, Icone]) => (
                <button key={v} type="button" className="fx-opcao" onClick={() => { fechar(); onConfigurar(v); }}><Icone className="w-4 h-4" strokeWidth={1.8} />{rotulo}</button>
            ))}
          </MenuSuspenso>
        )}
      </nav>

      <div className="fx-filtros" role="group" aria-label="Busca e filtros">
        <Busca valor={texto} onChange={setTexto} placeholder="Buscar neste quadro…" />
        <MenuSuspenso rotulo="Ordenar" icone={ArrowUpDown} valor={ordem === 'prazo' ? undefined : ORDENS.find(([o]) => o === ordem)?.[1]}>
          {(fechar) => (
            <>
              {ORDENS.map(([o, rotulo]) => (
                <button key={o} type="button" className="fx-opcao" aria-pressed={ordem === o} data-ativo={ordem === o}
                  onClick={() => { escolherOrdem(o); fechar(); }}>{rotulo}{ordem === o && <Check className="w-4 h-4" />}</button>
              ))}
              <p className="fx-menu-nota">Prazo de 3 dias ou menos fica sempre no topo; logo abaixo, “Definir prazo”.</p>
            </>
          )}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Responsável" icone={User} valor={pessoas.find((p) => String(p.id) === filtros.responsavel)?.nome}>
          {(fechar) => [{ id: '', nome: 'Todos' }, ...pessoas].map((p) => (
            <button key={p.id} type="button" className="fx-opcao" data-ativo={(filtros.responsavel || '') === String(p.id)}
              onClick={() => { filtro('responsavel', String(p.id)); fechar(); }}>{p.nome}</button>
          ))}
        </MenuSuspenso>
        <MenuSuspenso rotulo="Prazo" icone={CalendarClock} valor={periodo('prazo')}>
          {() => (
            <>
              {datas('prazo_de', 'Prazo a partir de')}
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
      </div>

      {erro && <div className="k-modal-erro" role="alert">{erro} <Botao onClick={() => { setErro(''); void carregar(); }}>Tentar de novo</Botao></div>}
      {recusa && <AvisoErro texto={recusa}><Botao onClick={() => setRecusa('')}>Entendi</Botao></AvisoErro>}
      {!fases.length && <Vazio titulo="Este quadro ainda não tem fases">{podeConfigurar && <Botao onClick={() => onConfigurar('fases')}>Criar as fases</Botao>}</Vazio>}

      {emLista ? (
        <>
          {marcados.size > 0 && (
            <div className="fx-barra">
              <b>{marcados.size} selecionado(s)</b>
              {!arquivados && (
                <select className="k-select" value="" aria-label="Mover selecionados" onChange={(e) => {
                  const fase = Number(e.target.value);
                  if (fase) void emMassaComDesfazer('Mover de fase', `Movidos para “${fases.find((f) => f.id === fase)?.nome}”`, fase);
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
              <Botao onClick={() => (arquivados ? void emMassa('Desarquivar', (c) => fluxosApi.arquivar(c, false))
                : void emMassaComDesfazer('Arquivar', 'Arquivados', undefined))}>{arquivados ? 'Desarquivar' : 'Arquivar'}</Botao>
              <Botao onClick={() => setMarcados(new Set())}>Limpar seleção</Botao>
            </div>
          )}
          {!lista ? (!erro && <Blocos linhas={5} />) : (
            <>
              {lista.quantidade > lista.cards.length && <p className="fx-nota">Mostrando {lista.cards.length} de {lista.quantidade}. Use os filtros para ver o restante.</p>}
              <div className="fx-barra">
                <Botao onClick={() => setMarcados(new Set(naLista.map((c) => c.id)))} disabled={!naLista.length}>Selecionar todos</Botao>
              </div>
              <Tabela colunas={colunasTabela} linhas={naLista} chave={(c) => c.id} onLinha={(c) => void abrir(c.id)} porPagina={20}
                reiniciarCom={`${texto}|${arquivados}|${ordem}|${JSON.stringify(filtros)}`} rotulo="cartões" />
            </>
          )}
        </>
      ) : (
        <div className="fx-colunas" ref={quadroRef}>
          {fases.map((f) => {
            const col = vistas[f.id];
            const dados = col === 'erro' ? undefined : col;
            const final = ehFinal(f.id);
            const escondida = final && escondidas.includes(f.id);
            return (
              <section key={f.id} className="fx-coluna" data-alvo={alvo === f.id} data-final={final} data-escondida={escondida} aria-label={f.nome} data-fase={f.id}
                style={{ '--fase': corDaFase(f.cor, fluxo.setor) } as CSSProperties}>
                <div className="fx-coluna-cab">
                  <span className="truncate" title={f.descricao || f.nome}>{f.nome}</span>
                  {dados && <small>{dados.quantidade}</small>}
                  {!!dados?.urgentes && (
                    <em className="fx-urgentes" title={`${dados.urgentes} com prazo atrasado ou para hoje`}>
                      <span aria-hidden="true">{dados.urgentes}</span><span className="sr-only">{dados.urgentes} com prazo atrasado ou para hoje</span>
                    </em>
                  )}
                  <span className="fx-fim" />
                  {final && (
                    <button type="button" aria-pressed={escondida} title={escondida ? 'Mostrar os cartões' : 'Esconder os cartões'}
                      aria-label={`${escondida ? 'Mostrar' : 'Esconder'} os cartões de ${f.nome}`} onClick={() => esconder(f.id)}>
                      {escondida ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  )}
                  {podeConfigurar && !escondida && (
                    <>
                      <button type="button" title="Configurar o formulário desta fase" aria-label={`Formulário da fase ${f.nome}`}
                        onClick={() => onConfigurar('formularios', f.id)}><Settings className="w-4 h-4" /></button>
                      <button type="button" title="Editar a fase" aria-label={`Editar a fase ${f.nome}`}
                        onClick={() => setEditarFase(f)}><MoreHorizontal className="w-4 h-4" /></button>
                    </>
                  )}
                </div>
                <div className="fx-coluna-corpo">
                  {!col && !erro && <div className="fx-esqueleto" role="status"><span className="sr-only">Carregando…</span><i /><i /></div>}
                  {(col === 'erro' || (!col && erro)) && (
                    <div className="fx-falhou"><p>Não deu para carregar esta fase.</p><Botao onClick={() => { setErro(''); void carregar(); }}>Tentar de novo</Botao></div>
                  )}
                  {escondida && dados ? (
                    <button type="button" className="fx-escondidos" onClick={() => esconder(f.id)}>
                      {dados.quantidade === 1 ? '1 cartão escondido' : `${dados.quantidade} cartões escondidos`}
                    </button>
                  ) : dados?.cards.map((c) => {
                    const prazo = prazoQueVale(c);
                    const pode = destinos(fases, c.fase_id, fluxo.config.restringir_movimento, detalhe.transicoes);
                    return (
                      <CartaoQuadro key={c.id} card={c} linhas={linhasDo(c)}
                        tarefa={tarefaNoCartao(c, hojeIso())}
                        prazo={prazoNoCartao(prazo ? diffDiasIso(prazo) : null, c, desfecho(c.fase_id))}
                        criado={porCriacao ? new Date(c.criado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: fusoDoEscritorio() }) : null}
                        onSegurar={(e) => segurar(e, c)} onAbrir={() => { if (!arrastou.current) void abrir(c.id); }}
                        onAvancar={final || !pode.length ? undefined : () => {
                          if (pode.length === 1) void moverPara(c, pode[0].id);
                          else setMover({ card: c, fase: proximaFase(fases, c.fase_id, pode)?.id });
                        }} />
                    );
                  })}
                  {!escondida && dados && dados.quantidade > dados.cards.length && (
                    <Botao onClick={() => { paginas.current[f.id] = (paginas.current[f.id] || 1) + 1; carregar(); }}>Ver mais ({dados.quantidade - dados.cards.length})</Botao>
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
        onFechar={() => setMover(null)} onMovido={() => setMover(null)} />}
      {aberto && <CardDetalhe key={aberto} cardId={aberto} fluxos={fluxos} pessoas={pessoas} sessao={sessao} onFechar={() => fecharItem('cartao')} onMudou={atualizar} />}
      {duplicados && (
        <Modal titulo="Possíveis duplicados" sub="Mesmo título, telefone ou CPF/CNPJ neste quadro" onFechar={() => setDuplicados(null)} largura={620}>
          {!duplicados.length && <Vazio titulo="Nenhum duplicado encontrado" />}
          {duplicados.map((g) => (
            <div key={`${g.por}:${g.valor}`} className="fx-item"><div>
              <small>Mesmo {g.por === 'titulo' ? 'título' : g.por === 'telefone' ? 'telefone' : 'CPF/CNPJ'}: {g.valor}</small>
              <div className="fx-linha">{g.cards.map((c) => <Botao key={c.id} onClick={() => { setDuplicados(null); void abrir(c.id); }}>{c.titulo}</Botao>)}</div>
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
