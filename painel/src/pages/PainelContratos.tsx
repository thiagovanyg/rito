// Aba "Contratos e protocolos" dos Painéis: quantos fecharam, quantos foram protocolados, de que tipo e o que ainda espera.
import { useEffect, useState } from 'react';
import { Clock, Download, FilePlus2, Files, Handshake } from 'lucide-react';
import { ErroApi, paineisApi, type ContagemContratos, type DimensaoContratos, type PainelContratos } from '../lib/api';
import { Blocos, Botao, Chips, dataBr, GraficoHastes, Grupo, Kpi, Legenda, Tabela } from '../ui/kit';
import { Quadro, nomeMes, numero } from './JurimetriaJuridica';
import { abrirItem } from '../lib/endereco';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIMENSOES: Array<{ id: DimensaoContratos; rotulo: string }> = [
  { id: 'tipo', rotulo: 'Tipo de ação' }, { id: 'area', rotulo: 'Área' }, { id: 'canal', rotulo: 'Canal' },
  { id: 'responsavel', rotulo: 'Responsável' }, { id: 'tribunal', rotulo: 'Tribunal' },
];
const SERIES = [{ nome: 'Contratos' }, { nome: 'Ações novas', tom: 'ok' as const }, { nome: 'Outras petições', tom: '2' as const }];
const linha = (c: ContagemContratos) => [c.contratos, c.novas, c.outras];

function Baixar({ d, lista }: { d: PainelContratos; lista: 'contratos' | 'protocolos' }) {
  if (!d.pode_exportar || !d[lista].length) return null;
  return (
    <a className="k-botao" download href={`/api/paineis/contratos/planilha?lista=${lista}&ano=${d.ano}${d.mes ? `&mes=${d.mes}` : ''}`}>
      <Download className="w-4 h-4" />Baixar para Excel
    </a>
  );
}

/** Quem abre um cartão: a linha da lista. Petição feita direto no processo não tem cartão. */
const abrirCartao = (x: { card_id: number | null }) => { if (x.card_id) abrirItem('cartao', x.card_id); };

