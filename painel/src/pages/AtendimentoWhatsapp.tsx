import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { contem } from '../lib/busca';
import { eCelular, useCelular } from '../lib/celular';
import { usePorConversa } from '../lib/porConversa';
import { abrirItem, fecharItem, useItem } from '../lib/endereco';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Bot,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  Hand,
  Inbox,
  Loader2,
  MessageCircle,
  Plus,
  RotateCcw,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  StickyNote,
  UserRound,
  Wifi,
  WifiOff,
  X,
  Zap,
  Instagram,
  Mic,
  Paperclip,
  Pencil,
  Square,
  SquareCheck,
  Trash2,
  Phone,
  Lock,
  Pin,
} from 'lucide-react';
import { MenuDaConversa } from '../components/MenuDaConversa';
import { TrechoAchado, useBuscaNoTexto } from '../components/BuscaWhatsapp';
import { Avatar } from '../components/Avatar';
import { SeletorNumeros } from '../components/SeletorNumeros';
import { JanelaQr, LigarMeuWhatsapp } from '../components/LigarWhatsapp';
import { ListaVazia } from '../components/ListaVaziaWhatsapp';
import { chaveDaEscolha, criarSequencia, escolhaValida, itensDoSeletor, meuPessoal, mostrarSeletor, nomeSugeridoDoMeu, ordenarComFixadas, type EscolhaNumero } from '../lib/numeros-whatsapp';
import { GerenciarRespostas, SeletorRespostas, filtrarRespostas } from '../components/RespostasRapidas';
import { DetalheContato } from '../components/DetalheContato';
import { FalhaDeEnvio, MidiaNaMensagem, ehRotuloDeMidia, paraBase64, relogioTexto, useGravadorAudio } from '../components/MidiaWhatsapp';
import { EditarMensagem, MarcaEditada } from '../components/EdicaoWhatsapp';
import { TextoWhatsapp } from '../components/TextoWhatsapp';
import { ErroApi, cargoPode, meuNumeroApi, numerosApi, type MeuNumero, type NumeroWhatsapp, type SessaoRito } from '../lib/api';
import { NumerosWhatsapp } from '../components/NumerosWhatsapp';
import { ConfirmarExclusao, LixeiraWhatsapp } from '../components/LixeiraWhatsapp';
import { CartaoDaConversa } from '../components/fluxos/CartaoDaConversa';
import { FalhaAoCarregar, Modal, Blocos } from '../ui/kit';
import { useAlturaLembrada } from '../lib/altura';
import {
  atendimentoWhatsappApi,
  lixeiraApi,
  type EsperaResposta,
  type WaConexaoResumo,
  type WaConversaInbox,
  type WaMensagem,
  type WaNotaInterna,
  type WaRespostaRapida,
  type WaSetor,
} from '../lib/api-atendimento';
import { horaLocal as horaCurta } from '../lib/format';

type FiltroVista = 'aguardando' | 'minhas' | 'abertas' | 'resolvidas' | 'assistente';

// paleta travada: grafite e tons terrosos discretos (nada de roxo, rosa ou azul vivo)
const CORES_SETOR = ['#17191e', '#5d6068', '#2f8a62', '#b8323f', '#8a6d3b', '#4a5560'];

const EXEMPLOS_SIMULADOR = [
  'Oi, como está o andamento do meu processo?',
  'Recebi uma notificação trabalhista e preciso falar com advogado',
  'Quanto custa uma revisão de pensão alimentícia?',
  'Pode me mandar o boleto dos honorários deste mês?',
  'Quero falar com uma pessoa da equipe',
];

