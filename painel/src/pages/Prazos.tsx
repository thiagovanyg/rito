// A visão "Calendário" da tela Prazos (mês ou semana), com os mesmos itens e filtros da Lista e do Quadro. Clicar num
// dia mostra o que vence nele; prazo cadastrado pode ser adiado (com motivo) e tem histórico.
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, History, Plus } from 'lucide-react';
import {
  clientesApi, ErroApi, prazosApi, processosApi,
  type Cliente, type HistoricoPrazo, type ProcessoResumo, type SessaoRito,
} from '../lib/api';
import { formatarDataDiaMes, gradeCalendarioMes, somarDiasIso } from '../lib/format';
import { colunaDe, etiquetaDe, type Afazer } from '../lib/afazeres';
import { AvisoErro, Botao, Campo, dataBr, Modal } from '../ui/kit';
import { ListaAfazeres } from '../components/afazeres/Lista';
import { podeReabrir } from '../components/afazeres/Comum';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const POR_DIA = 3;

interface Props {
  sessao: SessaoRito;
  itens: Afazer[];
  /** os mesmos filtros da tela, para os prazos perdidos (que só o calendário mostra) */
  filtro: (i: Afazer) => boolean;
  hoje: string;
  /** prazo a abrir já escolhido */
  inicial: number | null;
  concluindo: Set<string>;
  onCumprir: (i: Afazer) => void;
  onReabrir: (i: Afazer) => Promise<void>;
  onAbrir: (i: Afazer) => void;
  onMudou: () => Promise<void>;
  onVerLista: () => void;
}

const mesDe = (iso: string) => ({ ano: Number(iso.slice(0, 4)), mes: Number(iso.slice(5, 7)) - 1 });
const diaDaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

