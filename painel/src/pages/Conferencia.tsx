// Conferência entre fontes de publicação (E07): o que o DJEN trouxe e a outra fonte não (e o contrário) e os envios que
// não deram para ler. O cadastro das fontes e da Controladoria fica em Monitoramento > Configurações.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  publicacoesApi, type ConferenciaFonte, type ConfigControladoria, type EnvioNaoLido, type FontePublicacao, type PublicacaoConferida,
} from '../lib/api-intimacoes';
import { fluxosApi, type FluxoComFases } from '../lib/api-fluxos';
import { formatarDataCurta, fusoDoEscritorio } from '../lib/format';
import { Botao, Campo, FalhaAoCarregar, Grupo, Pilula, Tabela, Vazio } from '../ui/kit';
import { confirmar } from '../ui/perguntas';

const falhou = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível.');
const mes = (m: string) => m.split('-').reverse().join('/');

function ListaSo({ titulo, itens }: { titulo: string; itens: PublicacaoConferida[] }) {
  return (
    <div>
      <h4 className="text-[13px] font-semibold mb-1">{titulo} ({itens.length})</h4>
      <Tabela
        linhas={itens} chave={(p) => p.id} rotulo="publicações" vazio={<Vazio titulo="Nenhuma" />}
        colunas={[
          { id: 'data', titulo: 'Data', celula: (p) => formatarDataCurta(p.data), ordem: (p) => p.data },
          { id: 'trib', titulo: 'Tribunal', celula: (p) => p.tribunal || '—' },
          { id: 'num', titulo: 'Processo', classe: 'k-principal', celula: (p) => <>{p.numero_cnj} {p.duvida && <Pilula tom="alerta">possível repetida</Pilula>}</> },
        ]}
      />
    </div>
  );
}

type Avisos = { setAviso: (m: string | null) => void; setErro: (m: string | null) => void };

