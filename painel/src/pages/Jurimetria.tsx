import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CalendarClock,
  Clock,
  Coins,
  Gauge,
  Landmark,
  Lock,
  PauseCircle,
  RefreshCw,
  Users,
} from 'lucide-react';
import { ErroApi, falhaDe, jurimetriaApi, type Jurimetria } from '../lib/api';
import { dataDoMomento } from '../lib/format';
import { useDestinos } from '../components/Destinos';
import { Botao, Grupo, Topo, type CorNumero, EsqueletoPainel, FalhaAoCarregar, Osso } from '../ui/kit';

const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const inteiro = new Intl.NumberFormat('pt-BR');
const dinheiro = (v: number | null | undefined) => (v === null || v === undefined ? '—' : real.format(v));
const numero = (v: number | null | undefined) => (v === null || v === undefined ? '—' : inteiro.format(v));
const diasTexto = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${inteiro.format(v)} ${v === 1 ? 'dia' : 'dias'}`);

// --- blocos visuais ---

function Cartao({ icone, rotulo, valor, detalhe, tom = 'neutro', cor, onAbrir }: {
  icone: ReactNode;
  rotulo: string;
  valor: string;
  detalhe?: string;
  tom?: 'neutro' | 'bom' | 'alerta' | 'critico';
  cor?: CorNumero;
  onAbrir?: () => void;
}) {
  const T = onAbrir ? 'button' : 'div';
  return (
    <T className="k-kpi" data-numero={cor} data-tom={tom === 'critico' ? 'urgente' : tom === 'alerta' ? 'alerta' : tom === 'bom' ? 'azul' : undefined} {...(onAbrir ? { type: 'button', onClick: onAbrir } : {})}>
      <div className="k-kpi-cab"><span className="sl-mini-icone">{icone}</span><span className="truncate">{rotulo}</span></div>
      <div className="k-kpi-valor">{valor}</div>
      {detalhe && <div className="k-kpi-nota">{detalhe}</div>}
    </T>
  );
}

function Secao({ titulo, icone, children, vazio, onAbrir }: {
  titulo: string;
  icone: ComponentType<{ className?: string }>;
  children: ReactNode;
  vazio?: boolean;
  onAbrir?: () => void;
}) {
  return (
    <Grupo cartao titulo={titulo} icone={icone} onAbrir={onAbrir}>
      <div className="mt-4">
        {vazio ? <p className="text-[13px] k-suave">Sem dados ainda.</p> : children}
      </div>
    </Grupo>
  );
}

// lista de barras: rótulo + valor + barra proporcional ao maior
function BarraLista({ itens }: { itens: Array<{ chave: string; rotulo: ReactNode; valor: number; sufixo?: string }> }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  return (
    <ul className="space-y-2.5">
      {itens.map((i) => (
        <li key={i.chave}>
          <div className="flex items-baseline justify-between gap-3 text-[13px]">
            <span className="text-apoio truncate">{i.rotulo}</span>
            <span className="font-semibold text-tinta tabular-nums shrink-0">
              {inteiro.format(i.valor)}
              {i.sufixo}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-recuo overflow-hidden">
            <div className="h-full rounded-full bg-botao" style={{ width: `${(i.valor / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PaginaJurimetria() {
  const { para } = useDestinos();
  const [dados, setDados] = useState<Jurimetria | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    setCarregando(true);
    try {
      setDados(await jurimetriaApi.carregar());
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar a jurimetria.');
      setRecusa(falhaDe(err).motivo);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  if (carregando && !dados) {
    return (
      <div className="space-y-6">
        <Topo titulo="Jurimetria" sub={<Osso largura="60ch" />} acoes={<Botao icone={RefreshCw} disabled>Atualizar</Botao>} />
        <EsqueletoPainel paineis={4} />
      </div>
    );
  }
  if (erro && !dados) {
    return (
      <div className="space-y-6">
        <Topo titulo="Jurimetria" />
        <FalhaAoCarregar oQue="a jurimetria" motivo={recusa} onTentar={() => void carregar()} />
      </div>
    );
  }
  if (!dados) return null;

  const { volume, valor_causa, prazos, tempo, clientes, parados } = dados;
  const nomeClasse = (c: number | null) => (c === null ? 'Sem classe' : `Classe ${c}`);

  return (
    <div className="space-y-6">
      <Topo
        titulo="Jurimetria"
        sub={`Números agregados da carteira, sem nome, CPF ou detalhe de processo. Atualizado em ${dataDoMomento(dados.gerado_em)}.`}
        acoes={<Botao icone={RefreshCw} onClick={() => void carregar()} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>}
      />

      {/* indicadores principais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Cartao
          icone={<BarChart3 className="w-4 h-4" />}
          rotulo="Processos"
          valor={numero(volume.n)}
          cor="azul"
          onAbrir={para('processos')}
          detalhe={`${numero(volume.ativos)} ativos · ${numero(volume.arquivados)} arquivados`}
        />
        <Cartao
          icone={<Coins className="w-4 h-4" />}
          rotulo="Valor da carteira"
          valor={dinheiro(valor_causa.total)}
          cor={valor_causa.total ? 'verde' : undefined}
          onAbrir={para('processos')}
          detalhe={valor_causa.com_valor ? `mediana ${dinheiro(valor_causa.valor_mediana)} · ${numero(valor_causa.com_valor)} com valor` : 'nenhum processo com valor da causa'}
        />
        <Cartao
          icone={<Gauge className="w-4 h-4" />}
          rotulo="Prazos em dia"
          onAbrir={para('prazos', 'cumpridos')}
          valor={prazos.pct_no_prazo === null ? '—' : `${prazos.pct_no_prazo.toLocaleString('pt-BR')}%`}
          detalhe={prazos.pct_no_prazo === null ? `sem prazo para medir ainda. ${prazos.em_dia.definicao}`
            : `${prazos.em_dia.abaixo_da_meta ? 'abaixo da meta' : 'meta'} de ${prazos.em_dia.meta}% · ${numero(prazos.em_dia.no_prazo)} de ${numero(prazos.em_dia.total)}. ${prazos.em_dia.definicao}`}
          tom={prazos.pct_no_prazo === null ? 'neutro' : prazos.em_dia.abaixo_da_meta ? 'alerta' : 'bom'}
        />
        <Cartao
          icone={<PauseCircle className="w-4 h-4" />}
          rotulo="Parados"
          valor={numero(parados.n)}
          cor={parados.n ? 'amarelo' : undefined}
          onAbrir={para('processos', 'parados')}
          detalhe={`ativos sem andamento há +${parados.dias} dias`}
          tom={parados.n > 0 ? 'alerta' : 'neutro'}
        />
        <Cartao
          icone={<CalendarClock className="w-4 h-4" />}
          rotulo="A vencer em 7 dias"
          valor={numero(prazos.a_vencer_7)}
          cor={prazos.a_vencer_7 ? 'amarelo' : undefined}
          onAbrir={para('prazos', 'ate7')}
          detalhe="prazos abertos"
          tom={prazos.a_vencer_7 > 0 ? 'alerta' : 'neutro'}
        />
        <Cartao
          icone={<CalendarClock className="w-4 h-4" />}
          rotulo="A vencer em 30 dias"
          valor={numero(prazos.a_vencer_30)}
          cor="azul"
          onAbrir={para('prazos', 'ate30')}
          detalhe="prazos abertos"
          tom={prazos.a_vencer_30 > 0 ? 'bom' : 'neutro'}
        />
        <Cartao
          icone={<Clock className="w-4 h-4" />}
          rotulo="Idade média (ativos)"
          valor={diasTexto(tempo.idade_media_dias_ativos)}
          cor="azul"
          onAbrir={para('processos')}
          detalhe="desde o ajuizamento"
        />
        <Cartao
          icone={<Archive className="w-4 h-4" />}
          rotulo="Tempo até arquivar"
          valor={diasTexto(tempo.tempo_medio_dias_arquivamento)}
          cor={tempo.tempo_medio_dias_arquivamento != null ? 'azul' : undefined}
          onAbrir={para('processos')}
          detalhe="média dos arquivados"
        />
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <Secao titulo="Processos por tribunal" onAbrir={para('processos')} icone={Landmark} vazio={!volume.por_tribunal.length}>
          <BarraLista
            itens={volume.por_tribunal.map((t) => ({
              chave: t.tribunal,
              rotulo: (
                <span className="uppercase font-medium">
                  {String(t.tribunal).toUpperCase()} <span className="text-apoio normal-case">({numero(t.ativos)} {t.ativos === 1 ? 'ativo' : 'ativos'})</span>
                </span>
              ),
              valor: t.n,
            }))}
          />
        </Secao>

        <Secao titulo="Processos por classe (código CNJ)" onAbrir={para('processos')} icone={BarChart3} vazio={!volume.por_classe.length}>
          <BarraLista
            itens={volume.por_classe.map((c) => ({
              chave: String(c.classe_codigo),
              rotulo: nomeClasse(c.classe_codigo),
              valor: c.n,
            }))}
          />
        </Secao>

        {volume.por_area.length > 0 && (
          <Secao titulo="Processos por área" onAbrir={para('processos')} icone={BarChart3}>
            <BarraLista
              itens={volume.por_area.map((a) => ({ chave: a.area, rotulo: a.area, valor: a.n }))}
            />
          </Secao>
        )}

        <Secao titulo="Valor da causa por tribunal" onAbrir={para('processos')} icone={Coins} vazio={!valor_causa.por_tribunal.length}>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-apoio">
                  <th className="font-medium pb-2">Tribunal</th>
                  <th className="font-medium pb-2 text-right">Total</th>
                  <th className="font-medium pb-2 text-right">Mediana</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linha">
                {valor_causa.por_tribunal.map((t) => (
                  <tr key={t.tribunal}>
                    <td className="py-2 font-medium text-apoio">{String(t.tribunal).toUpperCase()}</td>
                    <td className="py-2 text-right font-semibold text-tinta tabular-nums">{dinheiro(t.total)}</td>
                    <td className="py-2 text-right text-apoio tabular-nums">{dinheiro(t.valor_mediana)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Secao>

        <Secao titulo="Concentração por nº de processos" onAbrir={para('clientes')} icone={Users} vazio={!clientes.por_processos.top.length}>
          <p className="text-[13px] text-apoio mb-3">
            {numero(clientes.com_processo)} clientes com processo. O topo {clientes.por_processos.top.length} concentra{' '}
            <strong className="text-tinta">{inteiro.format(clientes.por_processos.parcela_top)}%</strong> dos
            vínculos. Clientes anônimos (sem identificação).
          </p>
          <BarraLista
            itens={clientes.por_processos.top.map((c) => ({
              chave: `p${c.posicao}`,
              rotulo: `Cliente #${c.posicao}`,
              valor: c.n,
              sufixo: ` (${inteiro.format(c.parcela)}%)`,
            }))}
          />
        </Secao>

        <Secao titulo="Concentração por valor da causa" onAbrir={para('clientes')} icone={Coins} vazio={!clientes.por_valor.top.length}>
          <p className="text-[13px] text-apoio mb-3">
            O topo {clientes.por_valor.top.length} concentra{' '}
            <strong className="text-tinta">{inteiro.format(clientes.por_valor.parcela_top)}%</strong> do valor.
            Clientes anônimos (sem identificação).
          </p>
          <ul className="space-y-2.5">
            {clientes.por_valor.top.map((c) => {
              const max = Math.max(1, ...clientes.por_valor.top.map((x) => x.valor ?? 0));
              return (
                <li key={`v${c.posicao}`}>
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="text-apoio">Cliente #{c.posicao}</span>
                    <span className="font-semibold text-tinta tabular-nums shrink-0">
                      {dinheiro(c.valor)} <span className="text-apoio">({inteiro.format(c.parcela)}%)</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-recuo overflow-hidden">
                    <div className="h-full rounded-full bg-botao" style={{ width: `${((c.valor ?? 0) / max) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Secao>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[13px] text-apoio">
        <span className="flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> {numero(volume.sigilosos)} em segredo de justiça (só contados)
        </span>
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" /> {numero(prazos.abertos)} prazos abertos no total
        </span>
      </div>
    </div>
  );
}
