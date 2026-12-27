// Painéis (E12): Jurídico (a Jurimetria da E07c), Comercial, Uso e "Meu painel" (cada pessoa escolhe os blocos e a ordem).
// Os números vêm de /api/paineis/*; a API já conta só o que a pessoa pode ver e esconde valores em R$ de quem não tem
// permissão (aqui eles chegam como nulos e aparecem como "—").
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, Percent, TrendingUp, XCircle, Zap } from 'lucide-react';
import {
  ErroApi, jurimetriaApi, paineisApi, type BlocoPainel, type JurimetriaJuridica, type PainelComercial, type PainelUso,
} from '../lib/api';
import { Abas, Botao, Chips, GraficoHastes, Kpi, Legenda, Pagina, Ranking, Topo, Blocos, EsqueletoPainel } from '../ui/kit';
import { AbaJurimetria, Barras, CartoesAtencao, Lista, Quadro, nomeMes, numero, type Item } from './JurimetriaJuridica';
import { useAba } from '../lib/endereco';
import { useDestinos } from '../components/Destinos';
import { AbaContratos } from './PainelContratos';
import { TrocaSuave } from '../ui/troca';

type Aba = 'juridico' | 'comercial' | 'contratos' | 'uso' | 'meu';

const reais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dinheiro = (v: number | null | undefined, emReais: boolean) => (v === null || v === undefined ? '—' : emReais ? reais.format(v / 100) : numero.format(v));

const NOMES_BLOCOS: Record<string, string> = {
  atencao: 'Atenção agora (prazos e intimações)', funil: 'Funil comercial', conversao: 'Conversão (ganhos e perdas)',
  ganhos_por_mes: 'Ganhos por mês', motivos_perda: 'Motivos de perda', origem_leads: 'Origem dos leads',
  cartoes_por_quadro: 'Cartões criados e movidos por quadro', automacoes: 'Automações (executadas e com erro)', equipe: 'Atividade da equipe',
};

// ---------- blocos (usados nas abas e no Meu painel) ----------

function BlocoConversao({ c }: { c: PainelComercial }) {
  const r = c.resumo!;
  const abrir = useDestinos().quadro(c.quadro!.id);
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Kpi icone={TrendingUp} rotulo="Em andamento" valor={numero.format(r.em_andamento)} cor="azul" onClick={abrir} />
      <Kpi icone={CheckCircle2} rotulo="Ganhos" valor={numero.format(r.ganhos)} cor={r.ganhos ? 'verde' : undefined} onClick={abrir} />
      <Kpi icone={XCircle} rotulo="Perdas" valor={numero.format(r.perdas)} cor={r.perdas ? 'vermelho' : undefined} onClick={abrir} />
      <Kpi icone={Percent} rotulo="Conversão" valor={r.conversao === null ? '—' : `${numero.format(r.conversao)}%`} onClick={abrir}
        cor={r.conversao === null ? undefined : r.conversao >= 50 ? 'verde' : 'vermelho'} nota={r.conversao === null ? 'ganhos sobre ganhos + perdas' : r.conversao >= 50 ? 'ganhos iguais ou acima das perdas' : 'mais perdas do que ganhos'} />
    </div>
  );
}

function BlocoFunil({ c }: { c: PainelComercial }) {
  const emReais = c.quadro!.valor_em_reais;
  const funil = c.funil!;
  const abrir = useDestinos().quadro(c.quadro!.id);
  const itens: Item[] = funil.map((f) => ({ nome: f.nome, n: f.n, cor: f.tipo === 'ganho' ? 'var(--sem-verde)' : undefined }));
  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <Quadro titulo="Funil por fase" onAbrir={abrir} colunas={['Fase', 'Cartões', 'Valor']} linhas={funil.map((f) => [f.nome, f.n, dinheiro(f.valor, emReais)])}
        nota={c.quadro!.valores_ocultos ? 'Seu cargo não vê valores em R$: só as quantidades aparecem.'
          : c.quadro!.campo_valor ? undefined : 'Este quadro não tem campo de valor escolhido (Configurar quadro).'}>
        <Barras itens={itens} />
      </Quadro>
      <Quadro titulo="Tempo médio em cada fase" onAbrir={abrir} colunas={['Fase', 'Dias', 'Passagens']} linhas={funil.map((f) => [f.nome, f.dias_medios ?? '—', f.passagens])}
        nota="Só conta quem já saiu da fase. Cartões que ainda estão nela não entram.">
        <Barras itens={funil.filter((f) => f.dias_medios !== null).map((f) => ({ nome: f.nome, n: f.dias_medios as number }))} />
      </Quadro>
    </div>
  );
}

