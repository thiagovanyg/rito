import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { publicacoesApi, type Vigilancia } from '../lib/api-intimacoes';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Hourglass,
  Inbox,
  CalendarDays,
  ChevronDown,
  FileText,
  Gavel,
  Landmark,
  RefreshCw,
  Scale,
  Users,
} from 'lucide-react';
import {
  api,
  cargoPode,
  clientesApi,
  ErroApi,
  intimacoesApi,
  leadsApi,
  prazosApi,
  processosApi,
  radarApi,
  type ItemRadar,
  type Prazo,
  type PrazosEmDia,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  diffDiasIso,
  formatarDataDiaMes,
  hojeIso,
  primeiroNome,
  saudacao,
  somarDiasIso,
} from '../lib/format';
import { FalhaAoCarregar } from '../ui/kit';
import { corDoItem, semaforoPorDias, type CorSemaforo } from '../lib/semaforo';
import { AvisoDesfazer, type PrazoMudado } from './AvisoDesfazer';

export type SecaoDestino =
  | 'bases'
  | 'radar'
  | 'procedimentos'
  | 'jurisprudencia'
  | 'agentes'
  | 'peticoes'
  | 'clientes'
  | 'processos'
  | 'pecas'
  | 'intimacoes'
  | 'agenda'
  | 'whatsapp'
  | 'assistente'
  | 'atendimento-whatsapp'
  | 'conexoes'
  | 'configuracoes'
  | 'prazos'
  | 'jurimetria'
  | 'paineis'
  | 'integracoes'
  | 'documentos'
  | 'contatos'
  | 'campanhas'
  | 'honorarios'
  | 'horas'
  | 'despesas'
  | 'faturamento'
  | 'equipe'
  | 'equipes'
  | 'auditoria'
  | 'financeiro'
  | 'relatorios'
  | 'cargos'
  | 'chat'
  | 'pedagio';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onIrPara: (secao: SecaoDestino) => void;
  onAtualizarResumo?: () => void;
}

const LABEL_TIPO: Record<string, string> = {
  prazo: 'Prazo',
  intimacao: 'Intimação',
  movimentacao: 'Andamento',
  lead: 'Novo contato',
  documento: 'Documento',
  tarefa: 'Tarefa',
  compromisso: 'Audiência',
  whatsapp: 'WhatsApp',
  faturamento: 'Faturamento',
};

const DESTINO_TIPO: Record<string, SecaoDestino> = {
  intimacao: 'intimacoes',
  tarefa: 'agenda',
  compromisso: 'agenda',
  whatsapp: 'whatsapp',
  documento: 'documentos',
  processo: 'processos',
  movimentacao: 'processos',
  prazo: 'prazos',
  lead: 'clientes',
};

const ACAO_TIPO: Record<string, string> = {
  prazo: 'Cumprir',
  intimacao: 'Ciente',
  lead: 'Virar cliente',
  movimentacao: 'Visto',
};

function textoDe(valor: ItemRadar['cliente']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.nome || null;
}

function numeroDe(valor: ItemRadar['processo']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.numero_cnj || null;
}

function destinoDe(item: ItemRadar): SecaoDestino {
  if (item.destino) return item.destino;
  return DESTINO_TIPO[item.tipo] || 'radar';
}

/** Sigla do tribunal a partir do texto da intimação ("Decisão (TJSP)") */
function siglaDe(item: ItemRadar): string {
  const m = item.titulo.match(/\(([A-Z]{2,5}\d?)\)/);
  if (m) return m[1].replace(/\d$/, '');
  return item.tipo === 'movimentacao' ? 'DJ' : 'DJ';
}

/** Dias até o vencimento de um item do Radar; só prazo e tarefa têm vencimento. */
function diasDoItem(i: { tipo: string; quando?: string | null }): number | null {
  return (i.tipo === 'prazo' || i.tipo === 'tarefa') && i.quando ? diffDiasIso(i.quando.slice(0, 10)) : null;
}

function corDe(i: { tipo: string; urgencia: string; quando?: string | null }): CorSemaforo {
  return corDoItem(i.tipo, i.urgencia, diasDoItem(i));
}

