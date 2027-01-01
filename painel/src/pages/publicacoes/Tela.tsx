// Tela Publicações (desenho aprovado em 01/01/2027): o que vence primeiro no alto e tudo resolvido na própria linha.
// A linha só sai depois que a API confirma.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { CircleCheck, Ellipsis, Keyboard, ListFilter, Lock, Newspaper, RefreshCw, Search, SearchX, ServerOff, Settings2, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { Toaster } from '../../ui/novo/sonner';
import { Button } from '../../ui/novo/button';
import { Badge } from '../../ui/novo/badge';
import { Spinner } from '../../ui/novo/spinner';
import { Kbd } from '../../ui/novo/kbd';
import { Alert, AlertDescription, AlertTitle } from '../../ui/novo/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../ui/novo/tabs';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../../ui/novo/input-group';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '../../ui/novo/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../ui/novo/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../../ui/novo/empty';
import { clientesApi, equipeApi, type Cliente, type MembroEquipe, type SessaoRito } from '../../lib/api';
import { monitoramentoApi, publicacoesApi, type Vigilancia } from '../../lib/api-intimacoes';
import { abrirItem, fecharItem, trocarNoEndereco, useAba, useItem, useVer } from '../../lib/endereco';
import { AbaConsulta } from '../Intimacoes';
import { ConsultarAgora } from '../Monitoramento';
import { Clientes } from './Clientes';
import { Relatorio } from './Relatorio';
import { PainelConferencia } from '../Conferencia';
import { filaApi, type Fila, type ItemFila } from './api';
import { acha, br, diasAte, lerRecorte, passa, quantosFiltros, SEM_FILTRO, tom, diaDa } from './logica';
import { nomeDe, type Acao, type Rascunho } from './Decisao';
import { Linha } from './Linha';
import { Filtro } from './Filtro';
import { LimparFila } from './LimparFila';
import './publicacoes.css';

const ABAS = ['publicacoes', 'resolvidas', 'clientes', 'relatorio', 'consultar', 'conferencia'] as const;
const ATALHOS = [['/', 'Buscar'], ['↑ ↓', 'Andar pelas publicações'], ['Enter', 'Abrir ou fechar a publicação'], ['Esc', 'Fechar a publicação aberta'], ['Ctrl Z', 'Desfazer a última ação']];
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const hojeDoAparelho = () => new Date().toLocaleDateString('sv-SE');
const motivo = (e: unknown) => (e instanceof Error && !(e instanceof TypeError) ? e.message : 'O servidor não respondeu.');
const quando = (v: string) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** o aviso do que a API está fazendo no DJEN, e o alerta quando pode estar faltando publicação */
function situacaoDoDjen(v: Vigilancia | null) {
  if (!v) return { resumo: 'Conferindo a consulta ao DJEN', problema: null as string | null };
  if (!v.oabs.length) return { resumo: 'Nenhuma OAB vigiada', problema: 'Nenhuma OAB vigiada: o Rito não está procurando publicações.' };
  const datas = v.oabs.map((o) => o.consultado_em);
  const ultima = datas.every(Boolean) ? [...(datas as string[])].sort((a, b) => Date.parse(a) - Date.parse(b))[0] : null;
  const erros = v.oabs.filter((o) => o.erro).map((o) => `A consulta da OAB ${o.numero}/${o.uf} teve problema: ${o.erro}`);
  if (!ultima) erros.push('Há OAB que ainda não foi consultada com sucesso.');
  else if (Date.now() - Date.parse(ultima) > 48 * 3600000) erros.push(`A última consulta com sucesso foi há mais de 2 dias (${quando(ultima)}).`);
  if (!v.automatica) erros.push('A consulta automática está desligada: só consulta quando alguém pede.');
  return {
    resumo: `${ultima ? `DJEN consultado em ${quando(ultima)}` : 'DJEN ainda não consultado'}, para ${v.oabs.length === 1 ? '1 OAB' : `${v.oabs.length} OABs`}`,
    problema: erros.join(' ') || null,
  };
}