function BlocoGanhos({ c }: { c: PainelComercial }) {
  const g = c.ganhos_por_mes!;
  const abrir = useDestinos().quadro(c.quadro!.id);
  const emReais = c.quadro!.valor_em_reais;
  return (
    <Quadro titulo="Ganhos por mês" onAbrir={abrir} colunas={['Mês', 'Ganhos', 'Valor']} linhas={g.map((m) => [nomeMes(m.mes), m.n, dinheiro(m.valor, emReais)])}
      nota="Cartões que entraram numa fase de ganho, no mês em que entraram, mesmo que já tenham seguido para outro quadro.">
      <GraficoHastes dados={g.map((m) => ({ rotulo: nomeMes(m.mes), valores: [m.n] }))} series={[{ nome: 'Ganhos', tom: 'ok' }]} onAbrir={abrir} />
    </Quadro>
  );
}

const BlocoMotivos = ({ c }: { c: PainelComercial }) => <Lista titulo="Motivos de perda" onAbrir={useDestinos().quadro(c.quadro!.id)} coluna="Motivo" itens={c.motivos_perda!} />;
const BlocoOrigem = ({ c }: { c: PainelComercial }) => (
  <Lista titulo="Origem dos leads" onAbrir={useDestinos().quadro(c.quadro!.id)} coluna="Origem" itens={c.origem_leads!}
    nota={c.origem_leads!.length ? undefined : 'Escolha o campo de origem em Integrações › CRM e contratos, ou crie um campo "Origem" no quadro.'} />
);

function BlocoQuadros({ u }: { u: PainelUso }) {
  const { para, quadro } = useDestinos();
  return (
    <Quadro titulo={`Cartões por quadro (últimos ${u.dias} dias)`} colunas={['Quadro', 'Criados', 'Movidos']} linhas={u.por_quadro.map((q) => [q.nome, q.criados, q.movidos])} onAbrir={para('procedimentos')}>
      <GraficoHastes dados={u.por_quadro.map((q) => ({ rotulo: q.nome, valores: [q.criados, q.movidos] }))} series={[{ nome: 'Criados' }, { nome: 'Movidos', tom: '2' }]} onAbrir={para('procedimentos') && ((n) => quadro(u.por_quadro[n].fluxo_id)?.())} />
      <Legenda series={[{ nome: 'Criados' }, { nome: 'Movidos', tom: '2' }]} />
    </Quadro>
  );
}

function BlocoAutomacoes({ u }: { u: PainelUso }) {
  const a = u.automacoes;
  const abrir = useDestinos().para('quadros');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-3">
        <Kpi icone={Zap} rotulo="Executadas" valor={numero.format(a.n)} cor="azul" onClick={abrir} nota={`últimos ${u.dias} dias`} />
        <Kpi icone={CheckCircle2} rotulo="Com sucesso" valor={numero.format(a.ok)} cor={a.ok ? 'verde' : undefined} onClick={abrir} />
        <Kpi icone={XCircle} rotulo="Com erro" valor={numero.format(a.erros)} cor={a.erros ? 'vermelho' : undefined} onClick={abrir} />
      </div>
      <Quadro titulo="Por automação" onAbrir={abrir} colunas={['Automação', 'Execuções', 'Com erro']} linhas={a.por_automacao.map((x) => [x.nome, x.n, x.erros])}
        nota="Só automações dos quadros que você pode ver.">
        <Ranking itens={a.por_automacao.slice(0, 10).map((x) => ({ nome: x.nome, valor: x.n, nota: x.erros ? `${x.erros} com erro` : undefined }))} formatar={(n) => numero.format(n)} />
      </Quadro>
    </div>
  );
}

function BlocoEquipe({ u }: { u: PainelUso }) {
  const abrir = useDestinos().para('equipes');
  if (!u.equipe) return <div className="k-aviso">A atividade de cada pessoa da equipe só aparece para o dono do escritório.</div>;
  return (
    <Quadro titulo={`Atividade da equipe (últimos ${u.dias} dias)`} colunas={['Pessoa', 'Criou', 'Moveu', 'Outras ações']} onAbrir={abrir} linhas={u.equipe.map((e) => [e.nome, e.criados, e.movidos, e.outros])}
      nota='"Automação" são as ações feitas sozinhas pelas automações dos quadros.'>
      <Ranking itens={u.equipe.slice(0, 10).map((e) => ({ nome: e.nome, valor: e.n, nota: `${e.criados} criou · ${e.movidos} moveu` }))} formatar={(n) => numero.format(n)} />
    </Quadro>
  );
}

// ---------- carregamento ----------