function formatarTelefoneBr(numero: string | null | undefined): string {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4);
    const resto = d.slice(4);
    return resto.length === 9
      ? `+55 (${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}`
      : `+55 (${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
  }
  return d ? `+${d}` : 'Sem número';
}

function textoEspera(iso: string | null | undefined): string {
  if (!iso) return '';
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

// navegador sem armazenamento (modo privado) só perde a lembrança do número escolhido
const lerEscolha = (usuarioId: number) => { try { return localStorage.getItem(chaveDaEscolha(usuarioId)); } catch { return null; } };
const guardarEscolha = (usuarioId: number, id: EscolhaNumero) => { try { localStorage.setItem(chaveDaEscolha(usuarioId), String(id)); } catch { /* sem lembrança */ } };

export function PaginaAtendimentoWhatsapp({
  sessao,
  onAtualizarResumo,
  embutido = false,
}: {
  sessao: SessaoRito;
  onAtualizarResumo: () => void;
  /** dentro da página WhatsApp (aba Conversas): sem título próprio */
  embutido?: boolean;
}) {
  const [conversas, setConversas] = useState<WaConversaInbox[]>([]);
  const [contadores, setContadores] = useState<{ abertas: number; aguardando: number; minhas: number; resolvidas: number; assistente?: number }>({ abertas: 0, aguardando: 0, minhas: 0, resolvidas: 0, assistente: 0 });
  const [setores, setSetores] = useState<WaSetor[]>([]);
  const [equipe, setEquipe] = useState<Array<{ id: number; nome: string; papel: string }>>([]);
  const [conexao, setConexao] = useState<WaConexaoResumo | null>(null);
  const [iaLigadaGlobal, setIaLigadaGlobal] = useState(true);

  const [vista, setVista] = useState<FiltroVista>('abertas');
  const [setorFiltro, setSetorFiltro] = useState<number | 'todos'>('todos');
  // números do escritório, com a Organização (api/src/wa-numeros.js): filtro e etiqueta na conversa quando há mais de um, e simulador por número
  const [numeros, setNumeros] = useState<NumeroWhatsapp[]>([]);
  const [numerosVieram, setNumerosVieram] = useState(false);
  // qual número está à vista; a escolha fica guardada no navegador, por pessoa
  const [numeroFiltro, setNumeroFiltro] = useState<EscolhaNumero>(() => {
    const g = lerEscolha(sessao.usuario.id);
    return g === 'meu' ? 'meu' : Number(g) > 0 ? Number(g) : 'todos';
  });
  const numeroRef = useRef(numeroFiltro);
  numeroRef.current = numeroFiltro;
  const [porNumero, setPorNumero] = useState<Array<{ numero_id: number | null; aguardando: number }>>([]);
  const [meu, setMeu] = useState<MeuNumero | null>(null);
  const [ligandoMeu, setLigandoMeu] = useState(false);
  const [qrDoMeu, setQrDoMeu] = useState<{ id: number; nome: string } | null>(null);
  const [sequencia] = useState(criarSequencia);
  const [numerosAberto, setNumerosAberto] = useState(false);
  const [simNumeroId, setSimNumeroId] = useState<number | ''>('');
  const carregarNumeros = useCallback(() => {
    numerosApi.listar().then((r) => setNumeros(r.numeros.filter((n) => n.meu !== false))).catch(() => undefined).finally(() => setNumerosVieram(true));
    meuNumeroApi.ver().then(setMeu).catch(() => undefined);
  }, []);
  useEffect(() => { carregarNumeros(); }, [carregarNumeros]);
  const [busca, setBusca] = useState('');
  // vinda de uma notificação: abre exatamente essa conversa
  const [avisada] = useState(() => {
    const n = Number(sessionStorage.getItem('rito-abrir-conversa'));
    sessionStorage.removeItem('rito-abrir-conversa');
    return n || null;
  });
  const [selecionadaId, setSelecionadaId] = useState<number | null>(avisada);
  // no celular, lista e conversa aparecem uma de cada vez; a aberta fica no endereço, e o "voltar" do aparelho volta à lista
  const celular = useCelular();
  const noEndereco = useItem('conversa');
  useEffect(() => { if (celular) setSelecionadaId(noEndereco); }, [celular, noEndereco]);
  useEffect(() => { if (avisada && eCelular()) abrirItem('conversa', avisada); }, [avisada]);
  const abrirConversa = useCallback((id: number) => { if (eCelular()) abrirItem('conversa', id); else setSelecionadaId(id); }, []);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [acoesAbertas, setAcoesAbertas] = useState(false);
  useEffect(() => { setAcoesAbertas(false); }, [selecionadaId]);
  useEffect(() => {
    const abrir = (e: Event) => { const n = Number((e as CustomEvent<number>).detail); if (n) { sessionStorage.removeItem('rito-abrir-conversa'); abrirConversa(n); } };
    window.addEventListener('rito:abrir-conversa', abrir);
    return () => window.removeEventListener('rito:abrir-conversa', abrir);
  }, [abrirConversa]);

  const [detalhe, setDetalhe] = useState<{
    conversa: WaConversaInbox & { cliente_email?: string | null; cliente_telefone?: string | null };
    mensagens: WaMensagem[];
    notas: WaNotaInterna[];
    processos: Array<{ id: number; numero_cnj: string; classe: string | null; tribunal: string | null }>;
    espera: EsperaResposta | null;
  } | null>(null);

  // o que ainda não saiu fica preso à conversa em que foi escrito (lib/porConversa.ts)
  const [modoComposer, setModoComposer] = usePorConversa<'mensagem' | 'nota'>(selecionadaId, 'mensagem');
  const [rascunho, setRascunho] = usePorConversa(selecionadaId, '');
  const [enviando, setEnviando] = useState(false);
  const [carregando, setCarregando] = useState(true);
  // a lista não veio: null = tudo certo; o motivo só quando é recusa de acesso (aí não adianta tentar de novo)
  const [falhaLista, setFalhaLista] = useState<{ motivo: string | null } | null>(null);
  const [listaVeio, setListaVeio] = useState(false);
  // setores e números chegam em tempos diferentes: o lugar deles fica reservado, para a lista não descer
  const faixaTopo = useAlturaLembrada('whatsapp-topo', !carregando && numerosVieram);
  const contagem = (n: number) => (listaVeio ? n : '–');
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // Novo setor rápido (dono)
  const [modalSetor, setModalSetor] = useState(false);
  const [novoSetorNome, setNovoSetorNome] = useState('');
  const [novoSetorCor, setNovoSetorCor] = useState('#17191e');

  // Simulador de atendimento
  const [simuladorAberto, setSimuladorAberto] = useState(false);
  // Esc fecha o celular simulado, como as outras janelas
  useEffect(() => {
    if (!simuladorAberto) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setSimuladorAberto(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [simuladorAberto]);
  const [simNome, setSimNome] = useState('João Paulo (Simulador)');
  const [simNumero, setSimNumero] = useState('11998765432');
  const [simTexto, setSimTexto] = useState('');
  const [simOcupado, setSimOcupado] = useState(false);
  const [simPassos, setSimPassos] = useState<Array<{ tipo: 'entrou' | 'setor' | 'ia' | 'equipe'; texto: string }>>([]);
  const [simResposta, setSimResposta] = useState<string | null>(null);
  const [simConversaId, setSimConversaId] = useState<number | null>(null);

  // equipe no mesmo número (como na GPI): assinatura, puxar a conversa e respostas rápidas
  const [eu, setEu] = useState<{ id: number; nome: string; dono: boolean; exclui?: boolean } | null>(null);
  // excluir conversa: a janela de confirmação, a lixeira e a escolha de várias (null = não está escolhendo)
  const [excluindo, setExcluindo] = useState<number[] | null>(null);
  const [lixeiraAberta, setLixeiraAberta] = useState(false);
  const [escolhidas, setEscolhidas] = useState<Set<number> | null>(null);
  const podeExcluir = (c: WaConversaInbox) => !c.exclusao_pedida_em && (c.pessoal || !!eu?.exclui);
  const temLixeira = !!eu?.dono || numeros.some((n) => n.funcao === 'pessoal' && n.meu);
  const [assinarEquipe, setAssinarEquipe] = useState(true);
  const [respostas, setRespostas] = useState<WaRespostaRapida[]>([]);
  const [respostasCarregadas, setRespostasCarregadas] = useState(false);
  const [podeEditarEscritorio, setPodeEditarEscritorio] = useState(false);
  const [seletorAberto, setSeletorAberto] = useState(false);
  const [gerenciarAberto, setGerenciarAberto] = useState(false);
  const [contatoAberto, setContatoAberto] = useState(false);
  const [editandoMsg, setEditandoMsg] = useState<WaMensagem | null>(null);
  const caixaTextoRef = useRef<HTMLTextAreaElement>(null);
  const [anexo, setAnexo] = usePorConversa<File | null>(selecionadaId, null);
  const seletorArquivoRef = useRef<HTMLInputElement>(null);
  const gravador = useGravadorAudio((msg) => setErro(msg));
  const donoDoAudio = useRef<number | null>(null);
  const audioDaqui = donoDoAudio.current === selecionadaId;
  const estadoAudio = audioDaqui ? gravador.estado : 'parado';
  const audio = audioDaqui ? gravador.audio : null;
  // gravando e saiu da conversa: o microfone não continua ligado sem aparecer na tela
  useEffect(() => {
    if (gravador.estado === 'gravando' && donoDoAudio.current !== selecionadaId) {
      gravador.cancelar();
      setAviso('A gravação foi cancelada porque você saiu da conversa.');
    }
  }, [selecionadaId, gravador.estado]);
  useEffect(() => { setSeletorAberto(false); }, [selecionadaId]);

  const fimMensagensRef = useRef<HTMLDivElement>(null);

  const carregarInbox = useCallback(async () => {
    const vez = sequencia.proxima();
    const numero = numeroRef.current;
    try {
      const r = await atendimentoWhatsappApi.inbox(typeof numero === 'number' ? { numero } : {});
      if (!sequencia.atual(vez)) return; // a pessoa trocou de número: resposta antiga não vale
      setPorNumero(r.por_numero ?? []);
      setConversas(r.conversas);
      setContadores(r.contadores);
      setSetores(r.setores);
      setEquipe(r.equipe);
      setConexao(r.conexao);
      setIaLigadaGlobal(r.ia_ligada);
      setEu(r.eu);
      setAssinarEquipe(r.assinar_equipe);
      // no celular nenhuma abre sozinha (abrir marca as mensagens como lidas)
      setSelecionadaId((atual) => atual ?? (eCelular() || numero === 'meu' ? null : r.conversas[0]?.id ?? null));
      setListaVeio(true);
      setFalhaLista(null);
    } catch (err) {
      if (!sequencia.atual(vez)) return;
      setFalhaLista({ motivo: err instanceof ErroApi && err.status === 403 ? err.message : null });
    } finally {
      setCarregando(false);
    }
  }, []);

  // conversa aberta agora: a resposta de uma consulta antiga (de outra conversa) não sobrescreve a tela
  const selecionadaRef = useRef<number | null>(null);
  selecionadaRef.current = selecionadaId;

  const detalheRef = useRef<number | null>(null);
  detalheRef.current = detalhe?.conversa.id ?? null;
  const [naoAbriu, setNaoAbriu] = useState<{ id: number; motivo: string } | null>(null);

  const carregarDetalhe = useCallback(async (id: number, silencioso = false) => {
    try {
      const novo = await atendimentoWhatsappApi.detalhe(id);
      if (selecionadaRef.current !== id) return;
      setNaoAbriu(null);
      // na atualização automática, nada mudou → não redesenha (mídia, rolagem e texto digitado ficam como estão)
      setDetalhe((velho) => (velho && JSON.stringify(velho) === JSON.stringify(novo) ? velho : novo));
    } catch (err) {
      if (silencioso || selecionadaRef.current !== id) return;
      const motivo = err instanceof ErroApi ? err.message : 'Sem resposta do servidor.';
      if (detalheRef.current === id) setErro(motivo); // já estava na tela: só avisa
      else setNaoAbriu({ id, motivo });
    }
  }, []);

  useEffect(() => {
    void carregarInbox();
    // a cada 6 s: a lista e as mensagens da conversa aberta. Aba escondida não consulta; e uma consulta não começa
    // antes da anterior acabar (servidor lento não empilha pedidos)
    let emCurso = false;
    let voltas = 0;
    const timer = window.setInterval(() => {
      if (document.hidden || emCurso) return;
      emCurso = true;
      if (++voltas % 5 === 0) carregarNumeros(); // a cada 30 s, a situação dos números
      const aberta = selecionadaRef.current;
      void Promise.all([carregarInbox(), aberta ? carregarDetalhe(aberta, true) : null]).finally(() => { emCurso = false; });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [carregarInbox, carregarDetalhe, carregarNumeros]);

  // ---------- o seletor de número ----------
  const convite = !!meu?.liberado && meu.pode;
  const itensNumero = itensDoSeletor(numeros, porNumero, convite);
  const comSeletor = mostrarSeletor(numeros, convite && !numeros.some(meuPessoal));
  const numeroEscolhido = typeof numeroFiltro === 'number' ? numeros.find((n) => n.id === numeroFiltro) : undefined;
  const vendoPessoal = numeroFiltro === 'meu' || numeroEscolhido?.funcao === 'pessoal';
  // a escolha guardada de um número que não existe mais volta para "Todos"; "Meu WhatsApp" recém-criado passa a ser o número
  useEffect(() => {
    if (!numerosVieram || (numeroFiltro === 'meu' && !meu)) return;
    const meuNovo = numeroFiltro === 'meu' ? numeros.find(meuPessoal) : undefined;
    const valida = meuNovo ? meuNovo.id : comSeletor ? escolhaValida(String(numeroFiltro), itensNumero) : 'todos';
    if (valida !== numeroFiltro) setNumeroFiltro(valida);
  }, [numerosVieram, numeros, meu, numeroFiltro]);
  const trocouNumero = useRef(false);
  useEffect(() => {
    if (!trocouNumero.current) { trocouNumero.current = true; return; }
    void carregarInbox();
  }, [numeroFiltro, carregarInbox]);
  function escolherNumero(id: EscolhaNumero) {
    setNumeroFiltro(id);
    setSetorFiltro('todos');
    setEscolhidas(null);
    guardarEscolha(sessao.usuario.id, id);
  }
  const conectouMeu = () => { setLigandoMeu(false); setQrDoMeu(null); setAviso('Conectado'); carregarNumeros(); void carregarInbox(); };

  useEffect(() => {
    setNaoAbriu(null);
    setDetalhe((velho) => (velho && velho.conversa.id === selecionadaId ? velho : null));
    if (!selecionadaId) return;
    void carregarDetalhe(selecionadaId);
  }, [selecionadaId, carregarDetalhe]);

  // rolagem: desce ao abrir a conversa e quando chega mensagem, mas só se a pessoa já estava no fim
  // (quem subiu para ler o histórico não é puxado para baixo pela atualização automática)
  const listaMensagensRef = useRef<HTMLDivElement>(null);
  const pertoDoFim = useRef(true);
  const conversaRolada = useRef<number | null>(null);
  useEffect(() => {
    const el = listaMensagensRef.current;
    if (!detalhe) conversaRolada.current = null; // saiu da conversa: ao voltar, começa pelo fim
    if (!el || !detalhe) return;
    const trocou = conversaRolada.current !== detalhe.conversa.id;
    conversaRolada.current = detalhe.conversa.id;
    if (trocou || pertoDoFim.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: trocou ? 'auto' : 'smooth' });
      pertoDoFim.current = true;
    }
  }, [detalhe?.conversa.id, detalhe?.mensagens.length, detalhe?.notas.length]);

  // com 3 letras ou mais, a busca é no servidor, em todas as abas; a lista de sempre continua atualizando por baixo
  const [rodadaBusca, setRodadaBusca] = useState(0);
  const achados = useBuscaNoTexto(busca, numeroFiltro, rodadaBusca);
  // a mensagem a mostrar quando a conversa de um resultado abrir
  const [alvo, setAlvo] = useState<{ conversaId: number; mensagemId: number } | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);
  useEffect(() => {
    if (!alvo || detalhe?.conversa.id !== alvo.conversaId) return;
    setAlvo(null);
    const el = listaMensagensRef.current?.querySelector(`[data-mensagem="${alvo.mensagemId}"]`);
    if (!el) { setAviso('A mensagem é mais antiga que as mostradas aqui.'); return; }
    pertoDoFim.current = false; // a atualização automática não puxa de volta para o fim
    el.scrollIntoView({ block: 'center' });
    setDestaque(alvo.mensagemId);
  }, [alvo, detalhe]);
  useEffect(() => {
    if (destaque === null) return;
    const t = window.setTimeout(() => setDestaque(null), 5000);
    return () => window.clearTimeout(t);
  }, [destaque]);

  const filtradas = useMemo(() => {
    const q = busca.trim();
    return ordenarComFixadas(conversas.filter((c) => {
      if (vista === 'resolvidas') {
        if (c.status !== 'resolvida') return false;
      } else if (vista === 'assistente') {
        // conversas que o assistente de atendimento está conduzindo (mesmo número, fora das filas da equipe)
        if (!c.com_assistente || c.status === 'resolvida') return false;
      } else {
        if (c.com_assistente) return false;
        if (c.status === 'resolvida') return false;
        if (vista === 'aguardando' && !c.aguardando_equipe_desde && c.vez !== 'escritorio') return false;
        if (vista === 'minhas' && c.responsavel_id !== sessao.usuario.id) return false;
      }
      if (setorFiltro !== 'todos' && c.setor_id !== setorFiltro) return false;
      if (numeroFiltro !== 'todos' && c.numero_id !== numeroFiltro) return false; // 'meu' ainda sem número: nada
      if (q) {
        if (!contem(q, `${c.cliente_nome || ''} ${c.nome || ''} ${c.numero || ''} ${c.ultima_mensagem || ''}`)) return false;
      }
      return true;
    }));
  }, [conversas, vista, setorFiltro, numeroFiltro, busca, sessao.usuario.id]);

  // o resultado da busca não é buscado de novo a cada atualização: a conversa aberta já foi lida, então sem o número de não lidas
  const listaVisivel = useMemo(() => (achados.ligada
    ? ordenarComFixadas((achados.resultado?.conversas ?? []).filter((c) => setorFiltro === 'todos' || c.setor_id === setorFiltro))
      .map((c) => (c.id === selecionadaId ? { ...c, nao_lidas: 0 } : c))
    : filtradas), [achados.ligada, achados.resultado, filtradas, setorFiltro, selecionadaId]);

  async function fixar(c: WaConversaInbox) {
    const fixada = !c.fixada;
    setErro(null);
    // a tela muda na hora; se o servidor recusar (limite de 10), volta com o motivo
    setConversas((l) => l.map((x) => (x.id === c.id ? { ...x, fixada } : x)));
    try {
      await atendimentoWhatsappApi.fixar(c.id, fixada);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível fixar a conversa.');
    }
    setRodadaBusca((n) => n + 1);
    await carregarInbox();
  }

  const timeline = useMemo(() => {
    if (!detalhe) return [];
    const itens: Array<
      | { tipo: 'msg'; id: string; criado_em: string; dado: WaMensagem }
      | { tipo: 'nota'; id: string; criado_em: string; dado: WaNotaInterna }
    > = [
      ...detalhe.mensagens.map((m) => ({ tipo: 'msg' as const, id: `m-${m.id}`, criado_em: m.criado_em, dado: m })),
      ...detalhe.notas.map((n) => ({ tipo: 'nota' as const, id: `n-${n.id}`, criado_em: n.criado_em, dado: n })),
    ];
    itens.sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em));
    return itens;
  }, [detalhe]);

  // mídia: arquivo anexado (📎) ou áudio gravado (🎤). O texto da caixa vira a legenda (o áudio não tem legenda).
  async function enviarMidia(arquivo: Blob, nome: string, voz: boolean) {
    if (!selecionadaId || enviando) return;
    if (arquivo.size > 16 * 1024 * 1024) { setErro('Arquivo acima de 16 MB.'); return; }
    setEnviando(true);
    setErro(null);
    try {
      const legenda = voz ? undefined : rascunho.trim() || undefined;
      await atendimentoWhatsappApi.enviarMidia(selecionadaId, { arquivo_base64: await paraBase64(arquivo), nome, legenda, voz });
      if (legenda) setRascunho('');
      setAnexo(null);
      if (donoDoAudio.current === selecionadaId) gravador.limpar();
      onAtualizarResumo();
      pertoDoFim.current = true; // quem envia quer ver a própria mensagem
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar o arquivo.');
    } finally {
      setEnviando(false);
    }
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (modoComposer === 'mensagem' && anexo) { await enviarMidia(anexo, anexo.name, false); return; }
    if (modoComposer === 'mensagem' && audio) { await enviarMidia(audio.blob, audio.nome, true); return; }
    if (!selecionadaId || !rascunho.trim() || enviando) return;
    setEnviando(true);
    setErro(null);
    const textoEnvio = rascunho.trim();
    try {
      if (modoComposer === 'nota') {
        await atendimentoWhatsappApi.adicionarNota(selecionadaId, textoEnvio);
        setAviso('Nota interna registrada (visível apenas para a equipe).');
      } else {
        await atendimentoWhatsappApi.responder(selecionadaId, textoEnvio);
        onAtualizarResumo();
      }
      setRascunho('');
      pertoDoFim.current = true; // quem envia quer ver a própria mensagem
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar.');
    } finally {
      setEnviando(false);
    }
  }

  const carregarRespostas = useCallback(async () => {
    try {
      const r = await atendimentoWhatsappApi.respostas();
      setRespostas(r.respostas);
      setPodeEditarEscritorio(r.pode_editar_escritorio);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar as respostas rápidas.');
    } finally {
      setRespostasCarregadas(true);
    }
  }, []);

  // Ctrl+/ (ou Cmd+/) abre as respostas rápidas de qualquer lugar da tela
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setModoComposer('mensagem');
        setSeletorAberto(true);
        if (!respostasCarregadas) void carregarRespostas();
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [respostasCarregadas, carregarRespostas, setModoComposer]);

  // digitando "/atalho" no começo da caixa: sugestões (Enter ou Tab escolhe a primeira)
  const termoBarra = modoComposer === 'mensagem' ? /^\/(\S*)$/.exec(rascunho)?.[1] ?? null : null;
  const sugestoesBarra = useMemo(
    () => (termoBarra === null ? [] : filtrarRespostas(respostas, termoBarra).slice(0, 5)),
    [respostas, termoBarra],
  );
  useEffect(() => {
    if (termoBarra !== null && !respostasCarregadas) void carregarRespostas();
  }, [termoBarra, respostasCarregadas, carregarRespostas]);

  async function escolherResposta(r: WaRespostaRapida) {
    setSeletorAberto(false);
    try {
      const { texto } = await atendimentoWhatsappApi.usarResposta(r.id, selecionadaId);
      // "/atalho" é trocado pelo texto; com algo já escrito, entra numa linha nova
      setRascunho((atual) => (/^\/\S*$/.test(atual) || !atual.trim() ? texto : `${atual.replace(/\s+$/, '')}\n${texto}`));
      setModoComposer('mensagem');
      window.setTimeout(() => caixaTextoRef.current?.focus(), 0);
      setRespostas((lista) => lista.map((x) => (x.id === r.id ? { ...x, usos: x.usos + 1 } : x)));
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao usar a resposta rápida.');
    }
  }

  async function puxarOuSoltar(acao: 'puxar' | 'soltar') {
    if (!selecionadaId) return;
    setErro(null);
    try {
      await (acao === 'puxar' ? atendimentoWhatsappApi.puxar(selecionadaId) : atendimentoWhatsappApi.soltar(selecionadaId));
      setAviso(acao === 'puxar' ? 'A conversa está com você (assistente pausado nela).' : 'Você soltou a conversa.');
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível mudar o responsável.');
    }
  }

  async function alternarAssinatura() {
    try {
      const r = await atendimentoWhatsappApi.assinatura(!assinarEquipe);
      setAssinarEquipe(r.assinar_equipe);
      setAviso(r.assinar_equipe ? 'As mensagens da equipe saem com o nome de quem respondeu.' : 'As mensagens da equipe saem sem o nome.');
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao mudar a assinatura.');
    }
  }

  async function atualizarConversa(
    dados: Parameters<typeof atendimentoWhatsappApi.atualizarConversa>[1],
    msgOk?: string,
  ) {
    if (!selecionadaId) return;
    setErro(null);
    try {
      await atendimentoWhatsappApi.atualizarConversa(selecionadaId, dados);
      if (msgOk) setAviso(msgOk);
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao atualizar conversa.');
    }
  }

  async function alternarIaConversa(ligar: boolean) {
    if (!selecionadaId) return;
    try {
      await atendimentoWhatsappApi.alternarIaConversa(selecionadaId, ligar);
      setAviso(ligar ? 'Assistente reativado nesta conversa.' : 'Você assumiu a conversa (IA pausada).');
      await Promise.all([carregarDetalhe(selecionadaId), carregarInbox()]);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao alterar assistente.');
    }
  }

  const [cancelando, setCancelando] = useState(false);
  async function cancelarResposta(id: number) {
    setCancelando(true);
    setErro(null);
    try {
      const { ja_saindo } = await atendimentoWhatsappApi.cancelarResposta(id);
      setAviso(ja_saindo
        ? 'Não deu tempo: a mensagem automática já estava saindo. Se havia outra em seguida, ela não sai. A conversa está na fila da equipe.'
        : 'Resposta automática cancelada. A conversa está na fila da equipe.');
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível cancelar a resposta automática.');
    } finally {
      setCancelando(false);
      await Promise.all([carregarDetalhe(id, true), carregarInbox()]);
    }
  }

  async function preencherResumoProcesso(processoId: number) {
    setErro(null);
    try {
      const r = await atendimentoWhatsappApi.resumoProcesso(processoId);
      setModoComposer('mensagem');
      setRascunho(r.texto);
      setAviso(r.aviso);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível gerar resumo do processo.');
    }
  }

  async function criarSetor(e: FormEvent) {
    e.preventDefault();
    if (!novoSetorNome.trim()) return;
    try {
      await atendimentoWhatsappApi.criarSetor({ nome: novoSetorNome.trim(), cor: novoSetorCor });
      setNovoSetorNome('');
      setModalSetor(false);
      setAviso('Setor criado.');
      await carregarInbox();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar setor.');
    }
  }

  async function enviarSimulador(textoMsg: string) {
    const t = textoMsg.trim();
    if (!t || simOcupado) return;
    setSimOcupado(true);
    setSimTexto('');
    setErro(null);
    try {
      const res = await atendimentoWhatsappApi.simular({ numero: simNumero, nome: simNome, texto: t, numero_id: simNumeroId || undefined });
      setSimPassos(res.passos);
      setSimResposta(res.resposta?.texto || null);
      if (res.conversa?.id) {
        setSimConversaId(res.conversa.id);
        if (!eCelular()) setSelecionadaId(res.conversa.id);
      }
      await carregarInbox();
      if (res.conversa?.id) await carregarDetalhe(res.conversa.id);
      onAtualizarResumo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao simular mensagem.');
    } finally {
      setSimOcupado(false);
    }
  }

  // só a conversa escolhida: enquanto a nova não abre, a anterior não fica na tela (senão o texto escrito olhando para
  // uma pessoa iria para outra)
  const conv = detalhe && detalhe.conversa.id === selecionadaId ? detalhe.conversa : null;
  const naLista = conv ? conversas.find((c) => c.id === conv.id) : undefined;
  const vendo = celular && selecionadaId !== null;
  // número pessoal: a API só entrega a conversa para a pessoa dele; a tela avisa que ninguém mais vê
  const pessoal = !!conv?.numero_id && numeros.find((n) => n.id === conv.numero_id)?.funcao === 'pessoal';
  // número extra por QR Code: nada automático sai por ele, então não há assistente para mostrar nem para pausar
  const soEquipe = (numeroId?: number | null) => numeros.some((n) => n.id === numeroId && n.provedor === 'baileys' && !n.principal);

  return (
    <div className="space-y-4">
      {!embutido && <div className="flex flex-wrap items-center justify-between gap-3">
        {!embutido ? (
          <div>
            <h1 className="font-marca text-3xl font-semibold tracking-tight text-tinta">Atendimento WhatsApp</h1>
            <p className="text-[13px] text-apoio mt-0.5">
              Inbox multiequipe por setores jurídicos, notas internas privadas e assistente integrado aos processos.
            </p>
          </div>
        ) : <div />}

        <div className="flex flex-wrap items-center gap-2">
          {/* dentro da página WhatsApp a situação da conexão já aparece no topo */}
          {!embutido && <span
            className={`inline-flex items-center gap-1.5 rounded-[var(--rito-canto)] px-3.5 py-2 text-[13px] font-medium border ${
              conexao?.conectado
                ? 'bg-verde/10 text-verde border-verde/30'
                : 'bg-amarelo/10 text-amarelo border-amarelo/30'
            }`}
          >
            {conexao?.conectado ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {conexao?.conectado ? `Conectado · ${conexao.nome || 'WhatsApp'}` : 'Desconectado'}
          </span>}

        </div>
      </div>}

      {erro && (
        <div className="rounded-[var(--rito-canto)] bg-vermelho/10 border border-vermelho/30 px-4 py-2.5 text-[13px] text-vermelho flex items-center justify-between gap-2">
          <span>{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {aviso && (
        <div className="rounded-[var(--rito-canto)] bg-verde/10 border border-verde/30 px-4 py-2.5 text-[13px] text-verde flex items-center justify-between gap-2">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* no celular os setores, os números e as ações da tela ficam atrás deste botão, para a lista aparecer logo */}
      <button type="button" className="k-botao md:hidden! w-full justify-center" aria-expanded={filtrosAbertos} onClick={() => setFiltrosAbertos((v) => !v)}>
        <SlidersHorizontal className="w-4 h-4 shrink-0" />
        <span className="truncate">Filtros e ações
          {setorFiltro !== 'todos' && ` · ${setores.find((s) => s.id === setorFiltro)?.nome || 'setor'}`}
          {numeroFiltro !== 'todos' && ` · ${itensNumero.find((i) => i.id === numeroFiltro)?.rotulo || 'número'}`}
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 ${filtrosAbertos ? 'rotate-180' : ''}`} />
      </button>
      <div ref={faixaTopo.ref} style={faixaTopo.estilo} className={`space-y-4 ${filtrosAbertos ? '' : 'max-md:hidden'}`}>
      {/* Barra de setores */}
      <div className="flex flex-wrap items-center gap-2">
        {/* no número pessoal não há setor */}
        {!vendoPessoal && <button
          type="button"
          onClick={() => setSetorFiltro('todos')}
          className="k-chip"
          data-ativo={setorFiltro === 'todos'}
        >
          Todos os setores ({contagem(contadores.abertas)})
        </button>}
        {!vendoPessoal && setores.map((s) => {
          const qtd = conversas.filter((c) => c.status !== 'resolvida' && !c.com_assistente && c.setor_id === s.id).length;
          const ativo = setorFiltro === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setSetorFiltro(s.id)}
              className="k-chip"
              data-ativo={ativo}
            >
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.cor }} />
              {s.nome}
              <span>{qtd}</span>
            </button>
          );
        })}
        {!vendoPessoal && sessao.permissoes.admin && (
          <button
            type="button"
            onClick={() => setModalSetor((v) => !v)}
            className="k-chip border-dashed!"
          >
            <Plus className="w-3.5 h-3.5" /> Novo setor
          </button>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNumerosAberto(true)}
            className="k-botao k-botao-mini"
          >
            <Phone className="w-3.5 h-3.5" />
            Números{numeros.length > 1 ? ` (${numeros.length})` : ''}
          </button>
          {temLixeira && (
            <button type="button" onClick={() => setLixeiraAberta(true)} className="k-botao k-botao-mini">
              <Trash2 className="w-3.5 h-3.5" />
              Lixeira
            </button>
          )}
          {conexao?.provedor === 'simulador' && (
            <button
              type="button"
              onClick={() => setSimuladorAberto(true)}
              className="k-botao k-botao-escuro k-botao-mini"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Testar atendimento
            </button>
          )}
        </div>
      </div>

      {modalSetor && sessao.permissoes.admin && (
        <form onSubmit={(e) => void criarSetor(e)} className="rounded-[var(--rito-canto-painel)] bg-solido border border-linha p-3.5 flex flex-wrap items-center gap-3">
          <input
            value={novoSetorNome}
            onChange={(e) => setNovoSetorNome(e.target.value)}
            placeholder="Nome do setor (ex.: Previdenciário)"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setModalSetor(false);
                setNovoSetorNome('');
              }
            }}
            className="k-input k-input-mini flex-1 min-w-[200px]"
          />
          <div className="flex items-center gap-1.5">
            {CORES_SETOR.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNovoSetorCor(c)}
                className={`w-5 h-5 rounded-full cursor-pointer ${novoSetorCor === c ? 'ring-2 ring-offset-2 ring-tinta' : ''}`}
                style={{ backgroundColor: c }}
                aria-label={`Cor ${c}`}
              />
            ))}
          </div>
          <button
            type="submit"
            disabled={!novoSetorNome.trim()}
            className="k-botao k-botao-escuro k-botao-mini min-w-[110px] justify-center"
          >
            Salvar setor
          </button>
          <button
            type="button"
            onClick={() => {
              setModalSetor(false);
              setNovoSetorNome('');
            }}
            className="k-botao k-botao-mini min-w-[110px] justify-center"
          >
            Cancelar
          </button>
        </form>
      )}

      {comSeletor && <SeletorNumeros itens={itensNumero} escolhido={numeroFiltro} onEscolher={escolherNumero} />}
      </div>
      {ligandoMeu && <LigarMeuWhatsapp nomeSugerido={nomeSugeridoDoMeu(sessao.usuario.nome.split(' ')[0], numeros.map((n) => n.nome))} onMudou={carregarNumeros} onConectado={conectouMeu} onFechar={() => { setLigandoMeu(false); carregarNumeros(); }} />}
      {qrDoMeu && <JanelaQr numeroId={qrDoMeu.id} nome={qrDoMeu.nome} conectar={() => meuNumeroApi.conectar(qrDoMeu.id)} onConectado={conectouMeu} onFechar={() => { setQrDoMeu(null); carregarNumeros(); }} />}
      {numerosAberto && <NumerosWhatsapp sessao={sessao} onFechar={() => setNumerosAberto(false)} onMudou={() => { carregarNumeros(); void carregarInbox(); }} />}

      {/* Split-View Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-4 lg:h-[calc(100vh-286px)] min-h-[560px] max-md:min-h-0">
        {/* Coluna esquerda */}
        <section className={`rounded-[var(--rito-canto-painel)] bg-solido flex flex-col overflow-hidden min-h-0 ${vendo ? 'max-md:hidden' : ''}`}>
          <div className="p-3.5 border-b border-linha space-y-2.5">
            <div className="flex flex-wrap gap-1 bg-recuo p-1 rounded-[var(--rito-canto)] text-[13px] font-medium">
              {([
                ['aguardando', 'Fila', contadores.aguardando],
                ['minhas', 'Meus', contadores.minhas],
                ['abertas', 'Abertas', contadores.abertas],
                ['resolvidas', 'Fim', contadores.resolvidas],
                ['assistente', 'Assistente', contadores.assistente ?? 0],
              ] as const).map(([id, rotulo, quantas]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setVista(id)}
                  className={`flex-auto whitespace-nowrap rounded-[var(--rito-canto-etiqueta)] py-1.5 px-2 max-md:px-0.5 transition cursor-pointer ${
                    vista === id ? 'bg-botao text-botao-letra font-semibold' : 'text-apoio hover:text-tinta'
                  }`}
                >
                  {rotulo} <span className="max-md:block">({contagem(quantas)})</span>
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-apoio absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar contato, telefone ou mensagem..."
                className="k-input k-input-mini pl-9!"
              />
            </div>
            {escolhidas ? (
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="mr-auto" role="status">{escolhidas.size === 1 ? '1 escolhida' : `${escolhidas.size} escolhidas`}</span>
                <button type="button" className="k-botao k-botao-mini" onClick={() => setEscolhidas(null)}>Cancelar</button>
                <button type="button" className="k-botao k-botao-escuro k-botao-mini" disabled={!escolhidas.size} onClick={() => setExcluindo([...escolhidas])}><Trash2 className="w-3.5 h-3.5" /> Excluir</button>
              </div>
            ) : listaVisivel.some(podeExcluir) && (
              <button type="button" className="text-[13px] text-apoio hover:text-tinta hover:underline cursor-pointer" onClick={() => setEscolhidas(new Set())}>Escolher várias para excluir</button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-linha">
            {achados.ligada && (
              <div className="px-4 py-2 text-[13px] text-apoio bg-recuo" role="status">
                {achados.erro ? <span className="text-vermelho">{achados.erro}</span>
                  : !achados.resultado ? 'Procurando em todas as abas…'
                  : achados.resultado.mais ? 'Procurando em todas as abas. Há mais de 200 conversas: escreva mais para afinar.'
                  : `Procurando em todas as abas: ${listaVisivel.length === 1 ? '1 conversa' : `${listaVisivel.length} conversas`}.`}
              </div>
            )}
            {falhaLista && (
              <div className="p-3">
                <FalhaAoCarregar oQue={listaVeio ? 'as conversas novas. A lista abaixo pode estar desatualizada' : 'as conversas'} motivo={falhaLista.motivo} onTentar={() => void carregarInbox()} />
              </div>
            )}
            {falhaLista && !listaVeio ? null : carregando ? (
              <div className="p-3"><Blocos linhas={5} /></div>
            ) : achados.ligada && listaVisivel.length === 0 ? (
              achados.resultado && <div className="p-8 text-center text-[13px] text-apoio">Nada encontrado.</div>
            ) : listaVisivel.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <Inbox className="w-7 h-7 text-apoio mx-auto" />
                <ListaVazia numero={numeroEscolhido} convite={numeroFiltro === 'meu'} meu={meu} onLigar={() => setLigandoMeu(true)}
                  onConectar={(n) => setQrDoMeu({ id: n.id, nome: n.nome })} onNumeros={() => setNumerosAberto(true)} />
                {conexao?.provedor === 'simulador' && numeroFiltro !== 'meu' && (
                  <button
                    type="button"
                    onClick={() => setSimuladorAberto(true)}
                    className="k-botao k-botao-mini"
                  >
                    <Smartphone className="w-3.5 h-3.5" /> Simular mensagem de cliente
                  </button>
                )}
              </div>
            ) : (
              listaVisivel.map((c) => {
                const titulo = c.cliente_nome || c.nome || formatarTelefoneBr(c.numero);
                const sel = c.id === selecionadaId;
                const esperando = c.status !== 'resolvida' && (c.aguardando_equipe_desde || c.vez === 'escritorio');
                return (
                  <div key={c.id} className={`group flex items-start transition ${(escolhidas ? escolhidas.has(c.id) : sel) ? 'bg-recuo-forte' : 'hover:bg-recuo'}`}>
                  <button
                    type="button"
                    role={escolhidas ? 'checkbox' : undefined}
                    aria-checked={escolhidas ? escolhidas.has(c.id) : undefined}
                    disabled={!!escolhidas && !podeExcluir(c)}
                    onClick={() => {
                      if (!escolhidas) {
                        abrirConversa(c.id);
                        setAlvo(achados.ligada && c.trecho_mensagem_id ? { conversaId: c.id, mensagemId: c.trecho_mensagem_id } : null);
                        return;
                      }
                      const n = new Set(escolhidas); if (!n.delete(c.id) && n.size < 200) n.add(c.id); setEscolhidas(n);
                    }}
                    className={`min-w-0 flex-1 text-left pl-4 py-3.5 flex items-start gap-3 cursor-pointer disabled:opacity-50 disabled:cursor-default ${escolhidas ? 'pr-4' : 'pr-1'}`}
                  >
                    {escolhidas && (escolhidas.has(c.id) ? <SquareCheck className="w-4 h-4 mt-3 shrink-0" /> : <Square className="w-4 h-4 mt-3 shrink-0 text-apoio" />)}
                    <Avatar nome={titulo} foto={atendimentoWhatsappApi.foto(c)} tamanho={40} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1">
                          {c.canal === 'instagram' && <Instagram className="h-3 w-3 shrink-0 text-current opacity-70" aria-label="Instagram" />}
                          <span className="text-[13px] font-semibold text-tinta truncate">{titulo}</span>
                          {c.fixada && <span className="shrink-0 text-apoio" title="Fixada"><Pin className="h-3 w-3" aria-hidden /><em className="sr-only">fixada</em></span>}
                        </span>
                        <span className="text-[13px] text-apoio shrink-0">
                          {horaCurta((achados.ligada && c.trecho_em) || c.ultima_entrada_em || c.ultima_saida_em)}
                        </span>
                      </div>
                      {achados.ligada && c.trecho ? (
                        <p className="text-[13px] text-apoio mt-0.5 line-clamp-2 break-words"><TrechoAchado trecho={c.trecho} termo={busca} /></p>
                      ) : (
                        <p className="text-[13px] text-apoio truncate mt-0.5">
                          {c.ultima_mensagem || 'Sem mensagens'}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-2">
                        {c.pessoal && (
                          <span className="inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-recuo text-tinta px-2 py-0.5 text-[13px] font-medium">
                            <Lock className="w-2.5 h-2.5" aria-hidden /> Só você vê
                          </span>
                        )}
                        {numeroFiltro === 'todos' && numeros.length > 1 && c.numero_nome && (
                          <span className="inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-botao text-botao-letra px-2 py-0.5 text-[13px] font-medium" title="Número do escritório em que o cliente escreveu">
                            <Phone className="w-2.5 h-2.5" />
                            {c.numero_nome}
                          </span>
                        )}
                        {!c.pessoal && c.setor_nome && (
                          <span className="inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-solido border border-linha px-2 py-0.5 text-[13px] font-medium text-apoio">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c.setor_cor || '#5d6068' }} />
                            {c.setor_nome}
                          </span>
                        )}
                        {esperando && (
                          <span className="inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-amarelo/10 text-amarelo px-2 py-0.5 text-[13px] font-semibold">
                            <Clock className="w-2.5 h-2.5" />
                            Sua vez · {textoEspera(c.aguardando_equipe_desde || c.ultima_entrada_em)}
                          </span>
                        )}
                        {(c.exclusao_pedida_em || c.exclusao_aviso) && (
                          <span className={`inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 text-[13px] font-semibold ${c.exclusao_pedida_em ? 'bg-recuo text-apoio' : 'bg-amarelo/10 text-amarelo'}`}>
                            <Trash2 className="w-2.5 h-2.5" />
                            {c.exclusao_pedida_em ? 'Excluindo…' : 'Não foi excluída'}
                          </span>
                        )}
                        {c.ultima_falha && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 text-[13px] font-semibold ${
                              c.ultima_falha === 'falhou' ? 'bg-vermelho/10 text-vermelho' : 'bg-amarelo/10 text-amarelo'
                            }`}
                          >
                            <AlertTriangle className="w-2.5 h-2.5" />
                            {c.ultima_falha === 'falhou' ? 'Não enviada' : 'Envio não confirmado'}
                          </span>
                        )}
                        {c.pessoal || soEquipe(c.numero_id) ? null : c.com_assistente ? (
                          <span className="inline-flex items-center gap-0.5 rounded-[var(--rito-canto-etiqueta)] bg-azul/10 text-azul px-2 py-0.5 text-[13px]">
                            <Bot className="w-2.5 h-2.5" /> Assistente
                          </span>
                        ) : c.ia_pausada ? (
                          <span className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-apoio px-2 py-0.5 text-[13px]">
                            Humano
                          </span>
                        ) : iaLigadaGlobal && c.cliente_id ? (
                          <span className="inline-flex items-center gap-0.5 rounded-[var(--rito-canto-etiqueta)] bg-azul/10 text-azul px-2 py-0.5 text-[13px]">
                            <Bot className="w-2.5 h-2.5" /> IA
                          </span>
                        ) : null}
                        {c.nao_lidas > 0 && (
                          <span className="ml-auto min-w-[20px] rounded-full bg-[var(--sem-amarelo-vivo)] px-1.5 text-center text-[13px] font-bold text-[var(--sem-sobre-vivo)]">
                            {c.nao_lidas}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  {!escolhidas && <MenuDaConversa nome={titulo} fixada={!!c.fixada} podeExcluir={podeExcluir(c)} onFixar={() => void fixar(c)} onExcluir={() => setExcluindo([c.id])} />}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Coluna direita */}
        <section className={`rounded-[var(--rito-canto-painel)] bg-solido flex flex-col overflow-hidden min-h-0 ${vendo ? 'k-tela-conversa' : 'max-md:hidden'}`}>
          {vendo && (erro || aviso) && (
            <button type="button" role="status" onClick={() => { setErro(null); setAviso(null); }}
              className={`md:hidden flex items-center justify-between gap-2 px-4 py-2 text-left text-[13px] ${erro ? 'bg-vermelho/10 text-vermelho' : 'bg-verde/10 text-verde'}`}>
              <span>{erro || aviso}</span><X className="w-4 h-4 shrink-0" />
            </button>
          )}
          {!conv && selecionadaId !== null ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-10 text-center" role="status">
              {naoAbriu?.id === selecionadaId ? (
                <>
                  <p className="text-[13px] text-vermelho">Não consegui abrir a conversa. {naoAbriu.motivo}</p>
                  <button type="button" className="k-botao" onClick={() => { setNaoAbriu(null); void carregarDetalhe(selecionadaId); }}><RefreshCw className="w-4 h-4" /> Tentar de novo</button>
                </>
              ) : <div className="w-full max-w-md"><Blocos linhas={4} /></div>}
              {vendo && <button type="button" className="k-botao" onClick={() => fecharItem('conversa')}><ArrowLeft className="w-4 h-4" /> Voltar às conversas</button>}
            </div>
          ) : !conv ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-3">
              <MessageCircle className="w-10 h-10 text-apoio" />
              <div className="text-sm font-medium text-apoio">Selecione uma conversa à esquerda</div>
              <p className="text-[13px] text-apoio max-w-sm">
                As mensagens do WhatsApp, transferências de setor e notas internas da equipe aparecem aqui.
              </p>
            </div>
          ) : (
            <>
              <div className="px-5 py-3.5 max-md:px-2 max-md:py-2 border-b border-linha flex flex-wrap items-center justify-between gap-3 max-md:gap-2 bg-recuo">
                <button type="button" className="k-botao k-botao-icone md:hidden!" onClick={() => fecharItem('conversa')} aria-label="Voltar às conversas" title="Voltar às conversas">
                  <ArrowLeft className="w-4 h-4" />
                </button>
                {/* clicar no nome (ou na foto) abre o detalhe do contato, que já puxa o cliente e os processos */}
                <button
                  type="button"
                  onClick={() => setContatoAberto(true)}
                  title="Ver o contato, o cliente e os processos"
                  className="flex items-center gap-3 min-w-0 text-left rounded-[var(--rito-canto)] -m-1 p-1 hover:bg-recuo transition cursor-pointer max-md:flex-1 max-md:gap-2"
                >
                  <Avatar nome={conv.cliente_nome || conv.nome || 'C'} foto={atendimentoWhatsappApi.foto(conv)} tamanho={40} />
                  <span className="min-w-0 block">
                    <span className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-tinta truncate hover:underline">
                        {conv.cliente_nome || conv.nome || formatarTelefoneBr(conv.numero)}
                      </h2>
                      {conv.canal === 'instagram' && (
                        <span className="inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-recuo text-tinta px-2 py-0.5 text-[13px] font-semibold">
                          <Instagram className="h-3 w-3" /> Instagram
                        </span>
                      )}
                      {pessoal && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--rito-canto-etiqueta)] bg-recuo text-tinta px-2 py-0.5 text-[13px] font-semibold">
                          <Lock className="h-3 w-3" aria-hidden /> Só você vê
                        </span>
                      )}
                      {conv.cliente_id && (
                        <span className="rounded-[var(--rito-canto-etiqueta)] bg-verde/10 text-verde px-2 py-0.5 text-[13px] font-semibold">
                          Cliente vinculado
                        </span>
                      )}
                    </span>
                    <span className="block text-[13px] text-apoio">
                      {formatarTelefoneBr(conv.numero)}
                      {!pessoal && (conv.responsavel_nome ? ` · Responsável: ${conv.responsavel_nome}` : ' · Sem responsável')}
                    </span>
                  </span>
                </button>

                <button type="button" className="k-botao k-botao-mini md:hidden!" aria-expanded={acoesAbertas} onClick={() => setAcoesAbertas((v) => !v)}>
                  Ações <ChevronDown className={`w-4 h-4 ${acoesAbertas ? 'rotate-180' : ''}`} />
                </button>

                <div className={`k-wa-acoes flex flex-wrap items-center gap-1.5 max-md:basis-full ${acoesAbertas ? '' : 'max-md:hidden'}`}>
                  {!pessoal && <select
                    aria-label="Setor da conversa"
                    value={conv.setor_id ?? ''}
                    onChange={(e) =>
                      void atualizarConversa(
                        { setor_id: e.target.value ? Number(e.target.value) : null },
                        'Setor atualizado.',
                      )
                    }
                    className="k-select k-select-mini flex-none! w-auto!"
                  >
                    <option value="">Sem setor</option>
                    {setores.map((s) => (
                      <option key={s.id} value={s.id}>
                        Setor: {s.nome}
                      </option>
                    ))}
                  </select>}

                  {/* número pessoal: não há equipe para passar nem assistente para ligar */}
                  {pessoal ? null : conv.responsavel_id === eu?.id ? (
                    <button
                      type="button"
                      onClick={() => void puxarOuSoltar('soltar')}
                      className="k-botao k-botao-mini"
                    >
                      <UserRound className="w-3.5 h-3.5" /> Soltar conversa
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void puxarOuSoltar('puxar')}
                      title={conv.responsavel_nome ? `Está com ${conv.responsavel_nome}: puxar tira dela(e) e passa para você` : 'Fica com você e pausa o assistente nesta conversa'}
                      className="k-botao k-botao-escuro k-botao-mini"
                    >
                      <Hand className="w-3.5 h-3.5" /> Puxar para mim
                    </button>
                  )}

                  {!pessoal && eu?.dono && (
                  <select
                    aria-label="Responsável pela conversa"
                    value={conv.responsavel_id ?? ''}
                    onChange={(e) =>
                      void atualizarConversa(
                        { responsavel_id: e.target.value ? Number(e.target.value) : null },
                        'Responsável atualizado.',
                      )
                    }
                    className="k-select k-select-mini flex-none! w-auto!"
                  >
                    <option value="">Sem responsável</option>
                    {equipe.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                  </select>
                  )}

                  {cargoPode(sessao, 'fluxos', 'ver') && (
                    <CartaoDaConversa conversaId={conv.id} sessao={sessao} pessoas={equipe.map((m) => ({ id: m.id, nome: m.nome }))} />
                  )}

                  {!pessoal && !soEquipe(conv.numero_id) && <button
                    type="button"
                    onClick={() => void alternarIaConversa(conv.ia_pausada)}
                    className={`k-botao k-botao-mini ${conv.ia_pausada ? 'text-azul!' : ''}`}
                  >
                    {conv.ia_pausada ? <Bot className="w-3.5 h-3.5" /> : <Hand className="w-3.5 h-3.5" />}
                    {conv.ia_pausada ? 'Religar IA' : 'Assumir (pausar IA)'}
                  </button>}

                  <button
                    type="button"
                    onClick={() =>
                      void atualizarConversa(
                        { status: conv.status === 'resolvida' ? 'aberta' : 'resolvida' },
                        conv.status === 'resolvida' ? 'Conversa reaberta.' : 'Conversa marcada como resolvida.',
                      )
                    }
                    className="k-botao k-botao-mini"
                  >
                    {conv.status === 'resolvida' ? (
                      <>
                        <RotateCcw className="w-3.5 h-3.5" /> Reabrir
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-verde" /> Resolver
                      </>
                    )}
                  </button>
                  {podeExcluir({ ...conv, exclusao_pedida_em: naLista?.exclusao_pedida_em }) && (
                    <button type="button" onClick={() => setExcluindo([conv.id])} className="k-botao k-botao-mini" title="Tira a conversa do Rito. O celular não é tocado">
                      <Trash2 className="w-3.5 h-3.5" /> Excluir conversa
                    </button>
                  )}
                </div>
              </div>

              {(naLista?.exclusao_pedida_em || naLista?.exclusao_aviso) && (
                <div className={`px-5 py-2 max-md:px-3 border-b border-linha flex flex-wrap items-center justify-between gap-2 text-[13px] ${naLista.exclusao_pedida_em ? 'bg-recuo text-apoio' : 'bg-amarelo/10 text-amarelo'}`} role="status">
                  <span>{naLista.exclusao_pedida_em ? 'Excluindo: o histórico está sendo guardado no cartão. A conversa sai da lista quando terminar.' : naLista.exclusao_aviso}</span>
                  {!naLista.exclusao_pedida_em && podeExcluir(naLista) && <button type="button" className="k-botao k-botao-mini" onClick={() => void lixeiraApi.fecharAviso(conv.id).catch(() => null).then(carregarInbox)}>Entendi</button>}
                </div>
              )}

              {detalhe && detalhe.processos.length > 0 && (
                <div className={`k-wa-resumo px-5 py-2 max-md:px-3 bg-recuo border-b border-linha flex flex-wrap items-center gap-2 text-[13px] ${acoesAbertas ? '' : 'max-md:hidden'}`}>
                  <span className="inline-flex items-center gap-1 font-medium text-apoio">
                    <Briefcase className="w-3 h-3" /> Gerar resumo de processo:
                  </span>
                  {detalhe.processos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void preencherResumoProcesso(p.id)}
                      className="k-botao k-botao-mini"
                    >
                      {p.numero_cnj}
                    </button>
                  ))}
                </div>
              )}

              <div
                ref={listaMensagensRef}
                onScroll={(e) => { const el = e.currentTarget; pertoDoFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}
                className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-3 bg-recuo"
              >
                {timeline.length === 0 ? (
                  <div className="text-center text-[13px] text-apoio py-8">Nenhuma mensagem nesta conversa ainda.</div>
                ) : (
                  timeline.map((item) => {
                    if (item.tipo === 'nota') {
                      const n = item.dado;
                      return (
                        <div key={item.id} className="flex justify-center">
                          <div className="max-w-lg w-full rounded-[var(--rito-canto)] bg-amarelo/10 border border-amarelo/30 px-4 py-2.5 text-[13px] text-amarelo shadow-2xs">
                            <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-amarelo mb-1">
                              <span className="inline-flex items-center gap-1">
                                <StickyNote className="w-3 h-3" />
                                Nota interna · {n.usuario_nome || 'Equipe'} (não enviada ao cliente)
                              </span>
                              <span>{horaCurta(n.criado_em)}</span>
                            </div>
                            <p className="whitespace-pre-wrap">{n.texto}</p>
                          </div>
                        </div>
                      );
                    }

                    const m = item.dado;
                    const entrada = m.direcao === 'entrada';
                    const ehIa = m.autor === 'ia' || m.autor === 'modelo';
                    return (
                      <div key={item.id} data-mensagem={m.id} className={`flex ${entrada ? 'justify-start' : 'justify-end'} ${destaque === m.id ? 'rounded-[var(--rito-canto)] bg-[var(--sem-amarelo-vivo)]/25 py-1' : ''}`}>
                        <div
                          className={`max-w-[78%] rounded-[var(--rito-canto)] px-4 py-2.5 text-[13px] leading-relaxed shadow-2xs ${
                            entrada
                              ? 'bg-solido border border-linha text-tinta rounded-tl-md'
                              : ehIa
                                ? 'bg-azul/10 border border-azul text-tinta rounded-tr-md'
                                : 'bg-botao text-botao-letra rounded-tr-md'
                          } ${m.envio_incerto ? 'ring-2 ring-amarelo' : m.erro ? 'ring-2 ring-vermelho' : ''}`}
                        >
                          {!entrada && (
                            <div
                              className={`text-[13px] font-semibold mb-1 flex items-center gap-1 ${
                                ehIa ? 'text-azul' : 'text-botao-letra/70'
                              }`}
                            >
                              {ehIa ? (
                                <>
                                  <Bot className="w-3 h-3" /> Assistente Rito ({m.autor})
                                </>
                              ) : (
                                <>
                                  <UserRound className="w-3 h-3" /> {m.usuario_nome || 'Equipe'}
                                  {m.pelo_celular && (
                                    <span className="font-normal" title="Escrita no celular (ou em outro aparelho ligado a este número), fora do Rito">
                                      · pelo celular
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                          {m.midia && <MidiaNaMensagem midia={m.midia} clara={entrada || ehIa} />}
                          {!(m.midia && ehRotuloDeMidia(m.texto)) && <TextoWhatsapp texto={m.texto} />}
                          <div
                            className={`mt-1 flex flex-wrap items-center justify-end gap-1 text-[13px] ${
                              entrada ? 'text-apoio' : ehIa ? 'text-azul' : 'text-botao-letra/70'
                            }`}
                          >
                            {m.edicao && (
                              <button type="button" className="inline-flex items-center gap-1 mr-1 py-0.5 cursor-pointer hover:underline" onClick={() => setEditandoMsg(m)}>
                                <Pencil className="w-3 h-3" /> Editar
                              </button>
                            )}
                            <MarcaEditada m={m} />
                            <span>{horaCurta(m.criado_em)}</span>
                            {!entrada && !m.erro && <CheckCheck className="w-3 h-3" />}
                          </div>
                          {m.erro && <FalhaDeEnvio motivo={m.erro} incerto={m.envio_incerto} />}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={fimMensagensRef} />
              </div>

              <div className="p-4 max-md:p-2 max-md:space-y-1.5 border-t border-linha bg-solido space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-[var(--rito-canto)] bg-recuo p-0.5 text-[13px] font-medium">
                    <button
                      type="button"
                      onClick={() => setModoComposer('mensagem')}
                      className={`inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] px-3 py-1 transition cursor-pointer ${
                        modoComposer === 'mensagem' ? 'bg-botao text-botao-letra' : 'text-apoio'
                      }`}
                    >
                      <MessageCircle className="w-3 h-3" /> Mensagem WhatsApp
                    </button>
                    <button
                      type="button"
                      onClick={() => setModoComposer('nota')}
                      className={`inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] px-3 py-1 transition cursor-pointer ${
                        modoComposer === 'nota' ? 'bg-[var(--sem-amarelo-vivo)] text-[var(--sem-sobre-vivo)]' : 'text-apoio'
                      }`}
                    >
                      <StickyNote className="w-3 h-3" /> Nota interna
                    </button>
                  </div>

                  {modoComposer === 'mensagem' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="text-apoio">
                        {assinarEquipe && !pessoal ? `Sai como "*${(eu?.nome || '').replace(/^((dr|dra|sr|sra)\.?\s+)+/i, '').split(' ')[0]}:* ..."` : 'Sai sem o seu nome'}
                      </span>
                      {eu?.dono && !pessoal && (
                        <button type="button" onClick={() => void alternarAssinatura()} className="font-medium text-tinta hover:underline cursor-pointer">
                          {assinarEquipe ? 'tirar o nome' : 'assinar com o nome'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {pessoal && (
                  <div className="rounded-[var(--rito-canto)] bg-recuo border border-linha px-4 py-3 text-[13px] text-apoio" role="status">
                    Conversa do seu número pessoal: só você vê e só você responde.
                  </div>
                )}
                {detalhe?.espera && conv && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--rito-canto)] border border-linha bg-recuo px-4 py-2 text-[13px]" role="status">
                    <span className="min-w-0 flex-1 basis-52">
                      <b className="block text-tinta">Resposta automática em instantes</b>
                      <span className="text-apoio">
                        {detalhe.espera.mensagens > 1 ? `Uma só, para as ${detalhe.espera.mensagens} mensagens. ` : ''}Se você responder antes, ela não sai.
                      </span>
                    </span>
                    <button type="button" className="k-botao k-botao-mini ml-auto" disabled={cancelando} onClick={() => void cancelarResposta(conv.id)}>Cancelar</button>
                  </div>
                )}
                <form onSubmit={(e) => void enviar(e)} className={`relative flex items-end gap-2 max-md:flex-wrap`}>
                  {seletorAberto && modoComposer === 'mensagem' && (
                    <SeletorRespostas
                      respostas={respostas}
                      carregando={!respostasCarregadas}
                      onEscolher={(r) => void escolherResposta(r)}
                      onFechar={() => setSeletorAberto(false)}
                      onGerenciar={() => {
                        setSeletorAberto(false);
                        setGerenciarAberto(true);
                      }}
                    />
                  )}
                  {!seletorAberto && termoBarra !== null && (
                    <div className="absolute bottom-full left-0 mb-2 w-[min(24rem,90vw)] rounded-[var(--rito-canto)] bg-solido border border-contorno shadow-lg z-20 p-1.5">
                      {!respostasCarregadas ? (
                        <div className="p-2"><Blocos tipo="texto" linhas={3} /></div>
                      ) : sugestoesBarra.length ? (
                        sugestoesBarra.map((r, i) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => void escolherResposta(r)}
                            className={`w-full text-left rounded-[var(--rito-canto)] px-2.5 py-1.5 text-[13px] cursor-pointer ${i === 0 ? 'bg-recuo' : 'hover:bg-recuo'}`}
                          >
                            <span className="font-medium text-tinta">{r.titulo}</span>
                            {r.atalho && <span className="ml-2 font-mono text-[13px] text-apoio">/{r.atalho}</span>}
                            <div className="text-[13px] text-apoio truncate">{r.texto}</div>
                          </button>
                        ))
                      ) : (
                        <div className="p-2 text-[13px] text-apoio">Nenhuma resposta com /{termoBarra}.</div>
                      )}
                    </div>
                  )}
                  {modoComposer === 'mensagem' && (
                    <button
                      type="button"
                      aria-label="Respostas rápidas (Ctrl+/)"
                      title="Respostas rápidas (Ctrl+/ ou digite /)"
                      onClick={() => {
                        setSeletorAberto((a) => !a);
                        if (!respostasCarregadas) void carregarRespostas();
                      }}
                      className="k-botao k-botao-icone w-11! h-11!"
                    >
                      <Zap className="w-4 h-4 text-apoio" />
                    </button>
                  )}
                  {modoComposer === 'mensagem' && estadoAudio === 'parado' && conv?.canal !== 'instagram' && (
                    <>
                      <button
                        type="button"
                        aria-label="Anexar arquivo (foto, vídeo, áudio ou documento)"
                        title="Anexar foto, vídeo, áudio ou documento (até 16 MB)"
                        onClick={() => seletorArquivoRef.current?.click()}
                        className="k-botao k-botao-icone w-11! h-11!"
                      >
                        <Paperclip className="w-4 h-4 text-apoio" />
                      </button>
                      <input
                        ref={seletorArquivoRef}
                        type="file"
                        hidden
                        accept="image/jpeg,image/png,image/webp,video/mp4,video/3gpp,audio/*,application/pdf,.docx,.xlsx,.pptx,.txt,.csv"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          e.target.value = '';
                          if (f && f.size > 16 * 1024 * 1024) { setErro('Arquivo acima de 16 MB.'); return; }
                          setAnexo(f);
                          window.setTimeout(() => caixaTextoRef.current?.focus(), 0);
                        }}
                      />
                    </>
                  )}
                  {modoComposer === 'mensagem' && estadoAudio === 'gravando' ? (
                    <div className="flex flex-1 items-center gap-3 rounded-[var(--rito-canto)] border border-contorno bg-recuo px-3.5 py-2.5 text-[13px] text-tinta max-md:order-first max-md:basis-full">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-vermelho" />
                      Gravando {relogioTexto(gravador.segundos)}
                      <button type="button" onClick={gravador.cancelar} className="ml-auto font-medium hover:underline cursor-pointer">Cancelar</button>
                      <button type="button" onClick={gravador.parar} className="k-botao k-botao-mini text-tinta">
                        <Square className="h-3 w-3" /> Parar
                      </button>
                    </div>
                  ) : modoComposer === 'mensagem' && audio ? (
                    <div className="flex flex-1 items-center gap-2 rounded-[var(--rito-canto)] border border-contorno bg-recuo px-3 py-1.5 max-md:order-first max-md:basis-full">
                      <audio controls src={audio.url} className="h-9 min-w-0 flex-1" />
                      <button type="button" onClick={gravador.cancelar} aria-label="Descartar o áudio" className="rounded-[var(--rito-canto)] p-1.5 hover:bg-recuo-forte cursor-pointer">
                        <Trash2 className="h-4 w-4 text-apoio" />
                      </button>
                    </div>
                  ) : (
                  <div className="flex flex-1 flex-col gap-1.5 max-md:order-first max-md:basis-full">
                  {modoComposer === 'mensagem' && anexo && (
                    <div className="flex items-center gap-2 rounded-[var(--rito-canto)] border border-contorno bg-solido px-3 py-1.5 text-[13px] text-tinta">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-apoio" />
                      <span className="min-w-0 flex-1 truncate">{anexo.name}</span>
                      <span className="shrink-0 text-apoio">{anexo.size < 1048576 ? `${Math.max(1, Math.round(anexo.size / 1024))} KB` : `${(anexo.size / 1048576).toFixed(1)} MB`}</span>
                      <button type="button" onClick={() => setAnexo(null)} aria-label="Tirar o anexo" className="rounded-full p-0.5 hover:bg-recuo cursor-pointer">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={caixaTextoRef}
                    rows={2}
                    value={rascunho}
                    onChange={(e) => setRascunho(e.target.value)}
                    onKeyDown={(e) => {
                      if (termoBarra !== null && sugestoesBarra[0] && (e.key === 'Enter' || e.key === 'Tab')) {
                        e.preventDefault();
                        void escolherResposta(sugestoesBarra[0]);
                        return;
                      }
                      if (e.key === 'Escape' && termoBarra !== null) {
                        setRascunho('');
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void enviar(e);
                      }
                    }}
                    placeholder={
                      modoComposer === 'nota'
                        ? 'Escreva uma nota interna para os colegas do escritório (não vai para o cliente)...'
                        : anexo
                          ? 'Legenda (opcional). Enter envia o arquivo.'
                          : celular ? 'Escreva sua resposta...' : 'Escreva sua resposta... (Enter envia, Shift+Enter quebra linha, / ou Ctrl+/ para respostas rápidas)'
                    }
                    className={`flex-1 rounded-[var(--rito-canto)] border px-3.5 py-2.5 text-[13px] resize-none focus:outline-none ${
                      modoComposer === 'nota'
                        ? 'bg-amarelo/10 border-amarelo/30 text-amarelo placeholder:text-amarelo'
                        : 'bg-recuo border-contorno text-tinta placeholder:text-apoio focus:border-tinta'
                    }`}
                  />
                  </div>
                  )}
                  {/* sem texto, anexo nem áudio: o botão vira o microfone (como no WhatsApp) */}
                  {modoComposer === 'mensagem' && estadoAudio === 'parado' && !anexo && !rascunho.trim() && conv?.canal !== 'instagram' ? (
                  <button
                    type="button"
                    onClick={() => { gravador.limpar(); donoDoAudio.current = selecionadaId; void gravador.iniciar(); }}
                    aria-label="Gravar áudio"
                    title="Gravar mensagem de voz"
                    disabled={enviando}
                    className="k-botao k-botao-escuro h-11! max-md:ml-auto"
                  >
                    <Mic className="w-4 h-4" /> Gravar
                  </button>
                  ) : (
                  <button
                    type="submit"
                    disabled={enviando || estadoAudio === 'gravando' || (!rascunho.trim() && !anexo && !audio)}
                    className={`k-botao h-11! max-md:ml-auto ${modoComposer === 'nota' ? 'bg-[var(--sem-amarelo-vivo)]! text-[var(--sem-sobre-vivo)]!' : 'k-botao-escuro'}`}
                  >
                    {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    {modoComposer === 'nota' ? 'Salvar nota' : 'Enviar'}
                  </button>
                  )}
                </form>
              </div>
            </>
          )}
        </section>
      </div>

      {excluindo && (
        <ConfirmarExclusao ids={excluindo} onFechar={() => setExcluindo(null)}
          onFeito={(texto) => {
            const aberta = selecionadaId !== null && excluindo.includes(selecionadaId);
            setExcluindo(null); setEscolhidas(null); setAviso(texto); setRodadaBusca((n) => n + 1);
            if (aberta) { if (vendo) fecharItem('conversa'); else setSelecionadaId(null); }
            void carregarInbox();
          }} />
      )}
      {lixeiraAberta && <LixeiraWhatsapp onFechar={() => setLixeiraAberta(false)} onMudou={() => void carregarInbox()} />}


      {editandoMsg && (
        <EditarMensagem
          m={editandoMsg}
          onFechar={() => setEditandoMsg(null)}
          onEditada={() => { setEditandoMsg(null); void carregarDetalhe(editandoMsg.conversa_id); void carregarInbox(); }}
        />
      )}

      {contatoAberto && selecionadaId && (
        <DetalheContato
          conversaId={selecionadaId}
          podeVincular={sessao.permissoes.advogado}
          onFechar={() => setContatoAberto(false)}
          onMudou={() => { void carregarDetalhe(selecionadaId); void carregarInbox(); }}
        />
      )}

      {gerenciarAberto && (
        <GerenciarRespostas
          respostas={respostas}
          podeEscritorio={podeEditarEscritorio}
          onFechar={() => setGerenciarAberto(false)}
          onMudou={() => void carregarRespostas()}
        />
      )}

      {/* Modal "Testar atendimento" */}
      {simuladorAberto && (
        <Modal
          titulo="Testar atendimento (celular simulado do cliente)"
          sub="Escreva como se fosse um cliente mandando WhatsApp. Nada sai para a internet — cai direto no inbox ao lado."
          largura={576}
          semAviso
          onFechar={() => setSimuladorAberto(false)}
        >
  <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[13px] font-medium text-apoio">Nome do cliente simulado</span>
              <input
                value={simNome}
                onChange={(e) => setSimNome(e.target.value)}
                className="k-input k-input-mini"
              />
            </label>
            {numeros.some((n) => n.provedor === 'simulador' && n.ativo) && (
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[13px] font-medium text-apoio">Chega pelo número do escritório</span>
                <select
                  value={simNumeroId}
                  onChange={(e) => setSimNumeroId(e.target.value ? Number(e.target.value) : '')}
                  className="k-input k-input-mini"
                >
                  <option value="">{numeros.find((n) => n.principal)?.nome || 'Organização'} (número principal)</option>
                  {numeros.filter((n) => n.provedor === 'simulador' && n.ativo).map((n) => <option key={n.id} value={n.id}>{n.nome}</option>)}
                </select>
              </label>
            )}
            <label className="space-y-1">
              <span className="text-[13px] font-medium text-apoio">WhatsApp (DDD + número)</span>
              <input
                value={simNumero}
                onChange={(e) => setSimNumero(e.target.value)}
                className="k-input k-input-mini"
              />
            </label>
          </div>

          <div>
            <div className="text-[13px] font-medium text-apoio mb-2">Clique num exemplo ou digite abaixo:</div>
            <div className="flex flex-wrap gap-1.5">
              {EXEMPLOS_SIMULADOR.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={simOcupado}
                  onClick={() => void enviarSimulador(ex)}
                  className="k-chip h-auto! whitespace-normal! py-1.5 text-left"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void enviarSimulador(simTexto);
            }}
            className="flex gap-2"
          >
            <input
              value={simTexto}
              onChange={(e) => setSimTexto(e.target.value)}
              placeholder="Digite como se fosse o cliente..."
              className="k-input flex-1 min-w-0"
            />
            <button
              type="submit"
              disabled={simOcupado || !simTexto.trim()}
              className="k-botao k-botao-escuro"
            >
              {simOcupado ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Simular envio
            </button>
          </form>

          {simPassos.length > 0 && (
            <div className="rounded-[var(--rito-canto)] bg-recuo p-4 space-y-2.5">
              <div className="text-[13px] font-semibold text-tinta flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-apoio" />
                Caminho da mensagem no Rito
              </div>
              <div className="space-y-1.5">
                {simPassos.map((p, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-[13px] text-tinta">
                    {p.tipo === 'entrou' && <Inbox className="w-3.5 h-3.5 text-apoio shrink-0" />}
                    {p.tipo === 'setor' && <ArrowRightLeft className="w-3.5 h-3.5 text-azul shrink-0" />}
                    {p.tipo === 'ia' && <Bot className="w-3.5 h-3.5 text-azul shrink-0" />}
                    {p.tipo === 'equipe' && <Hand className="w-3.5 h-3.5 text-apoio shrink-0" />}
                    <span>{p.texto}</span>
                  </div>
                ))}
              </div>
              {simResposta && (
                <div className="rounded-[var(--rito-canto)] bg-solido border border-linha p-3 text-[13px] text-tinta whitespace-pre-wrap">
                  <div className="text-[13px] font-semibold text-azul mb-1">Resposta enviada ao cliente:</div>
                  {simResposta}
                </div>
              )}
              {simConversaId && (
                <button
                  type="button"
                  onClick={() => {
                    abrirConversa(simConversaId);
                    setSimuladorAberto(false);
                  }}
                  className="k-botao k-botao-escuro k-botao-mini"
                >
                  Abrir conversa no Inbox →
                </button>
              )}
            </div>
          )}
        </div>
        </Modal>
      )}
    </div>
  );
}