export function PaginaPrazos({ sessao, itens, filtro, hoje, inicial, concluindo, onCumprir, onReabrir, onAbrir, onMudou, onVerLista }: Props) {
  const [visao, setVisao] = useState<'mes' | 'semana'>('mes');
  const dataDoInicial = () => (inicial ? itens.find((i) => i.prazo_id === inicial)?.data?.slice(0, 10) : undefined);
  const [dia, setDia] = useState(() => dataDoInicial() || hoje);
  const [mes, setMes] = useState(() => mesDe(dia));
  const [perdidos, setPerdidos] = useState<Afazer[]>([]);
  const [semPerdidos, setSemPerdidos] = useState(false);
  const [novo, setNovo] = useState(false);

  // prazos marcados como perdidos não são pendência, mas continuam no calendário
  async function carregarPerdidos() {
    try {
      const r = await prazosApi.listar('perdido', undefined, { porEquipe: true });
      setPerdidos(r.prazos.map((p): Afazer => ({
        chave: `perdido:${p.id}`, tipo: 'prazo', titulo: p.descricao, data: p.vencimento.slice(0, 10), a_conferir: false, feito: false, feito_em: null,
        perdido: true, card_id: null, prazo_id: p.id, tarefa_id: null, quadro: null, fase: null, cumprir: null,
        responsavel: p.responsavel_id && p.responsavel_nome ? { id: p.responsavel_id, nome: p.responsavel_nome } : null,
        cliente: p.cliente_id && p.cliente_nome ? { id: p.cliente_id, nome: p.cliente_nome } : null,
        processo: p.processo_id ? { id: p.processo_id, numero_cnj: p.numero_cnj ?? null } : null,
      })));
      setSemPerdidos(false);
    } catch { setSemPerdidos(true); }
  }
  useEffect(() => { void carregarPerdidos(); }, [itens]);

  function irPara(data: string) { setDia(data); setMes(mesDe(data)); }
  useEffect(() => {
    const data = dataDoInicial();
    if (data) irPara(data);
  }, [inicial]);

  const todos = [...itens, ...perdidos.filter(filtro)];
  const porDia = new Map<string, Afazer[]>();
  for (const i of todos) {
    if (!i.data) continue;
    const k = i.data.slice(0, 10);
    porDia.set(k, [...(porDia.get(k) || []), i]);
  }

  const inicioSemana = somarDiasIso(dia, -diaDaSemana(dia));
  const celulas = visao === 'mes'
    ? gradeCalendarioMes(mes.ano, mes.mes)
    : Array.from({ length: 7 }, (_, n) => { const iso = somarDiasIso(inicioSemana, n); return { iso, dia: Number(iso.slice(8, 10)), mesAtual: true }; });

  // nada fica escondido por causa do mês na tela: atrasado de antes e item sem data são avisados
  const antes = itens.filter((i) => colunaDe(i, hoje) === 'atrasado' && i.data! < celulas[0].iso).sort((a, b) => a.data!.localeCompare(b.data!));
  const semData = itens.filter((i) => !i.feito && !i.data).length;

  function andar(n: number) {
    if (visao === 'semana') { irPara(somarDiasIso(dia, n * 7)); return; }
    const d = new Date(Date.UTC(mes.ano, mes.mes + n, 1));
    setMes({ ano: d.getUTCFullYear(), mes: d.getUTCMonth() });
  }

  const doDia = porDia.get(dia) || [];
  const titulo = visao === 'mes' ? `${MESES[mes.mes]} ${mes.ano}` : `${formatarDataDiaMes(celulas[0].iso)} a ${formatarDataDiaMes(celulas[6].iso)}`;

  return (
    <>
      {antes.length > 0 && (
        <div className="k-aviso" data-tom="urgente" role="status">
          <span>{antes.length === 1 ? 'Há 1 item atrasado antes deste período.' : `Há ${antes.length} itens atrasados antes deste período.`}</span>
          <button type="button" className="k-falha-botao" onClick={() => irPara(antes[0].data!.slice(0, 10))}>Ir ao mais antigo</button>
        </div>
      )}
      {semData > 0 && (
        <div className="k-aviso">
          <span>{semData === 1 ? '1 item sem data não aparece no calendário.' : `${semData} itens sem data não aparecem no calendário.`}</span>
          <button type="button" className="k-falha-botao" onClick={onVerLista}>Ver na lista</button>
        </div>
      )}
      {semPerdidos && <div className="k-aviso" data-tom="alerta">Não consegui carregar os prazos perdidos.</div>}

      <div className="k-cal">
        <section className="k-cartao k-cal-grade">
          <div className="k-cal-topo">
            <button type="button" className="sl-icone-btn" onClick={() => andar(-1)} aria-label={visao === 'mes' ? 'Mês anterior' : 'Semana anterior'}><ChevronLeft className="w-4 h-4" /></button>
            <button type="button" className="sl-icone-btn" onClick={() => andar(1)} aria-label={visao === 'mes' ? 'Próximo mês' : 'Próxima semana'}><ChevronRight className="w-4 h-4" /></button>
            <h2>{titulo}</h2>
            <Botao onClick={() => irPara(hoje)}>Hoje</Botao>
            <nav className="k-abas" aria-label="Mês ou semana">
              <button type="button" data-ativo={visao === 'mes'} aria-pressed={visao === 'mes'} onClick={() => { setVisao('mes'); setMes(mesDe(dia)); }}>Mês</button>
              <button type="button" data-ativo={visao === 'semana'} aria-pressed={visao === 'semana'} onClick={() => setVisao('semana')}>Semana</button>
            </nav>
            {sessao.permissoes.advogado && <Botao escuro icone={Plus} onClick={() => setNovo(true)}>Novo prazo</Botao>}
          </div>

          <div className="k-cal-dias" data-visao={visao}>
            {visao === 'mes' && SEMANA.map((s) => <div key={s} className="k-cal-semana">{s}</div>)}
            {celulas.map((c) => {
              const lista = porDia.get(c.iso) || [];
              const limite = visao === 'mes' ? POR_DIA : lista.length;
              return (
                <div key={c.iso} className="k-cal-dia" data-fora={!c.mesAtual} data-hoje={c.iso === hoje} data-escolhido={c.iso === dia}>
                  <button type="button" className="k-cal-numero" aria-label={`${dataBr(c.iso)}: ${lista.length} itens`} aria-pressed={c.iso === dia} onClick={() => setDia(c.iso)}>
                    {visao === 'semana' && <span>{SEMANA[diaDaSemana(c.iso)]}</span>}{c.dia}
                  </button>
                  {lista.slice(0, limite).map((i) => {
                    const e = etiquetaDe(i, hoje);
                    return (
                      <button key={i.chave} type="button" className="k-cal-item" data-cor={e.cor} data-feito={i.feito} title={`${e.completo}: ${i.titulo}`} onClick={() => setDia(c.iso)}>
                        {i.titulo}
                      </button>
                    );
                  })}
                  {lista.length > limite && <button type="button" className="k-cal-mais" onClick={() => setDia(c.iso)}>+{lista.length - limite} mais</button>}
                </div>
              );
            })}
          </div>

          <p className="k-cal-legenda" aria-label="O que cada cor quer dizer">
            {([['vermelho', 'atrasado ou hoje'], ['laranja', 'amanhã'], ['amarelo', 'em 2 ou 3 dias'], ['neutro', 'em mais de 3 dias'], ['verde', 'feito']] as const)
              .map(([cor, texto]) => <span key={cor}><i data-cor={cor} />{texto}</span>)}
          </p>
        </section>

        <aside className="k-tabela-caixa k-cal-lado" aria-label={`O que vence em ${dataBr(dia)}`}>
          <h2>{dia === hoje ? `Hoje, ${formatarDataDiaMes(dia)}` : dataBr(dia)}</h2>
          {doDia.length ? (
            <ListaAfazeres itens={doDia} hoje={hoje} curta concluindo={concluindo} onCumprir={onCumprir} onAbrir={onAbrir} onReabrir={(i) => void onReabrir(i).then(carregarPerdidos)} podeReabrir={podeReabrir(sessao)}
              extra={(i) => (i.prazo_id ? <DoPrazo item={i} podeAdiar={sessao.permissoes.advogado && !i.feito && !i.perdido} aberto={i.prazo_id === inicial} onMudou={onMudou} /> : null)} />
          ) : <p className="k-coluna-nada">Nada neste dia</p>}
        </aside>
      </div>

      {novo && <NovoPrazo hoje={hoje} onFechar={() => setNovo(false)} onCriado={async (vencimento) => { setNovo(false); irPara(vencimento); await onMudou(); }} />}
    </>
  );
}

