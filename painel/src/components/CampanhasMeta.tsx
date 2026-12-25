// Resultado das campanhas da Meta (Clientes > Campanhas): gasto e leads da conta de anúncios cruzados com os leads do
// Rito daquela campanha e quantos viraram cliente (e com processo). Só leitura; só o responsável vê.
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { metaApi } from '../lib/api-meta';
import { dataBr, emCartoes } from '../ui/kit';
import { useDestinos } from './Destinos';

const moeda = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const num = (v: number | null) => (v == null ? '—' : v.toLocaleString('pt-BR'));

export function CampanhasMeta() {
  const [dias, setDias] = useState(30);
  const [dados, setDados] = useState<Awaited<ReturnType<typeof metaApi.campanhas>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const { para } = useDestinos();
  const verTabela = () => document.querySelector('#tabela-campanhas')?.scrollIntoView({ block: 'start', behavior: 'smooth' });

  useEffect(() => {
    setDados(null);
    setErro(null);
    metaApi.campanhas(dias).then(setDados).catch((e) => setErro(e instanceof ErroApi ? e.message : 'Não foi possível ler as campanhas.'));
  }, [dias]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] k-suave">Período</span>
        <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="k-select">
          {[7, 30, 90, 180, 365].map((d) => <option key={d} value={d}>Últimos {d} dias</option>)}
        </select>
      </div>
      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      {!dados && !erro && <p className="flex items-center gap-1.5 text-[13px] text-apoio"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</p>}
      {dados && (
        <>
          {dados.aviso && <p className="text-[13px] text-amarelo">{dados.aviso}</p>}
          <div className="grid sm:grid-cols-4 border-y border-linha divide-x divide-linha">
            {([
              ['Gasto', moeda(dados.total.gasto), dados.total.gasto ? 'vermelho' : '', verTabela], ['Leads no Rito', num(dados.total.leads_rito), 'azul', para('contatos')],
              ['Viraram cliente', num(dados.total.clientes), dados.total.clientes ? 'verde' : '', para('clientes')],
              ['Custo por cliente', dados.total.gasto != null && dados.total.clientes ? moeda(Math.round((dados.total.gasto / dados.total.clientes) * 100) / 100) : '—', 'forte', verTabela],
            ] as Array<[string, string, string, (() => void) | undefined]>).map(([r, v, cor, abrir]) => (
              <button key={r} type="button" className="k-numero-abre" onClick={abrir} disabled={!abrir}><span>{r}</span><b className={cor ? `k-n-${cor}` : ''}>{v}</b></button>
            ))}
          </div>
          {dados.campanhas.length === 0 ? (
            <p className="text-[13px] text-apoio">Nenhuma campanha no período.</p>
          ) : (
            <div className="k-tabela-caixa" id="tabela-campanhas">
              <table className="k-tabela" ref={emCartoes}>
                <thead>
                  <tr>{['Campanha', 'Gasto', 'Cliques', 'Leads (Meta)', 'Leads no Rito', 'Clientes', 'Com processo', 'Custo/lead', 'Custo/cliente'].map((h) => <th key={h} className="text-left">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {dados.campanhas.map((c) => (
                    <tr key={c.campanha_id || 'sem'} className="tabular-nums">
                      <td className="font-medium">{c.campanha_nome}</td>
                      <td>{moeda(c.gasto)}</td>
                      <td>{num(c.cliques)}</td>
                      <td>{num(c.leads_meta)}</td>
                      <td>{c.leads_rito}</td>
                      <td>{c.clientes}</td>
                      <td>{c.com_processo}</td>
                      <td>{moeda(c.custo_por_lead)}</td>
                      <td className="font-semibold">{moeda(c.custo_por_cliente)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[13px] text-apoio">Período {dataBr(dados.periodo.desde)} a {dataBr(dados.periodo.ate)}. Os números da Meta são atualizados a cada 10 minutos.</p>
        </>
      )}
    </section>
  );
}
