// Integrações (E13): onde o dono vê tudo o que o Rito conversa com serviços de fora (Google Drive, Google Agenda, ZapSign,
// WhatsApp, IA), liga e desliga a conexão com o Google, confirma os documentos que vão para o Drive e lê o registro de
// cada tentativa: o que aconteceu, ONDE falhou e COMO resolver. Nunca mostra chave nem token.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, FileCheck2, FolderSync, Plug, ScrollText, Zap } from 'lucide-react';
import { googleApi, type CartaoIntegracao, type ConfigGoogle, type ItemFila, type LogIntegracao, type StatusIntegracoes } from '../lib/api-google';
import { agentesApi, type ProvedorIa } from '../lib/api-agentes';
import { mensagem } from '../components/fluxos/Modais';
import { Abas, Botao, Campo, FalhaAoCarregar, Pilula, Vazio, emCartoes, Blocos } from '../ui/kit';
import { falhaDe } from '../lib/api';
import { confirmar as querMesmo } from '../ui/perguntas';
import { useAba } from '../lib/endereco';
import { fusoDoEscritorio } from '../lib/format';
import { TrocaSuave } from '../ui/troca';

type Aba = 'geral' | 'google' | 'registro';
type Aviso = { tom: 'ok' | 'erro'; texto: string } | null;

const CAIXA = 'k-cartao gap-3';
const quando = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() }) : '—');
const ROTULO_INTEGRACAO: Record<string, string> = {
  google: 'Google (conexão)', google_drive: 'Google Drive', google_agenda: 'Google Agenda', zapsign: 'ZapSign', whatsapp: 'WhatsApp', ia: 'Inteligência artificial',
};

function AvisoTela({ aviso }: { aviso: Aviso }) {
  if (!aviso) return null;
  return <p role={aviso.tom === 'erro' ? 'alert' : 'status'} className={`k-aviso ${aviso.tom === 'erro' ? 'k-aviso-erro' : ''}`}>{aviso.texto}</p>;
}

function PilulaEstado({ estado }: { estado: CartaoIntegracao['estado'] }) {
  if (estado === 'erro') return <Pilula tom="urgente">Com erro</Pilula>;
  if (estado === 'ok') return <Pilula tom="ok">Funcionando</Pilula>;
  return <Pilula tom="suave">Desligada</Pilula>;
}

