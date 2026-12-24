// PRA FAZER — prazos abertos, intimações novas e petições a protocolar numa lista só.
// O calendário de prazos é outra forma de ver a mesma coisa (botão Lista | Calendário).
// Regra: o que não carregou aparece como falha, nunca como lista vazia ("Nada pendente").
import { semaforoPorDias, type TomPilula } from '../lib/semaforo';
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CalendarClock, Check, Gavel, ListChecks, Lock, RotateCcw, Send } from 'lucide-react';
import { ErroApi, prazosApi, type Prazo, type SessaoRito } from '../lib/api';
import { intimacoesApi, type IntimacaoResumo } from '../lib/api-intimacoes';
import { peticoesApi, type Peticao } from '../lib/api-peticoes';
import { diffDiasIso, hojeIso, somarDiasIso } from '../lib/format';
import { Busca, Chips, dataBr, FalhaAoCarregar, Grupo, Pagina, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';
import { AvisoDesfazer, type PrazoMudado } from '../components/AvisoDesfazer';
import { PaginaPrazos } from './Prazos';

type Tipo = 'prazo' | 'intimacao' | 'peticao';
type Fonte = Tipo | 'cumprido';
interface Item {
  chave: string;
  tipo: Tipo;
  id: number;
  processo_id: number | null;
  data: string;
  titulo: string;
  sub: string;
  situacao: { rotulo: string; tom?: TomPilula; completo?: string };
  ordem: string;
  cumprido?: boolean;
}

const NOMES: Record<Fonte, string> = { prazo: 'os prazos', intimacao: 'as intimações', peticao: 'as petições', cumprido: 'os prazos cumpridos' };

const ir = (secao: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: secao }));
/** abre o processo na tela de Processos (?processo=ID) */
function abrirProcesso(id: number) {
  const url = new URL(window.location.href);
  url.searchParams.set('processo', String(id));
  window.history.replaceState(null, '', url);
  ir('processos');
}

