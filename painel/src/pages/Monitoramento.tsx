// Monitoramento (E07b): "Consultar agora" e "Relatório das Consultas".
import { useCallback, useEffect, useState } from 'react';
import { monitoramentoApi, type RelatorioConsultas } from '../lib/api-intimacoes';
import { Botao, Grupo, Pilula, Tabela, Vazio } from '../ui/kit';
import { fusoDoEscritorio } from '../lib/format';

const falhou = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível.');
const quando = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() }) : 'nunca');

type Aviso = (m: string | null) => void;

export function ConsultarAgora({ setAviso, setErro }: { setAviso: Aviso; setErro: Aviso }) {
  const [ocupado, setOcupado] = useState(false);
  const consultar = async () => {
    setOcupado(true); setAviso(null); setErro(null);
    try {
      const r = await monitoramentoApi.consultarAgora();
      const partes = [
        r.iniciadas && `${r.iniciadas} em consulta agora: as publicações aparecem em instantes`,
        r.em_andamento && `${r.em_andamento} já em andamento`,
        r.recentes && `${r.recentes} consultada(s) há menos de 5 minutos (limite do DJEN)`,
      ].filter(Boolean);
      setAviso(partes.length ? `${partes.join('; ')}.` : 'Não há OAB nem nome monitorado para consultar.');
    } catch (e) { setErro(falhou(e)); } finally { setOcupado(false); }
  };
  return (
    <Grupo titulo="Consultar o DJEN agora">
      <p className="text-[14px] mb-3">Consulta todas as OABs e todos os nomes monitorados, sem esperar o horário automático.</p>
      <Botao escuro onClick={() => void consultar()} disabled={ocupado}>Consultar agora</Botao>
      <p className="text-[14px] mt-3">
        <strong>Outras fontes (como o Publijus) não podem ser consultadas daqui:</strong> elas só enviam publicações para o
        Rito quando querem. O último envio de cada uma está no Relatório das Consultas.
      </p>
    </Grupo>
  );
}

export function RelatorioDasConsultas({ setErro }: { setErro: Aviso }) {
  const [r, setR] = useState<RelatorioConsultas | null>(null);
  const [soErros, setSoErros] = useState(false);
  const carregar = useCallback(() => {
    monitoramentoApi.relatorio(soErros).then(setR).catch((e) => setErro(falhou(e)));
  }, [soErros, setErro]);
  useEffect(carregar, [carregar]);
  if (!r) return null;

  const alvos = [
    ...r.oabs.map((o) => ({ ...o, chave: `o${o.id}`, nome: `OAB ${o.numero}/${o.uf}` })),
    ...r.termos.map((t) => ({ ...t, chave: `t${t.id}`, nome: `Nome: ${t.termo}` })),
  ];
  return (
    <div className="space-y-4">
      {!r.rotina.ligada && <div className="k-aviso" data-tom="urgente">A consulta automática está desligada neste servidor: só há consulta quando alguém pede.</div>}
      <Grupo titulo="Última consulta no DJEN">
        <Tabela
          linhas={alvos} chave={(a) => a.chave} rotulo="itens" porPagina={20}
          vazio={<Vazio titulo="Nenhuma OAB ou nome monitorado" />}
          colunas={[
            { id: 'nome', titulo: 'O que é consultado', celula: (a) => a.nome },
            { id: 'ultima', titulo: 'Última vez que deu certo', celula: (a) => (a.consultando ? 'consultando agora' : quando(a.consultado_em)) },
            { id: 'proxima', titulo: 'Próxima', celula: (a) => (r.rotina.ligada ? quando(a.proxima_consulta) : '—') },
            { id: 'erro', titulo: 'Situação', celula: (a) => (a.ultimo_erro ? <><Pilula tom="urgente">erro</Pilula> {a.ultimo_erro}</> : <Pilula tom="suave">sem erro</Pilula>) },
          ]}
        />
        <p className="text-[14px] mt-2">
          Processos acompanhados um a um: {r.processos.monitorados}; última consulta {quando(r.processos.ultima_consulta)}
          {r.processos.com_erro ? `; ${r.processos.com_erro} com erro (abra o processo para ver)` : ''}.
        </p>
      </Grupo>

      <Grupo titulo="Fontes que enviam publicações">
        {r.fontes.length === 0 ? <p className="text-[14px]">Nenhuma fonte além do DJEN.</p> : (
          <Tabela
            linhas={r.fontes} chave={(f) => f.id} rotulo="fontes"
            colunas={[
              { id: 'nome', titulo: 'Fonte', celula: (f) => <>{f.nome} {!f.ativa && <Pilula tom="suave">desligada</Pilula>}</> },
              { id: 'envio', titulo: 'Último envio', celula: (f) => quando(f.ultimo_envio) },
              { id: 'falhas', titulo: 'Envios com problema', celula: (f) => (f.com_falhas ? <Pilula tom="urgente">{f.com_falhas}</Pilula> : '0') },
            ]}
          />
        )}
      </Grupo>

      <Grupo titulo="Histórico (as 200 mais recentes)">
        <div className="flex flex-wrap gap-2 mb-2">
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={soErros} onChange={(e) => setSoErros(e.target.checked)} /> Só com erro</label>
          <Botao onClick={carregar}>Atualizar</Botao>
        </div>
        <Tabela
          linhas={r.historico} chave={(h) => h.id} rotulo="consultas" porPagina={20} reiniciarCom={soErros}
          vazio={<Vazio titulo="Nenhuma consulta registrada">O histórico começa a contar a partir desta versão.</Vazio>}
          colunas={[
            { id: 'quando', titulo: 'Quando', celula: (h) => quando(h.criado_em) },
            { id: 'oque', titulo: 'O que', celula: (h) => h.rotulo },
            { id: 'como', titulo: 'Como', celula: (h) => (h.manual ? 'pedida' : 'automática') },
            { id: 'result', titulo: 'Resultado', celula: (h) => (h.ok ? <>{h.novas ?? 0} nova(s){h.erro ? ` · ${h.erro}` : ''}</> : <><Pilula tom="urgente">erro</Pilula> {h.erro}</>) },
          ]}
        />
      </Grupo>
    </div>
  );
}