function useCarga<T>(buscar: () => Promise<T>, chave: unknown, ligado = true) {
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!ligado) return;
    let valeu = true;
    setErro(null);
    buscar().then((r) => { if (valeu) setDados(r); })
      .catch((e) => { if (valeu) { setDados(null); setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar.'); } });
    return () => { valeu = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, tentativa, ligado]);
  return { dados, erro, recarregar: () => setTentativa((n) => n + 1) };
}

function Estado({ erro, dados, recarregar, children }: { erro: string | null; dados: unknown; recarregar: () => void; children: ReactNode }) {
  if (erro) return <div className="k-aviso" data-tom="alerta">{erro} <Botao onClick={recarregar}>Tentar de novo</Botao></div>;
  if (!dados) return <Blocos linhas={3} />;
  return <>{children}</>;
}

// ---------- abas ----------

function SemQuadro() {
  return <div className="k-aviso">Nenhum quadro do setor comercial para você ver. Crie um em Quadros (setor "Comercial") e escolha as fases de ganho e de perda.</div>;
}

function AbaComercial() {
  const [quadro, setQuadro] = useState<number | undefined>();
  const [meses, setMeses] = useState<'6' | '12'>('6');
  const { dados, erro, recarregar } = useCarga(() => paineisApi.comercial(quadro, Number(meses)), `${quadro}-${meses}`);
  return (
    <Estado erro={erro} dados={dados} recarregar={recarregar}>
      {dados && (!dados.quadro ? <SemQuadro /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="k-campo">
              <span>Quadro</span>
              <select value={dados.quadro.id} onChange={(e) => setQuadro(Number(e.target.value))}>
                {dados.quadros.map((q) => <option key={q.id} value={q.id}>{q.nome}</option>)}
              </select>
            </label>
            <Chips opcoes={[{ id: '6', rotulo: '6 meses' }, { id: '12', rotulo: '12 meses' }]} valor={meses} onChange={setMeses} />
          </div>
          <BlocoConversao c={dados} />
          <BlocoFunil c={dados} />
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <BlocoGanhos c={dados} /><BlocoMotivos c={dados} /><BlocoOrigem c={dados} />
          </div>
        </div>
      ))}
    </Estado>
  );
}

function AbaUso() {
  const [periodo, setPeriodo] = useState<'7' | '30' | '90'>('30');
  const { dados, erro, recarregar } = useCarga(() => paineisApi.uso(Number(periodo)), periodo);
  return (
    <Estado erro={erro} dados={dados} recarregar={recarregar}>
      {dados && (
        <div className="space-y-4">
          <Chips opcoes={[{ id: '7', rotulo: '7 dias' }, { id: '30', rotulo: '30 dias' }, { id: '90', rotulo: '90 dias' }]} valor={periodo} onChange={setPeriodo} />
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <BlocoQuadros u={dados} />{dados.equipe && <BlocoEquipe u={dados} />}
          </div>
          <BlocoAutomacoes u={dados} />
        </div>
      )}
    </Estado>
  );
}

const COMERCIAIS = ['funil', 'conversao', 'ganhos_por_mes', 'motivos_perda', 'origem_leads'];
const DE_USO = ['cartoes_por_quadro', 'automacoes', 'equipe'];

