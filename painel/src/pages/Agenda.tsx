import { Chips, FalhaAoCarregar, Pagina, Pilula, Topo, Modal as Janela, Blocos, Osso } from '../ui/kit';
import { contem } from '../lib/busca';
import { useAfazeres } from '../components/afazeres/Comum';
import { FaixaDePrazos, FichaPrazo } from '../components/agenda/Prazos';
import { useAlturaLembrada } from '../lib/altura';
import { MesAgenda } from '../components/agenda/MesAgenda';
import { separarPrazos } from '../lib/agenda-prazos';
import { cargoPode } from '../lib/permissoes';
import { semaforoPorDias } from '../lib/semaforo';
import { SeletorCliente } from '../components/SeletorCliente';
import { isValidElement, useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import {
  clientesApi,
  equipeApi,
  ErroApi,
  processosApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  compromissosApi,
  tarefasApi,
  type AcaoCompromisso,
  type AcaoTarefa,
  type Compromisso,
  type DadosCompromisso,
  type DetalheCompromisso,
  type ModalidadeCompromisso,
  type SituacaoCompromisso,
  type SituacaoTarefa,
  type Tarefa,
  type TipoCompromisso,
} from '../lib/api-agenda';
import {
  diaLocal,
  diffDiasIso,
  formatarDataCurta,
  formatarDataDiaMes,
  hojeIso,
  horaLocal as horaCurta,
  instanteDe,
  gradeCalendarioMes,
  somarDiasIso,
} from '../lib/format';
import { trocarNoEndereco, useItem } from '../lib/endereco';
import { TrocaSuave } from '../ui/troca';

// ---------------------------------------------------------------- rótulos e estilos
const ROTULO_TIPO: Record<TipoCompromisso, string> = {
  atendimento: 'Atendimento',
  audiencia: 'Audiência',
  pericia: 'Perícia',
  outro: 'Outro',
};
const ROTULO_MODALIDADE: Record<ModalidadeCompromisso, string> = {
  presencial: 'Presencial',
  online: 'On-line',
  telefone: 'Telefone',
};
const ROTULO_SITUACAO: Record<SituacaoCompromisso, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  remarcar: 'Pediu remarcação',
  cancelado: 'Cancelado',
  realizado: 'Realizado',
};
const TOM_SITUACAO: Record<SituacaoCompromisso, 'suave' | 'azul' | 'alerta' | 'ok' | undefined> = {
  agendado: undefined, confirmado: 'azul', remarcar: 'alerta', cancelado: 'suave', realizado: 'ok',
};
const ROTULO_FILA: Record<string, string> = {
  pendente: 'Lembrete na fila',
  enviada: 'Lembrete enviado',
  incerta: 'Lembrete não confirmado',
  erro: 'Lembrete com erro',
  cancelada: 'Lembrete cancelado',
};
const DIAS_SEMANA_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// ---------------------------------------------------------------- datas (fuso do escritório, não o do navegador)
/** meia-noite, no escritório, de um dia AAAA-MM-DD, em ISO UTC para a API */
const inicioDoDiaIso = (dia: string) => instanteDe(dia)!;
/** ISO -> valor de <input type="datetime-local"> */
const NOME_DO_MES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const paraInputDataHora = (iso: string) => `${diaLocal(iso)}T${horaCurta(iso)}`;
const minutosDoDia = (iso: string) => { const [h, m] = horaCurta(iso).split(':').map(Number); return h * 60 + m; };
const minutosDeAgora = () => minutosDoDia(new Date().toISOString());
function erroTexto(err: unknown, padrao: string): string {
  return err instanceof ErroApi ? err.message : padrao;
}

function IconeModalidade({ m, className }: { m: ModalidadeCompromisso; className?: string }) {
  if (m === 'online') return <Video className={className} />;
  if (m === 'telefone') return <Phone className={className} />;
  return <MapPin className={className} />;
}

function AlertaErro({ texto, onFechar }: { texto: string; onFechar?: () => void }) {
  return (
    <div className="k-aviso k-falha" data-tom="urgente" role="alert">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span className="flex-1 min-w-0">{texto}</span>
      {onFechar && <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>}
    </div>
  );
}

function AlertaSucesso({ texto, onFechar }: { texto: string; onFechar: () => void }) {
  return (
    <div className="k-aviso k-falha" data-tom="ok" role="status">
      <Check className="w-4 h-4 shrink-0" />
      <span className="flex-1 min-w-0">{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
    </div>
  );
}

function Modal({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  return <Janela titulo={titulo} onFechar={onFechar} largura={576}><div className="space-y-4">{children}</div></Janela>;
}

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  // com um campo só, o rótulo é dele (o leitor de tela diz o nome e tocar no texto leva ao campo)
  const um = isValidElement(children) && typeof children.type === 'string' && ['input', 'select', 'textarea'].includes(children.type);
  const Caixa = um ? 'label' : 'div';
  return <Caixa className="k-campo"><span>{rotulo}</span>{children}</Caixa>;
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (<><dt>{rotulo}</dt><dd>{children}</dd></>);
}

// ---------------------------------------------------------------- página
interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
}

/** clientes, processos e equipe usados nos formulários de compromisso e de tarefa */
function useListas() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [falha, setFalha] = useState(false);
  const recarregar = () => {
    setFalha(false);
    clientesApi.listar().then((r) => setClientes(r.clientes)).catch(() => setFalha(true));
    processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => setFalha(true));
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => setFalha(true));
  };
  useEffect(() => { recarregar(); }, []);
  const aviso = falha && <FalhaAoCarregar oQue="a lista de clientes, processos ou equipe" onTentar={recarregar} />;
  return { clientes, processos, equipe, aviso };
}

export function PaginaAgenda({ sessao, buscaGlobal }: Props) {
  const listas = useListas();
  return (
    <Pagina>
      <Topo titulo="Agenda" />
      {listas.aviso}
      <AbaCompromissos sessao={sessao} buscaGlobal={buscaGlobal} {...listas} />
    </Pagina>
  );
}

/** aba "Tarefas" do item Prazos e tarefas */
export function PaginaTarefas({ sessao, buscaGlobal }: Props) {
  const listas = useListas();
  return (
    <Pagina>
      <Topo titulo="Tarefas" />
      {listas.aviso}
      <AbaTarefas sessao={sessao} buscaGlobal={buscaGlobal} {...listas} />
    </Pagina>
  );
}

interface PropsAba {
  sessao: SessaoRito;
  buscaGlobal: string;
  clientes: Cliente[];
  processos: ProcessoResumo[];
  equipe: MembroEquipe[];
}

// ================================================================ AGENDA
const dias7 = (inicio: string) => Array.from({ length: 7 }, (_, i) => somarDiasIso(inicio, i));

interface FormCompromisso {
  tipo: TipoCompromisso;
  cliente_id: string;
  inicio: string; // datetime-local
  processo_id: string;
  responsavel_id: string;
  titulo: string;
  modalidade: ModalidadeCompromisso;
  local: string;
  instrucoes: string;
  observacoes: string;
}

