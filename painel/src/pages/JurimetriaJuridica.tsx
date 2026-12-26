// Sub-aba "Jurimetria" do Monitoramento: o que pede atenção agora e os gráficos jurídicos (cada um também em tabela).
// Os números vêm de GET /api/jurimetria/juridica; a API já conta só o que a pessoa pode ver.
import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Bell, CalendarClock, CheckCheck, CheckCircle2, Clock, Sparkles } from 'lucide-react';
import { ErroApi, jurimetriaApi, type JurimetriaJuridica } from '../lib/api';
import { semaforoPorDias } from '../lib/semaforo';
import { useDestinos } from '../components/Destinos';
import { Botao, Chips, GraficoHastes, Grupo, Kpi, Ranking, Tabela } from '../ui/kit';

export const numero = new Intl.NumberFormat('pt-BR');
export const nomeMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number);
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1]}/${String(a).slice(2)}`;
};
/** com menos processos que isto, os percentuais e rankings ainda dizem pouco */
const POUCOS_PROCESSOS = 30;
const NO_GRAFICO = 10;
const COR: Record<string, string> = { vermelho: 'var(--sem-vermelho)', laranja: 'var(--sem-laranja-vivo)', amarelo: 'var(--sem-amarelo-vivo)', azul: 'var(--sem-azul)', neutro: 'var(--sem-cinza)' };

export type Item = { nome: string; n: number; cor?: string };

/** quadro com o gráfico e o botão "Ver como tabela" */
export function Quadro({ titulo, colunas, linhas, nota, extra, onAbrir, children }: {
  titulo: string; colunas: string[]; linhas: Array<Array<string | number>>; nota?: ReactNode; extra?: ReactNode; onAbrir?: () => void; children: ReactNode;
}) {
  const [tabela, setTabela] = useState(false);
  const vazio = linhas.every((l) => l.slice(1).every((v) => !v));
  return (
    <Grupo cartao titulo={titulo} onAbrir={onAbrir} extra={
      <div className="flex flex-wrap items-center gap-2">
        {extra}
        {!vazio && <button type="button" className="k-chip" aria-pressed={tabela} data-ativo={tabela} onClick={() => setTabela((v) => !v)}>Ver como tabela</button>}
      </div>
    }>
      <div className="mt-3">
        {vazio ? <p className="text-[13px] k-suave">Sem dados ainda.</p> : tabela ? (
          <Tabela linhas={linhas} chave={(l) => String(l[0])} rotulo="linhas" porPagina={15}
            colunas={colunas.map((c, i) => ({ id: c, titulo: c, celula: (l: Array<string | number>) => (typeof l[i] === 'number' ? numero.format(l[i] as number) : l[i]) }))} />
        ) : children}
      </div>
      {nota && <p className="text-[13px] k-suave mt-3">{nota}</p>}
    </Grupo>
  );
}

/** barras horizontais; `cor` segue a régua do semáforo */
export function Barras({ itens }: { itens: Item[] }) {
  const max = Math.max(1, ...itens.map((i) => i.n));
  return (
    <div className="k-rank">
      {itens.map((i) => (
        <div key={i.nome} className="k-rank-linha">
          <span className="truncate">{i.nome}</span>
          <span className="tabular-nums">{numero.format(i.n)}</span>
          <div className="k-rank-trilho"><i style={{ width: `${(i.n / max) * 100}%`, ...(i.cor ? { background: i.cor } : {}) }} /></div>
        </div>
      ))}
    </div>
  );
}

export function Lista({ titulo, coluna, itens, nota, onAbrir, abrirItem }: {
  titulo: string; coluna: string; itens: Item[]; nota?: ReactNode; onAbrir?: () => void; abrirItem?: (nome: string) => (() => void) | undefined;
}) {
  const resto = itens.length - NO_GRAFICO;
  return (
    <Quadro titulo={titulo} onAbrir={onAbrir} colunas={[coluna, 'Quantidade']} linhas={itens.map((i) => [i.nome, i.n])}
      nota={<>{resto > 0 && `O gráfico mostra os ${NO_GRAFICO} maiores; os outros ${resto} estão na tabela. `}{nota}</>}>
      <Ranking itens={itens.slice(0, NO_GRAFICO).map((i) => ({ nome: i.nome, valor: i.n, abrir: abrirItem?.(i.nome) }))} formatar={(n) => numero.format(n)} />
    </Quadro>
  );
}

/** os cartões "Atenção agora"; no Meu painel, também os prazos que a própria pessoa cumpriu */
export function CartoesAtencao({ atencao, meus }: {
  atencao: JurimetriaJuridica['atencao']; meus?: { dias: number; cumpridos: number } | 'falhou' | null;
}) {
  const { para } = useDestinos();
  const cor = (n: number, c: 'amarelo' | 'vermelho' | 'verde') => (n ? c : undefined);
  const novas = para('intimacoes', 'novas');
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
      <Kpi icone={Clock} rotulo="Prazos em aberto" valor={numero.format(atencao.prazos_abertos)} cor={cor(atencao.prazos_abertos, 'amarelo')} onClick={para('prazos', 'abertos')} />
      <Kpi icone={CalendarClock} rotulo="Vencem em até 2 dias" valor={numero.format(atencao.vencem_2_dias)} cor={cor(atencao.vencem_2_dias, 'amarelo')} onClick={para('prazos', 'ate2')} />
      <Kpi icone={AlertTriangle} rotulo="Prazos vencidos" valor={numero.format(atencao.vencidos)} cor={cor(atencao.vencidos, 'vermelho')} onClick={para('prazos', 'atrasados')} />
      {meus !== undefined && (
        <Kpi icone={CheckCircle2} rotulo="Cumpridos por você" valor={meus && meus !== 'falhou' ? numero.format(meus.cumpridos) : '—'}
          cor={meus && meus !== 'falhou' ? cor(meus.cumpridos, 'verde') : undefined}
          nota={meus === 'falhou' ? 'não consegui contar' : `prazos nos últimos ${meus?.dias ?? 30} dias`} onClick={para('prazos', 'meus')} />
      )}
      <Kpi icone={CheckCheck} rotulo="Conferidos por pessoa" valor={numero.format(atencao.conferidos)} cor="azul" nota="prazos em aberto com a data conferida" onClick={para('prazos', 'conferidos')} />
      <Kpi icone={Sparkles} rotulo="Só da IA" valor={numero.format(atencao.so_ia)} cor={cor(atencao.so_ia, 'amarelo')} nota="sugestões que ninguém conferiu" onClick={para('intimacoes', 'periodo-90')} />
      <Kpi icone={Bell} rotulo="Intimações não lidas" valor={numero.format(atencao.nao_lidas)} cor={cor(atencao.nao_lidas, 'amarelo')} onClick={novas} />
    </div>
  );
}

export function AbaJurimetria({ setErro }: { setErro: (m: string | null) => void }) {
  const { para } = useDestinos();
  const [dados, setDados] = useState<JurimetriaJuridica | null>(null);
  const [oab, setOab] = useState('');
  const [meses, setMeses] = useState<'3' | '6' | '12'>('6');
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let valeu = true;
    setFalhou(false);
    jurimetriaApi.juridica(oab ? Number(oab) : undefined)
      .then((r) => { if (valeu) { setDados(r); setErro(null); } })
      .catch((e) => { if (valeu) { setFalhou(true); setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar a jurimetria.'); } });
    return () => { valeu = false; };
  }, [oab, tentativa, setErro]);

  if (falhou) return <Botao onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</Botao>;
  if (!dados) return <div className="text-sm text-apoio">Calculando a jurimetria...</div>;

  const { atencao, processos, publicacoes, prazos, audiencias } = dados;
  const periodo = publicacoes.por_mes.slice(-Number(meses));
  const { urgencia, contagem, origem } = prazos;
  // um representante de cada faixa na régua do semáforo (lib/semaforo.ts) dá a cor
  const faixas: Item[] = [
    { nome: 'Vencidos', n: urgencia.vencidos, cor: COR[semaforoPorDias(-1).cor] },
    { nome: 'Hoje', n: urgencia.hoje, cor: COR[semaforoPorDias(0).cor] },
    { nome: 'Amanhã', n: urgencia.amanha, cor: COR[semaforoPorDias(1).cor] },
    { nome: 'Em 2 ou 3 dias', n: urgencia.ate_3, cor: COR[semaforoPorDias(2).cor] },
    { nome: 'Em mais de 3 dias', n: urgencia.mais_de_3, cor: COR[semaforoPorDias(4).cor] },
    ...(urgencia.sem_data ? [{ nome: 'Falta definir a data', n: urgencia.sem_data, cor: COR.amarelo }] : []),
  ];
  const origens: Item[] = [
    { nome: 'Sugerido pela IA e conferido por pessoa', n: origem.ia_conferida },
    { nome: 'Lançado por pessoa a partir de publicação', n: origem.publicacao },
    { nome: 'Lançado a partir de andamento', n: origem.andamento },
    { nome: 'Lançado à mão', n: origem.manual },
    ...(origem.cartao ? [{ nome: 'Só no cartão do quadro', n: origem.cartao }] : []),
    { nome: 'Só da IA, falta conferir', n: origem.so_ia, cor: COR.amarelo },
  ];
  const uteis: Item[] = [{ nome: 'Dias úteis', n: contagem.uteis }, { nome: 'Dias corridos', n: contagem.corridos }];
  const prazosDaTela = para('prazos');
  const processosDaTela = para('processos');
  // o mês clicado abre as publicações daquele mês
  const doMes = para('intimacoes') && ((n: number) => para('intimacoes', `mes-${periodo[n].mes}`)?.());
  const simples = (titulo: string, coluna: string, itens: Item[], nota?: string) => (
    <Quadro titulo={titulo} onAbrir={prazosDaTela} colunas={[coluna, 'Quantidade']} linhas={itens.map((i) => [i.nome, i.n])} nota={nota}>
      <Barras itens={itens} />
    </Quadro>
  );

  return (
    <div className="space-y-5">
      {processos.n < POUCOS_PROCESSOS && (
        <div className="k-aviso" data-tom="alerta">
          Há só {numero.format(processos.n)} {processos.n === 1 ? 'processo cadastrado' : 'processos cadastrados'} que você pode ver. Os gráficos mostram apenas
          o que já está no Rito; a carteira completa depende da importação dos processos.
        </div>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="text-[17px] font-medium mr-auto">Atenção agora</h2>
          <label className="k-campo">
            <span>Advogado / OAB (só neste bloco)</span>
            <select value={oab} onChange={(e) => setOab(e.target.value)}>
              <option value="">Todas</option>
              {dados.oabs.map((o) => <option key={o.id} value={o.id}>{o.numero}/{o.uf}{o.usuario_nome ? ` · ${o.usuario_nome}` : ''}</option>)}
            </select>
          </label>
        </div>
        <CartoesAtencao atencao={atencao} />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] k-suave">Período dos gráficos por mês:</span>
        <Chips opcoes={[{ id: '3', rotulo: '3 meses' }, { id: '6', rotulo: '6 meses' }, { id: '12', rotulo: '12 meses' }]} valor={meses} onChange={setMeses} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <Quadro titulo="Publicações por mês" onAbrir={para('intimacoes')} colunas={['Mês', 'Publicações']} linhas={periodo.map((m) => [nomeMes(m.mes), m.publicacoes])}>
          <GraficoHastes dados={periodo.map((m) => ({ rotulo: nomeMes(m.mes), valores: [m.publicacoes] }))} series={[{ nome: 'Publicações' }]} onAbrir={doMes} />
        </Quadro>
        <Quadro titulo="Intimações por mês" onAbrir={para('intimacoes')} colunas={['Mês', 'Intimações']} linhas={periodo.map((m) => [nomeMes(m.mes), m.intimacoes])}>
          <GraficoHastes dados={periodo.map((m) => ({ rotulo: nomeMes(m.mes), valores: [m.intimacoes] }))} series={[{ nome: 'Intimações' }]} onAbrir={doMes} />
        </Quadro>
        <Lista titulo="Publicações por tipo" onAbrir={para('intimacoes')} coluna="Tipo" itens={publicacoes.por_tipo} nota="Todas as captadas, sem as cópias repetidas." />
        {simples('Urgência dos prazos', 'Faixa', faixas, 'Só os prazos em aberto. Cores do semáforo do Rito.')}
        {simples('Contagem do prazo', 'Contagem', uteis, 'Todos os prazos lançados com número de dias.')}
        {simples('Origem do prazo', 'Origem', origens, 'Todos os prazos lançados; "Só da IA" são sugestões que ainda não viraram prazo.')}
        <Lista titulo="Processos por tribunal" onAbrir={processosDaTela} abrirItem={(n) => para('processos', `tribunal-${n}`)} coluna="Tribunal" itens={processos.por_tribunal} />
        <Lista titulo="Processos por classe" onAbrir={processosDaTela} abrirItem={(n) => para('processos', `classe-${n}`)} coluna="Classe" itens={processos.por_classe} />
        <Quadro titulo="Audiências por mês" onAbrir={para('agenda')} colunas={['Mês', 'Audiências']} linhas={audiencias.map((m) => [nomeMes(m.mes), m.n])}
          nota="6 meses para trás, o mês atual e 6 para a frente, pela Agenda. Canceladas não contam.">
          <GraficoHastes dados={audiencias.map((m) => ({ rotulo: nomeMes(m.mes), valores: [m.n] }))} series={[{ nome: 'Audiências' }]} atual={nomeMes(dados.hoje.slice(0, 7))} onAbrir={para('agenda')} />
        </Quadro>
        <Lista titulo="Órgãos (varas e câmaras)" onAbrir={processosDaTela} coluna="Órgão" itens={processos.orgaos} />
        <Lista titulo="Autores que mais aparecem" onAbrir={processosDaTela} coluna="Autor" itens={dados.autores} nota="Nº de processos. Processos em segredo de justiça ficam de fora." />
        <Lista titulo="Réus que mais aparecem" onAbrir={processosDaTela} coluna="Réu" itens={dados.reus} nota="Nº de processos. Processos em segredo de justiça ficam de fora." />
      </div>
    </div>
  );
}
