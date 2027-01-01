import { useCallback, useEffect, useRef, useState, type ComponentType, useLayoutEffect, lazy, Suspense } from 'react';
import {
  BadgeCheck, BarChart3, BellRing, Bot, BookMarked, Briefcase, Calculator, CalendarClock, CalendarDays, FileSignature, FileText, FolderSync,
  Gavel, LayoutDashboard, ListTodo, Megaphone, MessageCircle, MessagesSquare, Moon, Plug, Plus, Radar, Receipt,
  Scale, Search, Send, Settings, ShieldCheck, Sun, Timer, UserCog, UserPlus, UserRound, Users, UsersRound, Wallet, Workflow,
} from 'lucide-react';
import { authApi, chatApi, radarApi, type Notificacao, type SessaoRito } from './lib/api';
import { atendimentoWhatsappApi } from './lib/api-atendimento';
import { formatarDataDiaMes, hojeIso } from './lib/format';
import { afazeresApi } from './lib/api-afazeres';
import { ehFatal } from './lib/afazeres';
import {
  SEM_PENDENCIAS, TELAS, abaDaTela, caixinhas, contarPrazos, itemDaTela, itensDoMenu, montarMenu, pode, telaDoEndereco, telaPermitida,
  type ChaveSecao, type ItemMenu, type Pendencias, type SecaoDestino,
} from './lib/menu';
import { HORAS_VISIVEIS } from './lib/horas';
import { BarraCelular, MenuCelular, MenuLateral, iconeDoItem, type BotaoDaBarra, type DadosDoMenu } from './components/MenuLateral';
import { AvisoCartoes } from './components/fluxos/AvisoCartoes';
import { adiados } from './lib/adiados';
import { TelaAuth } from './components/TelaAuth';
import { Notificacoes } from './components/Notificacoes';
import { Inicio } from './components/Inicio';
import { CartaoAberto, EVENTO_PRAZOS_MUDARAM } from './components/afazeres/Comum';
import { PrazoAberto } from './components/PrazoAberto';
import { abrirItem, anotarEndereco, EVENTO_TELA, fecharItem, irParaTela, numeroDoEndereco, semItens, sePuder, trocarNoEndereco, useItem } from './lib/endereco';
import { AbasDaArea } from './components/AbasDaArea';
import { PaginaJurimetria } from './pages/Jurimetria';
import { EVENTO_MENSAGENS, PaginaMensagensAutomaticas } from './pages/MensagensAutomaticas';
import { whatsappApi } from './lib/api-whatsapp';
import { PaginaPaineis } from './pages/Paineis';
import { PaginaProcedimentos, PaginaQuadros } from './pages/Procedimentos';
import { EVENTO_QUADRO, EVENTO_QUADROS_MUDOU, irParaQuadro, quadroDoEndereco } from './lib/quadros';
import { fluxosApi, type FluxoComFases } from './lib/api-fluxos';
import { SeletorEquipe } from './components/SeletorEquipe';
import { EVENTO_EQUIPE } from './lib/api-equipes';
import { PaginaClientes } from './pages/Clientes';
import { BuscaPorOab } from './pages/Bases';
import { PaginaProcessos } from './pages/Processos';
import { PaginaPecas } from './pages/Pecas';
import { PaginaAgentes } from './pages/Agentes';
import { PaginaAgenda, PaginaTarefas } from './pages/Agenda';
import { PaginaAssistente } from './pages/Assistente';
import { ConfigWhatsApp, EVENTO_CONFIG_WHATSAPP, PaginaWhatsApp, type AbaWhatsApp } from './pages/WhatsApp';
import { PaginaConfiguracoes } from './pages/Configuracoes';
import { PaginaEquipeArea } from './pages/EquipeArea';
import { PaginaPraFazer } from './pages/PraFazer';
import { Pagina, Topo } from './ui/kit';
import { TrocaSuave } from './ui/troca';
import { teclaDaBusca } from './lib/atalho';
import { ChipCronometro } from './components/ChipCronometro';
import { PaginaCaso } from './pages/Caso';
import { PaginaJurisprudencia } from './pages/Jurisprudencia';
import { ComDestinos } from './components/Destinos';
import { PaginaFinanceiro, type AcaoFin, type FiltroFin } from './pages/Financeiro';
import { PaginaRelatorios } from './pages/Relatorios';
import { BuscaGlobal, type EscolhaBusca } from './components/BuscaGlobal';
import { PaginaChatEquipe } from './pages/ChatEquipe';
import { MarcaRito } from './components/MarcaRito';
import { EVENTO_IDENTIDADE, aplicarIdentidade, identidadeApi, type Identidade } from './lib/identidade';
import { marcarNotificacoes, notificacaoDaArea } from './lib/notificacoes-estado';
import { EVENTO_NOVA_PECA, NovaPeca, pedirNovaPeca, type PedidoDePeca } from './components/NovaPeca';

// a tela Publicações vem à parte: as peças dela não pesam no resto do Rito
const Publicacoes = lazy(() => import('./pages/publicacoes/Tela'));