function formVazio(responsavelId: number | null): FormCompromisso {
  const amanha = somarDiasIso(hojeIso(), 1);
  return {
    tipo: 'atendimento',
    cliente_id: '',
    inicio: `${amanha}T14:00`,
    processo_id: '',
    responsavel_id: responsavelId ? String(responsavelId) : '',
    titulo: '',
    modalidade: 'presencial',
    local: '',
    instrucoes: '',
    observacoes: '',
  };
}

function formDoCompromisso(c: Compromisso): FormCompromisso {
  return {
    tipo: c.tipo,
    cliente_id: String(c.cliente_id),
    inicio: paraInputDataHora(c.inicio),
    processo_id: c.processo_id ? String(c.processo_id) : '',
    responsavel_id: c.responsavel_id ? String(c.responsavel_id) : '',
    titulo: c.titulo ?? '',
    modalidade: c.modalidade,
    local: c.local ?? '',
    instrucoes: c.instrucoes ?? '',
    observacoes: c.observacoes ?? '',
  };
}

function AbaCompromissos({ sessao, buscaGlobal, clientes, processos, equipe }: PropsAba) {
  const hoje = hojeIso();
  // no celular a grade de sete dias não cabe: começa pela lista, para o dia de hoje não ficar fora da tela
  const [visao, setVisao] = useState<'mes' | 'semana' | 'lista'>(() => (window.innerWidth < 760 ? 'lista' : 'semana'));
  const [semana, setSemana] = useState(0); // deslocamento em semanas a partir da atual
  const [mes, setMes] = useState(0); // deslocamento em meses a partir do atual
  const [diaDoMes, setDiaDoMes] = useState(hoje); // o dia aberto embaixo do mês
  const [filtroCliente, setFiltroCliente] = useState('');
  const [mostrarEncerrados, setMostrarEncerrados] = useState(true);
  const [lista, setLista] = useState<Compromisso[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const selecionadoId = useItem('compromisso'); // fica no endereço (?compromisso=ID)
  const setSelecionadoId = (id: number | null) => trocarNoEndereco('compromisso', id ? String(id) : null);
  const [detalhe, setDetalhe] = useState<DetalheCompromisso | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [falhouAgenda, setFalhouAgenda] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const [modal, setModal] = useState<null | { modo: 'novo' } | { modo: 'editar'; original: Compromisso }>(null);
  const [form, setForm] = useState<FormCompromisso>(() => formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null));
  const [salvando, setSalvando] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null);

  // período consultado
  const inicioSemana = useMemo(() => {
    const dt = new Date(`${hoje}T12:00:00Z`);
    return somarDiasIso(hoje, -dt.getUTCDay() + semana * 7);
  }, [hoje, semana]);
  const mesNaTela = useMemo(() => {
    const d = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1 + mes, 1));
    return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() };
  }, [hoje, mes]);
  // dias na tela: `de` incluído, `ate` excluído (o mês leva também os dias dos meses vizinhos que completam as semanas)
  const naTela = useMemo(() => {
    if (visao === 'semana') return { de: inicioSemana, ate: somarDiasIso(inicioSemana, 7) };
    if (visao === 'lista') return { de: somarDiasIso(hoje, -7), ate: somarDiasIso(hoje, 61) };
    const grade = gradeCalendarioMes(mesNaTela.ano, mesNaTela.mes);
    return { de: grade[0].iso, ate: somarDiasIso(grade[grade.length - 1].iso, 1) };
  }, [visao, inicioSemana, hoje, mesNaTela]);
  const periodo = useMemo(() => ({ de: inicioDoDiaIso(naTela.de), ate: inicioDoDiaIso(naTela.ate) }), [naTela]);
  function irAoMes(n: number) {
    setMes(n);
    const d = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1 + n, 1));
    setDiaDoMes(n === 0 ? hoje : d.toISOString().slice(0, 10));
  }

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await compromissosApi.listar({
        de: periodo.de,
        ate: periodo.ate,
        cliente: filtroCliente ? Number(filtroCliente) : undefined,
      });
      setLista(r.compromissos);
      setFalhouAgenda(false);
    } catch {
      setLista([]); // o que estava na tela era de outro período
      setFalhouAgenda(true);
    } finally {
      setCarregando(false);
    }
  }

  async function carregarDetalhe(id: number) {
    setCarregandoDetalhe(true);
    try {
      setDetalhe(await compromissosApi.detalhe(id));
    } catch (err) {
      setDetalhe(null);
      setErro(erroTexto(err, 'Erro ao abrir o compromisso.'));
    } finally {
      setCarregandoDetalhe(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [periodo, filtroCliente]);

  useEffect(() => {
    if (selecionadoId === null) {
      setDetalhe(null);
      return;
    }
    void carregarDetalhe(selecionadoId);
  }, [selecionadoId]);

  // prazos fatais: a lista da tela Prazos (cada um vê só os que vê lá). Quem não vê prazo não lê nada sobre eles.
  const vePrazos = sessao.permissoes.juridico && (cargoPode(sessao, 'processos') || cargoPode(sessao, 'fluxos'));
  const dosPrazos = useAfazeres(undefined, filtroCliente ? { cliente: Number(filtroCliente) } : undefined);
  // atrasados e prazos da semana ficam acima dos horários: o lugar fica reservado, para a grade não descer sob o dedo
  const prazosVieram = !vePrazos || !!dosPrazos.dados || !!dosPrazos.falha;
  const lugarFaixa = useAlturaLembrada('agenda-faixa', prazosVieram);
  const lugarSemana = useAlturaLembrada('agenda-semana', prazosVieram);
  const prazos = useMemo(() => {
    if (!vePrazos || !dosPrazos.dados) return null;
    const q = buscaGlobal.trim();
    const itens = !q ? dosPrazos.dados.itens : dosPrazos.dados.itens.filter((i) =>
      [i.titulo, i.cliente?.nome, i.processo?.numero_cnj, i.responsavel?.nome, i.quadro].some((t) => contem(q, t)));
    return { hoje: dosPrazos.dados.hoje, ...separarPrazos(itens, dosPrazos.dados.hoje, naTela.de, naTela.ate, mostrarEncerrados) };
  }, [vePrazos, dosPrazos.dados, buscaGlobal, naTela, mostrarEncerrados]);
  const temPrazoNaSemana = !!prazos && dias7(inicioSemana).some((d) => prazos.porDia.has(d));

  const filtrados = useMemo(() => {
    const q = buscaGlobal.trim();
    return lista.filter((c) => {
      if (!mostrarEncerrados && (c.situacao === 'cancelado' || c.situacao === 'realizado')) return false;
      if (!q) return true;
      return [c.cliente_nome, c.numero_cnj, c.titulo, c.local, c.quando, ROTULO_TIPO[c.tipo], ROTULO_SITUACAO[c.situacao]]
        .filter(Boolean)
        .some((s) => contem(q, s));
    });
  }, [lista, buscaGlobal, mostrarEncerrados]);

  const dias = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const iso = somarDiasIso(inicioSemana, i);
        return {
          iso,
          rotulo: DIAS_SEMANA_CURTO[i],
          dia: iso.slice(8, 10),
          ehHoje: iso === hoje,
          itens: filtrados.filter((c) => diaLocal(c.inicio) === iso),
        };
      }),
    [filtrados, inicioSemana, hoje],
  );

  const metricas = useMemo(() => {
    const doMes = `${mesNaTela.ano}-${String(mesNaTela.mes + 1).padStart(2, '0')}`; // sem os dias dos meses vizinhos
    const ativos = lista.filter((c) => c.situacao !== 'cancelado' && c.situacao !== 'realizado' && (visao !== 'mes' || diaLocal(c.inicio).startsWith(doMes)));
    return {
      total: ativos.length,
      audiencias: ativos.filter((c) => c.tipo === 'audiencia' || c.tipo === 'pericia').length,
      confirmados: ativos.filter((c) => c.situacao === 'confirmado').length,
      remarcar: ativos.filter((c) => c.situacao === 'remarcar').length,
    };
  }, [lista, visao, mesNaTela]);

  function abrirNovo() {
    setForm(formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null));
    setErroModal(null);
    setModal({ modo: 'novo' });
  }
  function abrirEdicao(c: Compromisso) {
    setForm(formDoCompromisso(c));
    setErroModal(null);
    setModal({ modo: 'editar', original: c });
  }

  const inicioMudou =
    modal?.modo === 'editar' && form.inicio !== paraInputDataHora(modal.original.inicio);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!modal) return;
    if (!form.cliente_id) {
      setErroModal('Escolha o cliente.');
      return;
    }
    const [dia, hora] = form.inicio.split('T');
    const inicio = instanteDe(dia, hora?.slice(0, 5));
    if (!hora || !inicio) {
      setErroModal('Informe a data e a hora.');
      return;
    }
    const dados: DadosCompromisso = {
      tipo: form.tipo,
      cliente_id: Number(form.cliente_id),
      processo_id: form.processo_id ? Number(form.processo_id) : null,
      responsavel_id: form.responsavel_id ? Number(form.responsavel_id) : null,
      titulo: form.titulo.trim() || null,
      modalidade: form.modalidade,
      local: form.local.trim() || null,
      instrucoes: form.instrucoes.trim() || null,
      observacoes: form.observacoes.trim() || null,
    };
    setSalvando(true);
    setErroModal(null);
    try {
      if (modal.modo === 'novo') {
        const r = await compromissosApi.criar({ ...dados, tipo: form.tipo, cliente_id: Number(form.cliente_id), inicio });
        setAviso(`${ROTULO_TIPO[r.compromisso.tipo]} marcado para ${r.compromisso.quando}.`);
        setModal(null);
        await carregar();
        setSelecionadoId(r.compromisso.id);
      } else {
        // só manda `inicio` se mudou: mandar o mesmo horário também cancelaria o lembrete
        const r = await compromissosApi.atualizar(modal.original.id, inicioMudou ? { ...dados, inicio } : dados);
        setAviso(
          inicioMudou
            ? `Compromisso remarcado para ${r.compromisso.quando}. O lembrete antigo foi cancelado e um novo sai na nova antecedência.`
            : 'Compromisso atualizado.',
        );
        setModal(null);
        await carregar();
        await carregarDetalhe(modal.original.id);
      }
    } catch (err) {
      setErroModal(erroTexto(err, 'Erro ao salvar o compromisso.'));
    } finally {
      setSalvando(false);
    }
  }

  async function executar(id: number, acao: AcaoCompromisso) {
    setOcupado(true);
    setErro(null);
    try {
      const r = await compromissosApi.acao(id, acao);
      const msg: Record<AcaoCompromisso, string> = {
        confirmar: 'Compromisso confirmado.',
        cancelar: 'Compromisso cancelado. Lembretes pendentes foram retirados da fila.',
        realizado: 'Compromisso marcado como realizado.',
        reabrir: 'Compromisso reaberto (agendado).',
      };
      setAviso(`${msg[acao]} ${r.compromisso.quando ? `(${r.compromisso.quando})` : ''}`.trim());
      await carregar();
      await carregarDetalhe(id);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao atualizar o compromisso.'));
    } finally {
      setOcupado(false);
    }
  }

  async function enviarLembrete(id: number) {
    setOcupado(true);
    setErro(null);
    try {
      const r = await compromissosApi.enviarLembrete(id);
      setAviso(r.aviso);
      await carregar();
      await carregarDetalhe(id);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao enviar o lembrete.'));
    } finally {
      setOcupado(false);
    }
  }

  const sel = detalhe && detalhe.compromisso.id === selecionadoId ? detalhe.compromisso : null;
  const nomeResponsavel = (id: number | null) => (id ? equipe.find((m) => m.id === id)?.nome ?? null : null);
  const numeroProcesso = (c: Compromisso) =>
    c.numero_cnj ?? (c.processo_id ? processos.find((p) => p.id === c.processo_id)?.numero_cnj ?? null : null);

  // ---- grade de horas da semana
  const HORA_PX = 68;
  const [agoraMin, setAgoraMin] = useState(minutosDeAgora);
  useEffect(() => {
    const t = setInterval(() => setAgoraMin(minutosDeAgora()), 60_000);
    return () => clearInterval(t);
  }, []);
  const faixa = useMemo(() => {
    const todos = dias.flatMap((d) => d.itens.map((c) => minutosDoDia(c.inicio)));
    const de = Math.min(8, ...todos.map((m) => Math.floor(m / 60)));
    const ate = Math.max(19, ...todos.map((m) => Math.ceil(m / 60) + 1));
    return { de, ate: Math.min(24, ate) };
  }, [dias]);
  const horas = Array.from({ length: faixa.ate - faixa.de }, (_, i) => faixa.de + i);
  // compromissos que se sobrepõem dividem a coluna (cada um dura 1h na grade)
  const raias = (itens: Compromisso[]) => {
    const ord = [...itens].sort((x, y) => minutosDoDia(x.inicio) - minutosDoDia(y.inicio));
    const fimRaia: number[] = [];
    const pos = new Map<number, { raia: number; total: number }>();
    let grupo: number[] = []; let fimGrupo = -1;
    const fecharGrupo = () => { const total = Math.max(1, ...grupo.map((id) => pos.get(id)!.raia + 1)); grupo.forEach((id) => { pos.get(id)!.total = total; }); grupo = []; fimRaia.length = 0; };
    for (const c of ord) {
      const ini = minutosDoDia(c.inicio); const fim = ini + 60;
      if (ini >= fimGrupo && grupo.length) fecharGrupo();
      let r = fimRaia.findIndex((f) => f <= ini); if (r < 0) r = fimRaia.length;
      fimRaia[r] = fim; pos.set(c.id, { raia: r, total: 1 }); grupo.push(c.id); fimGrupo = Math.max(fimGrupo, fim);
    }
    if (grupo.length) fecharGrupo();
    return pos;
  };
  const novoEm = (dia: string, hora: number) => {
    const f = formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null);
    setForm({ ...f, inicio: `${dia}T${String(hora).padStart(2, '0')}:00`, cliente_id: filtroCliente });
    setErroModal(null); setModal({ modo: 'novo' });
  };
  const listaClientes = clientes.map((c) => ({ id: c.id, nome: c.nome, documento: c.cpf_cnpj }));

  function evento(c: Compromisso, pos: { raia: number; total: number } | undefined) {
    const ini = minutosDoDia(c.inicio);
    const encerrado = c.situacao === 'cancelado' || c.situacao === 'realizado';
    const p = pos ?? { raia: 0, total: 1 };
    return (
      <button key={c.id} type="button" onClick={() => setSelecionadoId(c.id)}
        className="k-ev" data-tipo={c.tipo} data-encerrado={encerrado} data-cancelado={c.situacao === 'cancelado'} data-sel={selecionadoId === c.id}
        style={{ top: ((ini - faixa.de * 60) / 60) * HORA_PX + 7, height: HORA_PX - 9, left: `calc(${(p.raia / p.total) * 100}% + 3px)`, width: `calc(${100 / p.total}% - 6px)` }}>
        <span className="k-ev-topo">
          <span className="tabular-nums">{horaCurta(c.inicio)}</span>
          <IconeModalidade m={c.modalidade} className="w-3 h-3 shrink-0" />
          {c.situacao === 'confirmado' && <span className="k-ev-ok" title="Cliente confirmou" />}
          {c.situacao === 'remarcar' && <span className="k-ev-alerta" title="Pediu remarcação" />}
        </span>
        <b>{c.titulo || ROTULO_TIPO[c.tipo]}</b>
        {c.cliente_nome && <small>{c.cliente_nome}</small>}
      </button>
    );
  }

  return (
    <div className="space-y-4">
      {aviso && <AlertaSucesso texto={aviso} onFechar={() => setAviso(null)} />}
      {erro && <AlertaErro texto={erro} onFechar={() => setErro(null)} />}
      {falhouAgenda && <FalhaAoCarregar oQue="a agenda. Os compromissos não estão aparecendo" onTentar={() => void carregar()} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section className="xl:col-span-9 k-grupo k-pasta min-w-0">
          <div className="k-agenda-barra">
            {visao === 'semana' ? (
              <div className="flex items-center gap-1.5">
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => setSemana((s) => s - 1)} aria-label="Semana anterior"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" className="k-botao" data-ativo={semana === 0} onClick={() => setSemana(0)}>Hoje</button>
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => setSemana((s) => s + 1)} aria-label="Próxima semana"><ChevronRight className="w-4 h-4" /></button>
                <h2 className="k-agenda-titulo">
                  {formatarDataDiaMes(inicioSemana)} – {formatarDataDiaMes(somarDiasIso(inicioSemana, 6))} <span className="k-suave">{inicioSemana.slice(0, 4)}</span>
                </h2>
              </div>
            ) : visao === 'mes' ? (
              <div className="flex items-center gap-1.5">
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => irAoMes(mes - 1)} aria-label="Mês anterior"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" className="k-botao" data-ativo={mes === 0} onClick={() => irAoMes(0)}>Hoje</button>
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => irAoMes(mes + 1)} aria-label="Próximo mês"><ChevronRight className="w-4 h-4" /></button>
                <h2 className="k-agenda-titulo">{NOME_DO_MES[mesNaTela.mes]} <span className="k-suave">{mesNaTela.ano}</span></h2>
              </div>
            ) : <h2 className="k-agenda-titulo">Próximos 60 dias</h2>}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <nav className="k-abas" aria-label="Como ver">
                <button type="button" data-ativo={visao === 'mes'} onClick={() => setVisao('mes')}>Mês</button>
                <button type="button" data-ativo={visao === 'semana'} onClick={() => setVisao('semana')}>Semana</button>
                <button type="button" data-ativo={visao === 'lista'} onClick={() => setVisao('lista')}>Lista</button>
              </nav>
              <button type="button" onClick={abrirNovo} className="k-botao k-botao-escuro"><Plus className="w-4 h-4" /> Novo compromisso</button>
            </div>
          </div>

          <div className="k-agenda-opcoes">
            <div className="k-agenda-resumo">
              {falhouAgenda ? <span className="k-texto-urgente">Sem os compromissos deste período</span> : carregando && lista.length === 0 ? <span role="status"><span className="sr-only">Carregando…</span><Osso largura="26ch" /></span> : <>
              <span><b>{metricas.total}</b> {metricas.total === 1 ? 'compromisso' : 'compromissos'} {visao === 'semana' ? 'na semana' : visao === 'mes' ? 'no mês' : 'no período'}</span>
              <span><b>{metricas.audiencias}</b> audiências e perícias</span>
              {metricas.confirmados > 0 && <span className="k-texto-azul"><b>{metricas.confirmados}</b> confirmados</span>}
              {metricas.remarcar > 0 && <span className="k-texto-alerta"><b>{metricas.remarcar}</b> pediram remarcação</span>}
              </>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mostrarEncerrados} onChange={(e) => setMostrarEncerrados(e.target.checked)} className="accent-[var(--sl-tinta)]" />
                Cancelados, realizados e cumpridos
              </label>
              <SeletorCliente clientes={listaClientes} valor={filtroCliente} onChange={setFiltroCliente} />
            </div>
          </div>

          {vePrazos && dosPrazos.falha && <FalhaAoCarregar oQue="os prazos. A agenda abaixo está sem eles" motivo={dosPrazos.falha.motivo} onTentar={() => void dosPrazos.carregar()} />}
          {vePrazos && (
            <div ref={lugarFaixa.ref} className="k-lugar" style={lugarFaixa.estilo}>
              {!prazosVieram && (lugarFaixa.altura === 0 ? <span className="sr-only" role="status">Carregando os prazos…</span>
                : lugarFaixa.altura ? <Blocos linhas={Math.max(1, Math.floor(lugarFaixa.altura / 66))} />
                  : <div className="mb-3"><Blocos tipo="texto" linhas={1} /></div>)}
              {prazos && <FaixaDePrazos prazos={prazos} hoje={prazos.hoje} />}
            </div>
          )}

          <TrocaSuave chave={visao}>
            {visao === 'semana' && (
              <div className="k-agenda">
                <div className="k-agenda-cab">
                  <span />
                  {dias.map((d) => (
                    <span key={d.iso} className="k-agenda-dia" data-hoje={d.ehHoje}>
                      <small>{d.rotulo}</small><b>{d.dia}</b>
                    </span>
                  ))}
                </div>
                <div ref={lugarSemana.ref} className="k-lugar" style={lugarSemana.estilo}>
                {temPrazoNaSemana && prazos && (
                  <div className="k-agenda-prazos">
                    <span>Prazos</span>
                    {dias.map((d) => (
                      <div key={d.iso} aria-label={`Prazos de ${d.rotulo} ${d.dia}`}>
                        {(prazos.porDia.get(d.iso) || []).map((i) => <FichaPrazo key={i.chave} item={i} hoje={prazos.hoje} />)}
                      </div>
                    ))}
                  </div>
                )}
                </div>
                <div className="k-agenda-corpo" style={{ height: horas.length * HORA_PX, '--k-hora': `${HORA_PX}px` } as CSSProperties}>
                  <div className="k-agenda-horas">
                    {horas.map((h) => <span key={h} style={{ top: (h - faixa.de) * HORA_PX }}>{String(h).padStart(2, '0')}:00</span>)}
                  </div>
                  {dias.map((d) => {
                    const pos = raias(d.itens);
                    return (
                      <div key={d.iso} className="k-agenda-col" data-hoje={d.ehHoje}>
                        {horas.map((h) => (
                          <button key={h} type="button" className="k-agenda-vaga" style={{ top: (h - faixa.de) * HORA_PX, height: HORA_PX }}
                            onClick={() => novoEm(d.iso, h)} aria-label={`Novo compromisso ${d.rotulo} ${d.dia} às ${h}h`}><Plus className="w-3.5 h-3.5" /></button>
                        ))}
                        {d.itens.map((c) => evento(c, pos.get(c.id)))}
                      </div>
                    );
                  })}
                  {dias.some((d) => d.ehHoje) && agoraMin >= faixa.de * 60 && agoraMin <= faixa.ate * 60 && (
                    <div className="k-agenda-agora" style={{ top: ((agoraMin - faixa.de * 60) / 60) * HORA_PX }}>
                      <span>{String(Math.floor(agoraMin / 60)).padStart(2, '0')}:{String(agoraMin % 60).padStart(2, '0')}</span>
                    </div>
                  )}
                </div>
                {carregando && lista.length === 0 && <div className="k-agenda-carregando"><Blocos linhas={3} /></div>}
              </div>
            )}
            {visao === 'mes' && (
              <MesAgenda ano={mesNaTela.ano} mes={mesNaTela.mes} hoje={hoje} dia={diaDoMes} compromissos={filtrados} prazos={prazos} selecionado={selecionadoId}
                carregando={(carregando && lista.length === 0) || (vePrazos && !dosPrazos.dados && !dosPrazos.falha)} falhou={falhouAgenda || (vePrazos && !!dosPrazos.falha)}
                rotuloDe={(c) => ROTULO_TIPO[c.tipo]} onDia={setDiaDoMes} onAbrir={setSelecionadoId} onNovo={(d) => novoEm(d, 9)} />
            )}
            {visao !== 'lista' && <div className="k-agenda-legenda"><i data-tipo="atendimento" />Atendimento<i data-tipo="audiencia" />Audiência<i data-tipo="pericia" />Perícia<i data-tipo="outro" />Outro<i data-marca="confirmado" />Confirmado<i data-marca="remarcar" />Pediu remarcação</div>}

            {visao === 'lista' && (
              <div className="space-y-2">
                {carregando && lista.length === 0 && <Blocos linhas={5} />}
                {!carregando && !falhouAgenda && filtrados.length === 0 && (
                  <p className="k-vazio">Nenhum compromisso neste período.</p>
                )}
                {[
                  ...[...(prazos?.porDia ?? [])].flatMap(([dia, itens]) => itens.map((i) => ({ dia, ordem: `${dia} 0`, prazo: i, c: null }))),
                  ...filtrados.map((c) => ({ dia: diaLocal(c.inicio), ordem: `${diaLocal(c.inicio)} 1 ${c.inicio}`, prazo: null, c })),
                ].sort((a, b) => a.ordem.localeCompare(b.ordem)).map(({ prazo, c }) => (prazo ? (
                  <FichaPrazo key={prazo.chave} item={prazo} hoje={prazos!.hoje} comData />
                ) : (
                  <button key={c!.id} type="button" onClick={() => setSelecionadoId(c!.id)} className="k-agenda-item" data-sel={selecionadoId === c!.id}>
                    <span className="k-agenda-item-data" data-tipo={c!.tipo}>
                      <small>{formatarDataDiaMes(diaLocal(c!.inicio)).split(' ')[1]}</small>
                      <b>{diaLocal(c!.inicio).slice(8, 10)}</b>
                    </span>
                    <span className="k-linha-corpo">
                      <b className={c!.situacao === 'cancelado' ? 'line-through' : ''}>
                        {ROTULO_TIPO[c!.tipo]}{c!.titulo ? ` · ${c!.titulo}` : ''} — {c!.cliente_nome}
                      </b>
                      <small>
                        {[c!.quando, ROTULO_MODALIDADE[c!.modalidade] + (c!.local && c!.modalidade === 'presencial' ? `: ${c!.local}` : ''), c!.numero_cnj]
                          .filter(Boolean).join(' · ')}
                      </small>
                    </span>
                    <span className="k-agenda-item-lado">
                      <Pilula tom={TOM_SITUACAO[c!.situacao]}>{ROTULO_SITUACAO[c!.situacao]}</Pilula>
                      {c!.lembrete && <small className={c!.lembrete === 'incerta' ? 'text-amarelo font-semibold' : c!.lembrete === 'erro' ? 'text-vermelho font-semibold' : undefined}>{ROTULO_FILA[c!.lembrete] ?? c!.lembrete}</small>}
                    </span>
                  </button>
                )))}
              </div>
            )}
          </TrocaSuave>
        </section>

        {/* Detalhe */}
        <aside className="xl:col-span-3 k-cartao gap-4 xl:sticky xl:top-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15.5px] font-semibold">Detalhes do compromisso</h3>
            {sel && <Pilula tom={TOM_SITUACAO[sel.situacao]}>{ROTULO_SITUACAO[sel.situacao]}</Pilula>}
          </div>

          {!sel ? (
            <div className="py-10 text-center k-suave text-[14px]">
              <CalendarClock className="w-6 h-6 mx-auto mb-2 opacity-60" />
              {carregandoDetalhe ? <Blocos tipo="texto" linhas={4} /> : 'Clique em um compromisso para ver detalhes, lembrete e ações.'}
            </div>
          ) : (
            <>
              <div>
                <h4 className="text-[15.5px] font-semibold leading-snug">{ROTULO_TIPO[sel.tipo]}{sel.titulo ? ` · ${sel.titulo}` : ''}</h4>
                <p className="text-[13px] k-suave mt-0.5">{sel.quando}</p>
                <dl className="k-dados mt-3" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
                  <Linha rotulo="Data e hora"><span className="tabular-nums">{formatarDataCurta(diaLocal(sel.inicio))} às {horaCurta(sel.inicio)}</span></Linha>
                  <Linha rotulo="Cliente">{sel.cliente_nome ?? '—'}</Linha>
                  {numeroProcesso(sel) && <Linha rotulo="Processo"><span className="tabular-nums">{numeroProcesso(sel)}</span></Linha>}
                  <Linha rotulo="Modalidade">
                    <span className="inline-flex items-center gap-1.5"><IconeModalidade m={sel.modalidade} className="w-3.5 h-3.5" />{ROTULO_MODALIDADE[sel.modalidade]}</span>
                  </Linha>
                  {sel.local && (
                    <Linha rotulo={sel.modalidade === 'online' ? 'Link' : 'Local'}>
                      {sel.modalidade === 'online' && /^https?:\/\//.test(sel.local)
                        ? <a href={sel.local} target="_blank" rel="noreferrer" className="k-link"><Video className="w-3.5 h-3.5" /> Entrar na reunião</a>
                        : sel.local}
                    </Linha>
                  )}
                  {nomeResponsavel(sel.responsavel_id) && <Linha rotulo="Responsável">{nomeResponsavel(sel.responsavel_id)}</Linha>}
                  {sel.instrucoes && <Linha rotulo="Orientação extra">{sel.instrucoes}</Linha>}
                  {sel.observacoes && <Linha rotulo="Observação interna"><span className="whitespace-pre-wrap">{sel.observacoes}</span></Linha>}
                </dl>
              </div>

              {/* Ações */}
              <div className="pt-3 border-t border-[var(--sl-linha)] flex flex-wrap gap-2">
                {(sel.situacao === 'agendado' || sel.situacao === 'remarcar') && (
                  <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'confirmar')} className="k-botao k-botao-escuro"><Check className="w-4 h-4" /> Confirmar</button>
                )}
                {sel.situacao !== 'cancelado' && sel.situacao !== 'realizado' && (
                  <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'realizado')} className="k-botao"><CheckCircle2 className="w-4 h-4" /> Realizado</button>
                )}
                {sel.situacao !== 'cancelado' && sel.situacao !== 'realizado' && (
                  <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'cancelar')} className="k-botao"><XCircle className="w-4 h-4" /> Cancelar</button>
                )}
                {sel.situacao !== 'agendado' && (
                  <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'reabrir')} className="k-botao"><RotateCcw className="w-4 h-4" /> Reabrir</button>
                )}
                <button type="button" disabled={ocupado} onClick={() => abrirEdicao(sel)} className="k-botao"><Pencil className="w-4 h-4" /> Editar</button>
              </div>

              {/* Lembrete pelo WhatsApp */}
              <div className="pt-3 border-t border-[var(--sl-linha)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="flex items-center gap-1.5 text-[14px] font-semibold"><MessageCircle className="w-4 h-4" /> Lembrete pelo WhatsApp</h4>
                  {sel.situacao === 'agendado' && sel.whatsapp_autorizado && (
                    <button type="button" disabled={ocupado} onClick={() => void enviarLembrete(sel.id)} className="k-botao"><Send className="w-4 h-4" /> Enviar lembrete agora</button>
                  )}
                </div>
                {!sel.whatsapp_autorizado ? (
                  <p className="k-aviso" data-tom="alerta">O cliente não autorizou receber mensagens pelo WhatsApp: nenhum lembrete será enviado.</p>
                ) : sel.situacao !== 'agendado' ? (
                  <p className="text-[13px] k-suave">Só compromisso agendado (ainda sem resposta) recebe lembrete.</p>
                ) : null}
                {detalhe && <div className="k-agenda-previa">{detalhe.previa_lembrete}</div>}
                {detalhe && detalhe.fila.length > 0 && (
                  <ul className="space-y-1">
                    {detalhe.fila.map((f) => (
                      <li key={f.id} className={`flex items-start justify-between gap-2 text-[13px] ${f.situacao === 'incerta' ? 'text-amarelo' : 'k-suave'}`}>
                        <span>{ROTULO_FILA[f.situacao] ?? f.situacao}{f.situacao === 'incerta' ? ': pode ter chegado. Confira no celular antes de mandar de novo.' : f.erro ? ` — ${f.erro}` : ''}</span>
                        <span className="tabular-nums shrink-0">{formatarDataCurta(diaLocal(f.enviada_em ?? f.criado_em))} {horaCurta(f.enviada_em ?? f.criado_em)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {modal && (
        <Modal titulo={modal.modo === 'novo' ? 'Novo compromisso' : 'Editar compromisso'} onFechar={() => setModal(null)}>
          <form onSubmit={salvar} className="space-y-3.5">
            {erroModal && <AlertaErro texto={erroModal} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Tipo">
                <select
                  value={form.tipo}
                  onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value as TipoCompromisso }))}
                  className="k-input"
                >
                  {(Object.keys(ROTULO_TIPO) as TipoCompromisso[]).map((t) => (
                    <option key={t} value={t}>
                      {ROTULO_TIPO[t]}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Data e hora">
                <input
                  type="datetime-local"
                  required
                  value={form.inicio}
                  onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                  className="k-input"
                />
              </Campo>
            </div>
            {modal.modo === 'editar' && (
              <p className={inicioMudou ? 'k-aviso' : 'text-[13px] k-suave'} data-tom={inicioMudou ? 'alerta' : undefined}>
                Mudar a data ou a hora cancela o lembrete já programado e volta o compromisso para “agendado”; um novo
                lembrete sai na nova antecedência.
              </p>
            )}
            <div className="k-campo">
              <span>Cliente</span>
              <SeletorCliente largo obrigatorio clientes={clientes.map((c) => ({ id: c.id, nome: c.nome, documento: c.whatsapp_autorizado === false ? 'sem WhatsApp autorizado' : c.cpf_cnpj }))} valor={form.cliente_id}
                onChange={(id) => setForm((f) => ({ ...f, cliente_id: id }))} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Processo (opcional)">
                <select
                  value={form.processo_id}
                  onChange={(e) => setForm((f) => ({ ...f, processo_id: e.target.value }))}
                  className="k-input"
                >
                  <option value="">Sem processo</option>
                  {processos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.numero_cnj}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Responsável (opcional)">
                <select
                  value={form.responsavel_id}
                  onChange={(e) => setForm((f) => ({ ...f, responsavel_id: e.target.value }))}
                  className="k-input"
                >
                  <option value="">Ninguém</option>
                  {equipe.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Campo rotulo="Modalidade">
                <select
                  value={form.modalidade}
                  onChange={(e) => setForm((f) => ({ ...f, modalidade: e.target.value as ModalidadeCompromisso }))}
                  className="k-input"
                >
                  {(Object.keys(ROTULO_MODALIDADE) as ModalidadeCompromisso[]).map((m) => (
                    <option key={m} value={m}>
                      {ROTULO_MODALIDADE[m]}
                    </option>
                  ))}
                </select>
              </Campo>
              <div className="sm:col-span-2">
                <Campo rotulo={form.modalidade === 'online' ? 'Link da reunião' : form.modalidade === 'telefone' ? 'Telefone (opcional)' : 'Endereço'}>
                  <input
                    value={form.local}
                    maxLength={500}
                    onChange={(e) => setForm((f) => ({ ...f, local: e.target.value }))}
                    placeholder={form.modalidade === 'online' ? 'https://meet.google.com/...' : form.modalidade === 'presencial' ? 'Ex.: Fórum Central, sala 12' : ''}
                    className="k-input"
                  />
                </Campo>
                {form.modalidade === 'online' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
                    <a
                      href="https://meet.google.com/new"
                      target="_blank"
                      rel="noreferrer"
                      className="k-botao"
                    >
                      <Video className="w-3.5 h-3.5" /> Criar reunião no Google Meet
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.readText().then((t) => {
                          const link = (t || '').trim().match(/https?:\/\/\S+/)?.[0];
                          if (link) setForm((f) => ({ ...f, local: link }));
                        }).catch(() => setErroModal('O navegador não deixou colar. Clique no campo do link e use Ctrl+V.'));
                      }}
                      className="k-botao"
                    >
                      Colar link copiado
                    </button>
                    <span className="k-suave">
                      O Meet abre numa aba nova com a sua conta Google; copie o link da sala e cole aqui. Ele vai no lembrete do cliente.
                    </span>
                  </div>
                )}
              </div>
            </div>
            <Campo rotulo="Título (opcional)">
              <input
                value={form.titulo}
                maxLength={200}
                onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))}
                placeholder="Ex.: Audiência de instrução"
                className="k-input"
              />
            </Campo>
            <Campo rotulo="Orientação extra ao cliente (vai no lembrete)">
              <input
                value={form.instrucoes}
                maxLength={1000}
                onChange={(e) => setForm((f) => ({ ...f, instrucoes: e.target.value }))}
                placeholder="Ex.: Leve a carteira de trabalho"
                className="k-input"
              />
            </Campo>
            <Campo rotulo="Observação interna (não vai para o cliente)">
              <textarea
                value={form.observacoes}
                maxLength={5000}
                rows={2}
                onChange={(e) => setForm((f) => ({ ...f, observacoes: e.target.value }))}
                className="k-textarea"
              />
            </Campo>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(null)} className="k-botao">
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className="k-botao k-botao-escuro">
                {salvando ? 'Salvando...' : modal.modo === 'novo' ? 'Marcar compromisso' : 'Salvar alterações'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ================================================================ TAREFAS
interface FormTarefa {
  titulo: string;
  descricao: string;
  vencimento: string;
  responsavel_id: string;
  cliente_id: string;
  processo_id: string;
}

function AbaTarefas({ sessao, buscaGlobal, clientes, processos, equipe }: PropsAba) {
  const juridico = sessao.permissoes.juridico;
  const meuId = sessao.usuario.id;
  const [situacao, setSituacao] = useState<SituacaoTarefa | 'todas'>('aberta');
  const [soMinhas, setSoMinhas] = useState(false);
  const [tarefas, setTarefas] = useState<Tarefa[]>([]);
  const [falhou, setFalhou] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupadoId, setOcupadoId] = useState<number | null>(null);

  const [modal, setModal] = useState<null | { modo: 'novo' } | { modo: 'editar'; tarefa: Tarefa }>(null);
  const [form, setForm] = useState<FormTarefa>({
    titulo: '',
    descricao: '',
    vencimento: '',
    responsavel_id: String(meuId),
    cliente_id: '',
    processo_id: '',
  });
  const [salvando, setSalvando] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await tarefasApi.listar(situacao, juridico && soMinhas);
      setTarefas(r.tarefas);
      setFalhou(false);
    } catch {
      setFalhou(true);
      setTarefas([]);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [situacao, soMinhas]);

  // ?tarefa=ID: abre a janela da própria tarefa, mesmo concluída ou fora do filtro
  const tarefaNoEndereco = useItem('tarefa');
  useEffect(() => {
    if (!tarefaNoEndereco) return;
    void tarefasApi.listar('todas').then((r) => {
      const t = r.tarefas.find((x) => x.id === tarefaNoEndereco);
      if (t) abrirEdicao(t);
      else setErro('Esta tarefa não existe mais, ou você não tem acesso a ela.');
    }).catch(() => setErro('Não consegui abrir a tarefa. Confira a conexão e recarregue a página.'));
  }, [tarefaNoEndereco]);
  const fecharTarefa = () => { setModal(null); trocarNoEndereco('tarefa', null); };

  const filtradas = useMemo(() => {
    const q = buscaGlobal.trim();
    if (!q) return tarefas;
    return tarefas.filter((t) =>
      [t.titulo, t.descricao, t.cliente_nome, t.numero_cnj, t.responsavel_nome]
        .filter(Boolean)
        .some((s) => contem(q, s)),
    );
  }, [tarefas, buscaGlobal]);

  // a API só deixa quem não é do jurídico mexer nas suas tarefas e nas sem responsável
  const podeMexer = (t: Tarefa) => juridico || !t.responsavel_id || t.responsavel_id === meuId;

  function abrirNovo() {
    setForm({ titulo: '', descricao: '', vencimento: '', responsavel_id: String(meuId), cliente_id: '', processo_id: '' });
    setErroModal(null);
    setModal({ modo: 'novo' });
  }
  function abrirEdicao(t: Tarefa) {
    setForm({
      titulo: t.titulo,
      descricao: t.descricao ?? '',
      vencimento: t.vencimento ? t.vencimento.slice(0, 10) : '',
      responsavel_id: t.responsavel_id ? String(t.responsavel_id) : '',
      cliente_id: t.cliente_id ? String(t.cliente_id) : '',
      processo_id: t.processo_id ? String(t.processo_id) : '',
    });
    setErroModal(null);
    setModal({ modo: 'editar', tarefa: t });
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!modal || !form.titulo.trim()) return;
    const dados = {
      titulo: form.titulo.trim(),
      descricao: form.descricao.trim() || null,
      vencimento: form.vencimento || null,
      responsavel_id: form.responsavel_id ? Number(form.responsavel_id) : null,
      cliente_id: form.cliente_id ? Number(form.cliente_id) : null,
      processo_id: form.processo_id ? Number(form.processo_id) : null,
    };
    setSalvando(true);
    setErroModal(null);
    try {
      if (modal.modo === 'novo') {
        await tarefasApi.criar(dados);
        setAviso('Tarefa criada.');
      } else {
        await tarefasApi.atualizar(modal.tarefa.id, dados);
        setAviso('Tarefa atualizada.');
      }
      fecharTarefa();
      await carregar();
    } catch (err) {
      setErroModal(erroTexto(err, 'Erro ao salvar a tarefa.'));
    } finally {
      setSalvando(false);
    }
  }

  async function executar(t: Tarefa, acao: AcaoTarefa) {
    setOcupadoId(t.id);
    setErro(null);
    try {
      await tarefasApi.acao(t.id, acao);
      setAviso(
        acao === 'concluir' ? `“${t.titulo}” concluída.` : acao === 'cancelar' ? `“${t.titulo}” cancelada.` : `“${t.titulo}” reaberta.`,
      );
      await carregar();
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao atualizar a tarefa.'));
    } finally {
      setOcupadoId(null);
    }
  }

  const atrasadas = tarefas.filter((t) => t.situacao === 'aberta' && t.vencimento && diffDiasIso(t.vencimento) < 0).length;

  return (
    <div className="space-y-5">
      {aviso && <AlertaSucesso texto={aviso} onFechar={() => setAviso(null)} />}
      {erro && <AlertaErro texto={erro} onFechar={() => setErro(null)} />}

      <section className="k-cartao gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] k-suave">
            {sessao.permissoes.tarefas_equipe ? 'Tarefas de toda a equipe.' : 'Você vê as tarefas que são suas e as que ainda não têm responsável.'}
            {atrasadas > 0 && <span className="k-texto-urgente"> · {atrasadas} atrasada(s)</span>}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {juridico && (
              <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                <input type="checkbox" checked={soMinhas} onChange={(e) => setSoMinhas(e.target.checked)} className="accent-[var(--sl-tinta)]" />
                Só as minhas
              </label>
            )}
            <Chips valor={situacao} onChange={setSituacao} opcoes={[
              { id: 'aberta', rotulo: 'Abertas' }, { id: 'concluida', rotulo: 'Concluídas' }, { id: 'cancelada', rotulo: 'Canceladas' }, { id: 'todas', rotulo: 'Todas' },
            ]} />
            <button type="button" onClick={abrirNovo} className="k-botao k-botao-escuro"><Plus className="w-4 h-4" /> Nova tarefa</button>
          </div>
        </div>

        <div>
          {carregando && tarefas.length === 0 && <Blocos linhas={5} />}
          {!carregando && falhou && <FalhaAoCarregar oQue="as tarefas" onTentar={() => void carregar()} />}
          {!carregando && !falhou && filtradas.length === 0 && <p className="k-vazio">Nenhuma tarefa encontrada.</p>}
          {filtradas.map((t) => {
            const sem = t.situacao === 'cancelada'
              ? { rotulo: 'Cancelada', completo: 'Cancelada', tom: 'suave' as const }
              : semaforoPorDias(t.vencimento ? diffDiasIso(t.vencimento.slice(0, 10)) : null, { cumprido: t.situacao === 'concluida', rotuloCumprido: 'Concluída' });
            const mexe = podeMexer(t);
            const ocupado = ocupadoId === t.id;
            return (
              <div key={t.id} className="k-linha flex-wrap">
                {t.situacao === 'aberta' && mexe ? (
                  <button type="button" disabled={ocupado} onClick={() => void executar(t, 'concluir')} title="Concluir" aria-label={`Concluir: ${t.titulo}`} className="k-tarefa-certo" />
                ) : (
                  <span className="k-tarefa-certo" data-feito={t.situacao === 'concluida'} data-nada={t.situacao !== 'concluida'} aria-hidden="true">
                    {t.situacao === 'concluida' && <Check className="w-3.5 h-3.5" />}
                    {t.situacao === 'cancelada' && <X className="w-3.5 h-3.5" />}
                  </span>
                )}
                <div className="flex-1 min-w-[200px]">
                  <p className={`text-[14px] font-medium ${t.situacao !== 'aberta' ? 'line-through k-suave' : ''}`}>{t.titulo}</p>
                  {t.descricao && <p className="text-[13px] mt-0.5 whitespace-pre-wrap">{t.descricao}</p>}
                  <p className="text-[13px] k-suave mt-0.5">
                    {[t.cliente_nome, t.numero_cnj, t.responsavel_nome ? `Resp.: ${t.responsavel_nome}` : 'Sem responsável'].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 ml-auto">
                  <div className="text-right">
                    <Pilula prazo tom={sem.tom} completo={sem.completo}>{sem.rotulo}</Pilula>
                    {t.vencimento && <p className="text-[13px] k-suave mt-0.5 tabular-nums">{formatarDataCurta(t.vencimento)}</p>}
                  </div>
                  {mexe && (t.situacao === 'aberta' ? (
                    <>
                      <button type="button" disabled={ocupado} onClick={() => abrirEdicao(t)} title="Editar" aria-label={`Editar: ${t.titulo}`} className="sl-icone-btn k-icone-borda"><Pencil className="w-4 h-4" /></button>
                      <button type="button" disabled={ocupado} onClick={() => void executar(t, 'cancelar')} title="Cancelar tarefa" aria-label={`Cancelar tarefa: ${t.titulo}`} className="sl-icone-btn k-icone-borda"><XCircle className="w-4 h-4" /></button>
                    </>
                  ) : (
                    <button type="button" disabled={ocupado} onClick={() => void executar(t, 'reabrir')} className="k-botao"><RotateCcw className="w-4 h-4" /> Reabrir</button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {modal && (
        <Modal titulo={modal.modo === 'novo' ? 'Nova tarefa' : 'Editar tarefa'} onFechar={fecharTarefa}>
          <form onSubmit={salvar} className="space-y-3.5">
            {erroModal && <AlertaErro texto={erroModal} />}
            <Campo rotulo="Título">
              <input
                required
                maxLength={200}
                value={form.titulo}
                onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))}
                placeholder="Ex.: Ligar para o cliente sobre a perícia"
                className="k-input"
              />
            </Campo>
            <Campo rotulo="Descrição (opcional)">
              <textarea
                rows={2}
                maxLength={5000}
                value={form.descricao}
                onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))}
                className="k-textarea"
              />
            </Campo>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Vencimento (opcional)">
                <input
                  type="date"
                  value={form.vencimento}
                  onChange={(e) => setForm((f) => ({ ...f, vencimento: e.target.value }))}
                  className="k-input"
                />
              </Campo>
              <Campo rotulo="Responsável">
                <select
                  value={form.responsavel_id}
                  onChange={(e) => setForm((f) => ({ ...f, responsavel_id: e.target.value }))}
                  className="k-input"
                >
                  <option value="">Sem responsável</option>
                  {equipe.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                      {m.id === meuId ? ' (você)' : ''}
                    </option>
                  ))}
                  {equipe.length === 0 && <option value={meuId}>{sessao.usuario.nome} (você)</option>}
                </select>
              </Campo>
              <Campo rotulo="Cliente (opcional)">
                <select
                  value={form.cliente_id}
                  onChange={(e) => setForm((f) => ({ ...f, cliente_id: e.target.value }))}
                  className="k-input"
                >
                  <option value="">Sem cliente</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Processo (opcional)">
                <select
                  value={form.processo_id}
                  onChange={(e) => setForm((f) => ({ ...f, processo_id: e.target.value }))}
                  className="k-input"
                >
                  <option value="">Sem processo</option>
                  {processos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.numero_cnj}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            {!juridico && form.responsavel_id && Number(form.responsavel_id) !== meuId && (
              <p className="k-aviso" data-tom="alerta">
                Tarefa de outra pessoa sai da sua lista e você não poderá mais alterá-la.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={fecharTarefa} className="k-botao">
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className="k-botao k-botao-escuro">
                {salvando ? 'Salvando...' : modal.modo === 'novo' ? 'Criar tarefa' : 'Salvar alterações'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