export function PaginaPraFazer({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  const advogado = sessao.permissoes.advogado;
  const juridico = sessao.permissoes.juridico;
  const [vista, setVista] = useState<'lista' | 'calendario'>('lista');
  const [filtro, setFiltro] = useState<'tudo' | Fonte>('tudo');
  const [busca, setBusca] = useState('');
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [cumpridos, setCumpridos] = useState<Prazo[]>([]);
  const [intimacoes, setIntimacoes] = useState<IntimacaoResumo[]>([]);
  const [peticoes, setPeticoes] = useState<Peticao[]>([]);
  // o que não carregou; motivo = recusa da API por falta de acesso
  const [falhas, setFalhas] = useState<Partial<Record<Fonte, { motivo: string | null }>>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [desfazer, setDesfazer] = useState<PrazoMudado | null>(null);

  async function carregar() {
    const [z, c, i, t] = await Promise.allSettled([
      prazosApi.listar('aberto', undefined, { porEquipe: true }).then((r) => r.prazos),
      prazosApi.listar('cumprido', undefined, { porEquipe: true }).then((r) => r.prazos),
      intimacoesApi.listar({ novas: true, limite: 200 }).then((r) => r.intimacoes.filter((x) => !x.cancelada)),
      peticoesApi.fila().then((r) => r.peticoes.filter((x) => x.situacao !== 'protocolada')),
    ]);
    const novas: Partial<Record<Fonte, { motivo: string | null }>> = {};
    const ler = <T,>(fonte: Fonte, r: PromiseSettledResult<T[]>): T[] => {
      if (r.status === 'fulfilled') return r.value;
      novas[fonte] = { motivo: r.reason instanceof ErroApi && r.reason.status === 403 ? r.reason.message : null };
      return [];
    };
    const limite = somarDiasIso(hojeIso(), -30);
    setPrazos(ler('prazo', z));
    setCumpridos(ler('cumprido', c).filter((x) => String(x.cumprido_em || '').slice(0, 10) >= limite));
    setIntimacoes(ler('intimacao', i));
    setPeticoes(ler('peticao', t));
    setFalhas(novas);
    setCarregando(false);
  }
  useEffect(() => { if (juridico) void carregar(); }, [juridico]);
  const tentarDeNovo = () => { setCarregando(true); void carregar(); };
  const depoisDeMudar = async () => { await carregar(); onAtualizarResumo?.(); };

  async function cumprir(id: number, descricao: string) {
    setErro(null);
    try { await prazosApi.cumprir(id); setDesfazer({ id, descricao, acao: 'cumprido' }); await depoisDeMudar(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível cumprir o prazo.'); }
  }
  async function reabrir(id: number, descricao: string) {
    setErro(null);
    try { await prazosApi.reabrir(id); setDesfazer({ id, descricao, acao: 'reaberto' }); await depoisDeMudar(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível reabrir o prazo.'); }
  }
  async function marcarLida(id: number) {
    try { await intimacoesApi.marcarLida(id); await depoisDeMudar(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível marcar como lida.'); }
  }

  if (!juridico) {
    return (
      <Pagina>
        <Topo titulo="Pra fazer" />
        <div className="k-tabela-caixa">
          <Vazio icone={Lock} titulo="Seu acesso não inclui prazos">Prazos, publicações e petições são vistos pela equipe jurídica. Peça a um advogado.</Vazio>
        </div>
      </Pagina>
    );
  }

  const hoje = hojeIso();
  const prazoItem = (z: Prazo): Omit<Item, 'situacao' | 'ordem'> => ({
    chave: `prazo-${z.id}`, tipo: 'prazo', id: z.id, processo_id: z.processo_id, data: z.vencimento,
    titulo: z.descricao, sub: [z.numero_cnj, z.cliente_nome, z.responsavel_nome].filter(Boolean).join(' · '),
  });
  const itens: Item[] = [
    ...prazos.map((z): Item => {
      const sem = semaforoPorDias(diffDiasIso(z.vencimento));
      return { ...prazoItem(z), ordem: z.vencimento, situacao: { rotulo: sem.rotulo, tom: sem.tom, completo: sem.completo } };
    }),
    ...intimacoes.map((i): Item => ({
      chave: `int-${i.id}`, tipo: 'intimacao', id: i.id, processo_id: i.processo_id, data: (i.data_disponibilizacao || '').slice(0, 10),
      ordem: (i.data_disponibilizacao || '').slice(0, 10),
      titulo: i.resumo || i.tipo_comunicacao || 'Intimação', sub: [i.numero_cnj, i.sigla_tribunal, i.nome_orgao].filter(Boolean).join(' · '),
      situacao: { rotulo: i.tem_prazo ? 'Nova · com prazo' : 'Nova', tom: 'alerta' },
    })),
    ...peticoes.map((t): Item => ({
      chave: `pet-${t.id}`, tipo: 'peticao', id: t.id, processo_id: t.processo_id, data: (t.enviado_em || t.criado_em || '').slice(0, 10),
      ordem: t.prazo?.vencimento || (t.criado_em || '').slice(0, 10),
      titulo: t.titulo, sub: [t.numero_cnj, t.tribunal?.toUpperCase(), t.mensagem].filter(Boolean).join(' · '),
      situacao: t.situacao === 'recusada' ? { rotulo: 'Recusada', tom: 'urgente' } : t.situacao === 'incerta' ? { rotulo: 'Conferir no PJe', tom: 'alerta' } : { rotulo: 'A protocolar', tom: t.aprovacao ? 'azul' : undefined },
    })),
  ].sort((x, y) => x.ordem.localeCompare(y.ordem));
  // cumpridos: o mais recente primeiro (a API já devolve assim), para achar o que acabou de ser marcado
  const feitos: Item[] = cumpridos.map((z): Item => ({
    ...prazoItem(z), chave: `feito-${z.id}`, cumprido: true, ordem: String(z.cumprido_em || ''),
    sub: [z.cumprido_em ? `cumprido em ${dataBr(String(z.cumprido_em).slice(0, 10))}` : '', prazoItem(z).sub].filter(Boolean).join(' · '),
    situacao: { rotulo: 'Cumprido', tom: 'ok' },
  }));

  const termo = busca.trim().toLowerCase();
  const base = filtro === 'cumprido' ? feitos : itens.filter((f) => filtro === 'tudo' || f.tipo === filtro);
  const visiveis = base.filter((f) => !termo || `${f.titulo} ${f.sub}`.toLowerCase().includes(termo));
  const comFalha = (filtro === 'tudo' ? (['prazo', 'intimacao', 'peticao'] as Fonte[]) : [filtro]).filter((f) => falhas[f]);
  const atrasados = prazos.filter((z) => z.vencimento < hoje).length;
  const qtd = (fontes: Fonte[], n: number) => (carregando || fontes.some((f) => falhas[f]) ? undefined : n);

  const colunas: Coluna<Item>[] = [
    { id: 'quando', titulo: 'Quando', largura: 130, celula: (f) => <Pilula tom={f.situacao.tom} completo={f.situacao.completo}>{f.situacao.rotulo}</Pilula> },
    { id: 'item', titulo: 'O que fazer', celula: (f) => {
      const I = f.tipo === 'prazo' ? CalendarClock : f.tipo === 'intimacao' ? Gavel : Send;
      return (
        <div className="k-celula-nome">
          <I className="w-4 h-4 shrink-0 k-suave" strokeWidth={1.7} />
          <div className="min-w-0 max-w-[560px]"><b>{f.titulo}</b><small>{f.sub || '—'}</small></div>
        </div>
      );
    } },
    { id: 'data', titulo: filtro === 'cumprido' ? 'Vencimento' : 'Data', celula: (f) => <span className="tabular-nums k-suave">{dataBr(f.data)}</span> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (f) => (
      <div className="flex gap-1.5 justify-end">
        {f.tipo === 'prazo' && advogado && !f.cumprido && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void cumprir(f.id, f.titulo)}><Check className="w-3.5 h-3.5" /> Cumprir</button>}
        {f.cumprido && advogado && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void reabrir(f.id, f.titulo)}><RotateCcw className="w-3.5 h-3.5" /> Reabrir</button>}
        {f.tipo === 'intimacao' && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void marcarLida(f.id)}><Check className="w-3.5 h-3.5" /> Lida</button>}
        {f.processo_id
          ? <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => abrirProcesso(f.processo_id!)}>Processo <ArrowRight className="w-3.5 h-3.5" /></button>
          : <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => (f.tipo === 'prazo' ? setVista('calendario') : ir(f.tipo === 'intimacao' ? 'intimacoes' : 'pecas'))}>Ver <ArrowRight className="w-3.5 h-3.5" /></button>}
      </div>
    ) },
  ];

  return (
    <Pagina>
      <Topo
        titulo="Pra fazer"
        lado={atrasados > 0 ? <Pilula tom="urgente">{atrasados === 1 ? '1 prazo atrasado' : `${atrasados} prazos atrasados`}</Pilula> : undefined}
        acoes={
          <nav className="k-abas" aria-label="Como ver">
            <button type="button" data-ativo={vista === 'lista'} onClick={() => setVista('lista')}>Lista</button>
            <button type="button" data-ativo={vista === 'calendario'} onClick={() => setVista('calendario')}>Calendário</button>
          </nav>
        }
      />
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      {vista === 'calendario' ? (
        <PaginaPrazos sessao={sessao} buscaGlobal="" onAtualizarResumo={() => { void depoisDeMudar(); }} embutida />
      ) : (
        <>
          <Grupo pasta icone={ListChecks} titulo="O que fazer" meio={<Busca valor={busca} onChange={setBusca} placeholder="Processo, cliente ou assunto" />} extra={
            <Chips valor={filtro} onChange={setFiltro} opcoes={[
              { id: 'tudo', rotulo: 'Tudo', qtd: qtd(['prazo', 'intimacao', 'peticao'], itens.length) },
              { id: 'prazo', rotulo: 'Prazos', qtd: qtd(['prazo'], prazos.length) },
              { id: 'intimacao', rotulo: 'Intimações', qtd: qtd(['intimacao'], intimacoes.length) },
              { id: 'peticao', rotulo: 'Petições', qtd: qtd(['peticao'], peticoes.length) },
              { id: 'cumprido', rotulo: 'Cumpridos (30 dias)', qtd: qtd(['cumprido'], feitos.length) },
            ]} />
          }>
            {carregando ? <div className="k-tabela-caixa"><div className="k-vazio">Carregando…</div></div> : (
              <>
                {comFalha.map((f) => <FalhaAoCarregar key={f} oQue={NOMES[f]} motivo={falhas[f]?.motivo} onTentar={tentarDeNovo} />)}
                {(comFalha.length === 0 || visiveis.length > 0) && (
                  <Tabela colunas={colunas} linhas={visiveis} chave={(f) => f.chave} porPagina={15} reiniciarCom={filtro + termo} rotulo="itens"
                    vazio={termo ? <Vazio titulo="Nada encontrado">Nenhum item com “{busca.trim()}”.</Vazio>
                      : filtro === 'cumprido' ? <Vazio icone={Check} titulo="Nenhum prazo cumprido nos últimos 30 dias" />
                        : <Vazio icone={Check} titulo="Nada pendente">Sem prazo aberto, intimação nova ou petição esperando.</Vazio>} />
                )}
              </>
            )}
          </Grupo>
        </>
      )}
      {desfazer && <AvisoDesfazer key={`${desfazer.acao}-${desfazer.id}`} prazo={desfazer} onDesfeito={() => { void depoisDeMudar(); }} onFechar={() => setDesfazer(null)} />}
    </Pagina>
  );
}