export default function TelaPublicacoes({ sessao, buscaGlobal }: { sessao: SessaoRito; buscaGlobal: string }) {
  if (!sessao.permissoes.juridico) {
    return (
      <div className="pub-grafite pub-fundo p-10 text-center">
        <Lock className="mx-auto mb-2 size-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Seu acesso não inclui o conteúdo jurídico</h1>
        <p className="mt-1 text-muted-foreground">O monitoramento traz o texto das publicações oficiais. Peça a um advogado da equipe.</p>
      </div>
    );
  }
  return <Tela sessao={sessao} buscaGlobal={buscaGlobal} />;
}

function Tela({ sessao, buscaGlobal }: { sessao: SessaoRito; buscaGlobal: string }) {
  const pode = sessao.permissoes.advogado;
  const dono = sessao.usuario.papel === 'dono';
  const [aba, setAba] = useAba(ABAS, 'publicacoes');
  const [ver, tirarRecorte] = useVer();
  const aberto = useItem('publicacao');
  const [pend, setPend] = useState<Fila | null>(null);
  const [res, setRes] = useState<Fila | null>(null);
  const [solta, setSolta] = useState<ItemFila | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [vigia, setVigia] = useState<Vigilancia | null>(null);
  const [vigiaFalhou, setVigiaFalhou] = useState(false);
  const [busca, setBusca] = useState('');
  const [f, setF] = useState(SEM_FILTRO);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [salvando, setSalvando] = useState<number | null>(null);
  const [confirmado, setConfirmado] = useState<{ id: number; tipo: 'prazo' | 'lida' } | null>(null);
  const [saindo, setSaindo] = useState<number | null>(null);
  const [erro, setErro] = useState<{ id: number; texto: string } | null>(null);
  const [maisUm, setMaisUm] = useState<number | null>(null);
  const [consultando, setConsultando] = useState(false);
  const [atalhos, setAtalhos] = useState(false);
  const [limpando, setLimpando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erroAba, setErroAba] = useState<string | null>(null);

  const hoje = pend?.hoje ?? hojeDoAparelho();
  const recorte = lerRecorte(ver, hoje);
  const chaveRecorte = recorte ? `${recorte.desde}/${recorte.ate}` : '';
  const pedido = useRef(0);
  // `espera`: a lista só é trocada depois dela (o tempo do certo e da saída da linha)
  const carregar = useCallback(async (espera?: Promise<unknown>) => {
    const n = ++pedido.current;
    try {
      const r = lerRecorte(ver, hojeDoAparelho());
      const [a, b] = await Promise.all([filaApi.ler('pendentes', r), filaApi.ler('resolvidas', r), espera]);
      if (n === pedido.current) { setPend(a); setRes(b); setFalha(null); }
      return { a, b };
    } catch (e) {
      if (n === pedido.current) setFalha(motivo(e));
      return null;
    }
  }, [chaveRecorte, ver]);
  const carregarVigia = useCallback(() => {
    publicacoesApi.vigilancia().then((r) => { setVigia(r.vigilancia); setVigiaFalhou(false); }).catch(() => { setVigia(null); setVigiaFalhou(true); });
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    carregarVigia();
    equipeApi.listar().then((r) => setEquipe(r.equipe)).catch(() => undefined);
    if (pode) clientesApi.listar().then((r) => setClientes(r.clientes)).catch(() => undefined);
  }, []);
  // ao voltar para a aba do navegador, outra pessoa pode ter resolvido
  useEffect(() => {
    const voltar = () => { if (document.visibilityState === 'visible') { void carregar(); carregarVigia(); } };
    document.addEventListener('visibilitychange', voltar);
    window.addEventListener('focus', voltar);
    return () => { document.removeEventListener('visibilitychange', voltar); window.removeEventListener('focus', voltar); };
  }, [carregar]);

  const pendentes = pend?.itens ?? [];
  const resolvidas = res?.itens ?? [];
  // lista maior do que a tela carrega: a busca é feita no servidor, em todas
  const termos = [busca.trim(), buscaGlobal.trim()].filter(Boolean);
  const chaveBusca = termos.join('\n');
  const cortada = (pend?.total ?? 0) > pendentes.length || (res?.total ?? 0) > resolvidas.length;
  const [achadas, setAchadas] = useState<{ chave: string; a: Fila; b: Fila } | null>(null);
  useEffect(() => {
    if (!cortada || !chaveBusca) { setAchadas(null); return; }
    let vivo = true;
    const t = setTimeout(() => {
      const r = lerRecorte(ver, hojeDoAparelho());
      Promise.all([filaApi.ler('pendentes', r, termos), filaApi.ler('resolvidas', r, termos)])
        .then(([a, b]) => { if (vivo) setAchadas({ chave: chaveBusca, a, b }); })
        .catch((e) => { if (vivo) toast.error(motivo(e)); });
    }, 350);
    return () => { vivo = false; clearTimeout(t); };
  }, [chaveBusca, cortada, pend, res]);
  const doServidor = achadas && achadas.chave === chaveBusca ? achadas : null;
  const listaP = doServidor ? doServidor.a.itens : pendentes;
  const listaR = doServidor ? doServidor.b.itens : resolvidas;
  const base = aba === 'resolvidas' ? listaR : recorte && !recorte.soPendentes ? [...listaP, ...listaR] : listaP;
  const filtrar = (l: ItemFila[]) => l.filter((p) => (doServidor || (acha(p, busca) && acha(p, buscaGlobal))) && passa(p, f, hoje));
  const itens = filtrar(base);
  const filtrando = !!(busca.trim() || buscaGlobal.trim() || quantosFiltros(f));
  const escondidas = filtrando && aba === 'publicacoes' ? pendentes.filter((p) => tom(diaDa(p), hoje) === 'hoje' && !itens.includes(p)).length : 0;
  const naLista = aba === 'publicacoes' || aba === 'resolvidas';

  // o endereço ?publicacao=ID pode apontar para uma que não está na lista: busca só ela
  const conhecida = aberto ? pendentes.find((p) => p.id === aberto) ?? resolvidas.find((p) => p.id === aberto) : null;
  const vista = useRef<number | null>(null);
  useEffect(() => {
    if (!aberto || !pend || !res) { setSolta(null); return; }
    if (conhecida) {
      setSolta(null);
      if (vista.current !== aberto) { vista.current = aberto; if (!recorte && resolvidas.includes(conhecida)) setAba('resolvidas'); }
      return;
    }
    filaApi.uma(aberto).then((r) => {
      const p = r.itens[0];
      if (p?.principal_id && !p.juntada_por) trocarNoEndereco('publicacao', String(p.principal_id));
      else setSolta(p ?? null);
      if (!p) toast('Essa publicação não foi encontrada.');
    }).catch((e) => toast.error(motivo(e)));
  }, [aberto, pend, res]);

  const rascunhos = useRef<Record<number, Rascunho>>({});
  const ocupado = useRef(false);
  const desfazer = useRef<(() => void) | null>(null);
  const avisos = useRef<Record<number, string | number>>({});
  const ponto = useRef({ x: -99, y: -99 });
  const guarda = useRef<{ x: number; y: number; ate: number } | null>(null);

  const focar = (id: number | null) => setTimeout(() => (id ? document.getElementById(`pub-linha-${id}`) : null)?.focus({ preventScroll: true }), 80);
  const linhaDe = (id: number) => document.getElementById(`pub-linha-${id}`);
  /** onde o cartão está na página (não na janela): muda só quando ele anda na lista */
  const lugarDe = (id: number) => { const el = linhaDe(id); return el ? el.getBoundingClientRect().top + window.scrollY : null; };
  const semAndar = (antes: number | null) => (el: HTMLElement) => antes === null || Math.abs(el.getBoundingClientRect().top + window.scrollY - antes) >= 4;
  const foraDaVista = (el: HTMLElement) => { const { top } = el.getBoundingClientRect(); return top < 60 || top > window.innerHeight * 0.6; };
  /** o cartão aberto não se perde de vista: quando `precisa`, a tela vai até ele */
  const mostrar = (id: number, precisa: (el: HTMLElement) => boolean = () => true) => setTimeout(() => {
    const el = linhaDe(id);
    if (el && precisa(el)) el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, 80);
  const alternar = (id: number | null) => {
    // abrir um cartão fecha o de cima, e o novo pode subir para fora da tela
    if (id !== null) mostrar(id, semAndar(lugarDe(id)));
    setErro(null);
    setMaisUm(null);
    vista.current = id;
    if (id === null) fecharItem('publicacao');
    else if (aberto) trocarNoEndereco('publicacao', String(id));
    else abrirItem('publicacao', id);
  };

  /** salva; só depois a linha sai e abre a próxima. Se não salvar, nada sai do lugar. */
  const agir = async (p: ItemFila, acao: Acao) => {
    if (ocupado.current) return false;
    ocupado.current = true;
    setSalvando(p.id);
    setErro(null);
    const k = itens.findIndex((x) => x.id === p.id);
    const proxima = (itens[k + 1] ?? itens[k - 1])?.id ?? null;
    const veio = { ...ponto.current };
    const antes = lugarDe(p.id);
    let volta: void | (() => Promise<unknown>);
    try {
      volta = await acao.fazer();
    } catch (e) {
      setErro({ id: p.id, texto: motivo(e) });
      ocupado.current = false;
      setSalvando(null);
      // outra pessoa pode ter resolvido: traz a fila de novo, sem mexer no que foi digitado
      if ((e as { status?: number }).status === 409) void carregar();
      return false;
    }
    // o certo verde (0,22 s) e a linha saindo (0,15 s); sem movimento, só o tempo de ver o certo
    let espera: Promise<unknown> | undefined;
    if (acao.tipo) {
      setConfirmado({ id: p.id, tipo: acao.tipo });
      const calmo = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      espera = (async () => {
        await dormir(calmo ? 60 : 220);
        if (!acao.fica && !calmo) { setSaindo(p.id); await dormir(150); }
      })();
    }
    const novas = await carregar(espera);
    await espera;
    ocupado.current = false;
    setSalvando(null);
    setConfirmado(null);
    setSaindo(null);
    setMaisUm(acao.mais ? p.id : null);
    // quem continua aberta: a própria, a que ficou no lugar dela ou, resolvida, a seguinte
    const fica = acao.segue ?? (acao.fica ? p.id : null);
    const alvo = fica ?? proxima;
    if (fica && novas && !recorte) setAba(novas.b.itens.some((x) => x.id === fica) ? 'resolvidas' : 'publicacoes');
    vista.current = alvo;
    trocarNoEndereco('publicacao', alvo ? String(alvo) : null);
    if (!fica) guarda.current = { ...veio, ate: Date.now() + 1000 };
    focar(alvo);
    // a que continua aberta só puxa a tela se andou; juntada puxa sempre; a seguinte, só se estiver fora da vista
    if (alvo) mostrar(alvo, acao.segue ? undefined : fica ? semAndar(antes) : foraDaVista);
    if (avisos.current[p.id]) toast.dismiss(avisos.current[p.id]);
    const desf = volta && (async () => {
      desfazer.current = null;
      toast.dismiss(avisos.current[p.id]);
      try {
        await (volta as () => Promise<unknown>)();
        const r = await carregar();
        setMaisUm(null);
        if (r && !recorte) setAba(r.b.itens.some((x) => x.id === p.id) ? 'resolvidas' : 'publicacoes');
        vista.current = p.id;
        trocarNoEndereco('publicacao', String(p.id));
        focar(p.id);
        mostrar(p.id);
      } catch (e) { toast.error(`Não deu para desfazer. ${motivo(e)}`); }
    });
    desfazer.current = desf ? () => void desf() : null;
    avisos.current[p.id] = toast.success(acao.aviso, { description: nomeDe(p), duration: 10000, ...(desf ? { action: { label: 'Desfazer', onClick: () => void desf() } } : {}) });
    return true;
  };

  /** logo depois de resolver uma, clique no mesmo lugar não atinge a seguinte */
  const barrar = (e: SyntheticEvent) => {
    const g = guarda.current;
    const m = e.nativeEvent as MouseEvent;
    if (!g || Date.now() >= g.ate || (e.type === 'click' && !m.detail)) return;
    if (Math.hypot(m.clientX - g.x, m.clientY - g.y) < 48) { e.preventDefault(); e.stopPropagation(); }
  };

  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const toque = (e: PointerEvent) => { ponto.current = { x: e.clientX, y: e.clientY }; };
    const tecla = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (e.defaultPrevented || alvo.closest('[role=dialog],[role=alertdialog],[role=menu],[role=listbox]')) return;
      const digitando = alvo.closest('input,textarea,select,[contenteditable=true]');
      if (e.key === '/' && !digitando) { e.preventDefault(); campo.current?.focus(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !digitando && desfazer.current) { e.preventDefault(); desfazer.current(); }
      else if (e.key === 'Escape' && aberto && alvo.closest('.pub-grafite') && !digitando) { alternar(null); focar(aberto); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (alvo.id.startsWith('pub-linha-') || alvo === document.body)) {
        const linhas = [...document.querySelectorAll<HTMLElement>('[id^=pub-linha-]')];
        const i = linhas.indexOf(alvo);
        const n = linhas[e.key === 'ArrowDown' ? i + 1 : Math.max(0, i - 1)];
        if (n) { e.preventDefault(); n.focus(); }
      }
    };
    window.addEventListener('pointerdown', toque, true);
    window.addEventListener('keydown', tecla);
    return () => { window.removeEventListener('pointerdown', toque, true); window.removeEventListener('keydown', tecla); };
  });

  const consultar = async () => {
    setConsultando(true);
    try {
      const r = await monitoramentoApi.consultarAgora();
      if (r.iniciadas || r.em_andamento) toast.success('Consulta iniciada. As novas aparecem na lista em instantes.');
      else if (r.recentes) toast('Consultado há menos de 5 minutos.', { description: 'O DJEN só aceita nova consulta depois desse intervalo.' });
      else toast('Nada para consultar.');
      setTimeout(() => { void carregar(); carregarVigia(); }, 4000);
    } catch (e) { toast.error(motivo(e)); } finally { setConsultando(false); }
  };
  const configurar = () => {
    window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'integracoes' }));
    trocarNoEndereco('aba', 'tribunais');
    trocarNoEndereco('sub', 'fontes');
  };

  const djen = situacaoDoDjen(vigia);
  const problema = vigiaFalhou ? 'Não deu para saber se as publicações estão sendo vigiadas.' : djen.problema;
  const oabs = [...new Set(base.map((p) => p.oab).filter(Boolean) as string[])].sort();
  const tribunais = [...new Set(base.map((p) => p.sigla_tribunal).filter(Boolean) as string[])].sort();
  const dias = aba === 'resolvidas' ? [...new Set(itens.map((p) => p.resolvida_em!))] : [null];
  const nomeDoDia = (d: string) => (d === hoje ? 'Hoje' : diasAte(d, hoje) === -1 ? 'Ontem' : br(d));
  const contagem = (l: ItemFila[], total?: number) => (total === undefined ? '' : filtrando ? `${filtrar(l).length} de ${total}` : total);
  const limpar = () => { setBusca(''); setF(SEM_FILTRO); campo.current?.focus(); };
  const linha = (p: ItemFila) => (
    <Linha key={p.id} p={p} aberta={aberto === p.id} alternar={alternar} barrar={barrar} abrirForm={maisUm === p.id}
      hoje={hoje} pode={pode} equipe={equipe} clientes={clientes} rascunhos={rascunhos} salvando={salvando !== null} certo={confirmado?.id === p.id ? confirmado.tipo : null} saindo={saindo === p.id} erro={erro?.id === p.id ? erro.texto : null} agir={agir} />
  );

  // o traço da aba anda de uma para a outra
  const listaAbas = useRef<HTMLDivElement>(null);
  const traco = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const medir = () => {
      const ativa = listaAbas.current?.querySelector<HTMLElement>('[role=tab][data-state=active]');
      if (!traco.current) return;
      traco.current.style.translate = `${ativa?.offsetLeft ?? 0}px 0`;
      traco.current.style.width = `${ativa?.offsetWidth ?? 0}px`;
      // só o menu de abas anda para o lado: `scrollIntoView` rolaria a página até ele a cada atualização da lista
      const menu = listaAbas.current;
      if (ativa && menu) menu.scrollLeft = Math.min(ativa.offsetLeft, Math.max(menu.scrollLeft, ativa.offsetLeft + ativa.offsetWidth - menu.clientWidth));
    };
    medir();
    void document.fonts.ready.then(medir);
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [aba, pend, res, filtrando, itens.length]);

  return (
    <div className="pub-grafite">
      <div className={aba === 'consultar' || aba === 'conferencia' ? 'pub-fundo px-6 pt-6 pb-1 max-[1100px]:px-2' : 'pub-fundo px-6 pt-6 pb-16 max-[1100px]:px-2'}>
        <Tabs value={aba} onValueChange={(v) => { setAba(v as typeof aba); setMaisUm(null); setErro(null); if (aberto) trocarNoEndereco('publicacao', null); }} className="gap-0">
          <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 max-[1100px]:px-2">
            <div>
              <h1 className="text-[28px] leading-tight font-semibold">Publicações</h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1">
                <p className="me-1 text-muted-foreground" role="status">{falha && !pend ? 'Sem contato com o servidor' : djen.resumo}</p>
                {pode && <Button variant="ghost" size="sm" disabled={consultando} onClick={() => void consultar()}>{consultando ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}Consultar agora</Button>}
                {dono && <Button variant="ghost" size="sm" onClick={configurar}><Settings2 data-icon="inline-start" />Configurar</Button>}
              </div>
            </div>
            <div className="flex gap-2 max-[1100px]:w-full max-[1100px]:justify-end">
              {(naLista || aba === 'clientes') && (
                <InputGroup className="w-[300px] max-[1100px]:w-auto max-[1100px]:flex-1">
                  <InputGroupAddon><Search /></InputGroupAddon>
                  <InputGroupInput ref={campo} value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setBusca('')} placeholder={naLista ? 'Cliente, processo ou texto' : 'Cliente ou processo'} aria-label={naLista ? 'Buscar publicação' : 'Buscar cliente monitorado'} />
                  <InputGroupAddon align="inline-end">
                    {busca ? <InputGroupButton size="icon-sm" aria-label="Limpar busca" onClick={() => { setBusca(''); campo.current?.focus(); }}><X /></InputGroupButton> : <Kbd className="max-[1100px]:hidden">/</Kbd>}
                  </InputGroupAddon>
                </InputGroup>
              )}
              {naLista && <Filtro f={f} setF={setF} comResolvidas={aba === 'resolvidas'} oabs={oabs} tribunais={tribunais} />}
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="secondary" size="icon" aria-label="Mais opções"><Ellipsis /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuGroup>
                    {pode && <DropdownMenuItem onSelect={() => setAba('consultar')}><Search />Consulta avulsa no DJEN</DropdownMenuItem>}
                    {pode && <DropdownMenuItem onSelect={() => setAba('conferencia')}><ListFilter />Conferência entre fontes</DropdownMenuItem>}
                    {dono && <DropdownMenuItem onSelect={() => setLimpando(true)}><CircleCheck />Limpar a fila antiga</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => setAtalhos(true)}><Keyboard />Atalhos do teclado</DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {problema && (
            <Alert className="mt-4 border-hoje! [&>svg]:text-hoje">
              <TriangleAlert />
              <AlertTitle className="line-clamp-none">Podem faltar publicações</AlertTitle>
              <AlertDescription>{problema}</AlertDescription>
            </Alert>
          )}

          <TabsList ref={listaAbas} variant="line" className="relative mt-4 h-[47px]! w-full justify-start gap-6 overflow-x-auto overflow-y-hidden border-b p-0">
            <TabsTrigger value="publicacoes" className="flex-none px-0">Para resolver <span className="text-muted-foreground tabular-nums">{contagem(pendentes, pend?.total)}</span></TabsTrigger>
            <TabsTrigger value="resolvidas" className="flex-none px-0">Resolvidas <span className="text-muted-foreground tabular-nums">{contagem(resolvidas, res?.total)}</span></TabsTrigger>
            <TabsTrigger value="clientes" className="flex-none px-0">Clientes monitorados</TabsTrigger>
            {pode && <TabsTrigger value="relatorio" className="flex-none px-0">Relatório das consultas</TabsTrigger>}
            <span ref={traco} className="pub-indicador" aria-hidden="true" />
          </TabsList>

          {aba === 'clientes' && <TabsContent value="clientes" tabIndex={-1}><Clientes busca={busca || buscaGlobal} dono={dono} pode={pode} clientes={clientes} /></TabsContent>}
          {aba === 'relatorio' && pode && <TabsContent value="relatorio" tabIndex={-1}><Relatorio vigia={vigia} consultar={() => void consultar()} consultando={consultando} verConferencia={() => setAba('conferencia')} /></TabsContent>}

          {naLista && (
            <TabsContent value={aba} tabIndex={-1}>
              {cortada && (aba === 'resolvidas' ? res : pend) && (
                <p role="status" className="px-3.5 pt-3 text-muted-foreground">
                  {chaveBusca ? (doServidor ? `Busca em todas: ${(aba === 'resolvidas' ? doServidor.b : doServidor.a).total} encontradas.` : 'Procurando em todas…')
                    : (aba === 'resolvidas' ? res : pend)!.total > (aba === 'resolvidas' ? resolvidas : pendentes).length
                      ? `Mostrando ${(aba === 'resolvidas' ? resolvidas : pendentes).length} de ${(aba === 'resolvidas' ? res : pend)!.total}.${aba === 'resolvidas' ? '' : ' Primeiro as que ainda vão vencer.'} A busca procura em todas.` : ''}
                </p>
              )}
              {recorte && (
                <div className="flex flex-wrap items-center gap-x-3 px-3.5 pt-3">
                  <span>{recorte.texto}, pela data de disponibilização.</span>
                  <Button variant="outline" size="sm" onClick={tirarRecorte}><X data-icon="inline-start" />Ver todas</Button>
                </div>
              )}
              <div role="status">
                {filtrando && pend && (
                  <div className="flex min-h-11 flex-wrap items-center gap-x-3 px-3.5 pt-2 text-muted-foreground">
                    <span>{itens.length === 1 ? '1 publicação encontrada' : `${itens.length} publicações encontradas`}{buscaGlobal.trim() && ` (inclui a busca do alto: "${buscaGlobal.trim()}")`}</span>
                    {escondidas > 0 && <Badge variant="hoje">{escondidas === 1 ? '1 que vence hoje não aparece aqui' : `${escondidas} que vencem hoje não aparecem aqui`}</Badge>}
                    <Button variant="ghost" size="sm" onClick={limpar}><X data-icon="inline-start" />Mostrar todas</Button>
                  </div>
                )}
              </div>
              {falha && (
                <Alert role="alert" className="mt-3 border-hoje!">
                  <ServerOff />
                  <AlertTitle className="line-clamp-none">{pend ? 'A lista não foi atualizada' : 'A lista não carregou'}</AlertTitle>
                  <AlertDescription>{falha} Isto não quer dizer que não haja publicações. <Button variant="outline" size="sm" onClick={() => void carregar()}>Tentar de novo</Button></AlertDescription>
                </Alert>
              )}
              {solta && aberto === solta.id && <section aria-label="Publicação do endereço" className="pt-3">{linha(solta)}</section>}
              {!pend ? (!falha && <div className="flex min-h-[40vh] items-center justify-center"><Spinner /></div>) : itens.length ? (
                <>
                  <div className="pub-linha px-3.5 pt-3 pb-2 text-xs text-muted-foreground max-[1100px]:hidden!" aria-hidden="true"><span>{aba === 'resolvidas' ? 'Vence' : 'Prazo sugerido'}</span><span>Cliente</span><span>O que diz</span><span>Processo</span><span /></div>
                  {dias.map((d) => (
                    <section key={d ?? 'fila'} aria-label={d ? `Resolvidas: ${nomeDoDia(d)}` : 'Para resolver'}>
                      {d && <h2 className="px-3.5 pt-5 pb-1.5 font-semibold">{nomeDoDia(d)}</h2>}
                      {itens.filter((p) => !d || p.resolvida_em === d).map(linha)}
                    </section>
                  ))}
                </>
              ) : (
                <Vazio filtrando={filtrando} problema={!!problema} resolvidas={aba === 'resolvidas'} limpar={limpar} />
              )}
            </TabsContent>
          )}
        </Tabs>
      </div>

      {/* consulta avulsa e conferência completa continuam com o visual do resto do Rito */}
      {(aba === 'consultar' || aba === 'conferencia') && (
        <div className="space-y-5 pt-5" style={{ fontFamily: 'var(--rito-letra)', color: 'var(--rito-tinta)' }}>
          {aviso && <div className="k-aviso" data-tom="ok">{aviso}</div>}
          {erroAba && <div className="k-aviso" data-tom="urgente">{erroAba}</div>}
          {aba === 'consultar' && pode && <><ConsultarAgora setAviso={setAviso} setErro={setErroAba} /><AbaConsulta buscaGlobal={buscaGlobal} setErro={setErroAba} /></>}
          {aba === 'conferencia' && pode && <PainelConferencia setAviso={setAviso} setErro={setErroAba} />}
        </div>
      )}

      {limpando && <LimparFila aberto fechar={() => setLimpando(false)} hoje={hoje} feito={(n) => { toast.success(n === 1 ? '1 publicação marcada como lida.' : `${n} publicações marcadas como lidas.`); void carregar(); }} />}
      <Dialog open={atalhos} onOpenChange={setAtalhos}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader><DialogTitle>Atalhos do teclado</DialogTitle></DialogHeader>
          <dl className="grid gap-3">{ATALHOS.map(([k, t]) => <div key={k} className="flex items-center justify-between gap-4"><dt>{t}</dt><dd className="flex gap-1">{k.split(' ').map((y) => <Kbd key={y}>{y}</Kbd>)}</dd></div>)}</dl>
        </DialogContent>
      </Dialog>
      {createPortal(<Toaster position={window.innerWidth < 1100 ? 'top-center' : 'bottom-center'} theme={document.documentElement.classList.contains('tema-escuro') ? 'dark' : 'light'} />, document.body)}
    </div>
  );
}

function Vazio({ filtrando, problema, resolvidas, limpar }: { filtrando: boolean; problema: boolean; resolvidas: boolean; limpar: () => void }) {
  const [Icone, titulo, texto] = filtrando ? [SearchX, 'Nada encontrado', 'Nenhuma publicação desta aba combina com a busca e os filtros.']
    : resolvidas ? [Newspaper, 'Nenhuma resolvida ainda', 'As publicações com prazo criado ou lidas aparecem aqui.']
      : problema ? [TriangleAlert, 'Nada pendente do que chegou', 'Podem faltar publicações. Confira o aviso acima antes de dar o dia por encerrado.']
        : [CircleCheck, 'Nada pendente', 'Todas as publicações captadas já foram resolvidas.'];
  return (
    <Empty className="min-h-[40vh]">
      <EmptyHeader><EmptyMedia variant="icon"><Icone /></EmptyMedia><EmptyTitle>{titulo}</EmptyTitle><EmptyDescription>{texto}</EmptyDescription></EmptyHeader>
      {filtrando && <EmptyContent><Button variant="outline" onClick={limpar}>Mostrar todas</Button></EmptyContent>}
    </Empty>
  );
}