/** Adiar (com motivo) e histórico de um prazo cadastrado. */
function DoPrazo({ item, podeAdiar, aberto, onMudou }: { item: Afazer; podeAdiar: boolean; aberto: boolean; onMudou: () => Promise<void> }) {
  const [vendo, setVendo] = useState(aberto);
  const [historico, setHistorico] = useState<HistoricoPrazo[] | null | 'falhou'>(null);
  const [data, setData] = useState(() => somarDiasIso(item.data || '', 3));
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const id = item.prazo_id!;

  useEffect(() => {
    if (!vendo) return;
    prazosApi.historico(id).then((r) => setHistorico(r.historico)).catch(() => setHistorico('falhou'));
  }, [vendo, id, item.data]);

  async function adiar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro('');
    try {
      await prazosApi.adiar(id, data, motivo.trim());
      setMotivo('');
      await onMudou();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível adiar o prazo.');
    } finally { setSalvando(false); }
  }

  return (
    <div className="k-cal-do-prazo">
      <button type="button" className="k-reabrir" aria-expanded={vendo} onClick={() => setVendo((v) => !v)}>
        <History className="w-4 h-4" />{podeAdiar ? 'Adiar ou ver histórico' : 'Ver histórico'}
      </button>
      {vendo && (
        <>
          {podeAdiar && (
            <form className="k-form" onSubmit={adiar}>
              {erro && <AvisoErro texto={erro} />}
              <Campo rotulo="Nova data do prazo"><input className="k-input" type="date" required value={data} onChange={(e) => setData(e.target.value)} /></Campo>
              <Campo rotulo="Motivo"><input className="k-input" required value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: suspensão de expediente" /></Campo>
              <Botao escuro type="submit" disabled={salvando}>{salvando ? 'Salvando…' : 'Adiar o prazo'}</Botao>
            </form>
          )}
          {historico === 'falhou' ? <p className="k-suave">Não consegui carregar o histórico.</p>
            : historico === null ? <p className="k-suave">Carregando…</p>
              : historico.length === 0 ? <p className="k-suave">Sem adiamentos registrados.</p>
                : (
                  <ul>
                    {historico.map((h, n) => (
                      <li key={n}><b>{formatarDataDiaMes(h.vencimento_antes)} → {formatarDataDiaMes(h.vencimento_depois)}</b> {h.motivo} <small>{h.usuario || 'Equipe'}</small></li>
                    ))}
                  </ul>
                )}
        </>
      )}
    </div>
  );
}