function AbaMeuPainel({ setErro }: { setErro: (m: string | null) => void }) {
  const [blocos, setBlocos] = useState<BlocoPainel[] | null>(null);
  const [salvo, setSalvo] = useState(true);
  const [editando, setEditando] = useState(false);
  useEffect(() => {
    paineisApi.preferencias().then((r) => setBlocos(r.blocos)).catch((e) => setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar seu painel.'));
  }, [setErro]);

  const ver = (ids: string[]) => !!blocos?.some((b) => b.visivel && ids.includes(b.id));
  const jur = useCarga<JurimetriaJuridica>(() => jurimetriaApi.juridica(), 'jur', ver(['atencao']));
  const meus = useCarga(() => paineisApi.meusPrazos(), 'meus', ver(['atencao']));
  const com = useCarga(() => paineisApi.comercial(), 'com', ver(COMERCIAIS));
  const uso = useCarga(() => paineisApi.uso(30), 'uso', ver(DE_USO));

  const mexer = useCallback((novo: BlocoPainel[]) => { setBlocos(novo); setSalvo(false); }, []);
  const mover = (i: number, d: -1 | 1) => {
    if (!blocos) return;
    const novo = [...blocos];
    [novo[i], novo[i + d]] = [novo[i + d], novo[i]];
    mexer(novo);
  };
  async function guardar() {
    if (!blocos) return;
    try { setBlocos((await paineisApi.salvarPreferencias(blocos)).blocos); setSalvo(true); setErro(null); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível guardar.'); }
  }

  if (!blocos) return <EsqueletoPainel paineis={4} />;

  const bloco = (id: string): ReactNode => {
    if (id === 'atencao') return <Estado erro={jur.erro} dados={jur.dados} recarregar={jur.recarregar}>{jur.dados && <CartoesAtencao atencao={jur.dados.atencao} meus={meus.erro ? 'falhou' : meus.dados} />}</Estado>;
    if (COMERCIAIS.includes(id)) {
      return <Estado erro={com.erro} dados={com.dados} recarregar={com.recarregar}>{com.dados && (!com.dados.quadro ? <SemQuadro /> : (
        <>
          <p className="text-[13px] k-suave mb-2">Quadro: {com.dados.quadro.nome}</p>
          {id === 'funil' && <BlocoFunil c={com.dados} />}{id === 'conversao' && <BlocoConversao c={com.dados} />}
          {id === 'ganhos_por_mes' && <BlocoGanhos c={com.dados} />}{id === 'motivos_perda' && <BlocoMotivos c={com.dados} />}
          {id === 'origem_leads' && <BlocoOrigem c={com.dados} />}
        </>))}</Estado>;
    }
    return <Estado erro={uso.erro} dados={uso.dados} recarregar={uso.recarregar}>{uso.dados && (
      <>{id === 'cartoes_por_quadro' && <BlocoQuadros u={uso.dados} />}{id === 'automacoes' && <BlocoAutomacoes u={uso.dados} />}{id === 'equipe' && <BlocoEquipe u={uso.dados} />}</>
    )}</Estado>;
  };

  const visiveis = blocos.filter((b) => b.visivel);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Botao onClick={() => setEditando((v) => !v)}>{editando ? 'Fechar a escolha' : 'Escolher e ordenar os blocos'}</Botao>
        {!salvo && <Botao escuro onClick={() => void guardar()}>Guardar meu painel</Botao>}
        <span className="text-[13px] k-suave">Vale só para você. Blocos que seu acesso não permite mostram um aviso.</span>
      </div>
      {editando && (
        <ul className="rounded-xl border border-linha divide-y divide-linha">
          {blocos.map((b, i) => (
            <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <label className="flex items-center gap-2 mr-auto">
                <input type="checkbox" checked={b.visivel} onChange={(e) => mexer(blocos.map((x) => (x.id === b.id ? { ...x, visivel: e.target.checked } : x)))} />
                {NOMES_BLOCOS[b.id] || b.id}
              </label>
              <Botao icone={ArrowUp} aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)} />
              <Botao icone={ArrowDown} aria-label="Descer" disabled={i === blocos.length - 1} onClick={() => mover(i, 1)} />
            </li>
          ))}
        </ul>
      )}
      {!visiveis.length && <div className="k-aviso">Nenhum bloco ligado. Use "Escolher e ordenar os blocos".</div>}
      {visiveis.map((b) => (
        <section key={b.id} className="space-y-2">
          <h2 className="text-[15px] font-medium">{NOMES_BLOCOS[b.id] || b.id}</h2>
          {bloco(b.id)}
        </section>
      ))}
    </div>
  );
}

export function PaginaPaineis() {
  const [aba, setAba] = useAba<Aba>(['juridico', 'comercial', 'contratos', 'uso', 'meu'], 'juridico');
  const [erro, setErro] = useState<string | null>(null);
  return (
    <Pagina>
      <Topo titulo="Painéis" sub="Jurídico, comercial, contratos e uso do sistema. Cada gráfico tem a opção de ver como tabela." />
      <Abas valor={aba} onChange={(a) => { setAba(a); setErro(null); }}
        opcoes={[{ id: 'juridico', rotulo: 'Jurídico' }, { id: 'comercial', rotulo: 'Comercial' }, { id: 'contratos', rotulo: 'Contratos e protocolos' }, { id: 'uso', rotulo: 'Uso' }, { id: 'meu', rotulo: 'Meu painel' }]} />
      {erro && <div className="k-aviso" data-tom="alerta">{erro}</div>}
      <TrocaSuave chave={aba} className="mt-4">
          {aba === 'juridico' && <AbaJurimetria setErro={setErro} />}
          {aba === 'comercial' && <AbaComercial />}
          {aba === 'contratos' && <AbaContratos />}
          {aba === 'uso' && <AbaUso />}
          {aba === 'meu' && <AbaMeuPainel setErro={setErro} />}
      </TrocaSuave>
    </Pagina>
  );
}
