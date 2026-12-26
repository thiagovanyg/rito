/**
 * PROCESSO ABERTO — tudo do processo numa tela: acompanhamento do DataJud ao vivo, linha do tempo completa (DataJud +
 * DJEN) com cada ato detalhado, o que pede atenção, prazos, e a análise (regras do Rito; com IA, se o escritório tiver).
 * Os dados vêm de GET /api/processos/:id/analise; capa, clientes e equipe reaproveitam as seções de ProcessoDetalhe.
 */
import { HORAS_VISIVEIS } from '../lib/horas';
import { contem } from '../lib/busca';
import { api } from '../lib/api';
import { CronogramaDoProcesso } from '../components/CronogramaDoProcesso';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Bot,
  CalendarClock,
  CalendarPlus,
  CheckCheck,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FolderOpen,
  History,
  Link2,
  ListTree,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { cargoPode, ErroApi, processosApi, type Cliente, type ProcessoResumo, type SessaoRito } from '../lib/api';
import { analiseApi, type AnaliseProcesso, type EventoProcesso } from '../lib/api-analise';
import { casosApi, type Caso } from '../lib/api-faturamento';
import { CerebroProcesso } from '../components/CerebroProcesso';
import { PerguntarAutos } from '../components/PerguntarAutos';
import { Peticionar } from '../components/Peticionar';
import { ModalEditarProcesso, SecaoCapa, SecaoClientes, SecaoEquipe, SecaoResumoCliente } from './ProcessoDetalhe';
import { EquipeDoProcesso } from '../components/EquipeDoProcesso';
import { Abas, Botao, Busca, Chips, FalhaAoCarregar, Grupo, Migalha, Pagina, Pilula, reais, Topo, Blocos, Osso } from '../ui/kit';
import { ehFatal, ordenar } from '../lib/afazeres';
import { abrirAfazer, useAcoes, useAfazeres } from '../components/afazeres/Comum';
import { ListaAfazeres } from '../components/afazeres/Lista';
import { ProximoPrazo } from '../components/afazeres/ProximoPrazo';
import { useAba } from '../lib/endereco';
import { HonorariosDoProcesso } from '../components/financeiro/HonorariosDoProcesso';
import { TrabalhoDoProcesso } from '../components/TrabalhoDoProcesso';
import { TrocaSuave } from '../ui/troca';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const dataBr = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');
// hora de andamento e publicação: tribunais e DJEN seguem Brasília, não o fuso do escritório nem o do computador
const horaBr = (ts?: string) => (ts ? new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
function relativo(ts: string | null) {
  if (!ts) return '—';
  const min = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (Math.abs(min) < 1) return 'agora';
  const fmt = (n: number, u: string) => `${n} ${u}${n > 1 ? (u === 'mês' ? 'es' : 's') : ''}`;
  const abs = Math.abs(min);
  const txt = abs < 60 ? fmt(abs, 'minuto') : abs < 1440 ? fmt(Math.round(abs / 60), 'hora') : fmt(Math.round(abs / 1440), 'dia');
  return min > 0 ? `há ${txt}` : `em ${txt}`;
}

const TOM_TIPO: Record<string, 'azul' | 'suave'> = { sentenca: 'azul', acordao: 'azul', transito: 'azul' };
type Filtro = 'tudo' | 'relevantes' | 'novos' | 'datajud' | 'djen';
const FILTROS: Array<{ id: Filtro; rotulo: string }> = [{ id: 'tudo', rotulo: 'Tudo' }, { id: 'relevantes', rotulo: 'Relevantes' }, { id: 'novos', rotulo: 'Novos' }, { id: 'datajud', rotulo: 'DataJud' }, { id: 'djen', rotulo: 'DJEN' }];
type AbaDados = 'capa' | 'clientes' | 'equipe';
const POR_PAGINA = 40;
const abrirCliente = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-cliente', { detail: id }));

export function ProcessoAberto({ id, sessao, clientes, onVoltar, onArquivado, onAtualizarResumo, onAbrirCaso, onLancarHoras }: {
  id: number; sessao: SessaoRito; clientes: Cliente[];
  onVoltar: () => void; onArquivado: (msg: string) => void; onAtualizarResumo?: () => void;
  /** faturamento (#58): processo ligado a um caso abre o caso e lança horas com caso e processo escolhidos */
  onAbrirCaso?: (casoId: number) => void;
  onLancarHoras?: (casoId: number, processoId?: number | null) => void;
}) {
  const [an, setAn] = useState<AnaliseProcesso | null>(null);
  const [processo, setProcesso] = useState<ProcessoResumo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [analisandoIa, setAnalisandoIa] = useState(false);
  const [disparando, setDisparando] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('tudo');
  const [busca, setBusca] = useState('');
  const [limite, setLimite] = useState(POR_PAGINA);
  const [aba, setAba] = useAba<AbaDados>(['capa', 'clientes', 'equipe'], 'capa', 'parte');
  const [modalEditar, setModalEditar] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const antes = useRef<{ andamentos: number; publicacoes: number } | null>(null);
  const juridico = sessao.permissoes.juridico;
  const advogado = sessao.permissoes.advogado;
  // quem o responsável autorizou a consultar com o certificado dele também lê os autos (a API confere de novo)
  const [consultaAutorizada, setConsultaAutorizada] = useState(false);
  useEffect(() => {
    if (sessao.permissoes.juridico && !sessao.permissoes.advogado) api<{ consultar: boolean }>('/api/mni/meu-acesso').then((r) => setConsultaAutorizada(r.consultar)).catch(() => {});
  }, [sessao]);

  const carregar = useCallback(async (opcoes: { ia?: boolean } = {}) => {
    try {
      const [a, d] = await Promise.all([analiseApi.obter(id, opcoes.ia), processosApi.detalhe(id)]);
      setAn((velho) => (opcoes.ia || !velho || velho.resumo.fonte !== 'ia' ? a : { ...a, resumo: velho.resumo })); // a análise da IA fica até pedir outra
      setProcesso(d.processo);
      setErro(null);
      return a;
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível abrir o processo.'));
      return null;
    }
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);

  // prazos fatais: a mesma lista da tela Prazos (prazo cadastrado e prazo que está só no cartão, sem contar duas vezes)
  const atualizarResumo = useRef(onAtualizarResumo);
  atualizarResumo.current = onAtualizarResumo;
  const aoMudarPrazo = useCallback(() => { void carregar(); atualizarResumo.current?.(); }, [carregar]);
  const prazos = useAfazeres(aoMudarPrazo, { processo: id });
  const acoes = useAcoes(prazos.mudou);
  const recarregarPrazos = prazos.carregar;
  const tudoDeNovo = async () => { await Promise.all([carregar(), prazos.carregar()]); };

  // acompanhamento ao vivo: consultando o DataJud → a cada 3 s; parado → a cada 60 s (a rotina da API roda sozinha)
  const sincronizando = !!an?.situacao.sincronizando;
  useEffect(() => {
    if (!an) return;
    const t = window.setTimeout(async () => {
      const novo = await carregar();
      void recarregarPrazos();
      if (novo && sincronizando && !novo.situacao.sincronizando) {
        const a0 = antes.current;
        antes.current = null;
        if (novo.situacao.ultimo_erro) setErro(`O DataJud não respondeu: ${novo.situacao.ultimo_erro}`);
        else if (a0) {
          const n = novo.contagem.andamentos - a0.andamentos + novo.contagem.publicacoes - a0.publicacoes;
          setAviso(n > 0 ? `DataJud consultado: ${n} ato(s) novo(s) na linha do tempo.` : 'DataJud consultado: nenhuma novidade desde a última consulta.');
        } else setAviso('DataJud consultado.');
        onAtualizarResumo?.();
      }
    }, sincronizando ? 3000 : 60000);
    return () => window.clearTimeout(t);
  }, [an, sincronizando, carregar, recarregarPrazos, onAtualizarResumo]);

  const atualizarDataJud = async () => {
    if (!an) return;
    setDisparando(true); setErro(null); setAviso(null);
    antes.current = { andamentos: an.contagem.andamentos, publicacoes: an.contagem.publicacoes };
    try {
      await processosApi.sincronizar(id);
      await carregar();
    } catch (e) {
      antes.current = null;
      setErro(mensagemDe(e, 'Não foi possível consultar o DataJud agora.'));
    } finally {
      setDisparando(false);
    }
  };
  const analisarComIa = async () => {
    setAnalisandoIa(true);
    try { await carregar({ ia: true }); } finally { setAnalisandoIa(false); }
  };

  // ações em cada ato
  const agir = async (chave: string, acao: () => Promise<unknown>, ok: string) => {
    setOcupado(chave); setErro(null);
    try { await acao(); setAviso(ok); await tudoDeNovo(); onAtualizarResumo?.(); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível concluir.')); }
    finally { setOcupado(null); }
  };
  const criarPrazo = (e: EventoProcesso) => agir(`prazo:${e.origem}:${e.id}`, async () => {
    const r = e.origem === 'djen' ? await analiseApi.prazoDaIntimacao(e.id) : await processosApi.criarPrazoDaMovimentacao(e.id);
    return r;
  }, 'Prazo criado com a sugestão. Confira o vencimento em Prazos.');
  const marcarVisto = (e: EventoProcesso) => agir(`visto:${e.origem}:${e.id}`, () => (e.origem === 'djen' ? analiseApi.marcarIntimacaoLida(e.id) : analiseApi.marcarMovimentacaoVista(e.id)), e.origem === 'djen' ? 'Publicação marcada como lida.' : 'Andamento marcado como visto.');
  const marcarTudoVisto = () => agir('tudo', () => processosApi.marcarVistas(id), 'Andamentos do DataJud marcados como vistos.');

  // caso (pasta de cobrança, #58): processo antigo sem caso é ligado aqui a um caso aberto de um dos seus clientes
  const [casosLigar, setCasosLigar] = useState<Caso[] | null>(null);
  const abrirLigarCaso = async () => {
    if (!processo) return;
    setOcupado('casos'); setErro(null);
    try {
      const ids = processo.clientes.map((c) => c.id);
      // o caso precisa ser de um cliente do processo (a API recusa o contrário); sem cliente ligado, vale qualquer caso
      const listas = ids.length
        ? await Promise.all(ids.map((cliente) => casosApi.listar({ cliente, situacao: 'ativo' })))
        : [await casosApi.listar({ situacao: 'ativo' })];
      setCasosLigar(listas.flatMap((r) => r.casos));
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível carregar os casos.'));
    } finally {
      setOcupado(null);
    }
  };
  const ligarCaso = (k: Caso) => agir(`caso:${k.id}`, async () => {
    await casosApi.ligarProcesso(k.id, id);
    setCasosLigar(null);
  }, `Processo ligado ao caso ${k.codigo ? `${k.codigo} · ` : ''}${k.titulo}.`);
  const casoId = processo?.caso_id ?? null;

  const eventos = useMemo(() => {
    const q = busca.trim();
    return (an?.linha_do_tempo ?? []).filter((e) => {
      if (filtro === 'relevantes' && !e.relevante) return false;
      if (filtro === 'novos' && !e.nova) return false;
      if ((filtro === 'datajud' || filtro === 'djen') && e.origem !== filtro) return false;
      return contem(q, `${e.nome} ${e.rotulo ?? ''} ${(e.complementos ?? []).join(' ')} ${e.resumo ?? ''} ${e.orgao ?? ''}`);
    });
  }, [an, filtro, busca]);

  const irPara = (e: EventoProcesso) => {
    setFiltro('tudo'); setBusca('');
    const i = (an?.linha_do_tempo ?? []).findIndex((x) => x.origem === e.origem && x.id === e.id);
    if (i >= limite) setLimite(i + 10);
    window.setTimeout(() => {
      const el = document.getElementById(`ev-${e.origem}-${e.id}`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.setAttribute('data-destaque', 'true');
      window.setTimeout(() => el?.removeAttribute('data-destaque'), 1600);
    }, 50);
  };

  if (!an) {
    return (
      <Pagina>
        <Migalha rotulo="Processos" onClick={onVoltar} />
        {erro ? <FalhaAoCarregar oQue="o processo" motivo={erro} onTentar={() => void carregar()} />
          : (
          <>
            <Topo linha={<Osso largura="18ch" />} titulo={<Osso largura="20ch" />} sub={<Osso largura="30ch" />} />
            <div className="k-grade k-g2"><div className="k-grupo"><Blocos linhas={2} /></div><div className="k-grupo"><Blocos linhas={2} /></div></div>
            <div className="k-grupo"><Blocos linhas={4} /></div>
          </>
        )}
        {erro && <Botao onClick={() => void carregar()}>Tentar de novo</Botao>}
      </Pagina>
    );
  }
  // prazo fatal em aberto, na ordem do vencimento; vencido ou de hoje é o vermelho da régua
  const fatais = prazos.dados ? ordenar(prazos.dados.itens.filter((i) => ehFatal(i) && !i.feito), 'proximo', prazos.dados.hoje) : [];
  const prazosUrgentes = fatais.filter((i) => i.data && i.data <= prazos.dados!.hoje).length;
  // já encerrados (cumpridos e perdidos): ficam no histórico do processo
  const encerrados = an.prazos.filter((z) => z.situacao !== 'aberto');
  const irParaDados = (qual: AbaDados) => {
    setAba(qual);
    window.setTimeout(() => document.getElementById('dados-do-processo')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };
  const clientesLigados = processo?.clientes ?? [];
  const podeVerCliente = cargoPode(sessao, 'clientes', 'ver');

  const { processo: p, situacao: s, contagem: c } = an;
  const faseEncerrada = ['transitado', 'baixado', 'arquivado'].includes(s.fase.codigo);

  return (
    <Pagina>
      <Topo
        linha={<>
          <Migalha rotulo="Processos" onClick={onVoltar} />
          <span className="k-suave">·</span>
          <Pilula semPonto>{p.tribunal ? p.tribunal.toUpperCase() : 'Sem DataJud'}</Pilula>
          {p.grau && <Pilula semPonto tom="suave">{p.grau}</Pilula>}
          <Pilula tom={faseEncerrada ? 'suave' : 'azul'}>{s.fase.rotulo}</Pilula>
          <span className="truncate max-w-[520px]">{[p.classe, p.orgao_julgador].filter(Boolean).join(' · ')}</span>
        </>}
        titulo={<span className="tabular-nums">{p.numero_cnj}</span>}
        acoes={<>
          {casoId && onAbrirCaso && <Botao icone={FolderOpen} onClick={() => onAbrirCaso(casoId)}>Caso</Botao>}
          {HORAS_VISIVEIS && casoId && onLancarHoras && cargoPode(sessao, 'financeiro', 'criar') && <Botao icone={Clock3} onClick={() => onLancarHoras(casoId, id)}>Lançar horas</Botao>}
          {processo && !casoId && advogado && (
            <Botao icone={ocupado === 'casos' ? Loader2 : Link2} onClick={() => (casosLigar ? setCasosLigar(null) : void abrirLigarCaso())} disabled={ocupado === 'casos'}>Ligar a caso</Botao>
          )}
          {advogado && processo && <Botao icone={Pencil} onClick={() => setModalEditar(true)}>Editar</Botao>}
          <Botao icone={analisandoIa ? Loader2 : Bot} onClick={() => void analisarComIa()} disabled={analisandoIa}>Analisar com IA</Botao>
          <Botao escuro icone={RefreshCw} onClick={() => void atualizarDataJud()} disabled={disparando || sincronizando || !p.tribunal}
            className={disparando || sincronizando ? '[&_svg]:animate-spin' : ''}>
            {sincronizando ? 'Consultando…' : 'Atualizar DataJud'}
          </Botao>
        </>}
      />

      {casosLigar && !casoId && (
        <Grupo cartao titulo="Ligar a qual caso?" extra={<Botao icone={X} onClick={() => setCasosLigar(null)} aria-label="Fechar" />}>
          {casosLigar.length ? (
            <div className="k-lista">
              {casosLigar.map((k) => (
                <button key={k.id} type="button" className="k-linha k-linha-clicavel w-full text-left" onClick={() => void ligarCaso(k)} disabled={!!ocupado}>
                  {ocupado === `caso:${k.id}` && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span className="k-linha-corpo"><b>{k.codigo ? `${k.codigo} · ` : ''}{k.titulo}</b><small>{k.cliente_nome}</small></span>
                </button>
              ))}
            </div>
          ) : (
            <p className="k-suave">
              {processo?.clientes.length ? 'Nenhum caso aberto para os clientes deste processo. Crie o caso em Clientes › ficha do cliente › Casos.' : 'Nenhum caso aberto no escritório. Crie o caso em Clientes › ficha do cliente › Casos.'}
            </p>
          )}
        </Grupo>
      )}

      {aviso && <Aviso tom="ok" onFechar={() => setAviso(null)}>{aviso}</Aviso>}
      {erro && <Aviso tom="urgente" onFechar={() => setErro(null)}>{erro}</Aviso>}
      {acoes.erro && <Aviso tom="urgente">{acoes.erro}</Aviso>}
      {an.alertas.map((a) => <Aviso key={a} tom="alerta">{a}</Aviso>)}

      <div className="k-grade k-g2">
        <Grupo cartao icone={Users} titulo={clientesLigados.length > 1 ? 'Clientes' : 'Cliente'}>
          {!processo ? <Blocos tipo="texto" linhas={2} /> : clientesLigados.length ? (
            <div className="k-nomes">
              {clientesLigados.map((cl) => (podeVerCliente
                ? <button key={cl.id} type="button" className="k-nome-link" onClick={() => abrirCliente(cl.id)}>{cl.nome}</button>
                : <span key={cl.id} className="k-nome-link">{cl.nome}</span>))}
            </div>
          ) : (
            <>
              <p className="k-proximo-nada">Nenhum cliente ligado a este processo.</p>
              {advogado && <div className="mt-3"><Botao icone={Link2} onClick={() => irParaDados('clientes')}>Ligar cliente</Botao></div>}
            </>
          )}
        </Grupo>
        {juridico && <ProximoPrazo dados={prazos.dados} falha={prazos.falha} onTentar={() => void prazos.carregar()} concluindo={acoes.concluindo}
          onCumprir={(i) => void acoes.cumprir(i)} onAbrir={abrirAfazer} />}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[13px] k-suave">
        <span className="flex items-center gap-2 text-[var(--sl-tinta)]">
          {sincronizando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <span className={`h-2 w-2 rounded-full ${s.monitorado ? 'bg-[var(--sl-tinta)]' : 'bg-[var(--sl-linha)]'}`} />}
          {sincronizando ? 'Consultando o DataJud…' : s.monitorado ? 'Monitorado' : 'Monitoramento desligado'}
        </span>
        <span>consultado {relativo(s.sincronizado_em)}</span>
        <span><b className={`font-medium ${c.novos ? 'text-[var(--sl-tinta)]' : ''}`}>{c.novos}</b> {c.novos === 1 ? 'novo' : 'novos'}</span>
        <span><b className="font-medium text-[var(--sl-tinta)]">{c.relevantes}</b> {c.relevantes === 1 ? 'ato relevante' : 'atos relevantes'}</span>
        <span>{c.andamentos} andamentos · {c.publicacoes} {c.publicacoes === 1 ? 'publicação' : 'publicações'}</span>
        <span>última movimentação {dataBr(s.ultima_movimentacao)}</span>
      </div>

      {juridico && <CronogramaDoProcesso processoId={id} advogado={advogado} />}

      <div className="k-grade k-g-processo">
        {/* linha do tempo */}
        <div className="k-pilha">
          <Grupo icone={ListTree} titulo={<>Linha do tempo <span className="k-suave">({eventos.length})</span></>}
            meio={<Busca valor={busca} onChange={(v) => { setBusca(v); setLimite(POR_PAGINA); }} placeholder="Buscar no andamento…" />}
            extra={c.novos > 0 && juridico ? <Botao icone={CheckCheck} onClick={() => void marcarTudoVisto()} disabled={ocupado === 'tudo'}>Marcar tudo como visto</Botao> : undefined}>
            <Chips opcoes={FILTROS} valor={filtro} onChange={(f) => { setFiltro(f); setLimite(POR_PAGINA); }} />

            {eventos.length === 0 ? (
              <p className="k-vazio">
                {an.linha_do_tempo.length === 0
                  ? sincronizando ? 'Consultando o DataJud… os andamentos aparecem aqui assim que chegarem.' : s.encontrado === false ? 'O DataJud ainda não tem este processo. As publicações do DJEN aparecem aqui quando chegarem.' : 'Nenhum andamento ainda. Clique em “Atualizar DataJud”.'
                  : 'Nada com esse filtro.'}
              </p>
            ) : (
              <ol className="k-tempo">
                {eventos.slice(0, limite).map((e) => (
                  <li key={`${e.origem}-${e.id}`} id={`ev-${e.origem}-${e.id}`} className="k-tempo-ato" data-novo={e.nova}>
                    <div className="k-tempo-topo">
                      <b>{dataBr(e.data)}{e.data_hora ? ` ${horaBr(e.data_hora)}` : ''}</b>
                      <Pilula semPonto tom="suave">{e.origem === 'djen' ? 'DJEN' : 'DataJud'}</Pilula>
                      {e.rotulo && e.relevante && <Pilula semPonto tom={TOM_TIPO[e.tipo ?? '']}>{e.rotulo}</Pilula>}
                      {e.nova && <Pilula tom="azul">novo</Pilula>}
                      {e.tem_prazo && <Pilula semPonto tom="suave">com prazo</Pilula>}
                    </div>
                    <p className="k-tempo-nome">{e.nome}</p>
                    {!!e.complementos?.length && <ul className="k-tempo-mais">{e.complementos.map((x, n) => <li key={n}>• {x}</li>)}</ul>}
                    {e.resumo && <p className="k-tempo-mais line-clamp-4">{e.resumo}</p>}
                    {(e.orgao || e.grau || e.publicacao) && (
                      <p className="k-tempo-rodape">{[e.orgao, e.grau, e.publicacao ? `publicada em ${dataBr(e.publicacao)}` : null].filter(Boolean).join(' · ')}</p>
                    )}
                    {e.prazo_sugerido && !e.tem_prazo && (
                      <p className="k-tempo-sugestao">
                        Prazo sugerido: <b>{e.prazo_sugerido.dias} dias{e.prazo_sugerido.dias_uteis ? ' úteis' : ''}</b> · {e.prazo_sugerido.descricao}. <span className="k-suave">{e.prazo_sugerido.base}</span>
                      </p>
                    )}
                    <div className="k-tempo-acoes">
                      {advogado && e.relevante && !e.tem_prazo && (e.origem === 'djen' || e.prazo_sugerido) && (
                        <Botao icone={CalendarPlus} onClick={() => void criarPrazo(e)} disabled={ocupado === `prazo:${e.origem}:${e.id}`}>Criar prazo sugerido</Botao>
                      )}
                      {e.nova && juridico && (
                        <Botao icone={CheckCircle2} onClick={() => void marcarVisto(e)} disabled={ocupado === `visto:${e.origem}:${e.id}`}>{e.origem === 'djen' ? 'Marcar lida' : 'Marcar visto'}</Botao>
                      )}
                      {e.link && <a href={e.link} target="_blank" rel="noopener noreferrer" className="k-link">Ver publicação <ExternalLink className="w-3.5 h-3.5" /></a>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {eventos.length > limite && <div className="mt-3"><Botao onClick={() => setLimite((l) => l + POR_PAGINA)}>Mostrar mais {Math.min(POR_PAGINA, eventos.length - limite)} de {eventos.length - limite}</Botao></div>}
          </Grupo>

          <section id="dados-do-processo" className="k-grupo k-pilha">
            <Abas opcoes={([['capa', 'Capa e partes', juridico], ['clientes', 'Clientes', true], ['equipe', 'Equipe', juridico]] as const).filter(([, , v]) => v).map(([v, r]) => ({ id: v, rotulo: r }))}
              valor={aba} onChange={setAba} />
            <TrocaSuave chave={aba} className="k-pilha">
              {/* o campo só existe na resposta para quem pode ver o valor */}
              {aba === 'capa' && juridico && processo && processo.valor_causa_centavos !== undefined && (
                <div className="k-linha">
                  <span className="k-linha-corpo">
                    <small>Valor da causa</small>
                    <b className="tabular-nums">{processo.valor_causa_centavos === null ? 'Não preenchido' : reais(processo.valor_causa_centavos)}</b>
                  </span>
                  {advogado && <Botao onClick={() => setModalEditar(true)}>{processo.valor_causa_centavos === null ? 'Preencher' : 'Alterar'}</Botao>}
                </div>
              )}
              {aba === 'capa' && juridico && processo && processo.honorarios_estimados_centavos !== undefined && (
                <HonorariosDoProcesso processo={processo} sessao={sessao} podeEditar={advogado} onAlterado={async () => { await carregar(); }} />
              )}
              {aba === 'capa' && juridico && <SecaoCapa processoId={id} podeEditar={advogado} />}
              {aba === 'clientes' && processo && (
                <div className="k-pilha">
                  <SecaoClientes processo={processo} clientes={clientes} sessao={sessao} onAlterado={() => void tudoDeNovo()} />
                  {advogado && <><div className="k-linha-fina" /><SecaoResumoCliente processoId={id} /></>}
                </div>
              )}
              {aba === 'equipe' && juridico && (
                <div className="k-pilha">
                  <EquipeDoProcesso processoId={id} equipeId={processo?.equipe_id} podeAlterar={advogado} onAlterado={() => void carregar()} />
                  <div className="k-linha-fina" />
                  <SecaoEquipe processoId={id} sessao={sessao} />
                </div>
              )}
            </TrocaSuave>
          </section>
        </div>

        {/* prazos, análise e dados */}
        <aside className="k-pilha">
          {juridico && (
            <section id="prazos-do-processo" className="k-grupo k-pilha">
              <div className="sl-cab k-cab">
                <span className="sl-cab-icone"><CalendarClock className="w-[17px] h-[17px]" strokeWidth={1.7} /></span>
                <h2 className="sl-cab-titulo">Prazos do processo {prazos.dados && <span className="k-suave">({fatais.length})</span>}</h2>
              </div>
              {prazos.falha ? <FalhaAoCarregar oQue="os prazos deste processo" motivo={prazos.falha.motivo} onTentar={() => void prazos.carregar()} />
                : !prazos.dados ? <Blocos linhas={2} />
                  : fatais.length ? <ListaAfazeres itens={fatais} hoje={prazos.dados.hoje} curta concluindo={acoes.concluindo}
                    onCumprir={(i) => void acoes.cumprir(i)} onAbrir={abrirAfazer} />
                    : <p className="k-proximo-nada">Nenhum prazo fatal em aberto.</p>}
              {encerrados.length > 0 && (
                <details className="k-encerrados">
                  <summary><History className="w-3.5 h-3.5" /> Cumpridos e perdidos ({encerrados.length})</summary>
                  <div className="k-lista">
                    {encerrados.map((z) => (
                      <div key={z.id} className="k-linha">
                        <span className="k-linha-corpo"><b>{z.descricao}</b><small>{dataBr(String(z.vencimento).slice(0, 10))}</small></span>
                        <Pilula tom={z.situacao === 'perdido' ? 'urgente' : 'ok'}>{z.situacao === 'perdido' ? 'Perdido' : 'Cumprido'}</Pilula>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}

          <Grupo icone={BellRing} titulo={<>Pede atenção <span className="k-suave">({an.pede_atencao.length})</span></>}>
            {an.pede_atencao.length === 0 ? (prazosUrgentes > 0 ? (
              <p className="k-aviso" data-tom="urgente">{prazosUrgentes === 1 ? '1 prazo vencido ou que vence hoje' : `${prazosUrgentes} prazos vencidos ou que vencem hoje`}: veja em “Prazos do processo”.</p>
            ) : (
              <p className="k-suave">Nenhum andamento ou publicação dos últimos 60 dias pede atenção.</p>
            )) : (
              <div className="k-lista">
                {an.pede_atencao.map((e) => (
                  <button key={`${e.origem}-${e.id}`} type="button" onClick={() => irPara(e)} className="k-linha k-linha-clicavel w-full text-left">
                    <span className="k-linha-corpo">
                      <b>{e.nome}</b>
                      <small>{dataBr(e.data)}{e.rotulo ? ` · ${e.rotulo}` : ''}</small>
                      <small className="k-texto-alerta">{e.motivo}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </Grupo>

          <TrabalhoDoProcesso processoId={id} numeroCnj={processo?.numero_cnj ?? null} juridico={juridico} onMudou={() => { void tudoDeNovo(); onAtualizarResumo?.(); }} />

          <Grupo icone={an.resumo.fonte === 'ia' ? Bot : Sparkles} titulo="Análise"
            extra={<Pilula semPonto tom={an.resumo.fonte === 'ia' ? 'azul' : 'suave'}>{an.resumo.fonte === 'ia' ? `IA${an.resumo.provedor ? ` · ${an.resumo.provedor}` : ''}` : 'Regras do Rito'}</Pilula>}>
            <p className="whitespace-pre-line text-[14px] leading-relaxed">{an.resumo.texto}</p>
            {an.resumo.aviso && <p className="k-tempo-rodape">{an.resumo.aviso}</p>}
            <p className="k-tempo-rodape">A análise aponta; quem decide prazo e estratégia é o advogado. Com IA, a resposta é descartada se trouxer data ou número que não esteja no processo.</p>
          </Grupo>

          <CerebroProcesso processoId={id} />

          {(advogado || consultaAutorizada) && <PerguntarAutos processoId={id} />}

          {juridico && <Peticionar processoId={id} advogado={advogado} aprova={sessao.permissoes.aprova} />}
        </aside>
      </div>

      {acoes.janelas}

      {modalEditar && processo && (
        <ModalEditarProcesso
          processo={processo}
          onFechar={() => setModalEditar(false)}
          onSalvo={(msg) => { setModalEditar(false); setAviso(msg); void carregar(); }}
          onArquivado={(msg) => { setModalEditar(false); onArquivado(msg); }}
        />
      )}
    </Pagina>
  );
}

function Aviso({ tom, children, onFechar }: { tom: 'ok' | 'urgente' | 'alerta'; children: React.ReactNode; onFechar?: () => void }) {
  return (
    <div className="k-aviso k-falha" data-tom={tom} role={tom === 'ok' ? 'status' : 'alert'}>
      {tom !== 'ok' && <AlertTriangle className="w-4 h-4 shrink-0" />}
      <span className="flex-1 min-w-0">{children}</span>
      {onFechar && <button type="button" onClick={onFechar} aria-label="Fechar" className="cursor-pointer"><X className="w-4 h-4" /></button>}
    </div>
  );
}