function NovoPrazo({ hoje, onFechar, onCriado }: { hoje: string; onFechar: () => void; onCriado: (vencimento: string) => Promise<void> }) {
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [listas, setListas] = useState<'carregando' | 'ok' | 'falhou'>('carregando');
  const [descricao, setDescricao] = useState('');
  const [processoId, setProcessoId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [modo, setModo] = useState<'fixa' | 'calcular'>('fixa');
  const [vencimento, setVencimento] = useState(() => somarDiasIso(hoje, 1));
  const [inicio, setInicio] = useState(hoje);
  const [dias, setDias] = useState('15');
  const [uteis, setUteis] = useState(true);
  const [previa, setPrevia] = useState<{ vencimento: string; observacao: string } | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    Promise.all([processosApi.listar(), clientesApi.listar()])
      .then(([p, c]) => { setProcessos(p.processos); setClientes(c.clientes); setListas('ok'); })
      .catch(() => setListas('falhou'));
  }, []);
  useEffect(() => { setPrevia(null); }, [inicio, dias, uteis]);

  async function calcular() {
    const n = Number(dias);
    if (!inicio || !n || n <= 0) return;
    setErro('');
    try { setPrevia(await prazosApi.calcular({ inicio, dias: n, dias_uteis: uteis })); }
    catch (err) { setErro(err instanceof ErroApi ? err.message : 'Não foi possível calcular o vencimento.'); }
  }

  async function criar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro('');
    try {
      const r = await prazosApi.criar({
        descricao,
        processo_id: processoId ? Number(processoId) : undefined,
        cliente_id: clienteId ? Number(clienteId) : undefined,
        ...(modo === 'fixa' ? { vencimento } : { inicio, dias: Number(dias), dias_uteis: uteis }),
      });
      await onCriado(r.prazo.vencimento.slice(0, 10));
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível criar o prazo.');
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Novo prazo" sub="Prazo fatal, ligado a um processo ou cliente." onFechar={onFechar} largura={560}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" form="novo-prazo" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar prazo'}</Botao></>}>
      <form id="novo-prazo" className="k-form" onSubmit={criar}>
        {erro && <AvisoErro texto={erro} />}
        {listas === 'falhou' && <AvisoErro texto="Não consegui carregar os processos e clientes. O prazo seria criado sem vínculo." />}
        <Campo rotulo="Descrição"><input className="k-input" required autoFocus value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Protocolar contestação" /></Campo>
        <Campo rotulo="Processo (opcional)">
          <select value={processoId} onChange={(e) => setProcessoId(e.target.value)} disabled={listas !== 'ok'}>
            <option value="">{listas === 'carregando' ? 'Carregando…' : 'Sem processo'}</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Cliente (opcional)">
          <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} disabled={listas !== 'ok'}>
            <option value="">{listas === 'carregando' ? 'Carregando…' : 'Sem cliente'}</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <nav className="k-abas" aria-label="Como informar a data">
          <button type="button" data-ativo={modo === 'fixa'} aria-pressed={modo === 'fixa'} onClick={() => setModo('fixa')}>Data certa</button>
          <button type="button" data-ativo={modo === 'calcular'} aria-pressed={modo === 'calcular'} onClick={() => setModo('calcular')}>Contar dias</button>
        </nav>
        {modo === 'fixa' ? (
          <Campo rotulo="Vencimento"><input className="k-input" type="date" required value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
        ) : (
          <>
            <Campo rotulo="Publicação ou início"><input className="k-input" type="date" required value={inicio} onChange={(e) => setInicio(e.target.value)} /></Campo>
            <Campo rotulo="Quantos dias"><input className="k-input" type="number" min={1} max={365} required value={dias} onChange={(e) => setDias(e.target.value)} /></Campo>
            <label className="k-marcar"><input type="checkbox" checked={uteis} onChange={(e) => setUteis(e.target.checked)} />Contar só dias úteis (CPC)</label>
            <Botao onClick={() => void calcular()}>Calcular prévia</Botao>
            {previa && <div className="k-aviso" data-tom="alerta" role="status"><span>Vencimento estimado: <b>{dataBr(previa.vencimento)}</b>. {previa.observacao}</span></div>}
          </>
        )}
      </form>
    </Modal>
  );
}