// ícone de cada tela na busca (⌘K); o menu tem os seus em components/MenuLateral
const ICONE_TELA: Record<SecaoDestino, ComponentType<{ className?: string }>> = {
  radar: Radar, agenda: CalendarDays, prazos: CalendarClock, tarefas: ListTodo, clientes: Users, contatos: UserPlus, campanhas: Megaphone,
  documentos: FileText, drive: FolderSync, processos: Briefcase, bases: Search, pecas: FileSignature, peticoes: Send, modelos: FileText,
  chat: MessagesSquare, intimacoes: Gavel, procedimentos: Workflow, quadros: Workflow, whatsapp: MessageCircle, 'atendimento-whatsapp': MessageCircle,
  'mensagens-automaticas': BellRing, assistente: Bot, jurisprudencia: BookMarked, financeiro: Wallet, honorarios: Receipt, recebimentos: Receipt, despesas: Calculator,
  faturamento: FileText, horas: Timer, relatorios: BarChart3, paineis: LayoutDashboard, jurimetria: Scale, equipes: UsersRound, equipe: UserCog,
  cargos: BadgeCheck, auditoria: ShieldCheck, integracoes: Plug, conexoes: MessageCircle, agentes: Bot, 'ia-assistente': Bot, 'ia-atendimento': Bot,
  configuracoes: Settings, pedagio: Settings, conta: UserRound,
};
// endereços que só repetem outra tela (ou que estão escondidos): não entram na busca
const FORA_DA_BUSCA: SecaoDestino[] = ['recebimentos', 'atendimento-whatsapp', 'conexoes', 'horas', 'pedagio'];

const FILTRO_FIN: Partial<Record<SecaoDestino, FiltroFin>> = {
  despesas: 'despesa', faturamento: 'fatura', honorarios: 'contratos', horas: HORAS_VISIVEIS ? 'horas' : 'tudo',
};

const secaoDoEndereco = () => telaDoEndereco(window.location.hash);
const chaveRecolhidas = (usuario: number) => `rito-menu-recolhido:${usuario}`;

const ATALHO_BUSCA = teclaDaBusca(navigator.platform);