/** Cabeçalho padrão dos cards: ícone em círculo + título + atalho */
function CabecalhoCard({
  icone,
  titulo,
  extra,
  onAbrir,
}: {
  icone: ReactNode;
  titulo: string;
  extra?: ReactNode;
  onAbrir?: () => void;
}) {
  return (
    <div className="sl-cab">
      <span className="sl-cab-icone">{icone}</span>
      <h3 className="sl-cab-titulo">{titulo}</h3>
      {extra}
      {onAbrir && (
        <button type="button" className="sl-cab-abrir" onClick={onAbrir} aria-label={`Abrir ${titulo}`}>
          <ArrowUpRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

/** Colunas arredondadas compactas (vazias viram "pílula" bege) */
function MiniColunas({
  valores,
  cores = [],
  rotulos,
}: {
  valores: number[];
  /** cor do semáforo de cada coluna; sem cor = coluna comum */
  cores?: Array<CorSemaforo | undefined>;
  rotulos?: string[];
}) {
  const w = 140;
  const h = 56;
  const n = Math.max(1, valores.length);
  const passo = w / n;
  const bw = 3;
  const max = Math.max(1, ...valores);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="sl-mini-grafico" aria-hidden="true">
      {valores.map((v, i) => {
        const alt = v > 0 ? Math.max(10, (v / max) * h) : bw;
        const classe = v === 0 ? 'sl-g-vazio' : 'sl-g-cheio';
        return (
          <rect
            key={i}
            x={i * passo + (passo - bw) / 2}
            y={h - alt}
            width={bw}
            height={alt}
            rx={bw / 2}
            className={`sl-g-barra ${classe}`}
            data-cor={v === 0 ? undefined : cores[i]}
            style={{ animationDelay: `${i * 35}ms` }}
          >
            {rotulos?.[i] && <title>{rotulos[i]}</title>}
          </rect>
        );
      })}
    </svg>
  );
}

/** Trilha de 14 dias com as audiências marcadas */
function MiniTrilha({ dias }: { dias: number[] }) {
  const w = 140;
  const h = 56;
  const passo = w / (dias.length - 1 || 1);
  const primeira = dias.findIndex((d) => d > 0);
  return (
    <svg viewBox={`-6 0 ${w + 12} ${h}`} className="sl-mini-grafico" aria-hidden="true">
      <line x1={0} y1={h - 14} x2={w} y2={h - 14} className="sl-g-trilho" />
      {dias.map((_, i) => (
        <line
          key={`t${i}`}
          x1={i * passo}
          x2={i * passo}
          y1={h - 17}
          y2={h - 11}
          className={i === 0 ? 'sl-g-hoje' : 'sl-g-marca'}
        />
      ))}
      {dias.map((d, i) =>
        d > 0 ? (
          <g key={`d${i}`}>
            <line x1={i * passo} x2={i * passo} y1={h - 14} y2={h - 30 - d * 6} className="sl-g-haste" />
            <circle
              cx={i * passo}
              cy={h - 34 - d * 6}
              r={i === primeira ? 9 : 7}
              className={i === primeira ? 'sl-g-acento' : 'sl-g-cheio'}
            />
            <text x={i * passo} y={h - 30.5 - d * 6} textAnchor="middle" className="sl-g-num">
              {d}
            </text>
          </g>
        ) : null,
      )}
      <text x={0} y={h - 1} className="sl-g-texto">hoje</text>
      <text x={w} y={h - 1} textAnchor="end" className="sl-g-texto">+14d</text>
    </svg>
  );
}

/** Barra segmentada por tribunal */
function MiniSegmentos({ partes }: { partes: Array<[string, number]> }) {
  const total = partes.reduce((s, [, n]) => s + n, 0) || 1;
  return (
    <div className="sl-segmentos" aria-hidden="true">
      <div className="sl-segmentos-barra">
        {partes.map(([sigla, n], i) => (
          <span key={sigla} style={{ flexGrow: n / total }} data-i={i} />
        ))}
      </div>
      <div className="sl-segmentos-legenda">
        {partes.map(([sigla, n], i) => (
          <span key={sigla}>
            <i data-i={i} />
            {sigla} <b>{n}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Mostrador da tribuna: data em destaque dentro de um anel com marcações */
function Mostrador({ quando, progresso, cor }: { quando: string | null | undefined; progresso: number; cor: CorSemaforo }) {
  const r = 50;
  const c = 2 * Math.PI * r;
  const dia = quando ? quando.slice(8, 10) : null;
  const mes = quando ? formatarDataDiaMes(quando).slice(3) : null;
  return (
    <div className="sl-mostrador">
      <svg viewBox="0 0 128 128" aria-hidden="true">
        {Array.from({ length: 60 }, (_, i) => {
          const a = (i / 60) * Math.PI * 2;
          const r1 = i % 5 === 0 ? 58 : 60;
          return (
            <line
              key={i}
              x1={64 + Math.sin(a) * r1}
              y1={64 - Math.cos(a) * r1}
              x2={64 + Math.sin(a) * 62}
              y2={64 - Math.cos(a) * 62}
              className={i % 5 === 0 ? 'sl-m-marca-forte' : 'sl-m-marca'}
            />
          );
        })}
        <circle cx="64" cy="64" r={r} className="sl-m-trilho" />
        <circle
          cx="64"
          cy="64"
          r={r}
          className="sl-m-arco"
          data-cor={cor}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - progresso)}
          transform="rotate(-90 64 64)"
        />
      </svg>
      <div className="sl-mostrador-centro">
        {dia ? (
          <>
            <b>{dia}</b>
            <span>{mes}</span>
          </>
        ) : (
          <Scale className="w-7 h-7 opacity-80" />
        )}
      </div>
    </div>
  );
}

export function RadarInicio({ sessao, buscaGlobal, onIrPara, onAtualizarResumo }: Props) {
  const [escopo, setEscopo] = useState<'todos' | 'eu'>('todos');
  const [pautaAberta, setPautaAberta] = useState(false);
  // nulo = ainda sem resposta confirmada (carregando ou falhou): sem resposta, a tela não afirma nada
  const [itensRadar, setItensRadar] = useState<ItemRadar[] | null>(null);
  const [listaPrazos, setPrazos] = useState<Prazo[] | null>(null);
  const [listaProcessos, setProcessos] = useState<ProcessoResumo[] | null>(null);
  const [totalClientes, setTotalClientes] = useState<number | null>(null);
  const [totalLeads, setTotalLeads] = useState<number | null>(null);
  const [medida, setMedida] = useState<PrazosEmDia | null>(null);
  const [falhas, setFalhas] = useState<string[]>([]);
  const [desfazer, setDesfazer] = useState<PrazoMudado | null>(null);
  const pedido = useRef(0);
  // secretaria (e cargo sem Processos) não vê prazos: a tela não fala deles
  const juridico = sessao.permissoes.juridico;
  const vePrazos = juridico && cargoPode(sessao, 'processos');
  const [vigia, setVigia] = useState<Vigilancia | null>(null);
  useEffect(() => {
    if (!juridico) return;
    publicacoesApi.vigilancia().then((r) => setVigia(r.vigilancia)).catch(() => setVigia(null));
  }, [juridico]);
  // consultado há menos de 2 dias e sem erro em todas as OABs vigiadas
  const djenOk = !!vigia?.oabs.length
    && vigia.oabs.every((o) => !o.erro && !!o.consultado_em && Date.now() - Date.parse(o.consultado_em) < 48 * 3600000);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [acaoEmCurso, setAcaoEmCurso] = useState<string | null>(null);
  const [posTribuna, setPosTribuna] = useState(0);
  const [cnjCopiado, setCnjCopiado] = useState(false);

  async function carregar() {
    const meu = ++pedido.current;
    setCarregando(true);
    setErro(null);
    setFalhas([]);
    const [rad, clis, lds, procs, przs, dia] = await Promise.allSettled([
      radarApi.listar(escopo, 14),
      clientesApi.listar(),
      leadsApi.listar('abertos'),
      juridico ? processosApi.listar('', { porEquipe: true }) : Promise.resolve({ processos: [] as ProcessoResumo[] }),
      vePrazos ? prazosApi.listar('todos', undefined, { porEquipe: true }) : Promise.resolve({ prazos: [] as Prazo[] }),
      vePrazos ? prazosApi.emDia() : Promise.resolve(null),
    ]);
    if (meu !== pedido.current) return; // chegou depois de outro pedido
    const nao: string[] = [];
    const ler = <T,>(oQue: string, r: PromiseSettledResult<T>): T | null => {
      if (r.status === 'fulfilled') return r.value;
      // 403 é falta de acesso, não falha: o bloco só fica sem número
      if (!(r.reason instanceof ErroApi && r.reason.status === 403)) nao.push(oQue);
      return null;
    };
    const radar = ler('a pauta', rad);
    setItensRadar(radar ? (Array.isArray(radar.itens) ? radar.itens : []) : null);
    setPrazos(ler('os prazos', przs)?.prazos ?? null);
    setMedida(ler('a medida de prazos em dia', dia)?.em_dia ?? null);
    setTotalClientes(ler('os clientes', clis)?.clientes.length ?? null);
    setTotalLeads(ler('os contatos', lds)?.leads.length ?? null);
    setProcessos(ler('os processos', procs)?.processos ?? null);
    setFalhas(nao);
    setCarregando(false);
    onAtualizarResumo?.();
  }

  useEffect(() => {
    setItensRadar(null); // o que veio do outro escopo não vale para este
    void carregar();
  }, [escopo]);

  const hoje = hojeIso();
  // para as contas: vazio enquanto não há resposta. Na tela, quem decide o que afirmar é o "nulo" acima.
  const itens = useMemo(() => (itensRadar || []).filter((i) => vePrazos || i.tipo !== 'prazo'), [itensRadar, vePrazos]);
  const prazos = useMemo(() => listaPrazos || [], [listaPrazos]);
  const processos = useMemo(() => listaProcessos || [], [listaProcessos]);
  const semResposta = carregando ? 'carregando…' : 'não carregou';
  const nPrazos = (n: number) => (listaPrazos ? n : '—');
  const nItens = (n: number) => (itensRadar ? n : '—');

  const prazosAbertos = useMemo(
    () =>
      prazos
        .filter((p) => p.situacao === 'aberto')
        .sort((a, b) => a.vencimento.localeCompare(b.vencimento)),
    [prazos],
  );
  const atrasados = useMemo(
    () => prazosAbertos.filter((p) => diffDiasIso(p.vencimento) < 0).length,
    [prazosAbertos],
  );
  const vencemHoje = useMemo(
    () => prazosAbertos.filter((p) => diffDiasIso(p.vencimento) === 0).length,
    [prazosAbertos],
  );
  const audiencias = useMemo(() => itens.filter((i) => i.tipo === 'compromisso'), [itens]);
  const intimacoes = useMemo(() => itens.filter((i) => i.tipo === 'intimacao'), [itens]);
  const movNovas = useMemo(
    () => processos.reduce((acc, p) => acc + Number(p.movimentacoes_novas || 0), 0),
    [processos],
  );
  const proximaAudiencia = useMemo(
    () =>
      [...audiencias]
        .filter((a) => a.quando)
        .sort((a, b) => (a.quando || '').localeCompare(b.quando || ''))[0] ?? null,
    [audiencias],
  );

  const publicacoes = useMemo(
    () => [...intimacoes, ...itens.filter((i) => i.tipo === 'movimentacao')].slice(0, 5),
    [itens, intimacoes],
  );

  const tribunais = useMemo(() => {
    const mapa = new Map<string, number>();
    for (const p of processos) {
      const sigla = (p.tribunal || 'Outros').trim().toUpperCase();
      mapa.set(sigla, (mapa.get(sigla) || 0) + 1);
    }
    return Array.from(mapa.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [processos]);

  const semana = useMemo(() => {
    const nomes = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    return Array.from({ length: 7 }, (_, idx) => {
      const iso = somarDiasIso(hoje, idx);
      const dt = new Date(`${iso}T12:00:00Z`);
      return {
        iso,
        dia: nomes[dt.getUTCDay()],
        num: iso.slice(8, 10),
        ehHoje: idx === 0,
        fds: dt.getUTCDay() === 0 || dt.getUTCDay() === 6,
        prazos: prazosAbertos.filter((p) => p.vencimento.slice(0, 10) === iso).length,
        aud: audiencias.filter((a) => (a.quando || '').slice(0, 10) === iso).length,
      };
    });
  }, [prazosAbertos, audiencias, hoje]);
  const totalSemana = semana.reduce((s, d) => s + d.prazos + d.aud, 0);
  const maxDia = Math.max(2, ...semana.map((d) => Math.max(d.prazos, d.aud)));

  const pautaFiltrada = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    if (!q) return itens;
    return itens.filter((i) => {
      const cli = textoDe(i.cliente)?.toLowerCase() || '';
      const proc = numeroDe(i.processo)?.toLowerCase() || '';
      return (
        i.titulo.toLowerCase().includes(q) ||
        cli.includes(q) ||
        proc.includes(q) ||
        (i.motivo || '').toLowerCase().includes(q)
      );
    });
  }, [itens, buscaGlobal]);

  async function cumprirPrazo(prazoId: number, descricao: string) {
    setAcaoEmCurso(`prazo:${prazoId}`);
    try {
      await prazosApi.cumprir(prazoId);
      setDesfazer({ id: prazoId, descricao, acao: 'cumprido' });
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível cumprir o prazo.');
    } finally {
      setAcaoEmCurso(null);
    }
  }

  // certidão do DJEN: o item do Radar não diz se a comunicação tem certidão (hash), então em vez de abrir uma aba às
  // cegas o painel baixa por fetch; se a API recusar (sem certidão, CNJ fora do ar…), o motivo aparece aqui na tela
  async function baixarCertidao(item: ItemRadar) {
    const id = Number(item.id.split(':')[1]);
    if (!id) return;
    setAcaoEmCurso(`certidao:${item.id}`);
    setErro(null);
    try {
      const r = await fetch(intimacoesApi.urlCertidao(id), { credentials: 'include' });
      const tipo = r.headers.get('Content-Type') || '';
      if (!r.ok || !tipo.includes('pdf')) {
        const dados: unknown = await r.json().catch(() => null);
        const msg = dados && typeof dados === 'object' && 'erro' in dados && typeof dados.erro === 'string' ? dados.erro : null;
        throw new Error(msg ? `Certidão: ${msg}` : `Não foi possível baixar a certidão (HTTP ${r.status}).`);
      }
      const nome = /filename="?([^";]+)"?/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `certidao-${id}.pdf`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = nome;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      // TypeError = a rede/API não respondeu; os demais são a recusa da API, com o motivo
      setErro(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Não foi possível baixar a certidão agora.');
      window.scrollTo({ top: 0, behavior: 'smooth' }); // o aviso de erro fica no topo do Radar
    } finally {
      setAcaoEmCurso(null);
    }
  }

  async function acaoRapida(item: ItemRadar) {
    const [tipo, rawId] = item.id.split(':');
    const id = Number(rawId);
    if (!id) return;
    setAcaoEmCurso(item.id);
    try {
      if (tipo === 'prazo') {
        await prazosApi.cumprir(id);
        setDesfazer({ id, descricao: item.titulo, acao: 'cumprido' });
      } else if (tipo === 'lead') {
        await leadsApi.virarCliente(id);
      } else if (tipo === 'intimacao') {
        await api(`/api/intimacoes/${id}/lida`, { method: 'POST', body: {} });
      } else if (
        tipo === 'movimentacao' &&
        item.processo &&
        typeof item.processo !== 'string' &&
        item.processo.id
      ) {
        await processosApi.marcarVistas(item.processo.id);
      }
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível concluir a ação.');
    } finally {
      setAcaoEmCurso(null);
    }
  }

  const posAtual = itens.length ? Math.min(posTribuna, itens.length - 1) : 0;
  const naTribuna = itens[posAtual] ?? null;
  const fila = itens.slice(posAtual + 1, posAtual + 3);
  const irTribuna = (delta: number) => {
    if (!itens.length) return;
    setCnjCopiado(false);
    setPosTribuna((p) => (Math.min(p, itens.length - 1) + delta + itens.length) % itens.length);
  };
  const progressoTribuna = (() => {
    if (!naTribuna?.quando) return naTribuna?.urgencia === 'critica' ? 1 : 0.5;
    const d = diffDiasIso(naTribuna.quando);
    if (d <= 0) return 1;
    return Math.max(0.12, 1 - d / 14);
  })();
  const corTribuna: CorSemaforo = naTribuna ? corDe(naTribuna) : 'neutro';
  async function copiarCnj(cnj: string) {
    try {
      await navigator.clipboard.writeText(cnj);
      setCnjCopiado(true);
      window.setTimeout(() => setCnjCopiado(false), 1600);
    } catch {
      /* sem permissão de área de transferência */
    }
  }

  // Séries dos mini gráficos da bancada
  const seriePrazos = (() => {
    const vals = [atrasados];
    const rot = [`${atrasados} atrasado(s)`];
    for (let i = 0; i < 9; i++) {
      const iso = somarDiasIso(hoje, i);
      const n = prazosAbertos.filter((p) => p.vencimento.slice(0, 10) === iso).length;
      vals.push(n);
      rot.push(`${i === 0 ? 'hoje' : formatarDataDiaMes(iso)}: ${n}`);
    }
    return { vals, rot };
  })();
  const trilhaAudiencias = Array.from({ length: 15 }, (_, i) => {
    const iso = somarDiasIso(hoje, i);
    return audiencias.filter((a) => (a.quando || '').slice(0, 10) === iso).length;
  });
  const intimacoesPorTribunal = (() => {
    const m = new Map<string, number>();
    for (const i of intimacoes) m.set(siglaDe(i), (m.get(siglaDe(i)) || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
  })();
  const andamentosPorProcesso = [...processos]
    .map((p) => ({ n: Number(p.movimentacoes_novas || 0), cnj: p.numero_cnj }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);


  return (
    <div className="space-y-4">
      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-500/10 border border-red-500/25 p-4 text-sm text-red-600">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}
      {!carregando && falhas.length > 0 && (
        <FalhaAoCarregar oQue={falhas.join(', ')} onTentar={() => void carregar()} />
      )}
      {desfazer && <AvisoDesfazer key={`${desfazer.acao}-${desfazer.id}`} prazo={desfazer} onDesfeito={() => void carregar()} onFechar={() => setDesfazer(null)} />}

      <section className="sl-palco">
        {/* ========== Abertura da sessão (centralizada, eixo da sala) ========== */}
        <header className="sl-abertura sl-abertura-linha gap-x-6 gap-y-3">
          <h1 className="sl-saudacao !mt-0">
            {saudacao()}, {primeiroNome(sessao.usuario.nome)}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {sessao.permissoes.juridico && (
              <div className="sl-segmento" role="group" aria-label="Escopo">
                <button type="button" data-ativo={escopo === 'todos'} onClick={() => setEscopo('todos')}>
                  Escritório
                </button>
                <button type="button" data-ativo={escopo === 'eu'} onClick={() => setEscopo('eu')}>
                  Meus itens
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => void carregar()}
              disabled={carregando}
              className="sl-icone-btn"
              aria-label="Atualizar"
              title="Atualizar"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* ========== Bancada: a pauta do dia ========== */}
        <article className="sl-card sl-bancada">
          <CabecalhoCard
            icone={<Gavel className="w-4 h-4" />}
            titulo="Pauta do dia"
            extra={
              <div className="sl-tribunais">
                {tribunais.map(([sigla, n]) => (
                  <button key={sigla} type="button" onClick={() => onIrPara('processos')}>
                    {sigla} <span>{n}</span>
                  </button>
                ))}
              </div>
            }
            onAbrir={() => onIrPara(vePrazos ? 'prazos' : 'agenda')}
          />
          <div className="sl-bancada-grade" data-poucos={juridico ? undefined : ''}>
            {vePrazos && <button type="button" className="sl-interno" onClick={() => onIrPara('prazos')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Hourglass className="w-3.5 h-3.5" /></span>
                Prazos para hoje
              </div>
              <div className="sl-interno-base">
                <div>
                  {carregando && !listaPrazos ? <span className="sl-esqueleto" aria-label="Carregando" /> : <div className="sl-num">{nPrazos(vencemHoje)}</div>}
                  <div className="sl-interno-nota" data-tom={(!listaPrazos && !carregando) || atrasados > 0 ? 'urgente' : 'neutro'}>
                    {!listaPrazos ? semResposta : atrasados > 0 ? `e ${atrasados} atrasado${atrasados === 1 ? '' : 's'}` : 'nenhum atrasado'}
                  </div>
                </div>
                {listaPrazos && <MiniColunas valores={seriePrazos.vals} cores={seriePrazos.vals.map((_, i) => semaforoPorDias(i - 1).cor)} rotulos={seriePrazos.rot} />}
              </div>
            </button>}
            <button type="button" className="sl-interno" onClick={() => onIrPara('agenda')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><CalendarDays className="w-3.5 h-3.5" /></span>
                Audiências
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{nItens(audiencias.length)}</div>
                  <div className="sl-interno-nota">
                    {!itensRadar ? semResposta : proximaAudiencia?.quando ? `próxima ${formatarDataDiaMes(proximaAudiencia.quando)}` : 'nenhuma marcada'}
                  </div>
                </div>
                <MiniTrilha dias={trilhaAudiencias} />
              </div>
            </button>
            {juridico && <>
            <button type="button" className="sl-interno" onClick={() => onIrPara('intimacoes')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Inbox className="w-3.5 h-3.5" /></span>
                Intimações a ler
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{nItens(intimacoes.length)}</div>
                  <div className="sl-interno-nota">{itensRadar ? 'no DJEN' : semResposta}</div>
                </div>
                {intimacoesPorTribunal.length > 0 ? (
                  <MiniSegmentos partes={intimacoesPorTribunal} />
                ) : (
                  itensRadar && vigia && (
                    <span className="sl-interno-nota" data-tom={djenOk ? undefined : 'urgente'}>
                      {djenOk ? 'caixa limpa' : vigia.oabs.length ? 'consulta a conferir' : 'nenhuma OAB vigiada'}
                    </span>
                  )
                )}
              </div>
            </button>
            <button type="button" className="sl-interno" onClick={() => onIrPara('processos')}>
              <div className="sl-interno-cab">
                <span className="sl-mini-icone"><Activity className="w-3.5 h-3.5" /></span>
                Andamentos novos
              </div>
              <div className="sl-interno-base">
                <div>
                  <div className="sl-num">{listaProcessos ? movNovas : '—'}</div>
                  <div className="sl-interno-nota">{listaProcessos ? `em ${processos.length} processos` : semResposta}</div>
                </div>
                <MiniColunas
                  valores={andamentosPorProcesso.map((p) => p.n)}
                  cores={['amarelo']}
                  rotulos={andamentosPorProcesso.map((p) => `${p.cnj}: ${p.n}`)}
                />
              </div>
            </button>
            </>}
          </div>
        </article>

        {/* ========== Mesa · Tribuna · Cartório ========== */}
        <div className="sl-piso" data-sem-mesa={vePrazos ? undefined : ''}>
          {vePrazos && <article className="sl-card">
            <CabecalhoCard
              icone={<FileText className="w-4 h-4" />}
              titulo="Sua mesa"
              onAbrir={() => onIrPara('prazos')}
            />
            <ul className="sl-lista">
              {prazosAbertos.slice(0, 5).map((p) => {
                const rel = semaforoPorDias(diffDiasIso(p.vencimento));
                return (
                  <li key={p.id} className="sl-linha">
                    <span className="sl-data">{formatarDataDiaMes(p.vencimento)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="sl-linha-titulo sl-linha-titulo-duplo">{p.descricao}</div>
                      <div className="sl-linha-meta">{p.cliente_nome || 'Sem cliente'}</div>
                      {/* a etiqueta só informa; cumprir é sempre no botão escrito */}
                      <span className="sl-pilula mt-1.5 inline-block" data-cor={rel.cor} title={rel.completo}><span aria-hidden="true">{rel.rotulo}</span><span className="sr-only">{rel.completo}</span></span>
                    </div>
                    <div className="shrink-0">
                      {sessao.permissoes.advogado && (
                        <button
                          type="button"
                          className="sl-btn-escuro sl-btn-mini"
                          disabled={acaoEmCurso === `prazo:${p.id}`}
                          onClick={() => void cumprirPrazo(p.id, p.descricao)}
                        >
                          Cumprir
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
              {!listaPrazos && <li className="sl-vazio">{carregando ? <><span className="sl-esqueleto sl-esqueleto-linha" /><span className="sl-esqueleto sl-esqueleto-linha" /></> : 'Não consegui carregar os prazos.'}</li>}
              {listaPrazos && prazosAbertos.length === 0 && <li className="sl-vazio">Mesa limpa. Nenhum prazo aberto.</li>}
            </ul>
          </article>}

          <article
            className="sl-card sl-tribuna"
            tabIndex={0}
            aria-label="Com a palavra: item em foco"
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') irTribuna(1);
              if (e.key === 'ArrowLeft') irTribuna(-1);
            }}
          >
            <div className="sl-tribuna-cab">
              <span className="sl-cab-icone">
                <Scale className="w-4 h-4" />
              </span>
              <span className="mr-auto">Com a palavra</span>
              {itens.length > 1 && (
                <div className="sl-navegador">
                  <button type="button" onClick={() => irTribuna(-1)} aria-label="Item anterior">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="tabular-nums">
                    {posAtual + 1}
                    <em>/{itens.length}</em>
                  </span>
                  <button type="button" onClick={() => irTribuna(1)} aria-label="Próximo item">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
            {naTribuna ? (
              <>
                <div className="sl-tribuna-corpo" key={naTribuna.id}>
                  <Mostrador quando={naTribuna.quando} progresso={progressoTribuna} cor={corTribuna} />
                  <span className="sl-tribuna-status" data-cor={corTribuna}>
                    <i />
                    {LABEL_TIPO[naTribuna.tipo] || naTribuna.tipo}
                    {naTribuna.motivo ? ` · ${naTribuna.motivo}` : ''}
                  </span>
                  <h2 className="sl-tribuna-titulo">{naTribuna.titulo}</h2>
                  {textoDe(naTribuna.cliente) && (
                    <p className="sl-tribuna-cliente">{textoDe(naTribuna.cliente)}</p>
                  )}
                  {numeroDe(naTribuna.processo) && (
                    <button
                      type="button"
                      className="sl-cnj"
                      onClick={() => void copiarCnj(numeroDe(naTribuna.processo) as string)}
                      title="Copiar número do processo"
                    >
                      <span className="tabular-nums">{numeroDe(naTribuna.processo)}</span>
                      {cnjCopiado ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <div className="sl-tribuna-acoes">
                    {ACAO_TIPO[naTribuna.tipo] && (naTribuna.tipo !== 'prazo' || sessao.permissoes.advogado) && (
                      <button
                        type="button"
                        className="sl-btn-escuro"
                        disabled={acaoEmCurso === naTribuna.id}
                        onClick={() => void acaoRapida(naTribuna)}
                      >
                        <Check className="w-4 h-4" />
                        {ACAO_TIPO[naTribuna.tipo]}
                      </button>
                    )}
                    {/* "Abrir autos" só para o que é de um processo; lead, faturamento etc. abrem a própria tela */}
                    {destinoDe(naTribuna) !== 'radar' && (
                      <button type="button" className="sl-btn-claro" onClick={() => onIrPara(destinoDe(naTribuna))}>
                        {naTribuna.processo ? 'Abrir autos' : 'Abrir'}
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                {fila.length > 0 && (
                  <div className="sl-tribuna-fila">
                    <span className="sl-tribuna-fila-rotulo">A seguir</span>
                    {fila.map((i, k) => (
                      <button key={i.id} type="button" onClick={() => irTribuna(k + 1)}>
                        <i data-cor={corDe(i)} />
                        <span className="truncate flex-1 text-left">{i.titulo}</span>
                        <em>{LABEL_TIPO[i.tipo] || i.tipo}{diasDoItem(i) === null ? '' : ` · ${semaforoPorDias(diasDoItem(i)).rotulo}`}</em>
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="sl-vazio">
                {!itensRadar
                  ? (carregando ? <span className="sl-esqueleto sl-esqueleto-linha" aria-label="Carregando" /> : 'Não consegui carregar a pauta.')
                  : vePrazos ? 'Nada pendente. A sessão está em ordem.' : 'Nada na sua fila agora.'}
              </p>
            )}
          </article>

          <article className="sl-card">
            <CabecalhoCard
              icone={<Landmark className="w-4 h-4" />}
              titulo="Cartório"
              onAbrir={() => onIrPara('intimacoes')}
            />
            <ul className="sl-lista">
              {publicacoes.map((i) => (
                <li key={i.id} className="sl-linha">
                  <span className="sl-avatar">{siglaDe(i)}</span>
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    onClick={() => onIrPara(destinoDe(i))}
                  >
                    <div className="sl-linha-titulo">{i.titulo.replace(/^Intimação:\s*/, '')}</div>
                    <div className="sl-linha-meta">
                      {i.tipo === 'intimacao' ? 'DJEN' : 'DataJud'}
                      {textoDe(i.cliente) ? ` · ${textoDe(i.cliente)}` : ''}
                    </div>
                  </button>
                  {i.tipo === 'intimacao' && sessao.permissoes.juridico && (
                    <button
                      type="button"
                      onClick={() => void baixarCertidao(i)}
                      disabled={acaoEmCurso === `certidao:${i.id}`}
                      title="Baixar a certidão oficial (PDF) desta comunicação no DJEN"
                      className="sl-btn-mini inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      <FileText className="w-3 h-3" />
                      {acaoEmCurso === `certidao:${i.id}` ? 'Baixando…' : 'Certidão'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="sl-btn-escuro sl-btn-mini"
                    disabled={acaoEmCurso === i.id}
                    onClick={() => void acaoRapida(i)}
                  >
                    {i.tipo === 'intimacao' ? 'Ciente' : 'Visto'}
                  </button>
                </li>
              ))}
              {publicacoes.length === 0 && <li className="sl-vazio">{itensRadar ? 'Nenhuma publicação nova.' : carregando ? <span className="sl-esqueleto sl-esqueleto-linha" aria-label="Carregando" /> : 'Não consegui carregar as publicações.'}</li>}
            </ul>
          </article>
        </div>

        {/* ========== Galeria (semana) · Carteira ========== */}
        <div className="sl-galeria">
          <article className="sl-card">
            <CabecalhoCard
              icone={<CalendarDays className="w-4 h-4" />}
              titulo="Pauta da semana"
              extra={
                <span className="sl-legenda">
                  {vePrazos && <><i data-tipo="prazo" /> prazos </>}<i data-tipo="aud" /> audiências
                </span>
              }
              onAbrir={() => onIrPara('agenda')}
            />
            <div className="flex items-baseline gap-2 mt-4">
              <span className="sl-num">{itensRadar && listaPrazos ? totalSemana : '—'}</span>
              <span className="sl-texto-suave text-[14px]">compromissos nos próximos 7 dias</span>
            </div>
            {itensRadar && listaPrazos && <div className="sl-semana">
              {semana.map((d, emDias) => {
                const situacao = semaforoPorDias(emDias);
                const alturaP = d.prazos ? 26 + (d.prazos / maxDia) * 86 : 0;
                const alturaA = d.aud ? 26 + (d.aud / maxDia) * 86 : 0;
                return (
                  <button
                    key={d.iso}
                    type="button"
                    className="sl-dia"
                    data-hoje={d.ehHoje}
                    onClick={() => onIrPara('agenda')}
                    title={`${situacao.rotulo}: ${d.prazos} prazo(s) · ${d.aud} audiência(s)`}
                  >
                    <span className="sl-dia-barras">
                      {d.prazos + d.aud === 0 && <i data-tipo="livre" />}
                      {d.aud > 0 && <i data-tipo="aud" style={{ height: alturaA }}>{d.aud}</i>}
                      {d.prazos > 0 && <i data-tipo="prazo" data-cor={situacao.cor} style={{ height: alturaP }}>{d.prazos}</i>}
                    </span>
                    <span className="sl-dia-nome">{d.ehHoje ? 'hoje' : `${d.dia} ${d.num}`}</span>
                  </button>
                );
              })}
            </div>}
          </article>

          <article className="sl-card">
            <CabecalhoCard
              icone={<Users className="w-4 h-4" />}
              titulo="Carteira"
              onAbrir={() => onIrPara('clientes')}
            />
            <div className="flex items-baseline gap-2 mt-4">
              <span className="sl-num">{totalClientes ?? '—'}</span>
              <span className="sl-texto-suave text-[14px]">
                clientes{juridico && listaProcessos ? ` · ${processos.length} processos` : ''}
              </span>
            </div>
            <div className="sl-juri" aria-hidden="true">
              {Array.from({ length: Math.min(totalClientes || 0, 14) }, (_, k) => (
                <i key={`c${k}`} />
              ))}
              {Array.from({ length: Math.min(totalLeads || 0, 4) }, (_, k) => (
                <i key={`l${k}`} data-novo="true" />
              ))}
            </div>
            <div className="sl-rodape-card">
              {vePrazos && (
                <span>
                  {!medida ? `prazos em dia: ${semResposta}`
                    : medida.percentual === null ? 'sem prazo para medir ainda'
                      : <><i className="sl-ponto" data-cor={medida.abaixo_da_meta ? 'vermelho' : 'azul'} /> {medida.percentual.toLocaleString('pt-BR')}% dos prazos em dia · {medida.abaixo_da_meta ? 'abaixo da ' : ''}meta de {medida.meta}%</>}
                </span>
              )}
              {!!totalLeads && totalLeads > 0 && (
                <button type="button" onClick={() => onIrPara('clientes')}>
                  <i className="sl-ponto" data-cor="amarelo" /> {totalLeads} novos contatos
                </button>
              )}
            </div>
            {vePrazos && medida && <p className="sl-texto-suave mt-2 text-[11.5px]">{medida.definicao}</p>}
          </article>
        </div>

        <div className="flex justify-center pt-1">
          <button
            type="button"
            className="sl-btn-claro"
            onClick={() => setPautaAberta((v) => !v)}
            aria-expanded={pautaAberta}
          >
            {pautaAberta ? 'Recolher pauta' : `Pauta completa · ${itensRadar ? pautaFiltrada.length : '—'}`}
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${pautaAberta ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {pautaAberta && (
          <article className="sl-card">
            <ul className="sl-lista">
              {pautaFiltrada.map((i) => (
                <li key={i.id} className="sl-linha">
                  <i className="sl-ponto" data-cor={corDe(i)} />
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    onClick={() => onIrPara(destinoDe(i))}
                  >
                    <div className="sl-linha-titulo">{i.titulo}</div>
                    <div className="sl-linha-meta">
                      {LABEL_TIPO[i.tipo] || i.tipo}
                      {i.motivo ? ` · ${i.motivo}` : ''}
                      {textoDe(i.cliente) ? ` · ${textoDe(i.cliente)}` : ''}
                    </div>
                  </button>
                  {ACAO_TIPO[i.tipo] && (
                    <button
                      type="button"
                      className="sl-btn-escuro sl-btn-mini"
                      disabled={acaoEmCurso === i.id}
                      onClick={() => void acaoRapida(i)}
                    >
                      {ACAO_TIPO[i.tipo]}
                    </button>
                  )}
                </li>
              ))}
              {pautaFiltrada.length === 0 && <li className="sl-vazio">Nada na pauta.</li>}
            </ul>
          </article>
        )}
      </section>
    </div>
  );
}
