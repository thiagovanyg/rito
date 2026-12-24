import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Settings2,
  AlertTriangle,
  BadgeCheck,
  Bell,
  CalendarClock,
  CheckCheck,
  Copy,
  ExternalLink,
  FilePlus2,
  Loader2,
  Lock,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  UserSearch,
  FileText,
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
  consultasApi,
  intimacoesApi,
  type AntesDoPeriodo,
  oabsApi,
  publicacoesApi,
  termosApi,
  type AparicaoTermo,
  type Vigilancia,
  type DetalheIntimacao,
  type IntimacaoResumo,
  type OabMonitorada,
  type RespostaConsultaDjen,
  type TermoMonitorado,
} from '../lib/api-intimacoes';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';

import { Abas, Botao, Busca, Chips, FalhaAoCarregar, Grupo, Tabela, Topo, Modal as Janela } from '../ui/kit';
import { PilulaPrazo } from '../components/PilulaPrazo';
import { PainelConferencia, PainelFontes } from './Conferencia';
import { ConfigPje } from './ConfigPje';
import { AutorizacoesCertificado } from '../components/AutorizacoesCertificado';
import { ConsultarAgora, RelatorioDasConsultas } from './Monitoramento';
import { trocarNoEndereco, useAba, useItem } from '../lib/endereco';
import { confirmar } from '../ui/perguntas';
import { explicaRecesso, juntarDiasVazios } from '../lib/publicacoes-dias';
// ---------------------------------------------------------------- estilos (mesmos das outras páginas)
const campoCls =
  'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-sm focus:outline-none focus:border-black/30';
const botaoPrimario =
  'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed';
const botaoSecundario =
  'inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-black/25 text-[#1c2026] px-3.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const rotuloCls = 'block text-xs font-medium text-neutral-600 mb-1';
const selo = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const quando = (v?: string | null) =>
  v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
/** só abre link http(s) (o texto vem de fonte externa) */
const linkSeguro = (url?: string | null) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);
const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

type Avisar = (msg: string | null) => void;

const rotuloFontes = (fontes: string[] | undefined, nomes: Record<string, string>) =>
  (fontes || ['djen']).map((f) => (f === 'djen' ? 'DJEN' : nomes[f] || f)).join(' + ');

// ---------------------------------------------------------------- página
type AbaMonitoramento = 'publicacoes' | 'consultar' | 'relatorio';