export function PainelConferencia({ setAviso, setErro }: Avisos) {
  const [conf, setConf] = useState<ConferenciaFonte[] | null>(null); // nulo: sem resposta
  const [semResposta, setSemResposta] = useState(false);
  const [naoLidos, setNaoLidos] = useState<EnvioNaoLido[]>([]);
  const [datas, setDatas] = useState<PublicacaoConferida[]>([]);

  const carregar = useCallback(async () => {
    try {
      const [c, n] = await Promise.all([publicacoesApi.conferencia(), publicacoesApi.naoLidos()]);
      setConf(c.fontes); setDatas(c.datas_a_conferir); setNaoLidos(n.recebidas); setSemResposta(false);
    } catch { setSemResposta(true); }
  }, [setErro]);
  useEffect(() => { void carregar(); }, [carregar]);

  const fazer = async (acao: () => Promise<unknown>, ok?: string) => {
    try { await acao(); if (ok) setAviso(ok); await carregar(); } catch (e) { setErro(falhou(e)); }
  };

  return (
    <div className="space-y-4">
      {naoLidos.length > 0 && (
        <Grupo titulo={`Envios que o Rito não conseguiu ler por inteiro (${naoLidos.length})`}>
          <p className="text-[14px] mb-2">O que chegou está guardado. Confira cada um e marque como resolvido só depois.</p>
          <ul className="space-y-2">
            {naoLidos.map((n) => (
              <li key={n.id} className="rounded-[var(--rito-canto)] bg-recuo p-3 text-[14px] space-y-2">
                <p><strong>{n.fonte}</strong> · {new Date(n.recebido_em).toLocaleString('pt-BR', { timeZone: fusoDoEscritorio() })} · {n.problemas.map((p) => (p.item ? `item ${p.item}: ${p.motivo}` : p.motivo)).join(' ') || 'Ainda não processado.'}</p>
                {n.corpo && <details><summary className="cursor-pointer">Ver o que chegou</summary><pre className="whitespace-pre-wrap break-all max-h-60 overflow-auto mt-2">{n.corpo}</pre></details>}
                <div className="flex gap-2">
                  {n.corpo && <Botao onClick={() => void fazer(() => publicacoesApi.reprocessar(n.id), 'Lido de novo.')}>Tentar ler de novo</Botao>}
                  <Botao onClick={() => void confirmar({ titulo: 'Marcar como resolvido?', texto: 'Já conferiu este envio? Ele sai desta lista, mas continua guardado.', botao: 'Marcar como resolvido' }).then((ok) => { if (ok) void fazer(() => publicacoesApi.resolver(n.id)); })}>Marcar como resolvido</Botao>
                </div>
              </li>
            ))}
          </ul>
        </Grupo>
      )}

      {datas.length > 0 && (
        <Grupo titulo={`Datas a conferir (${datas.length})`}>
          <p className="text-[14px] mb-2">A fonte não deixou clara a data destas publicações. Abra cada uma em Publicações e confirme ou corrija antes de contar o prazo.</p>
          <ListaSo titulo="Esperando conferência" itens={datas} />
        </Grupo>
      )}

      {semResposta ? <FalhaAoCarregar oQue="a conferência entre fontes" onTentar={() => void carregar()} /> : !conf ? (
        <div className="k-grupo"><div className="k-vazio">Carregando…</div></div>
      ) : conf.length === 0 ? (
        <Vazio titulo="Ainda não há o que comparar">A comparação começa quando a primeira fonte além do DJEN enviar publicações.</Vazio>
      ) : conf.map((c) => (
        <Grupo key={c.fonte} titulo={`DJEN × ${c.nome}`}>
          <p className="text-[14px] mb-3">
            Desde {formatarDataCurta(c.desde)}: <strong>{c.total}</strong> publicações; {c.ambas} nas duas; <strong>{c.so_djen.length}</strong> que {c.nome} não captou;{' '}
            <strong>{c.so_fonte.length}</strong> que o DJEN não trouxe{c.duvidas ? `; ${c.duvidas} marcadas como possível repetida (resolva antes de tirar conclusões)` : ''}.
            As de hoje ainda podem chegar pela outra fonte.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <ListaSo titulo={`Só no DJEN (${c.nome} perdeu)`} itens={c.so_djen} />
            <ListaSo titulo={`Só em ${c.nome} (DJEN não trouxe)`} itens={c.so_fonte} />
          </div>
          <h4 className="text-[14px] font-semibold mt-4 mb-1">Mês a mês</h4>
          <Tabela
            linhas={c.meses} chave={(m) => m.mes} rotulo="meses"
            colunas={[
              { id: 'mes', titulo: 'Mês', celula: (m) => mes(m.mes) },
              { id: 'total', titulo: 'Publicações', celula: (m) => m.total },
              { id: 'ambas', titulo: 'Nas duas', celula: (m) => m.ambas },
              { id: 'sod', titulo: `${c.nome} perdeu`, celula: (m) => m.so_djen },
              { id: 'sof', titulo: 'DJEN não trouxe', celula: (m) => m.so_fonte },
            ]}
          />
        </Grupo>
      ))}
    </div>
  );
}