export function AbaContratos() {
  const [ano, setAno] = useState<number | undefined>();
  const [mes, setMes] = useState(0);
  const [por, setPor] = useState<DimensaoContratos>('tipo');
  const [dados, setDados] = useState<PainelContratos | null>(null);
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let valeu = true;
    setErro('');
    paineisApi.contratos(ano, mes || undefined).then((r) => { if (valeu) setDados(r); })
      .catch((e) => { if (valeu) setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar.'); });
    return () => { valeu = false; };
  }, [ano, mes, tentativa]);

  if (erro) return <div className="k-aviso" data-tom="alerta">{erro} <Botao onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</Botao></div>;
  if (!dados) return <Blocos linhas={3} />;
  const { resumo: r } = dados;
  const periodo = dados.mes ? `${MESES[dados.mes - 1].toLowerCase()} de ${dados.ano}` : String(dados.ano);
  const noMes = (n: number) => `${numero.format(n)} neste mês`;
  const rotulo = DIMENSOES.find((d) => d.id === por)!.rotulo;
  const grupos = dados.por[por];
  const maior = Math.max(1, ...grupos.map((g) => Math.max(...linha(g))));
  return (
    <div className="space-y-4">
      {!dados.configurado && <div className="k-aviso">Para contar contratos, um quadro do setor comercial precisa ter uma fase marcada como “Ganho” (menu “⋯” da fase).</div>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="k-campo"><span>Ano</span>
          <select value={dados.ano} onChange={(e) => setAno(Number(e.target.value))}>{dados.anos.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        </label>
        <label className="k-campo"><span>Mês</span>
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))}><option value={0}>Ano inteiro</option>{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
        </label>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi icone={Handshake} rotulo="Contratos" valor={numero.format(r.periodo.contratos)} nota={noMes(r.mes_atual.contratos)} />
        <Kpi icone={FilePlus2} rotulo="Ações novas" valor={numero.format(r.periodo.novas)} nota={noMes(r.mes_atual.novas)} />
        <Kpi icone={Files} rotulo="Outras petições" valor={numero.format(r.periodo.outras)} nota={noMes(r.mes_atual.outras)} />
        <Kpi icone={Clock} rotulo="A protocolar" valor={numero.format(dados.esperando.length)} cor={dados.esperando.length ? 'amarelo' : undefined}
          nota={r.dias_ate_protocolo === null ? 'contratos de qualquer data' : `em média, ${r.dias_ate_protocolo} ${r.dias_ate_protocolo === 1 ? 'dia' : 'dias'} até o protocolo`} />
      </div>

      <Quadro titulo={`Mês a mês em ${dados.ano}`} colunas={['Mês', 'Contratos', 'Ações novas', 'Outras petições']} linhas={dados.por_mes.map((m) => [nomeMes(m.mes), ...linha(m)])}
        nota="Contrato conta no dia em que o cartão entrou em fase de ganho; protocolo, no dia em que foi feito.">
        <GraficoHastes dados={dados.por_mes.map((m) => ({ rotulo: nomeMes(m.mes), valores: linha(m) }))} series={SERIES} onAbrir={(i) => setMes(i + 1)} />
        <Legenda series={SERIES} />
      </Quadro>

      <Grupo cartao titulo={`Por ${rotulo.toLowerCase()} em ${periodo}`} extra={<Chips opcoes={DIMENSOES} valor={por} onChange={setPor} />}>
        <div className="mt-3">
          <Tabela linhas={grupos} chave={(g) => g.nome} porPagina={15} reiniciarCom={`${por}-${periodo}`} rotulo="linhas" vazio="Nada neste período."
            colunas={[
              { id: 'nome', titulo: rotulo, celula: (g) => (g.nome === 'Não informado' ? <span className="k-suave">{g.nome}</span> : g.nome), ordem: (g) => g.nome },
              ...([['contratos', 'Contratos'], ['novas', 'Ações novas'], ['outras', 'Outras petições']] as const).map(([id, titulo]) => ({
                id, titulo, ordem: (g: ContagemContratos) => g[id],
                celula: (g: ContagemContratos) => (
                  <span className="pc-barra"><b className="tabular-nums">{numero.format(g[id])}</b><i data-serie={id} style={{ width: `${(g[id] / maior) * 100}%` }} /></span>
                ),
              })),
            ]} />
        </div>
      </Grupo>

      <Grupo cartao titulo={`Contratos esperando protocolo (${dados.esperando.length})`}>
        <div className="mt-3">
          <Tabela linhas={dados.esperando.map((c, n) => ({ ...c, n }))} chave={(c) => c.n} onLinha={abrirCartao} rotulo="contratos" vazio="Nenhum contrato esperando protocolo."
            colunas={[
              { id: 'cliente', titulo: 'Cliente', celula: (c) => c.cliente || c.titulo, ordem: (c) => c.cliente || c.titulo },
              { id: 'tipo', titulo: 'Tipo de ação', celula: (c) => c.tipo || '—', ordem: (c) => c.tipo || '' },
              { id: 'data', titulo: 'Fechado em', celula: (c) => dataBr(c.data), ordem: (c) => c.data },
              { id: 'dias', titulo: 'Dias de espera', celula: (c) => <span className="tabular-nums">{numero.format(c.dias)}</span>, ordem: (c) => c.dias },
              { id: 'onde', titulo: 'Onde está', celula: (c) => c.onde, ordem: (c) => c.onde },
            ]} />
          <p className="text-[13px] k-suave mt-3">De qualquer data. Sai da lista com o primeiro protocolo, ou se o cartão for arquivado ou for para uma fase de perda.</p>
        </div>
      </Grupo>

      <Grupo cartao titulo={`Contratos de ${periodo}`} extra={<Baixar d={dados} lista="contratos" />}>
        <div className="mt-3">
          <Tabela linhas={dados.contratos.map((c, n) => ({ ...c, n }))} chave={(c) => c.n} onLinha={abrirCartao} rotulo="contratos" reiniciarCom={periodo} vazio="Nenhum contrato neste período."
            colunas={[
              { id: 'data', titulo: 'Data', celula: (c) => dataBr(c.data), ordem: (c) => c.data },
              { id: 'cliente', titulo: 'Cliente', celula: (c) => c.cliente || c.titulo, ordem: (c) => c.cliente || c.titulo },
              { id: 'parte', titulo: 'Parte contrária', celula: (c) => c.parte_contraria || '—', ordem: (c) => c.parte_contraria || '' },
              { id: 'tipo', titulo: 'Tipo de ação', celula: (c) => c.tipo || '—', ordem: (c) => c.tipo || '' },
              { id: 'canal', titulo: 'Canal', celula: (c) => c.canal || '—', ordem: (c) => c.canal || '' },
              { id: 'prot', titulo: 'Protocolo', celula: (c) => (c.protocolado_em ? dataBr(c.protocolado_em) : c.onde === 'Desistiu' ? 'Desistiu' : '—'), ordem: (c) => c.protocolado_em || '' },
            ]} />
        </div>
      </Grupo>

      <Grupo cartao titulo={`Protocolos de ${periodo}`} extra={<Baixar d={dados} lista="protocolos" />}>
        <div className="mt-3">
          <Tabela linhas={dados.protocolos.map((p, n) => ({ ...p, n }))} chave={(p) => p.n} onLinha={abrirCartao} rotulo="protocolos" reiniciarCom={periodo} vazio="Nenhum protocolo neste período."
            colunas={[
              { id: 'data', titulo: 'Data', celula: (p) => dataBr(p.data), ordem: (p) => p.data },
              { id: 'cliente', titulo: 'Cliente', celula: (p) => p.cliente || p.titulo, ordem: (p) => p.cliente || p.titulo },
              { id: 'parte', titulo: 'Parte contrária', celula: (p) => p.parte_contraria || '—', ordem: (p) => p.parte_contraria || '' },
              { id: 'tipo', titulo: 'Tipo de ação', celula: (p) => p.tipo || '—', ordem: (p) => p.tipo || '' },
              { id: 'que', titulo: 'O que é', celula: (p) => (p.acao_nova ? 'Ação nova' : 'Petição'), ordem: (p) => (p.acao_nova ? 0 : 1) },
              { id: 'processo', titulo: 'Processo', celula: (p) => <span className="k-mono">{p.processo || '—'}</span>, ordem: (p) => p.processo || '' },
              { id: 'tribunal', titulo: 'Tribunal', celula: (p) => p.tribunal || '—', ordem: (p) => p.tribunal || '' },
            ]} />
        </div>
      </Grupo>
    </div>
  );
}