export function PaginaIntimacoes({ sessao, buscaGlobal }: { sessao: SessaoRito; buscaGlobal: string }) {
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const podeAdvogar = sessao.permissoes.advogado;
  const [aba, setAba] = useAba<AbaMonitoramento>(['publicacoes', 'consultar', 'relatorio'], 'publicacoes');
  const [visao, setVisao] = useState<'linha' | 'conferencia' | 'nomes'>('linha');
  const [vigia, setVigia] = useState<Vigilancia | null>(null);
  const [vigiaFalhou, setVigiaFalhou] = useState(false);
  const veConteudo = sessao.permissoes.juridico;
  const carregarVigia = useCallback(() => {
    if (!veConteudo) return;
    publicacoesApi.vigilancia()
      .then((r) => { setVigia(r.vigilancia); setVigiaFalhou(false); })
      .catch(() => { setVigia(null); setVigiaFalhou(true); });
  }, [veConteudo]);
  useEffect(() => { carregarVigia(); }, [carregarVigia, aba]);

  if (!sessao.permissoes.juridico) {
    return (
      <div className="space-y-5">
        <Topo titulo="Publicações" />
        <div className="card-superficie rounded-[26px] p-10 text-center">
          <Lock className="w-8 h-8 mx-auto text-neutral-500 mb-2" />
          <p className="text-sm font-semibold text-[#1c2026]">Seu acesso não inclui o conteúdo jurídico</p>
          <p className="text-xs text-neutral-500 mt-1">
            O monitoramento traz o texto das publicações oficiais. Peça a um advogado da equipe.
          </p>
        </div>
      </div>
    );
  }

  const configurarMonitoramento = () => {
    window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'integracoes' }));
    trocarNoEndereco('aba', 'tribunais');
    trocarNoEndereco('sub', 'fontes');
  };

  return (
    <div className="space-y-5">
      <Topo titulo="Publicações" lado={sessao.usuario.papel === 'dono' ? <Botao icone={Settings2} onClick={configurarMonitoramento}>Configurar monitoramento</Botao> : undefined} />
      <FaixaVigilancia vigia={vigia} falhou={vigiaFalhou} onTentar={carregarVigia} />
      <Abas
        opcoes={[
          { id: 'publicacoes' as const, rotulo: 'Publicações' },
          ...(podeAdvogar ? [{ id: 'consultar' as const, rotulo: 'Consultar agora' }, { id: 'relatorio' as const, rotulo: 'Relatório das Consultas' }] : []),
        ]}
        valor={aba}
        onChange={(v) => { setAba(v); setAviso(null); setErro(null); }}
      />

      {aviso && <div className="k-aviso" data-tom="ok">{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente">{erro}</div>}

      {aba === 'publicacoes' && (
        <>
          <Chips
            opcoes={[
              { id: 'linha', rotulo: 'Dia a dia' },
              ...(podeAdvogar ? [{ id: 'conferencia' as const, rotulo: 'Conferência entre fontes' }] : []),
              { id: 'nomes', rotulo: 'Nomes de clientes' },
            ]}
            valor={visao}
            onChange={setVisao}
          />
          {visao === 'linha' && <AbaIntimacoes vigia={vigia} podeAdvogar={podeAdvogar} buscaGlobal={buscaGlobal} setAviso={setAviso} setErro={setErro} />}
          {visao === 'conferencia' && podeAdvogar && <PainelConferencia setAviso={setAviso} setErro={setErro} />}
          {visao === 'nomes' && <AbaTermos gestao={false} podeAdvogar={podeAdvogar} buscaGlobal={buscaGlobal} setAviso={setAviso} setErro={setErro} />}
        </>
      )}
      {aba === 'consultar' && podeAdvogar && (
        <>
          <ConsultarAgora setAviso={setAviso} setErro={setErro} />
          <Grupo titulo="Consulta avulsa no DJEN">
            <AbaConsulta buscaGlobal={buscaGlobal} setErro={setErro} />
          </Grupo>
        </>
      )}
      {aba === 'relatorio' && podeAdvogar && <RelatorioDasConsultas setErro={setErro} />}
    </div>
  );
}

/** um quadro com os avisos próprios, para estas partes morarem em outras telas */
function ComAvisos({ children }: { children: (setAviso: Avisar, setErro: Avisar) => ReactNode }) {
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {aviso && <div className="k-aviso" data-tom="ok">{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente">{erro}</div>}
      {children(setAviso, setErro)}
    </div>
  );
}

/** Integrações › Tribunais e OABs (só o responsável) */
export function ConfiguracoesTribunais({ sessao }: { sessao: SessaoRito }) {
  const [aba, setAba] = useAba<'oabs' | 'termos' | 'fontes'>(['oabs', 'termos', 'fontes'], 'oabs', 'sub');
  return (
    <ComAvisos>{(setAviso, setErro) => (
      <>
        <Chips
          opcoes={[{ id: 'oabs', rotulo: 'OABs' }, { id: 'termos', rotulo: 'Nomes monitorados' }, { id: 'fontes', rotulo: 'Fontes e Controladoria' }]}
          valor={aba}
          onChange={(v) => { setAba(v); setAviso(null); setErro(null); }}
        />
        {aba === 'oabs' && <AbaOabs sessao={sessao} buscaGlobal="" setAviso={setAviso} setErro={setErro} />}
        {aba === 'termos' && <AbaTermos gestao podeAdvogar={sessao.permissoes.advogado} buscaGlobal="" setAviso={setAviso} setErro={setErro} />}
        {aba === 'fontes' && <PainelFontes setAviso={setAviso} setErro={setErro} />}
      </>
    )}</ComAvisos>
  );
}

/** Minha conta › Certificado e PJe (só o responsável) */
export function CertificadoEPje({ sessao }: { sessao: SessaoRito }) {
  return (
    <div className="space-y-4">
      <AutorizacoesCertificado />
      <ConfigPje sessao={sessao} />
    </div>
  );
}

function Modal({ titulo, aoFechar, children }: { titulo: string; aoFechar: () => void; children: ReactNode }) {
  return <Janela titulo={titulo} onFechar={aoFechar} largura={520}><div className="space-y-4">{children}</div></Janela>;
}

function Vazio({ icone, titulo, texto }: { icone: ReactNode; titulo: string; texto: string }) {
  return (
    <div className="py-12 text-center">
      <div className="w-8 h-8 mx-auto text-neutral-500 mb-2 flex items-center justify-center">{icone}</div>
      <p className="text-sm font-semibold text-[#1c2026]">{titulo}</p>
      <p className="text-xs text-neutral-500 mt-1">{texto}</p>
    </div>
  );
}

// ---------------------------------------------------------------- linha do tempo
const partesDe = (i: IntimacaoResumo) => (i.destinatarios || []).map((d) => d.nome).filter(Boolean).join(', ');
const MAXIMO_DIAS = 366; // o mesmo limite da API (rotas-intimacoes.js)
const diasEntreIso = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000);
const nomeDoDia = (dia: string, hoje: string) => {
  const n = diasEntreIso(dia, hoje);
  return n === 0 ? 'Hoje' : n === 1 ? 'Ontem' : n > 1 ? `${n} dias atrás` : 'Data à frente';
};
/** um grupo por dia, do mais recente ao mais antigo; dia sem publicação aparece (até 90 dias a partir do fim) */
function porDia(itens: IntimacaoResumo[], ate: string, desde: string): Array<[string, IntimacaoResumo[]]> {
  const mapa = new Map<string, IntimacaoResumo[]>();
  for (let d = ate, n = 0; d >= desde && n < 90; d = somarDiasIso(d, -1), n++) mapa.set(d, []);
  for (const i of itens) {
    const d = i.data_disponibilizacao.slice(0, 10);
    mapa.set(d, [...(mapa.get(d) || []), i]);
  }
  return [...mapa].sort((a, b) => b[0].localeCompare(a[0]));
}

/** Publicação não lida: amarelo, com a palavra junto. */
function SeloNova() {
  return <span className="mr-1 inline-block shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold text-[var(--sem-amarelo)] bg-[color-mix(in_srgb,var(--sem-amarelo-vivo)_20%,transparent)]">nova</span>;
}

function Selos({ i }: { i: IntimacaoResumo }) {
  return (
    <>
      {i.data_a_conferir && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-tinta)] font-semibold`}>data a conferir</span>}
      {i.possivel_repetida_de && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-tinta)]`}>possível repetida</span>}
      {i.republicada && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`}><Repeat className="w-3 h-3" /> republicada</span>}
      {i.copias > 0 && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`} title="Outras publicações com o mesmo texto"><Copy className="w-3 h-3" /> +{i.copias}</span>}
      {i.principal_id && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`}>cópia</span>}
      {i.tem_prazo && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sem-azul)]`}>com prazo</span>}
      {!i.processo_id && <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-tinta)]`}>sem processo</span>}
    </>
  );
}

// ---------------------------------------------------------------- aba: intimações
/** A faixa do alto: o DJEN está mesmo sendo consultado? Vermelha quando há motivo para desconfiar. */
function FaixaVigilancia({ vigia, falhou, onTentar }: { vigia: Vigilancia | null; falhou: boolean; onTentar: () => void }) {
  if (falhou) return <FalhaAoCarregar oQue="a situação da consulta ao DJEN (não dá para saber se as publicações estão sendo vigiadas)" onTentar={onTentar} />;
  if (!vigia) return <div className="k-aviso">Conferindo a consulta ao DJEN…</div>;
  const datas = vigia.oabs.map((o) => o.consultado_em);
  // a mais atrasada das OABs manda: "com sucesso" vale para todas
  const ultima = datas.length && datas.every(Boolean) ? [...(datas as string[])].sort((x, y) => Date.parse(x) - Date.parse(y))[0] : null;
  const comErro = vigia.oabs.filter((o) => o.erro);
  const atrasada = !!ultima && Date.now() - Date.parse(ultima) > 48 * 3600000;
  const alerta = !vigia.oabs.length || !ultima || comErro.length > 0 || atrasada || !vigia.automatica;
  return (
    <div className="k-aviso flex-col !items-start !gap-1" data-tom={alerta ? 'urgente' : undefined} role={alerta ? 'alert' : 'status'}>
      <span className="font-semibold">
        {!vigia.oabs.length
          ? 'Nenhuma OAB vigiada: o Rito não está procurando publicações.'
          : `Última consulta com sucesso no DJEN: ${ultima ? quando(ultima) : 'nunca'}${atrasada ? ' (há mais de 2 dias)' : ''}`}
      </span>
      <span>
        {vigia.oabs.length > 0 && <>OABs vigiadas: {vigia.oabs.map((o) => `${o.numero}/${o.uf}`).join(', ')} · </>}
        Consulta automática: {vigia.automatica ? 'ligada' : 'desligada (só consulta quando alguém pede)'}
      </span>
      {comErro.map((o) => <span key={o.id}>A consulta da OAB {o.numero}/{o.uf} teve problema: {o.erro}</span>)}
    </div>
  );
}

function AbaIntimacoes({
  podeAdvogar,
  vigia,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  podeAdvogar: boolean;
  vigia: Vigilancia | null;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const [lista, setLista] = useState<IntimacaoResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [falhou, setFalhou] = useState(false); // sem resposta, nada de "sem publicação"
  const [soNovas, setSoNovas] = useState(false);
  // últimos N dias (atalhos) ou um intervalo De/Até escolhido, sempre de no máximo 1 ano
  const [dias, setDias] = useState(14);
  const [datas, setDatas] = useState<{ de: string; ate: string } | null>(null);
  const [hoje, setHoje] = useState(hojeIso());
  const [antes, setAntes] = useState<AntesDoPeriodo>({ total: 0, novas: 0, ultima: null, nova_mais_antiga: null });
  const [depois, setDepois] = useState({ total: 0, novas: 0 });
  const [modo, setModo] = useState<'cartoes' | 'tabela'>('cartoes');
  const [buscaLocal, setBuscaLocal] = useState('');
  const [semProcesso, setSemProcesso] = useState(false);
  const [copias, setCopias] = useState(false);
  const [processoId, setProcessoId] = useState('');
  const [oabId, setOabId] = useState('');
  const desde = datas ? datas.de : somarDiasIso(hoje, 1 - dias);
  // "sem publicação" só quando todas as OABs vigiadas (ou a escolhida) têm consulta que cobre o dia
  const vigiadas = (vigia?.oabs || []).filter((o) => !oabId || o.id === Number(oabId));
  const consultado = (d: string) => vigiadas.length > 0 && vigiadas.every((o) => !!o.desde && !!o.ate && d >= o.desde && d <= o.ate);
  const semItens = (d: string) => (!consultado(d) ? 'não consultado' : soNovas || semProcesso || processoId ? 'nenhuma neste filtro' : 'sem publicação');
  const ate = datas?.ate || hoje;
  const problemaDoPeriodo = !desde ? 'Informe a data inicial (De).'
    : ate < desde ? 'A data final (Até) não pode vir antes da inicial (De).'
    : diasEntreIso(desde, ate) + 1 > MAXIMO_DIAS ? 'O período pode ter no máximo 1 ano.' : '';
  /** mostra a partir de `dia`; se ficar a mais de 1 ano de hoje, abre o ano que começa nele */
  const irAte = (dia: string) => {
    const n = diasEntreIso(dia, hoje) + 1;
    if (n <= MAXIMO_DIAS) { setDatas(null); setDias(n); } else setDatas({ de: dia, ate: somarDiasIso(dia, MAXIMO_DIAS - 1) });
  };
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [oabs, setOabs] = useState<OabMonitorada[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);

  const [selecionada, setSelecionada] = useState<number | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheIntimacao | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const [modalPrazo, setModalPrazo] = useState(false);
  const [modalCadastro, setModalCadastro] = useState(false);

  async function carregar() {
    if (problemaDoPeriodo) return; // o aviso aparece junto das datas
    setCarregando(true);
    try {
      const r = await intimacoesApi.linhaDoTempo({
        novas: soNovas,
        sem_processo: semProcesso,
        copias,
        processo: processoId ? Number(processoId) : undefined,
        oab: oabId ? Number(oabId) : undefined,
        desde,
        ate: datas?.ate || undefined,
      });
      setLista(r.intimacoes);
      setAntes(r.antes);
      setDepois(r.depois);
      setHoje(r.hoje);
      setFalhou(false);
    } catch {
      setFalhou(true);
      setLista([]);
    } finally {
      setCarregando(false);
    }
  }

  const [nomesFontes, setNomesFontes] = useState<Record<string, string>>({});

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soNovas, semProcesso, copias, processoId, oabId, dias, datas]);

  useEffect(() => {
    processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => setProcessos([]));
    oabsApi.listar().then((r) => setOabs(r.oabs)).catch(() => setOabs([]));
    publicacoesApi.fontes().then((r) => setNomesFontes(Object.fromEntries(r.fontes.map((f) => [f.chave, f.nome])))).catch(() => undefined);
    if (podeAdvogar) {
      equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => setEquipe([]));
      clientesApi.listar().then((r) => setClientes(r.clientes.filter((c) => c.ativo))).catch(() => setClientes([]));
    }
  }, [podeAdvogar]);

  // ?publicacao=ID: aberta por um aviso, por um link ou ao recarregar
  const noEndereco = useItem('publicacao');
  useEffect(() => { if (noEndereco && noEndereco !== selecionada) void abrir(noEndereco); }, [noEndereco]);

  async function abrir(id: number) {
    setSelecionada(id);
    trocarNoEndereco('publicacao', String(id));
    setCarregandoDetalhe(true);
    setDetalhe(null);
    try {
      setDetalhe(await intimacoesApi.detalhe(id));
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao abrir a intimação.'));
    } finally {
      setCarregandoDetalhe(false);
    }
  }

  async function marcarLida(id: number) {
    setOcupado(true);
    try {
      await intimacoesApi.marcarLida(id);
      setAviso('Intimação marcada como lida (saiu do Radar).');
      await carregar();
      if (selecionada === id) await abrir(id);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao marcar como lida.'));
    } finally {
      setOcupado(false);
    }
  }

  async function marcarTodas() {
    // só as que estão na tela (período, filtros e busca): ninguém marca como lida o que não viu
    const ids = filtrada.filter((i) => i.nova).map((i) => i.id);
    if (!ids.length) return;
    const fora = antes.novas + depois.novas;
    const aviso = fora ? ` Há ${fora} não ${fora === 1 ? 'lida' : 'lidas'} fora deste período, que continuam como novas.` : '';
    const quais = ids.length === 1 ? 'a publicação nova que está na tela como lida' : `as ${ids.length} publicações novas que estão na tela como lidas`;
    if (!await confirmar({ titulo: `Marcar ${quais}?`, texto: `${ids.length === 1 ? 'Ela sai' : 'Elas saem'} do Radar.${aviso}`, botao: ids.length === 1 ? 'Marcar como lida' : 'Marcar como lidas' })) return;
    setOcupado(true);
    try {
      let marcadas = 0;
      for (let i = 0; i < ids.length; i += 500) marcadas += (await intimacoesApi.marcarLidas(ids.slice(i, i + 500))).marcadas; // a API aceita 500 por vez
      setAviso(marcadas === 1 ? '1 intimação marcada como lida.' : `${marcadas} intimações marcadas como lidas.`);
      await carregar();
      if (selecionada) await abrir(selecionada);
    } catch (e) {
      setErro(mensagemDe(e, 'Erro ao marcar as intimações.'));
    } finally {
      setOcupado(false);
    }
  }

  const filtrada = useMemo(() => {
    const q = normalizar((buscaLocal || buscaGlobal).trim());
    if (!q) return lista;
    return lista.filter((i) =>
      normalizar(
        [i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe, i.resumo, partesDe(i)]
          .filter(Boolean)
          .join(' '),
      ).includes(q),
    );
  }, [lista, buscaGlobal, buscaLocal]);

  const jaAbriuSozinha = useRef(false);
  useEffect(() => {
    if (jaAbriuSozinha.current || carregando || !filtrada.length) return;
    jaAbriuSozinha.current = true;
    if (noEndereco || selecionada || modo !== 'cartoes' || window.innerWidth < 1024) return;
    const primeira = filtrada.find((i) => i.nova);
    if (primeira) void abrir(primeira.id);
  }, [carregando, filtrada]);

  const novasNaTela = filtrada.filter((i) => i.nova).length;
  const nomeOab = (id: number | null) => {
    const o = oabs.find((x) => x.id === id);
    return o ? `OAB ${o.numero}/${o.uf}` : null;
  };

  return (
    <section className="k-grupo k-pasta space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="k-chips">
            <button type="button" className="k-chip" data-ativo={soNovas} aria-pressed={soNovas} onClick={() => setSoNovas((v) => !v)}>Só novas</button>
            <button type="button" className="k-chip" data-ativo={semProcesso} aria-pressed={semProcesso}
              onClick={() => { const v = !semProcesso; setSemProcesso(v); if (v) setProcessoId(''); }}>Sem processo cadastrado</button>
            <button type="button" className="k-chip" data-ativo={copias} aria-pressed={copias} onClick={() => setCopias((v) => !v)}
              title="O DJEN manda a mesma decisão para cada parte e às vezes republica: por padrão só aparece a mais recente.">Cópias repetidas</button>
          </div>
          <div className="k-cab-meio"><Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Processo, tribunal, órgão ou texto" /></div>
          <div className="k-barra-fim">
            <Botao icone={RefreshCw} onClick={() => void carregar()} disabled={carregando} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>
            <Botao escuro icone={CheckCheck} onClick={() => void marcarTodas()} disabled={ocupado || !!problemaDoPeriodo || novasNaTela === 0}>Marcar todas como lidas</Botao>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <label className="k-campo">
            <span>Processo</span>
            <select value={processoId} disabled={semProcesso} onChange={(e) => setProcessoId(e.target.value)} className="w-full">
              <option value="">Todos</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
            </select>
          </label>
          <label className="k-campo">
            <span>OAB</span>
            <select value={oabId} onChange={(e) => setOabId(e.target.value)} className="w-full">
              <option value="">Todas</option>
              {oabs.map((o) => <option key={o.id} value={o.id}>{o.numero}/{o.uf}</option>)}
            </select>
          </label>
          <label className="k-campo">
            <span>Período</span>
            <select value={datas ? 'datas' : dias} className="w-full"
              onChange={(e) => {
                if (e.target.value === 'datas') setDatas({ de: desde, ate });
                else { setDatas(null); setDias(Number(e.target.value)); }
              }}>
              {!datas && ![14, 30, 90].includes(dias) && <option value={dias}>Últimos {dias} dias</option>}
              <option value={14}>Últimos 14 dias</option>
              <option value={30}>Últimos 30 dias</option>
              <option value={90}>Últimos 90 dias</option>
              <option value="datas">Escolher datas (De / Até)</option>
            </select>
          </label>
        </div>
        {datas && (
          <div className="flex flex-wrap items-end gap-3">
            <label className="k-campo">
              <span>De</span>
              <input type="date" value={datas.de} max={datas.ate || hoje} onChange={(e) => setDatas({ ...datas, de: e.target.value })} />
            </label>
            <label className="k-campo">
              <span>Até</span>
              <input type="date" value={datas.ate} min={datas.de} max={hoje} onChange={(e) => setDatas({ ...datas, ate: e.target.value })} />
            </label>
            <p className="text-xs text-neutral-500 pb-2">Até 1 ano por vez.</p>
          </div>
        )}
        {problemaDoPeriodo && <div className="k-aviso" data-tom="urgente">{problemaDoPeriodo}</div>}
      </div>

      {!problemaDoPeriodo && falhou && <FalhaAoCarregar oQue="as publicações" onTentar={() => void carregar()} />}

      {!problemaDoPeriodo && !falhou && (<>
      <div className="flex flex-wrap items-center gap-2">
        <Chips opcoes={[{ id: 'cartoes', rotulo: 'Cartões' }, { id: 'tabela', rotulo: 'Tabela' }]} valor={modo} onChange={setModo} />
        <span className="text-xs text-neutral-500">
          {carregando && lista.length === 0 ? 'Carregando…' : <>{filtrada.length} {filtrada.length === 1 ? 'publicação' : 'publicações'}{datas ? ` de ${formatarDataCurta(desde)} a ${formatarDataCurta(ate)}` : ` nos últimos ${dias} dias`}
          {filtrada.length !== lista.length ? ` (de ${lista.length})` : ''}</>}
        </span>
      </div>
      {antes.novas > 0 && antes.nova_mais_antiga && (
        <div className="k-aviso flex flex-wrap items-center gap-2" data-tom="alerta">
          <span>Há {antes.novas} {antes.novas === 1 ? 'publicação não lida' : 'publicações não lidas'} antes deste período.</span>
          <Botao onClick={() => irAte(antes.nova_mais_antiga!.slice(0, 10))}>Mostrar</Botao>
        </div>
      )}

      {depois.total > 0 && (
        <div className="k-aviso flex flex-wrap items-center gap-2" data-tom={depois.novas ? 'alerta' : undefined}>
          <span>
            Há {depois.total} {depois.total === 1 ? 'publicação' : 'publicações'} depois deste período
            {depois.novas ? ` (${depois.novas} ${depois.novas === 1 ? 'não lida' : 'não lidas'})` : ''}.
          </span>
          <Botao onClick={() => { setDatas(null); setDias(14); }}>Voltar aos últimos 14 dias</Botao>
        </div>
      )}

      <div className={modo === 'cartoes' ? 'grid grid-cols-1 lg:grid-cols-12 gap-4' : 'flex flex-col gap-4'}>
        <section className={`rounded-[22px] bg-[var(--sl-interno)] p-3 ${modo === 'cartoes' ? 'lg:col-span-5' : ''}`}>
          {carregando && lista.length === 0 ? (
            <div className="py-12 flex justify-center text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : (
            <div className={modo === 'cartoes' ? 'space-y-3 max-h-[75vh] overflow-y-auto pr-1' : 'space-y-3'}>
              {juntarDiasVazios(porDia(filtrada, ate, desde), semItens).map(({ ate: dia, de, dias: quantos, itens, vazio }) => (
                <div key={dia}>
                  <h3 className="text-[13px] font-medium px-3 py-1">
                    {quantos > 1
                      ? <span className="k-suave font-normal">{formatarDataCurta(de)} a {formatarDataCurta(dia)} · {quantos} dias · {vazio}</span>
                      : <>{nomeDoDia(dia, hoje)} <span className="k-suave font-normal">· {formatarDataCurta(dia)} · {vazio || `${itens.length} ${itens.length === 1 ? 'publicação' : 'publicações'}`}</span></>}
                  </h3>
                  {itens.length > 0 && modo === 'tabela' && (
                    <Tabela
                      linhas={itens} chave={(i) => i.id} rotulo="publicações" ativo={selecionada} onLinha={(i) => void abrir(i.id)} porPagina={50}
                      colunas={[
                        { id: 'trib', titulo: 'Tribunal', celula: (i) => <>{i.nova && <SeloNova />}{i.sigla_tribunal || '—'}</> },
                        { id: 'num', titulo: 'Processo', celula: (i) => i.numero_cnj || '—' },
                        { id: 'partes', titulo: 'Partes', celula: (i) => partesDe(i) || '—' },
                        { id: 'tipo', titulo: 'Tipo', celula: (i) => [i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação' },
                        { id: 'orgao', titulo: 'Órgão e classe', celula: (i) => [i.nome_orgao, i.nome_classe].filter(Boolean).join(' · ') || '—' },
                        { id: 'fonte', titulo: 'Fonte', celula: (i) => <>{rotuloFontes(i.fontes, nomesFontes)} <Selos i={i} /></> },
                      ]}
                    />
                  )}
                  {itens.length > 0 && modo === 'cartoes' && (
                    <ul className="space-y-0.5">
                      {itens.map((i) => (
                        <li key={i.id}>
                          <button
                            type="button"
                            onClick={() => void abrir(i.id)}
                            className={`w-full text-left rounded-2xl px-3 py-3 transition cursor-pointer ${
                              selecionada === i.id ? 'bg-[var(--k-hover)] shadow-[0_0_0_1px_var(--sl-linha)]' : 'hover:bg-[var(--k-hover)]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {i.nova && <SeloNova />}
                              <span className="text-xs font-semibold text-[var(--sl-tinta)]">{i.sigla_tribunal || '—'}</span>
                              <span className="text-[11px] text-neutral-500">publ. {formatarDataCurta(i.data_publicacao || i.data_disponibilizacao)}</span>
                              <span className="ml-auto flex gap-1 flex-wrap">
                                <span className={`${selo} bg-[var(--k-campo)] text-[var(--sl-suave)]`} title="Quem captou esta publicação">{rotuloFontes(i.fontes, nomesFontes)}</span>
                                <Selos i={i} />
                              </span>
                            </div>
                            <div className="text-xs font-medium text-[var(--sl-tinta)] mt-1">
                              {[i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação'}
                              {i.numero_cnj ? <span className="text-neutral-500 font-normal"> · {i.numero_cnj}</span> : null}
                            </div>
                            {partesDe(i) && <p className="text-[11px] text-[var(--sl-tinta)] mt-0.5 line-clamp-1">{partesDe(i)}</p>}
                            <p className="text-[11px] text-neutral-500 mt-0.5 line-clamp-1">{[i.nome_orgao, i.nome_classe].filter(Boolean).join(' · ')}</p>
                            <p className="text-[11px] text-neutral-500 mt-1 line-clamp-2">{i.resumo}</p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {antes.total > 0 && antes.ultima && (
                <div className="px-3 py-2">
                  <Botao onClick={() => {
                    // mais antigas: aumenta a janela até a publicação anterior; passando de 1 ano, abre o ano que termina nela
                    const ultima = antes.ultima!.slice(0, 10);
                    const n = Math.max(dias + 14, diasEntreIso(ultima, hoje) + 1);
                    if (!datas && n <= MAXIMO_DIAS) setDias(n);
                    else setDatas({ de: somarDiasIso(ultima, 1 - MAXIMO_DIAS), ate: ultima });
                  }}>Ver dias mais antigos ({antes.total})</Botao>
                </div>
              )}
              {lista.length === 0 && antes.total === 0 && (
                <p className="text-xs text-neutral-500 px-3 pb-2">Nada captado ainda. As OABs monitoradas ficam em Integrações › Tribunais e OABs (responsável pelo escritório).</p>
              )}
            </div>
          )}
        </section>

        <section className={`rounded-[22px] bg-[var(--sl-interno)] p-6 min-h-[300px] ${modo === 'cartoes' ? 'lg:col-span-7' : selecionada ? 'order-first' : 'hidden'}`}>
          {!selecionada ? (
            <Vazio
              icone={<Bell className="w-8 h-8" />}
              titulo="Selecione uma intimação"
              texto="O texto completo, o link oficial e o prazo sugerido aparecem aqui."
            />
          ) : carregandoDetalhe || !detalhe ? (
            <div className="py-12 flex justify-center text-neutral-400">
              {carregandoDetalhe ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
            </div>
          ) : (
            <DetalheView
              d={detalhe}
              nomeOab={nomeOab(detalhe.intimacao.oab_id)}
              podeAdvogar={podeAdvogar}
              ocupado={ocupado}
              nomesFontes={nomesFontes}
              aoAbrir={(id) => void abrir(id)}
              aoDecidir={async (decisao) => {
                const x = detalhe.intimacao;
                try {
                  if (decisao === 'juntar') await publicacoesApi.juntar(x.id, x.possivel_repetida_de!);
                  else if (decisao === 'separar') await publicacoesApi.separar(x.id);
                  else await publicacoesApi.naoRepetida(x.id);
                  setAviso(decisao === 'juntar' ? 'Publicações juntadas. Dá para separar depois, mostrando as cópias repetidas.' : 'Feito.');
                  await carregar();
                  await abrir(x.id);
                } catch (e) {
                  setErro(mensagemDe(e, 'Não foi possível.'));
                }
              }}
              aoConferirData={async (novaData) => {
                const x = detalhe.intimacao;
                try {
                  await publicacoesApi.conferirData(x.id, novaData);
                  setAviso(novaData ? 'Data corrigida. Confira os prazos e tarefas já criados com a data antiga.' : 'Data confirmada.');
                  await carregar();
                  await abrir(x.id);
                } catch (e) {
                  setErro(mensagemDe(e, 'Não foi possível.'));
                }
              }}
              aoMarcarLida={() => void marcarLida(detalhe.intimacao.id)}
              aoCriarPrazo={() => setModalPrazo(true)}
              aoCadastrar={() => setModalCadastro(true)}
            />
          )}
        </section>
      </div>
      </>)}

      {modalPrazo && detalhe && (
        <ModalPrazo
          detalhe={detalhe}
          equipe={equipe}
          aoFechar={() => setModalPrazo(false)}
          aoCriar={async (msg) => {
            setModalPrazo(false);
            setAviso(msg);
            await carregar();
            await abrir(detalhe.intimacao.id);
          }}
          setErro={setErro}
        />
      )}
      {modalCadastro && detalhe && (
        <ModalCadastrarProcesso
          detalhe={detalhe}
          clientes={clientes}
          equipe={equipe}
          aoFechar={() => setModalCadastro(false)}
          aoCadastrar={async (msg) => {
            setModalCadastro(false);
            setAviso(msg);
            processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => undefined);
            await carregar();
            await abrir(detalhe.intimacao.id);
          }}
          setErro={setErro}
        />
      )}
    </section>
  );
}