/** Só o responsável pelo escritório chega aqui (a API também confere). */
export function PainelFontes({ setAviso, setErro }: Avisos) {
  const [fontes, setFontes] = useState<FontePublicacao[]>([]);
  const [config, setConfig] = useState<ConfigControladoria | null>(null);
  const [quadros, setQuadros] = useState<FluxoComFases[]>([]);
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState<{ nome: string; url: string } | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [f, k] = await Promise.all([publicacoesApi.fontes(), publicacoesApi.config()]);
      setFontes(f.fontes); setConfig(k.config);
    } catch (e) { setErro(falhou(e)); }
  }, [setErro]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { fluxosApi.listar().then((r) => setQuadros(r.fluxos.filter((q) => q.ativo))).catch(() => setQuadros([])); }, []);

  const fazer = async (acao: () => Promise<unknown>, ok?: string) => {
    try { await acao(); if (ok) setAviso(ok); await carregar(); } catch (e) { setErro(falhou(e)); }
  };

  const criar = (e: FormEvent) => {
    e.preventDefault();
    void fazer(async () => { const r = await publicacoesApi.criarFonte(nome); setEndereco({ nome: r.fonte.nome, url: r.endereco }); setNome(''); });
  };

  const fases = quadros.find((q) => q.id === config?.fluxo_id)?.fases.filter((f) => f.ativo) || [];

  return (
    <div className="space-y-4">
      <Grupo titulo="Fontes de publicação além do DJEN">
        <ul className="space-y-2 text-[14px]">
          {fontes.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-[var(--rito-canto)] bg-recuo p-3">
              <strong>{f.nome}</strong>
              <span>{f.ultimo_envio ? `último envio em ${new Date(f.ultimo_envio).toLocaleString('pt-BR', { timeZone: fusoDoEscritorio() })}` : 'ainda não enviou nada'}</span>
              {!f.ativa && <Pilula tom="suave">desligada</Pilula>}
              {(
                <span className="ml-auto flex gap-2">
                  <Botao onClick={() => void confirmar({ titulo: 'Gerar um endereço novo?', texto: 'O antigo para de receber na hora.', botao: 'Gerar endereço' }).then((ok) => { if (ok) void fazer(async () => { const r = await publicacoesApi.novoEndereco(f.id); setEndereco({ nome: f.nome, url: r.endereco }); });  })}>Endereço novo</Botao>
                  <Botao onClick={() => void fazer(() => publicacoesApi.editarFonte(f.id, !f.ativa))}>{f.ativa ? 'Desligar' : 'Ligar'}</Botao>
                </span>
              )}
            </li>
          ))}
        </ul>
        {endereco && (
          <div className="rounded-[var(--rito-canto)] bg-recuo p-3 text-[14px] space-y-2 mt-2">
            <p>Endereço de <strong>{endereco.nome}</strong>. Cadastre-o no sistema de captação como “webhook”. Ele é secreto e <strong>aparece só agora</strong>.</p>
            <code className="block break-all">{endereco.url}</code>
            <Botao onClick={() => void navigator.clipboard.writeText(endereco.url).then(() => setAviso('Endereço copiado.'))}>Copiar</Botao>
          </div>
        )}
        {(
          <form onSubmit={criar} className="flex flex-wrap items-end gap-2 mt-3">
            <Campo rotulo="Nome do novo sistema de captação"><input className="k-input" required maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Publijus" /></Campo>
            <Botao escuro type="submit">Cadastrar e gerar endereço</Botao>
          </form>
        )}
      </Grupo>

      {config && (
        <Grupo titulo="Cartões da Controladoria">
          <p className="text-[14px] mb-2">Cada publicação nova vira um cartão no quadro escolhido. O que chegou antes de ligar fica de fora.</p>
          <div className="flex flex-wrap items-end gap-3">
            <Campo rotulo="Quadro">
              <select className="k-input" value={config.fluxo_id ?? ''} onChange={(e) => void fazer(() => publicacoesApi.salvarConfig({ fluxo_id: e.target.value ? Number(e.target.value) : null }), 'Salvo.')}>
                <option value="">(não criar cartões)</option>
                {quadros.map((q) => <option key={q.id} value={q.id}>{q.nome}</option>)}
              </select>
            </Campo>
            {config.fluxo_id && (
              <Campo rotulo="Fase de entrada">
                <select className="k-input" value={config.fase_id ?? ''} onChange={(e) => void fazer(() => publicacoesApi.salvarConfig({ fase_id: Number(e.target.value) }), 'Salvo.')}>
                  {fases.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </Campo>
            )}
          </div>
          <label className="flex items-center gap-2 text-[14px] mt-2">
            <input type="checkbox" checked={config.criar_processo} onChange={(e) => void fazer(() => publicacoesApi.salvarConfig({ criar_processo: e.target.checked }), 'Salvo.')} />
            Cadastrar o processo que ainda não existir
          </label>
          <label className="flex items-center gap-2 text-[14px] mt-1">
            <input type="checkbox" checked={config.usar_ia} onChange={(e) => void fazer(() => publicacoesApi.salvarConfig({ usar_ia: e.target.checked }), 'Salvo.')} />
            Pedir à IA do escritório resumo e prazo sugerido (usa a IA já configurada e autorizada; dados pessoais vão escondidos)
          </label>
        </Grupo>
      )}
    </div>
  );
}
