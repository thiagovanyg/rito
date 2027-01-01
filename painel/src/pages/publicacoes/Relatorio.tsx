// Aba "Relatório das consultas": o que o Rito procurou, quando deu certo, que período está coberto e o que falhou.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '../../ui/novo/button';
import { Spinner } from '../../ui/novo/spinner';
import { Switch } from '../../ui/novo/switch';
import { Label } from '../../ui/novo/label';
import { monitoramentoApi, publicacoesApi, type ConferenciaFonte, type RelatorioConsultas, type Vigilancia } from '../../lib/api-intimacoes';
import { br } from './logica';

const motivo = (e: unknown) => (e instanceof Error && !(e instanceof TypeError) ? e.message : 'O servidor não respondeu.');
const quando = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const Erro = ({ children }: { children: ReactNode }) => <span className="text-hoje"><TriangleAlert size={16} className="me-1.5 inline align-[-2px]" aria-hidden="true" />{children}</span>;
const Bem = () => <span><CircleCheck size={16} className="me-1.5 inline align-[-2px] text-feito" aria-hidden="true" />Sem erro</span>;

/** tabela que vira ficha no celular */
function Quadro({ rotulo, colunas, linhas, vazio }: { rotulo: string; colunas: string[]; linhas: ReactNode[][]; vazio: string }) {
  if (!linhas.length) return <p className="py-3 text-muted-foreground">{vazio}</p>;
  return (
    <table className="pub-quadro" aria-label={rotulo}>
      <thead><tr>{colunas.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{linhas.map((l, i) => <tr key={i}>{l.map((c, j) => <td key={j} data-c={colunas[j]}>{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
const Titulo = ({ children }: { children: ReactNode }) => <h2 className="text-base font-semibold">{children}</h2>;

export function Relatorio({ vigia, consultar, consultando, verConferencia }: { vigia: Vigilancia | null; consultar: () => void; consultando: boolean; verConferencia: () => void }) {
  const [r, setR] = useState<RelatorioConsultas | null>(null);
  const [conf, setConf] = useState<ConferenciaFonte[] | null>(null);
  const [soErros, setSoErros] = useState(false);
  const [todos, setTodos] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const carregar = useCallback(() => {
    monitoramentoApi.relatorio(soErros).then((x) => { setR(x); setFalha(null); }).catch((e) => setFalha(motivo(e)));
    publicacoesApi.conferencia().then((x) => setConf(x.fontes)).catch(() => setConf(null));
  }, [soErros]);
  // a vigilância muda depois de "Consultar agora": o relatório acompanha
  useEffect(carregar, [carregar, vigia]);

  if (!r) return falha ? <p role="alert" className="px-3.5 py-6">{falha} <Button variant="outline" size="sm" onClick={carregar}>Tentar de novo</Button></p> : <div className="flex min-h-[30vh] items-center justify-center"><Spinner /></div>;

  const periodo = (id: number) => {
    const o = vigia?.oabs.find((x) => x.id === id);
    return o?.desde && o.ate ? `${br(o.desde)} a ${br(o.ate)}` : 'nada coberto ainda';
  };
  const situacao = (a: { ultimo_erro: string | null; consultando: boolean }) => (a.consultando ? 'Consultando agora' : a.ultimo_erro ? <Erro>{a.ultimo_erro}</Erro> : <Bem />);
  const proxima = (v: string | null) => (r.rotina.ligada ? quando(v) : 'só quando pedir');
  const comErro = [...r.oabs, ...r.termos].some((a) => a.ultimo_erro);
  const alvos = [
    ...r.oabs.map((o) => [`OAB ${o.numero}/${o.uf}`, quando(o.consultado_em), periodo(o.id), proxima(o.proxima_consulta), situacao(o)] as ReactNode[]),
    ...r.termos.map((t) => [`Nome: ${t.termo}`, quando(t.consultado_em), '—', proxima(t.proxima_consulta), situacao(t)] as ReactNode[]),
    ...(r.processos.monitorados ? [[`${r.processos.monitorados === 1 ? '1 processo' : `${r.processos.monitorados} processos, um a um`}`, quando(r.processos.ultima_consulta), '—', '—', r.processos.com_erro ? <Erro>{r.processos.com_erro} com erro (abra o processo para ver)</Erro> : <Bem />] as ReactNode[]] : []),
  ];
  const historico = todos ? r.historico : r.historico.slice(0, 20);

  return (
    <div className="grid gap-9 px-3.5 pt-5">
      {falha && <p role="alert" className="text-hoje">O relatório não foi atualizado. {falha}</p>}
      <section>
        <Titulo>O que é consultado no DJEN</Titulo>
        {!r.rotina.ligada && <p className="mt-1 text-atencao">A consulta automática está desligada neste servidor: só há consulta quando alguém pede.</p>}
        <Quadro rotulo="O que é consultado no DJEN" vazio="Nenhuma OAB ou nome vigiado." colunas={['Consulta', 'Última que deu certo', 'Período coberto', 'Próxima', 'Situação']} linhas={alvos} />
        <p className="mt-2 text-muted-foreground">Fora do período coberto, não aparecer publicação não quer dizer que não houve.</p>
        {comErro && <Button variant="outline" size="sm" className="mt-3" disabled={consultando} onClick={consultar}>{consultando ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}Consultar de novo</Button>}
      </section>
      <section>
        <Titulo>Outras fontes</Titulo>
        <p className="text-muted-foreground">Elas enviam as publicações quando querem. Não dá para consultá-las daqui.</p>
        <Quadro rotulo="Outras fontes" vazio="Nenhuma fonte além do DJEN." colunas={['Fonte', 'Último envio', 'Envios com problema']}
          linhas={r.fontes.map((f) => [`${f.nome}${f.ativa ? '' : ' (desligada)'}`, quando(f.ultimo_envio), f.com_falhas ? <Erro>{f.com_falhas}</Erro> : '0'])} />
      </section>
      <section>
        <Titulo>Conferência entre fontes</Titulo>
        {conf === null ? <p className="py-3 text-muted-foreground">A conferência não carregou.</p> : (
          <>
            {conf.length > 0 && <p className="text-muted-foreground">O que só uma fonte captou merece atenção.</p>}
            <Quadro rotulo="Conferência entre fontes" vazio="Ainda não há o que comparar: a comparação começa quando outra fonte além do DJEN enviar publicações." colunas={['Fonte', 'Desde', 'Publicações', 'Nas duas', 'Só no DJEN', 'Só na fonte']}
              linhas={conf.map((c) => [c.nome, br(c.desde), c.total, c.ambas, c.so_djen.length, c.so_fonte.length])} />
          </>
        )}
        <Button variant="outline" size="sm" className="mt-3" onClick={verConferencia}>Ver a conferência completa</Button>
      </section>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Titulo>Histórico</Titulo>
          <div className="flex min-h-11 items-center gap-3"><Label htmlFor="pub-soerro" className="min-h-11">Só com erro</Label><Switch id="pub-soerro" checked={soErros} onCheckedChange={setSoErros} /></div>
        </div>
        <Quadro rotulo="Histórico de consultas" vazio={soErros ? 'Nenhuma consulta com erro.' : 'Nenhuma consulta registrada.'} colunas={['Quando', 'O que', 'Como', 'Resultado']}
          linhas={historico.map((h) => [quando(h.criado_em), h.rotulo, h.manual ? 'pedida' : 'automática',
            !h.ok ? <Erro>{h.erro}</Erro> : `${h.novas === 1 ? '1 nova' : h.novas ? `${h.novas} novas` : 'Nenhuma nova'}${h.erro ? ` · ${h.erro}` : ''}`])} />
        {r.historico.length > historico.length && <Button variant="outline" size="sm" className="mt-3" onClick={() => setTodos(true)}>Mostrar as {r.historico.length}</Button>}
      </section>
    </div>
  );
}