/**
 * Certidão oficial (PDF) da comunicação no DJEN. Baixa por fetch: nem toda publicação tem certidão, e a recusa da API
 * aparece aqui com o motivo, em vez de abrir uma aba às cegas.
 */
function BotaoCertidao({ id }: { id: number }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');

  async function baixar() {
    setBaixando(true);
    setErro('');
    try {
      const r = await fetch(intimacoesApi.urlCertidao(id), { credentials: 'include' });
      if (!r.ok || !(r.headers.get('Content-Type') || '').includes('pdf')) {
        const dados = await r.json().catch(() => null) as { erro?: string } | null;
        throw new Error(dados?.erro ? `Certidão: ${dados.erro}` : `Não foi possível baixar a certidão (HTTP ${r.status}).`);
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
    } catch (e) {
      // TypeError = a rede ou o servidor não respondeu; os demais trazem o motivo
      setErro(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Não foi possível baixar a certidão agora.');
    } finally {
      setBaixando(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => void baixar()} disabled={baixando} className={botaoSecundario} title="Certidão oficial (PDF) desta comunicação no DJEN">
        <FileText className="w-3.5 h-3.5" />
        {baixando ? 'Baixando…' : 'Certidão'}
      </button>
      {erro && <p role="alert" className="k-modal-erro basis-full">{erro}</p>}
    </>
  );
}

function DetalheView({
  d,
  nomeOab,
  podeAdvogar,
  ocupado,
  nomesFontes,
  aoAbrir,
  aoDecidir,
  aoConferirData,
  aoMarcarLida,
  aoCriarPrazo,
  aoCadastrar,
}: {
  nomesFontes: Record<string, string>;
  aoAbrir: (id: number) => void;
  aoDecidir: (decisao: 'juntar' | 'separar' | 'nao') => void;
  aoConferirData: (novaData?: string) => void;
  d: DetalheIntimacao;
  nomeOab: string | null;
  podeAdvogar: boolean;
  ocupado: boolean;
  aoMarcarLida: () => void;
  aoCriarPrazo: () => void;
  aoCadastrar: () => void;
}) {
  const i = d.intimacao;
  const link = linkSeguro(i.link);
  const destinatarios = Array.isArray(i.destinatarios) ? i.destinatarios : [];
  const advogados = Array.isArray(i.advogados) ? i.advogados : [];
  return (
    <div className="space-y-4">
      {i.data_a_conferir && (
        <div className="rounded-2xl bg-[var(--k-campo)] p-3 text-xs space-y-2">
          <p>
            <strong>Data a conferir.</strong> A fonte não deixou claro se {formatarDataCurta(i.data_disponibilizacao)} é a data de disponibilização.
            Se for a data de publicação, o prazo começa antes. Confira no tribunal antes de contar o prazo.
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get('data') || ''); if (v) aoConferirData(v); }}
          >
            <button type="button" className={botaoPrimario} disabled={!podeAdvogar} onClick={() => aoConferirData()}>A data está certa</button>
            <label className="flex items-center gap-1">
              Disponibilização correta:
              <input type="date" name="data" required disabled={!podeAdvogar} className="rounded-lg bg-transparent border border-[var(--sl-linha)] px-2 py-1" />
            </label>
            <button type="submit" className={botaoSecundario} disabled={!podeAdvogar}>Corrigir data</button>
          </form>
        </div>
      )}
      {i.possivel_repetida_de && !i.juntada_por && (
        <div className="rounded-2xl bg-[var(--k-campo)] p-3 text-xs space-y-2">
          <p><strong>Possível repetida.</strong> Parece com outra publicação do mesmo processo, mas o Rito não junta na dúvida. Compare antes de decidir.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={botaoSecundario} onClick={() => aoAbrir(i.possivel_repetida_de!)}>Ver a outra</button>
            <button type="button" className={botaoPrimario} disabled={!podeAdvogar} onClick={() => aoDecidir('juntar')}>Juntar com a outra</button>
            <button type="button" className={botaoSecundario} disabled={!podeAdvogar} onClick={() => aoDecidir('nao')}>Não é repetida</button>
          </div>
        </div>
      )}
      {i.juntada_por && (
        <div className="rounded-2xl bg-[var(--k-campo)] p-3 text-xs flex flex-wrap items-center gap-2">
          <span>Esta foi juntada a outra à mão.</span>
          <button type="button" className={botaoSecundario} disabled={!podeAdvogar} onClick={() => aoDecidir('separar')}>Separar de novo</button>
        </div>
      )}
      {i.ia_sugestao && !i.ia_sugestao.erro && (
        <div className="rounded-2xl bg-[var(--k-campo)] p-3 text-xs space-y-1">
          <p className="font-semibold">{i.ia_conferida_em ? 'Sugestão da IA (prazo já conferido por uma pessoa)' : 'Sugerido pela IA — ainda não conferido'}</p>
          <p>{i.ia_sugestao.resumo}</p>
          {i.ia_sugestao.vencimento && <p>Prazo sugerido: {i.ia_sugestao.dias} dias {i.ia_sugestao.dias_uteis ? 'úteis' : 'corridos'}, até {formatarDataCurta(i.ia_sugestao.vencimento)}.</p>}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs text-neutral-500">
            {i.sigla_tribunal || '—'}
            {i.nome_orgao ? ` · ${i.nome_orgao}` : ''}
          </div>
          <h2 className="text-lg font-semibold text-[#1c2026]">
            {[i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação'}
          </h2>
          <div className="text-xs text-neutral-600 mt-0.5">
            {i.numero_cnj || i.numero_limpo}
            {i.nome_classe ? ` · ${i.nome_classe}` : ''}
          </div>
          <div className="text-xs text-neutral-600 mt-0.5">Captada por: <strong>{rotuloFontes(i.fontes, nomesFontes)}</strong></div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(i.fontes || ['djen']).includes('djen') && <BotaoCertidao key={i.id} id={i.id} />}
          {!i.lida_em && (
            <button type="button" onClick={aoMarcarLida} disabled={ocupado} className={botaoSecundario}>
              <BadgeCheck className="w-3.5 h-3.5" />
              Marcar como lida
            </button>
          )}
          {!i.processo_id && (
            <button
              type="button"
              onClick={aoCadastrar}
              disabled={!podeAdvogar}
              title={podeAdvogar ? undefined : 'Cadastrar processo é ato de advogado.'}
              className={botaoSecundario}
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Cadastrar processo
            </button>
          )}
          {d.prazo_sugerido && (
            <button
              type="button"
              onClick={aoCriarPrazo}
              disabled={!podeAdvogar}
              title={podeAdvogar ? undefined : 'Criar prazo é ato de advogado.'}
              className={botaoPrimario}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Criar prazo
            </button>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <dt className="text-neutral-400">Disponibilizada</dt>
          <dd className="font-medium text-[#1c2026]">{formatarDataCurta(i.data_disponibilizacao)}</dd>
        </div>
        <div>
          <dt className="text-neutral-400">Publicação</dt>
          <dd className="font-medium text-[#1c2026]">{formatarDataCurta(i.data_publicacao)}</dd>
          {explicaRecesso(i.data_disponibilizacao, i.data_publicacao) && <p className="mt-1 k-suave">{explicaRecesso(i.data_disponibilizacao, i.data_publicacao)}</p>}
        </div>
        <div>
          <dt className="text-neutral-400">Situação</dt>
          <dd className="font-medium text-[#1c2026]">
            {i.cancelada ? 'Cancelada' : i.lida_em ? `Lida em ${quando(i.lida_em)}` : 'Nova'}
          </dd>
        </div>
        <div>
          <dt className="text-neutral-400">Chegou por</dt>
          <dd className="font-medium text-[#1c2026]">{nomeOab || (i.oab_id ? 'OAB' : 'Processo monitorado')}</dd>
        </div>
      </dl>

      {d.prazo_sugerido && (
        <div className="rounded-2xl bg-[#f3f1ec] border border-black/10 p-3.5 text-xs text-[#7a3a26]">
          <div className="font-semibold">
            Prazo sugerido: {d.prazo_sugerido.dias} dias {d.prazo_sugerido.dias_uteis ? 'úteis' : 'corridos'} —{' '}
            {d.prazo_sugerido.descricao}
          </div>
          <div className="mt-0.5">
            Conta da publicação ({formatarDataCurta(d.prazo_sugerido.inicio)}); começa no 1º dia útil seguinte.
            {d.prazo_sugerido.base ? ` Base: ${d.prazo_sugerido.base}.` : ''} Confira o ato.
          </div>
        </div>
      )}
      {d.prazos.length > 0 && (
        <div className="rounded-2xl bg-[#dff2ea] border border-[#bde3d3] p-3.5 text-xs text-[#174f3d] space-y-1">
          <div className="font-semibold">Prazos criados desta intimação</div>
          {d.prazos.map((z) => (
            <div key={z.id}>
              {z.descricao} · vence {formatarDataCurta(z.vencimento)} <PilulaPrazo vencimento={String(z.vencimento)} situacao={z.situacao} />
            </div>
          ))}
        </div>
      )}

      {(destinatarios.length > 0 || advogados.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {destinatarios.length > 0 && (
            <div>
              <div className="text-neutral-400 mb-1">Destinatários</div>
              <ul className="space-y-0.5 text-[#1c2026]">
                {destinatarios.map((p, k) => (
                  <li key={k}>
                    {p.nome || '—'}
                    {p.polo ? <span className="text-neutral-500"> ({p.polo})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {advogados.length > 0 && (
            <div>
              <div className="text-neutral-400 mb-1">Advogados</div>
              <ul className="space-y-0.5 text-[#1c2026]">
                {advogados.map((a, k) => (
                  <li key={k}>
                    {a.nome || '—'}
                    {a.numero_oab ? <span className="text-neutral-500"> · OAB {a.numero_oab}/{a.uf_oab || ''}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <div className="text-xs font-semibold text-[#1c2026]">Texto da publicação</div>
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-[#1c2026] hover:underline">
              Ver no site oficial <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
        <div className="rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-4 text-sm text-[#1c2026] whitespace-pre-wrap break-words max-h-[55vh] overflow-y-auto leading-relaxed">
          {i.texto || 'Sem texto.'}
        </div>
      </div>
    </div>
  );
}

function ModalPrazo({
  detalhe,
  equipe,
  aoFechar,
  aoCriar,
  setErro,
}: {
  detalhe: DetalheIntimacao;
  equipe: MembroEquipe[];
  aoFechar: () => void;
  aoCriar: (msg: string) => Promise<void>;
  setErro: Avisar;
}) {
  const sug = detalhe.prazo_sugerido;
  const [descricao, setDescricao] = useState(sug?.descricao ?? '');
  const [dias, setDias] = useState(String(sug?.dias ?? 15));
  const [uteis, setUteis] = useState(sug?.dias_uteis ?? true);
  const [inicio, setInicio] = useState(sug?.inicio?.slice(0, 10) ?? detalhe.intimacao.data_publicacao?.slice(0, 10) ?? '');
  const [responsavel, setResponsavel] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const n = Number(dias);
    if (!Number.isInteger(n) || n < 1 || n > 3650) {
      setErroLocal('Informe a quantidade de dias (1 a 3650).');
      return;
    }
    setSalvando(true);
    setErroLocal(null);
    try {
      const r = await intimacoesApi.criarPrazo(detalhe.intimacao.id, {
        descricao: descricao.trim() || undefined,
        dias: n,
        dias_uteis: uteis,
        inicio: inicio || undefined,
        responsavel_id: responsavel ? Number(responsavel) : undefined,
      });
      await aoCriar(`Prazo criado: vence em ${formatarDataCurta(r.prazo.vencimento)}. ${r.observacao}`);
    } catch (err) {
      const msg = mensagemDe(err, 'Erro ao criar o prazo.');
      setErroLocal(msg);
      setErro(null);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Criar prazo da intimação" aoFechar={aoFechar}>
      {sug && (
        <p className="text-xs text-neutral-500">
          Sugerido: {sug.dias} dias {sug.dias_uteis ? 'úteis' : 'corridos'}
          {sug.base ? ` (${sug.base})` : ''}. Contado a partir da publicação; o 1º dia é o dia útil seguinte.
        </p>
      )}
      <form onSubmit={enviar} className="space-y-3.5">
        <div>
          <label className={rotuloCls}>Descrição</label>
          <input value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={300} className={campoCls} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={rotuloCls}>Dias</label>
            <input type="number" min={1} max={3650} value={dias} onChange={(e) => setDias(e.target.value)} className={campoCls} />
          </div>
          <div>
            <label className={rotuloCls}>Contagem</label>
            <select value={uteis ? 'uteis' : 'corridos'} onChange={(e) => setUteis(e.target.value === 'uteis')} className={campoCls}>
              <option value="uteis">Dias úteis</option>
              <option value="corridos">Dias corridos</option>
            </select>
          </div>
          <div>
            <label className={rotuloCls}>Publicação (início)</label>
            <input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className={campoCls} />
          </div>
        </div>
        <div>
          <label className={rotuloCls}>Responsável</label>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className={campoCls}>
            <option value="">Padrão (responsável pelo processo ou você)</option>
            {equipe
              .filter((m) => m.papel !== 'secretaria')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
          </select>
        </div>
        {erroLocal && (
          <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{erroLocal}</span>
          </div>
        )}
        <p className="text-[11px] text-neutral-500">Vencimento estimado pelo calendário do Rito: confira no tribunal.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar} className={botaoSecundario}>
            Cancelar
          </button>
          <button type="submit" disabled={salvando} className={botaoPrimario}>
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarClock className="w-3.5 h-3.5" />}
            Criar prazo
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ModalCadastrarProcesso({
  detalhe,
  clientes,
  equipe,
  aoFechar,
  aoCadastrar,
  setErro,
}: {
  detalhe: DetalheIntimacao;
  clientes: Cliente[];
  equipe: MembroEquipe[];
  aoFechar: () => void;
  aoCadastrar: (msg: string) => Promise<void>;
  setErro: Avisar;
}) {
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [responsavel, setResponsavel] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroLocal(null);
    try {
      const r = await intimacoesApi.cadastrarProcesso(detalhe.intimacao.id, {
        cliente_ids: clienteId ? [Number(clienteId)] : undefined,
        polo: clienteId ? polo : undefined,
        responsavel_id: responsavel ? Number(responsavel) : undefined,
      });
      await aoCadastrar(`Processo ${r.processo.numero_cnj} cadastrado e monitorado.`);
    } catch (err) {
      setErroLocal(mensagemDe(err, 'Erro ao cadastrar o processo.'));
      setErro(null);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Cadastrar processo" aoFechar={aoFechar}>
      <p className="text-xs text-neutral-500">
        Processo {detalhe.intimacao.numero_cnj || detalhe.intimacao.numero_limpo} ainda não está no escritório. Ao cadastrar, ele
        passa a ser monitorado (DataJud e DJEN).
      </p>
      <form onSubmit={enviar} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={rotuloCls}>Cliente (opcional)</label>
            <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campoCls}>
              <option value="">Nenhum por enquanto</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={rotuloCls}>Polo do cliente</label>
            <select
              value={polo}
              disabled={!clienteId}
              onChange={(e) => setPolo(e.target.value as 'ativo' | 'passivo' | 'terceiro')}
              className={campoCls}
            >
              <option value="ativo">Ativo</option>
              <option value="passivo">Passivo</option>
              <option value="terceiro">Terceiro</option>
            </select>
          </div>
        </div>
        <div>
          <label className={rotuloCls}>Responsável</label>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className={campoCls}>
            <option value="">Você</option>
            {equipe
              .filter((m) => m.papel !== 'secretaria')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
          </select>
        </div>
        {erroLocal && (
          <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{erroLocal}</span>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={aoFechar} className={botaoSecundario}>
            Cancelar
          </button>
          <button type="submit" disabled={salvando} className={botaoPrimario}>
            {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FilePlus2 className="w-3.5 h-3.5" />}
            Cadastrar e monitorar
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- aba: OABs monitoradas
function AbaOabs({
  sessao,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  sessao: SessaoRito;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const podeAdvogar = sessao.permissoes.advogado;
  const ehDono = sessao.usuario.papel === 'dono';
  const [oabs, setOabs] = useState<OabMonitorada[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [nova, setNova] = useState(sessao.usuario.oab ?? '');
  const [usuarioId, setUsuarioId] = useState('');
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [ocupado, setOcupado] = useState<number | 'nova' | null>(null);
  const [falhou, setFalhou] = useState(false);

  async function carregar(silencioso = false) {
    if (!silencioso) setCarregando(true);
    try {
      setOabs((await oabsApi.listar()).oabs);
      setFalhou(false);
    } catch {
      setFalhou(true);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    if (ehDono) equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo && m.papel !== 'secretaria'))).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // enquanto alguma consulta roda em segundo plano, atualiza a lista
  const algumaConsultando = oabs.some((o) => o.consultando);
  useEffect(() => {
    if (!algumaConsultando) return;
    const t = window.setTimeout(() => void carregar(true), 8000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [algumaConsultando, oabs]);

  async function adicionar(e: FormEvent) {
    e.preventDefault();
    if (!nova.trim()) return;
    setOcupado('nova');
    setErro(null);
    try {
      const r = await oabsApi.adicionar(nova.trim(), usuarioId ? Number(usuarioId) : undefined);
      setAviso(
        `OAB ${r.oab.numero}/${r.oab.uf} monitorada.${
          r.consultando ? ' Consulta em andamento: buscando os últimos 30 dias no DJEN (as dos últimos 5 dias entram como novas).' : ''
        }`,
      );
      setNova('');
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao cadastrar a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  async function remover(o: OabMonitorada) {
    if (!await confirmar({ titulo: `Parar de monitorar a OAB ${o.numero}/${o.uf}?`, texto: 'As intimações já recebidas continuam. As novas desta OAB deixam de chegar.', botao: 'Parar de monitorar' })) return;
    setOcupado(o.id);
    setErro(null);
    try {
      await oabsApi.remover(o.id);
      setAviso(`OAB ${o.numero}/${o.uf} deixou de ser monitorada.`);
      await carregar();
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao remover a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  async function consultar(o: OabMonitorada) {
    setOcupado(o.id);
    setErro(null);
    try {
      const r = await oabsApi.consultar(o.id);
      setAviso(r.mensagem || `Consulta em andamento para a OAB ${o.numero}/${o.uf}. As novas intimações aparecem em instantes.`);
      await carregar(true);
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao consultar a OAB.'));
    } finally {
      setOcupado(null);
    }
  }

  const q = normalizar(buscaGlobal.trim());
  const filtradas = q
    ? oabs.filter((o) => normalizar(`${o.numero}/${o.uf} ${o.usuario_nome || ''}`).includes(q))
    : oabs;

  return (
    <div className="space-y-5">
      {podeAdvogar && (
        <section className="card-superficie rounded-[26px] p-5">
          <form onSubmit={adicionar} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[180px]">
              <label className={rotuloCls}>OAB (número/UF)</label>
              <input value={nova} onChange={(e) => setNova(e.target.value)} placeholder="123456/SP" className={campoCls} />
            </div>
            {ehDono && equipe.length > 0 && (
              <div className="min-w-[200px]">
                <label className={rotuloCls}>De quem é a inscrição</label>
                <select value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} className={campoCls}>
                  <option value="">Você</option>
                  {equipe
                    .filter((m) => m.id !== sessao.usuario.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nome}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <button type="submit" disabled={ocupado === 'nova' || !nova.trim()} className={botaoPrimario}>
              {ocupado === 'nova' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BadgeCheck className="w-3.5 h-3.5" />}
              Monitorar OAB
            </button>
            <p className="text-[11px] text-neutral-500 basis-full">
              O DJEN é consultado a cada 6 horas. A 1ª consulta busca os últimos 30 dias; só as dos últimos 5 dias entram como novas.
            </p>
          </form>
        </section>
      )}

      <section className="card-superficie rounded-[26px] p-6">
        <h2 className="text-sm font-semibold text-[#1c2026] mb-4">OABs monitoradas ({falhou || carregando ? '—' : filtradas.length})</h2>
        {carregando && oabs.length === 0 ? (
          <div className="py-12 flex justify-center text-neutral-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : falhou ? (
          <FalhaAoCarregar oQue="as OABs monitoradas" onTentar={() => void carregar()} />
        ) : filtradas.length === 0 ? (
          <Vazio
            icone={<BadgeCheck className="w-8 h-8" />}
            titulo="Nenhuma OAB monitorada"
            texto={podeAdvogar ? 'Cadastre a OAB da equipe acima.' : 'Peça a um advogado para cadastrar a OAB da equipe.'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                  <th className="py-2.5 pr-3">OAB</th>
                  <th className="py-2.5 px-3">Advogado(a)</th>
                  <th className="py-2.5 px-3">Última consulta</th>
                  <th className="py-2.5 px-3">Novas</th>
                  <th className="py-2.5 pl-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtradas.map((o) => (
                  <tr key={o.id} className="hover:bg-[#faf9f7] transition align-top">
                    <td className="py-3 pr-3 font-semibold text-[#1c2026] whitespace-nowrap">
                      {o.numero}/{o.uf}
                    </td>
                    <td className="py-3 px-3 text-xs text-neutral-600">{o.usuario_nome || '—'}</td>
                    <td className="py-3 px-3 text-xs text-neutral-600">
                      {o.consultando ? (
                        <span className="inline-flex items-center gap-1 text-neutral-600">
                          <Loader2 className="w-3 h-3 animate-spin" /> Consulta em andamento
                        </span>
                      ) : (
                        quando(o.consultado_em)
                      )}
                      {o.ultimo_erro && (
                        <div className="text-[11px] text-red-700 mt-0.5 flex items-start gap-1">
                          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {o.ultimo_erro}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs font-semibold tabular-nums">{Number(o.novas) || 0}</td>
                    <td className="py-3 pl-3">
                      {podeAdvogar ? (
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => void consultar(o)}
                            disabled={ocupado === o.id || o.consultando}
                            className={botaoSecundario}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Consultar agora
                          </button>
                          <button
                            type="button"
                            onClick={() => void remover(o)}
                            disabled={ocupado === o.id}
                            className={botaoSecundario}
                            aria-label="Parar de monitorar"
                            title="Parar de monitorar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="block text-right text-[11px] text-neutral-400">Só advogado altera</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- aba: consulta avulsa no DJEN (advogado)
function AbaConsulta({ buscaGlobal, setErro }: { buscaGlobal: string; setErro: Avisar }) {
  const [tipo, setTipo] = useState<'oab' | 'parte' | 'processo'>('oab');
  const [termo, setTermo] = useState('');
  const [de, setDe] = useState(somarDiasIso(hojeIso(), -90));
  const [ate, setAte] = useState(hojeIso());
  const [consultando, setConsultando] = useState(false);
  const [resultado, setResultado] = useState<RespostaConsultaDjen | null>(null);

  async function consultar(e: FormEvent) {
    e.preventDefault();
    if (!termo.trim()) return;
    setConsultando(true);
    setErro(null);
    try {
      const por =
        tipo === 'oab' ? { oab: termo.trim() } : tipo === 'parte' ? { parte: termo.trim() } : { processo: termo.trim() };
      setResultado(await consultasApi.djen(por, tipo === 'processo' ? {} : { de, ate }));
    } catch (err) {
      setErro(mensagemDe(err, 'Erro ao consultar o DJEN.'));
    } finally {
      setConsultando(false);
    }
  }

  const q = normalizar(buscaGlobal.trim());
  const processos = resultado
    ? q
      ? resultado.processos.filter((p) => normalizar(`${p.numero_cnj} ${p.tribunal || ''} ${p.ultimo_tipo || ''}`).includes(q))
      : resultado.processos
    : [];

  return (
    <div className="space-y-5">
      <section className="card-superficie rounded-[26px] p-5">
        <form onSubmit={consultar} className="flex flex-wrap items-end gap-3">
          <div className="min-w-[150px]">
            <label className={rotuloCls}>Consultar por</label>
            <select value={tipo} onChange={(e) => setTipo(e.target.value as 'oab' | 'parte' | 'processo')} className={campoCls}>
              <option value="oab">OAB</option>
              <option value="parte">Nome da parte</option>
              <option value="processo">Número do processo</option>
            </select>
          </div>
          <div className="flex-1 min-w-[220px]">
            <label className={rotuloCls}>{tipo === 'oab' ? 'OAB' : tipo === 'parte' ? 'Nome completo' : 'Número CNJ'}</label>
            <input
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder={tipo === 'oab' ? '123456/SP' : tipo === 'parte' ? 'Nome e sobrenome' : '0000000-00.0000.0.00.0000'}
              className={campoCls}
            />
          </div>
          {tipo !== 'processo' && (
            <>
              <div className="min-w-[140px]">
                <label className={rotuloCls}>De</label>
                <input type="date" value={de} onChange={(e) => setDe(e.target.value)} className={campoCls} />
              </div>
              <div className="min-w-[140px]">
                <label className={rotuloCls}>Até</label>
                <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={campoCls} />
              </div>
            </>
          )}
          <button type="submit" disabled={consultando || !termo.trim()} className={botaoPrimario}>
            {consultando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Consultar
          </button>
          <p className="text-[11px] text-neutral-500 basis-full">
            Consulta direta na API pública do DJEN (CNJ), período de até 366 dias. Fica registrada (quem, o quê, quando). Pode
            demorar: o DJEN limita as consultas.
          </p>
        </form>
      </section>

      {resultado && (
        <section className="card-superficie rounded-[26px] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c2026]">
              {resultado.processos.length} processo(s) · {resultado.consulta.termo}
              {resultado.consulta.de
                ? ` · ${formatarDataCurta(resultado.consulta.de)} a ${formatarDataCurta(resultado.consulta.ate)}`
                : ''}
            </h2>
            <span className="text-[11px] text-neutral-500">Fonte: {resultado.consulta.fonte}</span>
          </div>
          {!resultado.consulta.completo && (
            <div className="rounded-2xl bg-[#f3f1ec] text-neutral-600 px-3.5 py-2.5 text-xs">
              Muitas publicações: o resultado pode estar incompleto. Reduza o período.
            </div>
          )}
          {resultado.aviso && (
            <div className="rounded-2xl bg-[#f3f1ec] text-neutral-600 px-3.5 py-2.5 text-xs">{resultado.aviso}</div>
          )}
          {processos.length === 0 ? (
            <Vazio icone={<Search className="w-8 h-8" />} titulo="Nenhuma publicação encontrada" texto="Tente outro período ou termo." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                    <th className="py-2.5 pr-3">Processo</th>
                    <th className="py-2.5 px-3">Tribunal</th>
                    <th className="py-2.5 px-3">Publicações</th>
                    <th className="py-2.5 px-3">Período</th>
                    <th className="py-2.5 px-3">Último ato</th>
                    {resultado.consulta.tipo === 'parte' && <th className="py-2.5 px-3">Polo</th>}
                    <th className="py-2.5 pl-3">No escritório</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
                  {processos.map((p) => (
                    <tr key={p.numero_cnj} className="hover:bg-[#faf9f7] transition">
                      <td className="py-3 pr-3 font-medium text-[#1c2026] whitespace-nowrap">{p.numero_cnj}</td>
                      <td className="py-3 px-3 text-xs text-neutral-600">{p.tribunal || '—'}</td>
                      <td className="py-3 px-3 text-xs tabular-nums">{p.publicacoes}</td>
                      <td className="py-3 px-3 text-xs text-neutral-600 whitespace-nowrap">
                        {formatarDataCurta(p.primeira_publicacao)} – {formatarDataCurta(p.ultima_publicacao)}
                      </td>
                      <td className="py-3 px-3 text-xs text-neutral-600">{p.ultimo_tipo || '—'}</td>
                      {resultado.consulta.tipo === 'parte' && (
                        <td className="py-3 px-3 text-xs text-neutral-600">{p.polo || '—'}</td>
                      )}
                      <td className="py-3 pl-3">
                        {p.processo_id ? (
                          <span className={`${selo} bg-[#dff2ea] text-[#174f3d]`}>Cadastrado</span>
                        ) : (
                          <span className={`${selo} bg-[#f3f1ec] text-neutral-600`}>Não</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aba: nomes de cliente monitorados
function AbaTermos({
  gestao,
  podeAdvogar,
  buscaGlobal,
  setAviso,
  setErro,
}: {
  /** true em Configurações (cadastrar e remover nomes); false em Publicações (onde o nome apareceu) */
  gestao: boolean;
  podeAdvogar: boolean;
  buscaGlobal: string;
  setAviso: Avisar;
  setErro: Avisar;
}) {
  const [termos, setTermos] = useState<TermoMonitorado[]>([]);
  const [aparicoes, setAparicoes] = useState<AparicaoTermo[]>([]);
  const [soNovas, setSoNovas] = useState(true);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [termo, setTermo] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const [falhou, setFalhou] = useState(false);

  async function carregar(silencioso = false) {
    if (!silencioso) setCarregando(true);
    try {
      const [t, a] = await Promise.all([termosApi.listar(), termosApi.aparicoes(soNovas)]);
      setTermos(t.termos);
      setAparicoes(a.aparicoes);
      setFalhou(false);
    } catch {
      setFalhou(true);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soNovas]);

  useEffect(() => {
    if (podeAdvogar) clientesApi.listar().then((r) => setClientes(r.clientes.filter((c) => c.ativo))).catch(() => undefined);
  }, [podeAdvogar]);

  const algumConsultando = termos.some((t) => t.consultando);
  useEffect(() => {
    if (!algumConsultando) return;
    const t = window.setTimeout(() => void carregar(true), 8000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [algumConsultando, termos]);

  async function executar(chave: string, fn: () => Promise<string>) {
    setOcupado(chave);
    setErro(null);
    try {
      setAviso(await fn());
      await carregar(true);
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível concluir a ação.'));
    } finally {
      setOcupado(null);
    }
  }

  function adicionar(e: FormEvent) {
    e.preventDefault();
    if (!clienteId) return;
    void executar('novo', async () => {
      const r = await termosApi.adicionar(Number(clienteId), termo.trim() || undefined);
      setClienteId('');
      setTermo('');
      return `Monitorando “${r.termo.termo}”.${r.consultando ? ' Consulta em andamento no DJEN.' : ''}`;
    });
  }

  const clienteSel = clientes.find((c) => String(c.id) === clienteId);
  const q = normalizar(buscaGlobal.trim());
  const termosF = q ? termos.filter((t) => normalizar(`${t.termo} ${t.cliente_nome}`).includes(q)) : termos;
  const aparicoesF = q
    ? aparicoes.filter((a) => normalizar(`${a.termo} ${a.cliente_nome} ${a.numero_cnj || a.numero_limpo} ${a.sigla_tribunal || ''}`).includes(q))
    : aparicoes;

  return (
    <div className="space-y-5">
      {gestao && (
        <section className="card-superficie rounded-[26px] p-5">
          <form onSubmit={adicionar} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px]">
              <label className={rotuloCls}>Cliente</label>
              <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={campoCls}>
                <option value="">Selecione</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex-1 min-w-[220px]">
              <label className={rotuloCls}>Nome como sai nas publicações (opcional)</label>
              <input
                value={termo}
                onChange={(e) => setTermo(e.target.value)}
                maxLength={150}
                placeholder={clienteSel ? clienteSel.nome : 'Padrão: o nome do cliente'}
                className={campoCls}
              />
            </div>
            <button type="submit" disabled={!clienteId || ocupado === 'novo'} className={botaoPrimario}>
              {ocupado === 'novo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserSearch className="w-3.5 h-3.5" />}
              Monitorar nome
            </button>
            <p className="text-[11px] text-neutral-500 basis-full">
              Avisa quando o cliente aparece numa publicação de processo que o escritório ainda não tem. Nome completo (nome e
              sobrenome). Consulta o DJEN a cada 12 horas; o texto da publicação não é guardado.
            </p>
          </form>
        </section>
      )}

      <div>
        {gestao && <section className="card-superficie rounded-[26px] p-6">
          <h2 className="text-sm font-semibold text-[#1c2026] mb-4">Nomes monitorados ({termosF.length})</h2>
          {carregando && termos.length === 0 ? (
            <div className="py-12 flex justify-center text-neutral-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : falhou ? (
            <FalhaAoCarregar oQue="os nomes monitorados" onTentar={() => void carregar()} />
          ) : termosF.length === 0 ? (
            <Vazio icone={<UserSearch className="w-8 h-8" />} titulo="Nenhum nome monitorado" texto="Monitore o nome de um cliente cadastrado." />
          ) : (
            <ul className="divide-y divide-black/[0.05]">
              {termosF.map((t) => (
                <li key={t.id} className="py-3 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#1c2026] truncate">{t.termo}</div>
                    <div className="text-[11px] text-neutral-500">
                      Cliente: {t.cliente_nome} ·{' '}
                      {t.consultando ? (
                        <span className="text-neutral-600">consulta em andamento</span>
                      ) : (
                        `consultado ${quando(t.consultado_em)}`
                      )}
                      {t.novas > 0 ? ` · ${t.novas} nova(s)` : ''}
                    </div>
                    {t.ultimo_erro && <div className="text-[11px] text-red-700 mt-0.5">{t.ultimo_erro}</div>}
                  </div>
                  {gestao && (
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        title="Consultar agora"
                        aria-label="Consultar agora"
                        disabled={ocupado === `t${t.id}` || t.consultando}
                        onClick={() =>
                          void executar(`t${t.id}`, async () => {
                            await termosApi.consultar(t.id);
                            return `Consulta em andamento para “${t.termo}”.`;
                          })
                        }
                        className={botaoSecundario}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Parar de monitorar"
                        aria-label="Parar de monitorar"
                        disabled={ocupado === `t${t.id}`}
                        onClick={async () => {
                          if (!await confirmar({ titulo: `Parar de monitorar “${t.termo}”?`, texto: 'O que já foi encontrado continua. Nada novo é procurado por este termo.', botao: 'Parar de monitorar' })) return;
                          void executar(`t${t.id}`, async () => {
                            await termosApi.remover(t.id);
                            return `“${t.termo}” deixou de ser monitorado.`;
                          });
                        }}
                        className={botaoSecundario}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>}

        {!gestao && <section className="card-superficie rounded-[26px] p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-[#1c2026]">Onde o nome apareceu ({falhou || carregando ? '—' : aparicoesF.length})</h2>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-neutral-700 cursor-pointer">
              <input type="checkbox" checked={soNovas} onChange={(e) => setSoNovas(e.target.checked)} className="accent-[#1c2026]" />
              Só novas (processo não cadastrado)
            </label>
          </div>
          {falhou ? (
            <FalhaAoCarregar oQue="onde os nomes apareceram" onTentar={() => void carregar()} />
          ) : carregando ? (
            <div className="py-12 flex justify-center text-neutral-400"><Loader2 className="w-5 h-5 animate-spin" /></div>
          ) : aparicoesF.length === 0 ? (
            <Vazio
              icone={<Bell className="w-8 h-8" />}
              titulo="Nenhuma aparição"
              texto="Quando um cliente aparecer numa publicação de processo novo, ele surge aqui e no Radar."
            />
          ) : (
            <ul className="space-y-2">
              {aparicoesF.map((a) => {
                const passivo = a.polo === 'P';
                return (
                  <li key={a.id} className="rounded-2xl border border-black/[0.06] bg-white p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#1c2026]">
                          {a.cliente_nome}
                          {a.polo && (
                            <span className={`${selo} ml-2 ${passivo ? 'bg-red-100 text-red-700' : 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]'}`}>
                              polo {passivo ? 'passivo' : a.polo === 'A' ? 'ativo' : a.polo}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-neutral-600 mt-0.5">
                          {a.numero_cnj || a.numero_limpo} · {a.sigla_tribunal || '—'}
                          {a.tipo_documento ? ` · ${a.tipo_documento}` : ''}
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5">
                          {a.publicacoes} publicação(ões) · {formatarDataCurta(a.primeira_data)} a {formatarDataCurta(a.ultima_data)} · como “
                          {a.termo}”
                        </div>
                      </div>
                      <div className="flex gap-2 items-center">
                        {a.processo_id ? (
                          <span className={`${selo} bg-[#dff2ea] text-[#174f3d]`}>Processo cadastrado</span>
                        ) : a.vista_em ? (
                          <span className={`${selo} bg-[#f3f1ec] text-neutral-600`}>Ignorada</span>
                        ) : podeAdvogar ? (
                          <>
                            <button
                              type="button"
                              disabled={ocupado === `a${a.id}`}
                              onClick={() =>
                                void executar(`a${a.id}`, async () => {
                                  await termosApi.ignorarAparicao(a.id);
                                  return 'Aparição ignorada (saiu do Radar).';
                                })
                              }
                              className={botaoSecundario}
                            >
                              Ignorar
                            </button>
                            <button
                              type="button"
                              disabled={ocupado === `a${a.id}`}
                              onClick={() =>
                                void executar(`a${a.id}`, async () => {
                                  const r = await termosApi.cadastrarAparicao(a.id);
                                  return r.novo
                                    ? `Processo cadastrado e monitorado, ligado a ${a.cliente_nome} (polo ${passivo ? 'passivo' : 'ativo'}).`
                                    : `O processo já estava cadastrado; ${a.cliente_nome} foi ligado a ele.`;
                                })
                              }
                              className={botaoPrimario}
                            >
                              <FilePlus2 className="w-3.5 h-3.5" />
                              Cadastrar processo
                            </button>
                          </>
                        ) : (
                          <span className="text-[11px] text-neutral-400">Só advogado cadastra</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>}
      </div>
    </div>
  );
}