export function App() {
  const [sessao, setSessao] = useState<SessaoRito | null>(null);
  const [verificando, setVerificando] = useState(true);
  const [secao, setSecao] = useState<SecaoDestino>(() => secaoDoEndereco() || 'radar');
  // trocar a equipe no topo recarrega o conteúdo (as listas chegam recortadas pela API)
  const [versaoEquipe, setVersaoEquipe] = useState(0);
  // escuro por padrão; só quem clicou no sol fica no claro (a chave antiga era gravada sozinha, sem escolha)
  const [temaEscuro, setTemaEscuro] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('rito-tema-escolha') !== 'claro';
    } catch {
      return true;
    }
  });
  const trocarTema = () => {
    setTemaEscuro(!temaEscuro);
    try {
      window.localStorage.setItem('rito-tema-escolha', temaEscuro ? 'claro' : 'escuro');
    } catch {
      // ignora armazenamento indisponível
    }
  };
  // seções do menu que a pessoa recolheu: o navegador lembra, por pessoa
  const [recolhidas, setRecolhidas] = useState<Set<string>>(() => new Set());
  const usuarioId = sessao?.usuario.id;
  useEffect(() => {
    if (!usuarioId) return;
    try {
      const guardadas = JSON.parse(window.localStorage.getItem(chaveRecolhidas(usuarioId)) || '[]');
      setRecolhidas(new Set(Array.isArray(guardadas) ? guardadas : []));
    } catch {
      setRecolhidas(new Set());
    }
  }, [usuarioId]);
  const recolher = (secaoDoMenu: ChaveSecao) => {
    const novas = new Set(recolhidas);
    if (novas.has(secaoDoMenu)) novas.delete(secaoDoMenu); else novas.add(secaoDoMenu);
    setRecolhidas(novas);
    try {
      if (usuarioId) window.localStorage.setItem(chaveRecolhidas(usuarioId), JSON.stringify([...novas]));
    } catch {
      // sem armazenamento, vale até recarregar
    }
  };

  // antes de desenhar, para a tela não piscar no claro
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('tema-escuro', temaEscuro);
  }, [temaEscuro]);

  // pedidos vindos das telas. Item aberto vai para o endereço (lib/endereco.ts): recarregar mantém e "voltar" fecha
  useEffect(() => {
    const numero = (e: Event) => Number((e as CustomEvent<number>).detail) || 0;
    const abrirProcesso = (e: Event) => { if (numero(e)) abrirItem('processo', numero(e), 'processos'); };
    const abrirCliente = (e: Event) => { if (numero(e)) abrirItem('cliente', numero(e), 'clientes'); };
    const abrirPeca = (e: Event) => { if (numero(e)) abrirItem('peca', numero(e), 'pecas'); else { irParaTela('pecas'); setCasoAberto(null); setSecao('pecas'); } };
    const ir = (e: Event) => { const d = (e as CustomEvent<string>).detail; if (d) sePuder(semItens(window.location.href, d), () => { irParaTela(d); setCasoAberto(null); setSecao(d as SecaoDestino); }); };
    const tela = (e: Event) => { setCasoAberto(null); setSecao((e as CustomEvent<string>).detail as SecaoDestino); };
    const ouvir: Array<[string, (e: Event) => void]> = [['rito:abrir-processo', abrirProcesso], ['rito:abrir-cliente', abrirCliente],
      ['rito:abrir-peca', abrirPeca], ['rito:ir', ir], [EVENTO_TELA, tela]];
    for (const [nome, f] of ouvir) window.addEventListener(nome, f);
    return () => { for (const [nome, f] of ouvir) window.removeEventListener(nome, f); };
  }, []);

  const [destinoConfig, setDestinoConfig] = useState<{ wa: AbaWhatsApp; n: number } | null>(null);
  useEffect(() => {
    const abrir = (e: Event) => {
      const wa = ((e as CustomEvent<AbaWhatsApp>).detail || 'conexao') as AbaWhatsApp;
      if (wa === 'ia') { setSecao('ia-atendimento'); return; }
      setDestinoConfig((d) => ({ wa, n: (d?.n || 0) + 1 }));
      setSecao('integracoes');
    };
    window.addEventListener(EVENTO_CONFIG_WHATSAPP, abrir);
    return () => window.removeEventListener(EVENTO_CONFIG_WHATSAPP, abrir);
  }, []);
  useEffect(() => {
    if (secao === 'conexoes') {
      setDestinoConfig((d) => ({ wa: 'conexao', n: (d?.n || 0) + 1 }));
      setSecao('integracoes');
    } else if (secao !== 'integracoes') setDestinoConfig(null);
  }, [secao]);

  const busca = ''; // a busca agora é global (⌘K); as telas antigas recebem vazio
  const [menuAberto, setMenuAberto] = useState(false);
  const fecharMenu = useCallback(() => setMenuAberto(false), []);
  // números do menu: só o que a API confirmou (null = carregando ou falhou, e aí não aparece número)
  const [pendencias, setPendencias] = useState<Pendencias>(SEM_PENDENCIAS);
  const [casoAberto, setCasoAberto] = useState<number | null>(null);
  const [acaoFin, setAcaoFin] = useState<(AcaoFin & { n: number }) | null>(null);

  // endereço acompanha a tela (#clientes, #financeiro…): dá para voltar, recarregar e mandar o link
  useEffect(() => {
    const noEndereco = secaoDoEndereco();
    if (noEndereco !== secao) {
      const url = new URL(window.location.href);
      url.hash = `#${secao}`;
      // sem tela no endereço (primeira entrada): completa o passo atual, para o "voltar" não cair numa tela sem nome
      window.history[noEndereco ? 'pushState' : 'replaceState'](null, '', url);
      anotarEndereco();
    }
  }, [secao]);
  useEffect(() => {
    const voltar = () => { const s = secaoDoEndereco(); if (s) { setCasoAberto(null); setSecao(s); } };
    window.addEventListener('popstate', voltar);
    window.addEventListener('hashchange', voltar);
    return () => { window.removeEventListener('popstate', voltar); window.removeEventListener('hashchange', voltar); };
  }, []);

  /** cliente escolhido em "Recebido por cliente": Contratos abre só com os dele */
  const [clienteDosContratos, setClienteDosContratos] = useState<{ id: number; nome: string } | null>(null);
  const [paleta, setPaleta] = useState(false);
  const cartaoNoEndereco = useItem('cartao');
  const prazoNoEndereco = useItem('prazo');
  const [novaPeca, setNovaPeca] = useState<PedidoDePeca | null>(null);
  useEffect(() => {
    const abrir = (e: Event) => setNovaPeca((e as CustomEvent<PedidoDePeca>).detail);
    window.addEventListener(EVENTO_NOVA_PECA, abrir);
    return () => window.removeEventListener(EVENTO_NOVA_PECA, abrir);
  }, []);

  function irPara(s: SecaoDestino, clienteContratos: { id: number; nome: string } | null = null) {
    const destino = sessao ? telaPermitida(sessao, s) : s;
    setMenuAberto(false);
    sePuder(semItens(window.location.href, destino), () => {
      const daArea = notificacaoDaArea[s];
      if (daArea) marcarNotificacoes(daArea);
      setCasoAberto(null);
      setAcaoFin(null);
      setClienteDosContratos(clienteContratos);
      irParaTela(destino);
      setSecao(destino);
    });
  }

  function escolherNaBusca(e: EscolhaBusca) {
    setPaleta(false);
    if (e.tipo === 'tela') return irPara(e.id as SecaoDestino);
    if (e.tipo === 'clientes') return abrirItem('cliente', e.id, 'clientes');
    if (e.tipo === 'processos') return abrirItem('processo', e.id, 'processos');
    if (e.tipo === 'pecas') return abrirItem('peca', e.id, 'pecas');
    if (e.tipo === 'documentos') return abrirItem('documento', e.id, 'documentos');
    abrirItem('prazo', e.id);
  }

  // notificação: vai exatamente para o item; sem destino próprio, para a tela dele
  function abrirNotificacao(i: Notificacao) {
    const processoId = typeof i.processo === 'object' && i.processo ? i.processo.id : null;
    const clienteId = typeof i.cliente === 'object' && i.cliente ? i.cliente.id : null;
    const numero = Number(String(i.id).split(':')[1]) || null;
    if (i.destino) return irPara(i.destino);
    if (i.card_id) { abrirItem('cartao', i.card_id); if (i.tipo === 'relato') trocarNoEndereco('parte', i.aba || 'relato'); return; }
    if (i.tipo === 'whatsapp' && numero) {
      sessionStorage.setItem('rito-abrir-conversa', String(numero));
      irPara('whatsapp');
      window.dispatchEvent(new CustomEvent('rito:abrir-conversa', { detail: numero }));
      return;
    }
    // o próprio item: o prazo, a publicação, a tarefa ou o compromisso
    if (i.tipo === 'prazo' && numero && String(i.id).startsWith('prazo:')) return abrirItem('prazo', numero);
    if (i.tipo === 'intimacao' && numero) return abrirItem('publicacao', numero, 'intimacoes');
    if (i.tipo === 'tarefa' && numero) return abrirItem('tarefa', numero, 'tarefas');
    if (i.tipo === 'compromisso' && numero) return abrirItem('compromisso', numero, 'agenda');
    if (processoId && ['prazo', 'movimentacao', 'processo', 'novo_processo', 'compartilhado'].includes(i.tipo)) {
      window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: processoId }));
      return;
    }
    if (clienteId && ['lead', 'documento'].includes(i.tipo)) return abrirItem('cliente', clienteId, 'clientes');
    const tela: Record<string, SecaoDestino> = { intimacao: 'intimacoes', tarefa: 'tarefas', compromisso: 'agenda', documento: 'documentos', lead: 'contatos', faturamento: 'financeiro', prazo: 'prazos' };
    irPara(tela[i.tipo] || 'radar');
  }
  function lancarHoras(casoId: number, processoId: number | null = null) {
    setCasoAberto(null);
    setAcaoFin((a) => ({ acao: 'horas', caso: casoId, processo: processoId, n: (a?.n || 0) + 1 }));
    setSecao('financeiro');
  }

  // quadros do escritório (itens do menu): carregam ao entrar e quando a tela deles avisa que mudou
  const [quadros, setQuadros] = useState<FluxoComFases[]>([]);
  // a bolinha da aba "Mensagens automáticas": relida ao entrar na área de Atendimento e quando algo muda lá
  const [mensagensLigadas, setMensagensLigadas] = useState<boolean | undefined>(undefined);
  const naAreaDeAtendimento = !!sessao && ['whatsapp', 'atendimento-whatsapp', 'mensagens-automaticas', 'assistente', 'contatos'].includes(secao);
  useEffect(() => {
    if (!naAreaDeAtendimento) return;
    const reler = () => { whatsappApi.status().then((r) => setMensagensLigadas(r.automaticas_ligadas)).catch(() => setMensagensLigadas(undefined)); };
    reler();
    window.addEventListener(EVENTO_MENSAGENS, reler);
    return () => window.removeEventListener(EVENTO_MENSAGENS, reler);
  }, [naAreaDeAtendimento]);
  /** a última busca falhou: o menu avisa, em vez de só ficar sem os quadros, e o painel tenta de novo sozinho */
  const [falhaQuadros, setFalhaQuadros] = useState<'falhou' | 'tentando' | null>(null);
  const [quadroAtual, setQuadroAtual] = useState(quadroDoEndereco);
  useEffect(() => {
    if (!sessao || !pode(sessao, 'procedimentos')) { setQuadros([]); setFalhaQuadros(null); return undefined; }
    let vivo = true;
    let espera = 0;
    const carregar = () => {
      window.clearTimeout(espera);
      setFalhaQuadros((f) => (f ? 'tentando' : null));
      fluxosApi.listar()
        .then((r) => { if (vivo) { setQuadros(r.fluxos); setFalhaQuadros(null); } })
        .catch(() => {
          if (!vivo) return;
          setFalhaQuadros('falhou');
          window.clearTimeout(espera);
          espera = window.setTimeout(carregar, 20000);
        });
    };
    const escolheu = () => setQuadroAtual(quadroDoEndereco());
    carregar();
    window.addEventListener(EVENTO_QUADROS_MUDOU, carregar);
    window.addEventListener(EVENTO_QUADRO, escolheu);
    window.addEventListener('popstate', escolheu);
    return () => {
      vivo = false;
      window.clearTimeout(espera);
      window.removeEventListener(EVENTO_QUADROS_MUDOU, carregar);
      window.removeEventListener(EVENTO_QUADRO, escolheu);
      window.removeEventListener('popstate', escolheu);
    };
  }, [sessao]);

  // mensagens não lidas do chat da equipe (no menu): a cada 20 s
  const atualizarChat = useCallback(() => {
    chatApi.salas()
      .then((r) => setPendencias((p) => ({ ...p, chat: r.nao_lidas })))
      .catch(() => setPendencias((p) => ({ ...p, chat: null })));
  }, []);
  useEffect(() => {
    if (!sessao || !pode(sessao, 'chat')) return undefined;
    atualizarChat();
    const t = window.setInterval(atualizarChat, 20000);
    return () => window.clearInterval(t);
  }, [sessao, atualizarChat]);
  // tela fora do cargo (endereço salvo, Home de quem não vê o Radar): vai para a que a pessoa vê
  useEffect(() => {
    if (!sessao) return;
    const certa = telaPermitida(sessao, secao);
    if (certa !== secao) setSecao(certa);
  }, [sessao, secao]);

  const sessaoAtual = useRef<SessaoRito | null>(null);
  sessaoAtual.current = sessao;
  // prazos, publicações e conversas. Quem não vê a tela não recebe o número (nem pergunta à API)
  const atualizarResumo = useCallback((s: SessaoRito | null = null) => {
    const quem = s ?? sessaoAtual.current;
    if (!quem) return;
    if (pode(quem, 'prazos')) {
      // a mesma lista da tela Prazos e da Home: prazos cadastrados e prazos fatais de cartão, sem contar duas vezes
      afazeresApi.listar()
        .then((r) => setPendencias((p) => ({ ...p, prazos: contarPrazos(r.itens.filter((i) => ehFatal(i) && !i.feito && i.data).map((i) => ({ vencimento: i.data! })), r.hoje) })))
        .catch(() => setPendencias((p) => ({ ...p, prazos: null })));
    }
    if (pode(quem, 'intimacoes') && pode(quem, 'radar')) {
      radarApi.resumo()
        .then((r) => setPendencias((p) => ({ ...p, publicacoes: r.por_tipo?.intimacao ?? 0 })))
        .catch(() => setPendencias((p) => ({ ...p, publicacoes: null })));
    }
    if (pode(quem, 'whatsapp')) {
      atendimentoWhatsappApi.inbox()
        .then((w) => setPendencias((p) => ({ ...p, atendimento: w.contadores?.aguardando ?? null })))
        .catch(() => setPendencias((p) => ({ ...p, atendimento: null })));
    }
  }, []);
  const atualizarDaTela = useCallback(() => atualizarResumo(), [atualizarResumo]);
  /** mudou algo no prazo ou cartão aberto por cima: o menu e a lista de baixo releem */
  const mudouNoItem = useCallback(() => { atualizarResumo(); window.dispatchEvent(new Event(EVENTO_PRAZOS_MUDARAM)); }, [atualizarResumo]);
  useEffect(() => {
    if (!sessao) { setPendencias(SEM_PENDENCIAS); return undefined; }
    atualizarResumo(sessao);
    const t = window.setInterval(() => atualizarResumo(), 60000);
    return () => window.clearInterval(t);
  }, [sessao, atualizarResumo]);

  useEffect(() => {
    const trocou = () => {
      setVersaoEquipe((v) => v + 1);
      setPendencias(SEM_PENDENCIAS); // os números da outra equipe não valem para esta
      atualizarResumo();
    };
    window.addEventListener(EVENTO_EQUIPE, trocou);
    return () => window.removeEventListener(EVENTO_EQUIPE, trocou);
  }, [atualizarResumo]);

  // identidade visual do escritório (logo, nome e cor): carrega ao entrar e muda quando o dono salva
  const [identidade, setIdentidade] = useState<Identidade | null>(null);
  const contaDaSessao = sessao?.conta.id;
  useEffect(() => {
    if (!contaDaSessao) {
      setIdentidade(null);
      return;
    }
    identidadeApi.obter().then(setIdentidade).catch(() => setIdentidade(null));
    const mudou = (e: Event) => setIdentidade((e as CustomEvent<Identidade>).detail);
    window.addEventListener(EVENTO_IDENTIDADE, mudou);
    return () => window.removeEventListener(EVENTO_IDENTIDADE, mudou);
  }, [contaDaSessao]);
  useEffect(() => aplicarIdentidade(identidade), [identidade]);

  useEffect(() => {
    authApi
      .eu()
      .then(setSessao)
      .catch(() => setSessao(null))
      .finally(() => setVerificando(false));
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaleta((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function sair() {
    await adiados.gravarTudo(); // o que estava nos 5 segundos do "Desfazer" é gravado antes de a sessão acabar
    await authApi.sair().catch(() => {});
    setSessao(null);
    setSecao('radar');
  }

  if (verificando) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f5f5f3] rito-shell text-sm text-neutral-500">
        Carregando painel do Rito...
      </div>
    );
  }

  if (!sessao) {
    return (
      <TelaAuth
        onAutenticado={(s) => {
          setSessao(s);
          authApi.eu().then(setSessao).catch(() => null); // traz a foto e o telefone (o login não manda)
        }}
      />
    );
  }

  const tela = telaPermitida(sessao, secao);
  const menu = montarMenu(sessao, quadros);
  const itemAtivo = casoAberto !== null ? itemDaTela(menu, 'clientes') : itemDaTela(menu, tela, quadroAtual || quadros[0]?.id || 0);
  const numeros = caixinhas(sessao, pendencias);
  function escolherNoMenu(i: ItemMenu) {
    if (i.quadro !== undefined) irParaQuadro(i.quadro);
    irPara(i.telas[0]);
  }
  const dadosMenu: DadosDoMenu = {
    menu,
    ativo: itemAtivo?.chave ?? null,
    caixinhas: numeros,
    recolhidas,
    onRecolher: recolher,
    onItem: escolherNoMenu,
    falhaQuadros,
    onTentarQuadros: () => window.dispatchEvent(new Event(EVENTO_QUADROS_MUDOU)),
    usuario: { nome: sessao.usuario.nome, foto: sessao.usuario.foto, cargo: sessao.cargo?.nome || sessao.usuario.papel_rotulo },
    onConta: () => irPara('conta'),
    onSair: () => void sair(),
  };
  const abas = casoAberto === null && itemAtivo && itemAtivo.telas.length > 1
    ? itemAtivo.telas.map((id) => ({ id, rotulo: TELAS[id].rotulo, ponto: id === 'mensagens-automaticas' ? mensagensLigadas : undefined })) : [];

  // no tema escuro usa a versão própria, se houver
  const logoEscritorio = (temaEscuro && identidade?.logo_escura) || identidade?.logo || null;
  // canto da barra: o monograma; sem ele, o símbolo; sem os dois, a marca do Rito
  const monograma = (temaEscuro ? identidade?.monograma_escuro || identidade?.monograma : identidade?.monograma) || null;
  const imagemDaMarca = monograma || identidade?.simbolo || null;
  const marca = {
    nome: identidade?.nome_exibido || sessao.conta.nome,
    logo: logoEscritorio,
    logoPrecisaDeFundo: temaEscuro && !identidade?.logo_escura,
    monograma: imagemDaMarca
      ? <img src={imagemDaMarca} alt="" data-fundo={temaEscuro && !monograma} />
      : <MarcaRito bater={tela} className="w-10 h-10 rounded-[10px]" />,
  };

  // busca (⌘K): todas as telas que a pessoa vê, com a seção do menu onde ficam
  const ondeFica = (id: SecaoDestino) => {
    const s = menu.secoes.find((x) => x.itens.some((i) => i.telas.includes(abaDaTela(id))));
    return s?.rotulo ?? itensDoMenu(menu).find((i) => i.telas.includes(abaDaTela(id)))?.rotulo;
  };
  const telasDaBusca = (Object.keys(TELAS) as SecaoDestino[])
    .filter((id) => !FORA_DA_BUSCA.includes(id) && pode(sessao, id))
    .map((id) => ({ id, rotulo: TELAS[id].rotulo, icone: ICONE_TELA[id], area: ondeFica(id) }));

  // celular: atalhos da barra de baixo
  const atalho = (chave: string, rotulo: string, destino: SecaoDestino): BotaoDaBarra[] => {
    const item = itensDoMenu(menu).find((i) => i.chave === chave);
    if (!item || !pode(sessao, destino)) return [];
    return [{ chave, rotulo, icone: iconeDoItem(item), cx: numeros[chave], ativo: itemAtivo?.chave === chave, ir: () => irPara(destino) }];
  };
  const atalhos = [
    ...atalho('home', 'Home', 'radar'),
    ...atalho('agenda', 'Agenda', 'agenda'),
    ...(pode(sessao, 'prazos') ? atalho('prazos', 'Prazos', 'prazos') : atalho('prazos', 'Tarefas', 'tarefas')),
    ...atalho('atendimento', 'Conversas', 'whatsapp'),
  ];

  return (
    <div className="min-h-screen flex bg-[#f5f5f3] text-[#15181e] rito-shell transition-colors duration-200">
      <MenuLateral d={dadosMenu} marca={marca} onInicio={() => irPara('radar')} />
      <AvisoCartoes />

      {/* Área principal */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar limpa estilo Apple: Título + Data | Switcher Sol/Lua central | Busca + Ações + CTA */}
        <header className="sticky top-0 z-20 relative bg-[#f5f5f3]/86 rito-topbar backdrop-blur-md px-4 md:px-7 py-3 flex items-center justify-between gap-3 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] transition-colors duration-200">
          {/* Esquerda: data e equipe */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="hidden sm:inline-flex items-center gap-1.5 rito-chip-suave border px-2.5 py-1.5 text-[13px] font-medium tabular-nums whitespace-nowrap">
                <CalendarDays className="w-3.5 h-3.5 opacity-70" />
                {formatarDataDiaMes(hojeIso())}
              </span>
              <SeletorEquipe />
            </div>
          </div>

          {/* Centro absoluto: Switcher animado Sol + Lua */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={trocarTema}
              data-escuro={temaEscuro ? 'true' : 'false'}
              title={temaEscuro ? 'Alternar para modo claro' : 'Alternar para modo noturno'}
              aria-label={temaEscuro ? 'Alternar para modo claro' : 'Alternar para modo noturno'}
              aria-pressed={temaEscuro}
              className="tema-switch-track cursor-pointer"
            >
              <span
                aria-hidden="true"
                className="tema-estrela w-[2.5px] h-[2.5px] top-[8px] left-[20px]"
                style={{ animationDelay: '0ms' }}
              />
              <span
                aria-hidden="true"
                className="tema-estrela w-[2px] h-[2px] bottom-[9px] left-[29px]"
                style={{ animationDelay: '850ms' }}
              />
              <span
                aria-hidden="true"
                className="tema-estrela w-[2px] h-[2px] top-[13px] left-[34px]"
                style={{ animationDelay: '1650ms' }}
              />

              <span aria-hidden="true" className="tema-switch-thumb" />

              <span className="relative z-10 w-8 h-8 flex items-center justify-center">
                <Sun className="w-[15px] h-[15px] tema-icone-sol" />
              </span>

              <span className="relative z-10 w-8 h-8 flex items-center justify-center">
                <Moon className="w-[15px] h-[15px] tema-icone-lua" />
              </span>
            </button>
          </div>

          {/* Direita: Busca + Cronômetro + Ações circulares + Nova peça */}
          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end min-w-0">
            <button
              type="button"
              onClick={() => setPaleta(true)}
              aria-label={`Buscar no escritório (${ATALHO_BUSCA})`}
              className="flex-none w-9 h-9 justify-center sm:h-auto sm:justify-start sm:w-56 lg:w-72 max-w-xs flex items-center gap-2 rito-input border sm:pl-3.5 sm:pr-2 sm:py-1.5 text-[13px] hover:brightness-95 transition cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline flex-1 text-left truncate">Buscar cliente, processo, prazo…</span>
              <span className="hidden lg:inline-block rito-chip-suave border px-1.5 text-[13px] font-medium whitespace-nowrap">{ATALHO_BUSCA}</span>
            </button>

            {HORAS_VISIVEIS && (tela !== 'horas' || casoAberto !== null) && (
              <ChipCronometro usuarioId={sessao.usuario.id} onAbrir={() => irPara('horas')} />
            )}

            <Notificacoes onAbrir={abrirNotificacao} versao={versaoEquipe} />

            <button
              type="button"
              onClick={() => irPara('configuracoes')}
              title="Configurações"
              aria-label="Configurações"
              className="hidden sm:flex w-9 h-9 rounded-full bg-white rito-btn-circulo border border-black/[0.07] items-center justify-center text-neutral-600 hover:border-black/20 hover:text-[#15181e] transition cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(21,24,30,0.03)]"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => (sessao.permissoes.juridico ? pedirNovaPeca({ processo: numeroDoEndereco('processo') ?? undefined }) : irPara('clientes'))}
              className="btn-primario-rito hidden sm:inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold tracking-[-0.01em] cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" />
              <span>{sessao.permissoes.juridico ? 'Nova peça' : 'Novo cliente'}</span>
            </button>
          </div>
        </header>

        {/* Conteúdo da página */}
        <main key={versaoEquipe} className="flex-1 px-4 md:px-7 pb-28 md:pb-8 pt-2 max-w-[1440px] w-full mx-auto">
          <AbasDaArea abas={abas} atual={abaDaTela(tela)} onTrocar={irPara} />
          <TrocaSuave chave={casoAberto !== null ? `caso:${casoAberto}` : tela}>
            {casoAberto !== null ? (
              <PaginaCaso
                sessao={sessao}
                casoId={casoAberto}
                onVoltar={() => setCasoAberto(null)}
                onLancarHoras={lancarHoras}
              />
            ) : (
              <>
                {tela === 'radar' && (
                  <Inicio
                    sessao={sessao}
                    buscaGlobal={busca}
                    onIrPara={irPara}
                    onAtualizarResumo={atualizarDaTela}
                  />
                )}
                {tela === 'prazos' && <PaginaPraFazer sessao={sessao} onAtualizarResumo={atualizarDaTela} />}
                {tela === 'tarefas' && <PaginaTarefas sessao={sessao} buscaGlobal={busca} />}
                {(tela === 'pecas' || tela === 'peticoes' || tela === 'modelos') && <Pagina><PaginaPecas key={tela} sessao={sessao} buscaGlobal={busca} inicial={tela} /></Pagina>}
                {tela === 'intimacoes' && <Pagina><Suspense fallback={<p role="status">Carregando as publicações…</p>}><Publicacoes sessao={sessao} buscaGlobal={busca} /></Suspense></Pagina>}
                {tela === 'procedimentos' && <PaginaProcedimentos sessao={sessao} />}
                {tela === 'quadros' && <PaginaQuadros sessao={sessao} />}
                {tela === 'agenda' && <PaginaAgenda sessao={sessao} buscaGlobal={busca} />}
                {tela === 'agentes' && <Pagina><PaginaAgentes sessao={sessao} /></Pagina>}
                {tela === 'jurisprudencia' && <Pagina><PaginaJurisprudencia sessao={sessao} /></Pagina>}
                {tela === 'bases' && <Pagina><Topo titulo="Buscar pela OAB" /><BuscaPorOab /></Pagina>}
                {tela === 'assistente' && <Pagina><PaginaAssistente key={tela} sessao={sessao} /></Pagina>}
                {tela === 'ia-assistente' && <Pagina><PaginaAssistente key={tela} sessao={sessao} parte="configurar" /></Pagina>}
                {tela === 'ia-atendimento' && <Pagina><Topo titulo="IA do assistente" /><ConfigWhatsApp sessao={sessao} so={['ia']} abaInicial="ia" /></Pagina>}
                {tela === 'mensagens-automaticas' && <PaginaMensagensAutomaticas sessao={sessao} />}
                {(tela === 'whatsapp' || tela === 'atendimento-whatsapp') && (
                  <PaginaWhatsApp sessao={sessao} onAtualizarResumo={atualizarDaTela} />
                )}
                {(tela === 'configuracoes' || tela === 'pedagio') && <PaginaConfiguracoes key="geral" sessao={sessao} onSessao={setSessao} />}
                {tela === 'conta' && <PaginaConfiguracoes key="conta" modo="conta" sessao={sessao} onSessao={setSessao} />}
                {(tela === 'integracoes' || tela === 'conexoes') && (
                  <PaginaConfiguracoes key="integracoes" modo="integracoes" sessao={sessao} destinoWhatsapp={destinoConfig} onSessao={setSessao} />
                )}
                {(tela === 'equipes' || tela === 'equipe' || tela === 'auditoria' || tela === 'cargos') && <PaginaEquipeArea sessao={sessao} secao={tela} />}
                {tela === 'chat' && <PaginaChatEquipe sessao={sessao} onLidas={atualizarChat} />}
                {tela === 'processos' && (
                  <PaginaProcessos
                    sessao={sessao}
                    buscaGlobal={busca}
                    onAtualizarResumo={atualizarDaTela}
                    onAbrirCaso={setCasoAberto}
                    onLancarHoras={lancarHoras}
                  />
                )}
                {(tela === 'clientes' || tela === 'contatos' || tela === 'documentos' || tela === 'drive' || tela === 'campanhas') && (
                  <ComDestinos sessao={sessao}><PaginaClientes
                    key={tela}
                    abaInicial={tela === 'drive' ? 'documentos' : tela}
                    noDrive={tela === 'drive'}
                    sessao={sessao}
                    buscaGlobal={busca}
                    onAtualizarResumo={atualizarDaTela}
                    onAbrirCaso={setCasoAberto}
                  /></ComDestinos>
                )}
                {(tela === 'financeiro' || tela === 'horas' || tela === 'despesas' || tela === 'honorarios' || tela === 'faturamento' || tela === 'recebimentos') && (
                  <PaginaFinanceiro
                    sessao={sessao}
                    filtroInicial={FILTRO_FIN[tela] || 'tudo'}
                    acaoInicial={acaoFin}
                    onAbrirCliente={(id) => abrirItem('cliente', id, 'clientes')}
                    cliente={clienteDosContratos}
                    onAbrirContratos={(cliente) => irPara('honorarios', cliente)}
                  />
                )}
                {tela === 'relatorios' && <ComDestinos sessao={sessao}><PaginaRelatorios sessao={sessao} /></ComDestinos>}
                {tela === 'jurimetria' && <ComDestinos sessao={sessao}><Pagina><PaginaJurimetria /></Pagina></ComDestinos>}
                {tela === 'paineis' && <ComDestinos sessao={sessao}><PaginaPaineis /></ComDestinos>}
              </>
            )}
          </TrocaSuave>
        </main>
      </div>

      {menuAberto && <MenuCelular d={dadosMenu} onFechar={fecharMenu} />}
      <BarraCelular botoes={atalhos} menuAberto={menuAberto} onMenu={() => setMenuAberto((v) => !v)} />
      {/* o quadro abre o cartão por conta própria; nas outras telas, por cima delas */}
      {cartaoNoEndereco !== null && tela !== 'procedimentos' && (
        <CartaoAberto key={cartaoNoEndereco} cardId={cartaoNoEndereco} sessao={sessao} onFechar={() => fecharItem('cartao')} onMudou={mudouNoItem} />
      )}
      {prazoNoEndereco !== null && (
        <PrazoAberto key={prazoNoEndereco} id={prazoNoEndereco} sessao={sessao} onFechar={() => fecharItem('prazo')} onMudou={mudouNoItem} />
      )}
      {novaPeca && (
        <NovaPeca pedido={novaPeca} onFechar={() => setNovaPeca(null)}
          onCriada={(id) => { setNovaPeca(null); abrirItem('peca', id, 'pecas'); }}
          onSubirModelo={() => { setNovaPeca(null); window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'modelos' })); }} />
      )}
      {paleta && (
        <BuscaGlobal
          telas={telasDaBusca}
          onEscolher={escolherNaBusca}
          onFechar={() => setPaleta(false)}
        />
      )}
    </div>
  );
}