// ---------------------------------------------------------------- Visão geral
function Geral({ status, irPara }: { status: StatusIntegracoes | null; irPara: (a: Aba, integracao?: string) => void }) {
  if (!status) return <Blocos linhas={3} />;
  const a = status.automacoes;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {status.integracoes.map((c) => (
          <section key={c.id} className={CAIXA}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">{c.nome}</h3>
              <PilulaEstado estado={c.estado} />
            </div>
            <ul className="text-sm space-y-1 text-[var(--sl-texto-suave,inherit)]">
              {c.modo && <li>Modo: {c.modo === 'simulado' ? 'simulado (nada sai do servidor)' : c.modo}</li>}
              {c.detalhe && <li>Conta: {c.detalhe}</li>}
              {c.id === 'google_drive' && <li>Documentos esperando confirmação: <b>{c.pendentes ?? 0}</b>{c.com_erro ? <> · com erro: <b>{c.com_erro}</b></> : null}</li>}
              {c.id === 'google_agenda' && <li>Itens na agenda: <b>{c.enviados ?? 0}</b> · último envio: {quando(c.ultimo_envio)}</li>}
              {c.numeros && (c.numeros.length ? c.numeros.map((n) => <li key={n.id}>{n.nome} ({n.funcao}): {n.conectado ? 'conectado' : 'desconectado'}</li>) : <li>Nenhum número cadastrado.</li>)}
              {c.provedores && (c.provedores.length ? c.provedores.map((p) => <li key={p.id}>{p.nome}: {p.pronto ? 'pronta' : 'falta chave ou aceite'}</li>) : <li>Nenhuma IA configurada.</li>)}
              <li>Erros nas últimas 24 h: <b>{c.erros_24h}</b>{c.ultimo_em ? ` · última atividade ${quando(c.ultimo_em)}` : ''}</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              {(c.id === 'google_drive' || c.id === 'google_agenda') && <Botao onClick={() => irPara('google')}>Configurar</Botao>}
              {c.id === 'google_drive' && <Botao onClick={() => window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'drive' }))}>Documentos</Botao>}
              {c.id === 'zapsign' && <span className="k-campo-dica">Chave e modelo: Integrações › CRM e contratos.</span>}
              {c.id === 'whatsapp' && <span className="k-campo-dica">Números e QR: Integrações › WhatsApp.</span>}
              {c.id === 'ia' && <span className="k-campo-dica">Chaves e aceite: Inteligência artificial › Agentes de IA › Provedores.</span>}
              <Botao onClick={() => irPara('registro', c.id)}>Ver registro</Botao>
            </div>
          </section>
        ))}
      </div>
      <section className={CAIXA}>
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Automações</h3>{a.erros_24h > 0 ? <Pilula tom="urgente">{a.erros_24h} com erro (24 h)</Pilula> : <Pilula tom="ok">Sem erros (24 h)</Pilula>}</div>
        <p className="text-sm">Ligadas: <b>{a.ativas}</b> de {a.total} · rodaram bem nas últimas 24 h: <b>{a.ok_24h}</b> · na fila: <b>{a.na_fila}</b></p>
        {a.falhas.length > 0 && (
          <div className="space-y-2">
            <span className="k-campo-dica">Últimas falhas (abra o cartão no quadro para ver o passo exato):</span>
            {a.falhas.map((f) => (
              <div key={f.id} className="rounded-[var(--rito-canto)] bg-solido p-3 text-sm">
                <b>{f.automacao}</b> · {quando(f.criado_em)}{f.card_id ? ` · cartão ${f.card_id}` : ''}
                <div>{f.erro || 'Sem detalhe.'}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- Google
function Google({ onMudou }: { onMudou: () => void }) {
  const [g, setG] = useState<ConfigGoogle | null>(null);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [cid, setCid] = useState('');
  const [segredo, setSegredo] = useState('');
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const [agendas, setAgendas] = useState<Array<{ id: string; nome: string }>>([]);
  const [provedores, setProvedores] = useState<ProvedorIa[]>([]);
  const [subpastas, setSubpastas] = useState('');
  const [raiz, setRaiz] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => googleApi.config().then((r) => { setG(r.google); setSubpastas(r.google.subpastas.join(', ')); setRaiz(r.google.raiz_nome); setFalha(null); }).catch((e) => setFalha(falhaDe(e))), []);
  useEffect(() => {
    void carregar();
    agentesApi.provedores().then((r) => setProvedores(r.provedores)).catch(() => undefined);
    const h = window.location.hash;
    if (h.includes('google=ok')) setAviso({ tom: 'ok', texto: 'Conectado ao Google.' });
    else if (h.includes('google=erro')) setAviso({ tom: 'erro', texto: 'A conexão com o Google não foi concluída. Veja o registro para saber o motivo e como resolver.' });
  }, [carregar]);

  async function fazer(f: () => Promise<unknown>, ok: string) {
    setAviso(null); setOcupado(true);
    try { await f(); setAviso({ tom: 'ok', texto: ok }); await carregar(); onMudou(); } catch (e) { setAviso({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  async function conectar() {
    setAviso(null); setOcupado(true);
    try {
      const r = await googleApi.conectar();
      if (r.url) { window.location.href = r.url; return; }
      setAviso({ tom: 'ok', texto: 'Conectado ao Google simulado.' }); await carregar(); onMudou();
    } catch (e) { setAviso({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  async function listarAgendas() {
    setAviso(null);
    try { setAgendas((await googleApi.agendas()).agendas); } catch (e) { setAviso({ tom: 'erro', texto: mensagem(e) }); }
  }

  const semDados = falha && <FalhaAoCarregar oQue="a conexão com o Google" motivo={falha.motivo} onTentar={() => { setFalha(null); void carregar(); }} />;
  if (!g) return <div className="space-y-4"><AvisoTela aviso={aviso} />{semDados || <Blocos linhas={3} />}</div>;
  const real = g.modo === 'real';
  return (
    <div className="space-y-4">
      <AvisoTela aviso={aviso} />
      {semDados}
      <section className={CAIXA}>
        <h3 className="font-semibold">1. Modo</h3>
        <p className="text-sm">No modo <b>simulado</b> nada sai do servidor: é um Google de mentirinha para ensaiar. No modo <b>real</b> o Rito usa o Google do escritório. Trocar de modo desconecta.</p>
        <div className="flex gap-2">
          <Botao escuro={!real} onClick={() => !ocupado && real && void fazer(() => googleApi.modo('simulado'), 'Modo simulado.')}>Simulado</Botao>
          <Botao escuro={real} onClick={() => !ocupado && !real && void fazer(() => googleApi.modo('real'), 'Modo real. Cadastre o cliente OAuth e conecte.')}>Real</Botao>
        </div>
      </section>

      {real && (
        <section className={CAIXA}>
          <h3 className="font-semibold">2. Cliente OAuth do Google</h3>
          <p className="text-sm">É o “cadastro do aplicativo” que você cria no Google Cloud (projeto <b>Rito Backup</b>, em APIs e serviços › Credenciais › Criar credenciais › ID do cliente OAuth › Aplicativo da Web). Ligue também as APIs do <b>Google Drive</b> e do <b>Google Agenda</b>. Cole aqui o ID e o segredo: o segredo fica cifrado e nunca volta para a tela.</p>
          <Campo rotulo="Endereço de retorno (cole em “URIs de redirecionamento autorizados”)">
            <div className="fx-linha">
              <input className="k-input" readOnly value={g.endereco_de_retorno || 'Defina RITO_URL_PUBLICA no servidor'} onFocus={(e) => e.target.select()} />
              <Botao icone={copiado ? Check : Copy} onClick={() => { if (g.endereco_de_retorno) { void navigator.clipboard.writeText(g.endereco_de_retorno); setCopiado(true); } }}>{copiado ? 'Copiado' : 'Copiar'}</Botao>
            </div>
          </Campo>
          <div className="grid gap-3 md:grid-cols-2">
            <Campo rotulo={g.cliente.definido ? `ID do cliente (guardado, termina em …${g.cliente.fim})` : 'ID do cliente'}><input className="k-input" autoComplete="off" value={cid} onChange={(e) => setCid(e.target.value)} placeholder="1234…apps.googleusercontent.com" /></Campo>
            <Campo rotulo="Segredo do cliente"><input className="k-input" type="password" autoComplete="new-password" value={segredo} onChange={(e) => setSegredo(e.target.value)} placeholder={g.cliente.definido ? '•••••• (guardado)' : ''} /></Campo>
          </div>
          <Botao escuro disabled={ocupado || !cid || !segredo} onClick={() => void fazer(async () => { await googleApi.salvarCliente(cid.trim(), segredo.trim()); setCid(''); setSegredo(''); }, 'Cliente OAuth guardado (cifrado). Agora conecte.')}>Guardar cliente OAuth</Botao>
          <p className="k-campo-dica">Permissões pedidas ao Google (as mínimas): arquivos que o próprio Rito criar no Drive, criar eventos e listar as suas agendas. O Rito não enxerga o resto do seu Drive.</p>
        </section>
      )}

      <section className={CAIXA}>
        <h3 className="font-semibold">{real ? '3' : '2'}. Conexão</h3>
        {g.conectado ? (
          <>
            <p className="text-sm"><Pilula tom="ok">Conectado</Pilula> {g.conta_google ? `como ${g.conta_google}` : ''} {g.conectado_em ? `· desde ${quando(g.conectado_em)}` : ''}</p>
            <Botao disabled={ocupado} onClick={() => void querMesmo({ titulo: 'Desconectar do Google?', texto: 'O Rito para de enviar documentos e compromissos até você conectar de novo. Os arquivos que já estão no Drive continuam lá.', botao: 'Desconectar' }).then((ok) => { if (ok) void fazer(googleApi.desconectar, 'Desconectado: o token foi apagado.'); })}>Desconectar</Botao>
          </>
        ) : (
          <Botao escuro icone={Plug} disabled={ocupado || (real && !g.cliente.definido)} onClick={() => void conectar()}>Conectar com o Google</Botao>
        )}
      </section>

      {g.conectado && (
        <>
          <section className={CAIXA}>
            <h3 className="font-semibold">Pastas no Drive</h3>
            <p className="text-sm">Estrutura: <b>{g.raiz_nome}/&lt;cliente&gt;/&lt;caso ou processo&gt;/{g.subpastas.join(' · ')}</b></p>
            <div className="grid gap-3 md:grid-cols-2">
              <Campo rotulo="Pasta principal"><input className="k-input" value={raiz} onChange={(e) => setRaiz(e.target.value)} /></Campo>
              <Campo rotulo="Subpastas (separe por vírgula)"><input className="k-input" value={subpastas} onChange={(e) => setSubpastas(e.target.value)} /></Campo>
            </div>
            {g.raiz_fixada && <p className="text-xs text-slate-500">A pasta principal já existe no Drive e o Rito a reconhece pelo número dela, não pelo nome. Você pode movê-la ou renomeá-la no próprio Drive; mudar o nome aqui não cria outra pasta.</p>}
            <Botao disabled={ocupado} onClick={() => void fazer(() => googleApi.opcoes({ raiz_nome: raiz, subpastas: subpastas.split(',').map((s) => s.trim()).filter(Boolean) }), 'Estrutura salva (vale para as pastas novas).')}>Salvar estrutura</Botao>
          </section>

          <section className={CAIXA}>
            <h3 className="font-semibold">Documentos que chegam no WhatsApp</h3>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={g.envio_automatico} disabled={ocupado} onChange={(e) => void fazer(() => googleApi.opcoes({ envio_automatico: e.target.checked }), e.target.checked ? 'Envio automático ligado.' : 'Agora uma pessoa confirma cada lote.')} />
              <span><b>Enviar sozinho ao Drive</b>, sem ninguém confirmar. Desligado (recomendado): os documentos esperam em Documentos › Para o Drive. Vale também para conversas do número pessoal que já viraram cartão no CRM.</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={g.ia_classificar} disabled={ocupado || !g.ia_provedor} onChange={(e) => void fazer(() => googleApi.opcoes({ ia_classificar: e.target.checked }), 'Salvo.')} />
              <span>Pedir ajuda da IA para dizer o tipo do documento quando o nome do arquivo não ajuda. Só o nome e a legenda vão, com CPF, nomes e contatos trocados por marcadores, e só se você já deu o aceite desse provedor em Inteligência artificial › Agentes de IA › Provedores.</span>
            </label>
            <Campo rotulo="IA para classificar">
              <select className="k-input" value={g.ia_provedor || ''} disabled={ocupado} onChange={(e) => void fazer(() => googleApi.opcoes({ ia_provedor: e.target.value || null, ...(e.target.value ? {} : { ia_classificar: false }) }), 'Salvo.')}>
                <option value="">Nenhuma</option>
                {provedores.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.pronto ? '' : ' (falta chave ou aceite)'}</option>)}
              </select>
            </Campo>
          </section>

          <section className={CAIXA}>
            <h3 className="font-semibold">Google Agenda <small className="k-campo-dica">(Rito → Google; trazer eventos do Google fica para depois)</small></h3>
            <p className="text-sm">Agenda escolhida: <b>{g.agenda ? g.agenda.nome : 'nenhuma'}</b></p>
            <div className="flex flex-wrap gap-2 items-center">
              <Botao onClick={() => void listarAgendas()}>Escolher a agenda</Botao>
              {agendas.map((a) => <Botao key={a.id} onClick={() => void fazer(() => googleApi.escolherAgenda(a.id), 'Agenda escolhida.')}>{a.nome}</Botao>)}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={g.agenda_ativa} disabled={ocupado || !g.agenda} onChange={(e) => void fazer(() => googleApi.opcoes({ agenda_ativa: e.target.checked }), e.target.checked ? 'Envio para a agenda ligado.' : 'Envio desligado.')} />
              <span>Mandar compromissos (audiências, perícias, atendimentos) e prazos em aberto para essa agenda. Só vai o título, o dia e o número do processo; o que mudar é atualizado e o que for cancelado ou cumprido sai da agenda.</span>
            </label>
            <Botao icone={FolderSync} disabled={ocupado || !g.agenda_ativa} onClick={() => void fazer(async () => { const r = await googleApi.enviarAgenda(); setAviso({ tom: r.resultado.erros ? 'erro' : 'ok', texto: `Agenda: ${r.resultado.criados} novo(s), ${r.resultado.atualizados} atualizado(s), ${r.resultado.removidos} retirado(s)${r.resultado.erros ? `, ${r.resultado.erros} com erro (veja o registro)` : ''}.` }); }, 'Feito.')}>Enviar agora</Botao>
          </section>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Documentos para o Drive (aba de Documentos, só do responsável)
export function FilaDrive() {
  const [itens, setItens] = useState<ItemFila[] | null>(null);
  const [tipos, setTipos] = useState<string[]>([]);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const [subpastas, setSubpastas] = useState<string[]>([]);
  const [escolha, setEscolha] = useState<Record<number, { tipo?: string; subpasta?: string; marcado: boolean }>>({});
  const [aviso, setAviso] = useState<Aviso>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(() => googleApi.fila().then((r) => { setItens(r.itens); setTipos(r.tipos); setSubpastas(r.subpastas); setEscolha((a) => Object.fromEntries(r.itens.map((i) => [i.id, a[i.id] || { marcado: i.situacao === 'pendente' }]))); setFalha(null); }).catch((e) => setFalha(falhaDe(e))), []);
  useEffect(() => { void carregar(); }, [carregar]);

  const semDados = falha && <FalhaAoCarregar oQue="os documentos para o Drive" motivo={falha.motivo} onTentar={() => { setFalha(null); void carregar(); }} />;
  if (!itens) return semDados || <Blocos linhas={3} />;
  const marcados = itens.filter((i) => escolha[i.id]?.marcado);

  async function confirmar() {
    setAviso(null); setOcupado(true);
    try {
      const r = await googleApi.confirmar(marcados.map((i) => ({ id: i.id, tipo: escolha[i.id]?.tipo ?? i.tipo_sugerido ?? 'Outro', subpasta: escolha[i.id]?.subpasta })));
      const bem = r.resultado.filter((x) => x.ok).length; const mal = r.resultado.filter((x) => !x.ok);
      setAviso({ tom: mal.length ? 'erro' : 'ok', texto: `${bem} enviado(s) ao Drive${mal.length ? `; ${mal.length} com erro: ${mal[0].erro}` : ''}.` });
      await carregar();
    } catch (e) { setAviso({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  async function descartar(id: number) {
    if (!await querMesmo({ titulo: 'Descartar este documento?', texto: 'Ele não vai para o Drive. A cópia recebida no WhatsApp continua guardada.', botao: 'Descartar' })) return;
    try { await googleApi.descartar(id); await carregar(); } catch (e) { setAviso({ tom: 'erro', texto: mensagem(e) }); }
  }

  return (
    <div className="space-y-3">
      <AvisoTela aviso={aviso} />
      {itens.length === 0 ? <Vazio icone={FileCheck2} titulo="Nenhum documento esperando">Os documentos que os clientes mandarem pelo WhatsApp aparecem aqui para você confirmar o envio ao Drive.</Vazio> : (
        <>
          <p className="text-sm">Confira o tipo de cada documento, marque os que valem e envie em lote. O arquivo vai para a subpasta do cliente (ou do caso) no Drive do escritório.</p>
          <div className="overflow-x-auto">
            <table className="k-tabela w-full text-sm" ref={emCartoes}>
              <thead><tr><th /><th>Documento</th><th>Cliente / cartão</th><th>Tipo</th><th>Subpasta</th><th>Situação</th><th /></tr></thead>
              <tbody>
                {itens.map((i) => (
                  <tr key={i.id}>
                    <td className="k-marcar-celula"><input type="checkbox" aria-label={`Marcar ${i.nome_original}`} checked={!!escolha[i.id]?.marcado} onChange={(e) => setEscolha({ ...escolha, [i.id]: { ...escolha[i.id], marcado: e.target.checked } })} /></td>
                    <td className="k-principal"><b>{i.nome_original}</b>{i.legenda ? <div className="k-campo-dica">“{i.legenda}”</div> : null}{i.numero_pessoal && <div><Pilula tom="suave" semPonto>número pessoal</Pilula></div>}</td>
                    <td>{i.cliente_nome || '—'}{i.card_titulo ? <div className="k-campo-dica">{i.card_titulo}</div> : null}</td>
                    <td>
                      <select className="k-input" aria-label="Tipo do documento" value={escolha[i.id]?.tipo ?? i.tipo_sugerido ?? 'Outro'} onChange={(e) => setEscolha({ ...escolha, [i.id]: { ...escolha[i.id], marcado: !!escolha[i.id]?.marcado, tipo: e.target.value } })}>
                        {tipos.map((t) => <option key={t}>{t}</option>)}
                      </select>
                      {i.tipo_sugerido && <div className="k-campo-dica">sugerido {i.sugerido_por === 'ia' ? 'pela IA' : 'pelo nome'}</div>}
                    </td>
                    <td>
                      <select className="k-input" aria-label="Subpasta" value={escolha[i.id]?.subpasta ?? subpastas[0]} onChange={(e) => setEscolha({ ...escolha, [i.id]: { ...escolha[i.id], marcado: !!escolha[i.id]?.marcado, subpasta: e.target.value } })}>
                        {subpastas.map((s) => <option key={s}>{s}</option>)}
                      </select>
                    </td>
                    <td>{i.situacao === 'erro' ? <><Pilula tom="urgente">Erro</Pilula><div className="k-campo-dica">{i.erro}</div></> : <Pilula tom="alerta">Aguardando</Pilula>}</td>
                    <td><Botao onClick={() => void descartar(i.id)}>Descartar</Botao></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Botao escuro icone={Zap} disabled={ocupado || !marcados.length} onClick={() => void confirmar()}>Enviar {marcados.length} ao Drive</Botao>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Registro
function Registro({ inicial }: { inicial?: string }) {
  const [logs, setLogs] = useState<LogIntegracao[] | null>(null);
  const [integracao, setIntegracao] = useState(inicial || '');
  const [nivel, setNivel] = useState('');
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const carregar = useCallback(() => googleApi.logs(integracao || undefined, nivel || undefined).then((r) => { setLogs(r.logs); setFalha(null); }).catch((e) => { setLogs(null); setFalha(falhaDe(e)); }), [integracao, nivel]);
  useEffect(() => { void carregar(); }, [carregar]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3 items-end">
        <Campo rotulo="Integração"><select className="k-input" value={integracao} onChange={(e) => setIntegracao(e.target.value)}><option value="">Todas</option>{Object.entries(ROTULO_INTEGRACAO).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}</select></Campo>
        <Campo rotulo="Tipo"><select className="k-input" value={nivel} onChange={(e) => setNivel(e.target.value)}><option value="">Tudo</option><option value="erro">Só erros</option><option value="aviso">Avisos</option><option value="info">Normal</option></select></Campo>
        <Botao onClick={() => void carregar()}>Atualizar</Botao>
      </div>
      {falha ? <FalhaAoCarregar oQue="o registro" motivo={falha.motivo} onTentar={() => { setFalha(null); void carregar(); }} /> : !logs ? <Blocos linhas={4} /> : logs.length === 0 ? <Vazio icone={ScrollText} titulo="Nada registrado ainda">Aqui aparece cada tentativa das integrações, com a dica de como resolver quando algo falha.</Vazio> : (
        <ul className="space-y-2">
          {logs.map((l) => (
            <li key={l.id} className="rounded-[var(--rito-canto)] bg-solido p-3 text-sm space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {l.nivel === 'erro' ? <AlertTriangle className="w-4 h-4 text-vermelho" /> : <CheckCircle2 className="w-4 h-4 text-verde" />}
                <b>{ROTULO_INTEGRACAO[l.integracao] || l.integracao}</b> <span className="k-campo-dica">{quando(l.criado_em)}{l.usuario_nome ? ` · ${l.usuario_nome}` : ''}</span>
                <Pilula tom={l.nivel === 'erro' ? 'urgente' : l.nivel === 'aviso' ? 'alerta' : 'suave'} semPonto>{l.nivel === 'erro' ? 'Erro' : l.nivel === 'aviso' ? 'Aviso' : 'Normal'}</Pilula>
              </div>
              <div><b>Onde:</b> {l.etapa}</div>
              <div>{l.mensagem}</div>
              {l.dica && l.nivel !== 'info' && <div className="rounded-[var(--rito-canto)] bg-solido p-2"><b>Como resolver:</b> {l.dica}</div>}
              {Object.keys(l.detalhe || {}).length > 0 && <div className="k-campo-dica">{Object.entries(l.detalhe).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- aba "Google e situação" de Integrações
export function IntegracoesGoogle() {
  const inicial = window.location.hash.includes('google=') ? 'google' : 'geral';
  const [aba, setAba] = useAba<Aba>(['geral', 'google', 'registro'], inicial, 'sub');
  const [status, setStatus] = useState<StatusIntegracoes | null>(null);
  const [filtroLog, setFiltroLog] = useState<string | undefined>(undefined);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const carregar = useCallback(() => googleApi.status().then((s) => { setStatus(s); setFalha(null); }).catch((e) => setFalha(falhaDe(e))), []);
  useEffect(() => { void carregar(); }, [carregar]);
  return (
    <>
      <p className="k-sub mb-3">Tudo o que o Rito conversa com serviços de fora: situação, conexão com o Google e o registro de erros com a dica de como resolver.</p>
      <Abas<Aba> valor={aba} onChange={setAba} opcoes={[
        { id: 'geral', rotulo: 'Visão geral', icone: Plug }, { id: 'google', rotulo: 'Google', icone: FolderSync },
        { id: 'registro', rotulo: 'Registro', icone: ScrollText },
      ]} />
      <TrocaSuave chave={aba} className="mt-4">
          {aba === 'geral' && falha && <FalhaAoCarregar oQue="a situação das integrações" motivo={falha.motivo} onTentar={() => { setFalha(null); void carregar(); }} />}
          {aba === 'geral' && (status || !falha) && <Geral status={status} irPara={(a, integracao) => { setFiltroLog(integracao); setAba(a); }} />}
          {aba === 'google' && <Google onMudou={() => void carregar()} />}
          {aba === 'registro' && <Registro key={filtroLog || 'todas'} inicial={filtroLog} />}
      </TrocaSuave>
    </>
  );
}
