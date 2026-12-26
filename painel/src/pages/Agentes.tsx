// Agentes de IA (E11): o escritório monta agentes em passos, testa com dados fictícios e liga aos quadros pela ação
// "Rodar um agente de IA" das automações. A IA só gera RASCUNHO: aprovar e protocolar continuam sendo de advogado.
// Sai para a nuvem só o que passou pelo sigilo (CPF, telefone, nomes viram marcadores) e só com o aceite do responsável.
import { useCallback, useEffect, useState } from 'react';
import { Bot, ChevronLeft, ChevronRight, ExternalLink, History, Play, Plus, Power, Scale, Sparkles } from 'lucide-react';
import { falhaDe, type SessaoRito } from '../lib/api';
import {
  agentesApi, type Agente, type ConfigAgente, type ProvedorIa, type ConfigJusratio, type ExecucaoAgente, type OpcoesAgentes, type ResultadoAgente, type TipoAgente, type VersaoAgente,
} from '../lib/api-agentes';
import { Abas, Botao, Campo, FalhaAoCarregar, Modal, Pilula, Tabela, Topo, Vazio, Blocos } from '../ui/kit';
import { mensagem } from '../components/fluxos/Modais';
import { confirmar } from '../ui/perguntas';
import { dataDoMomento } from '../lib/format';
import { TrocaSuave } from '../ui/troca';

const CAIXA = 'k-cartao gap-3';
const ROTULO_ORIGEM: Record<string, string> = { teste: 'Teste', automacao: 'Automação', manual: 'Manual', whatsapp: 'WhatsApp' };
const ROTULO_SITUACAO: Record<string, string> = { ok: 'Concluída', erro: 'Com erro', recusada: 'Recusada pela IA', rodando: 'Rodando' };
const DICA_TIPO: Record<TipoAgente, string> = {
  peticionamento: 'Escreve o rascunho de uma peça no estilo do escritório. Um advogado revisa e aprova.',
  atendimento: 'Responde no WhatsApp com um roteiro (prompt) e só faz as ações que você permitir.',
  analise: 'Classifica um documento, resume uma publicação ou sugere valores para campos do cartão.',
};
const PASSOS = ['Tipo', 'Identidade', 'Conteúdo', 'Revisão'];

const configVazia = (tipo: TipoAgente): ConfigAgente => ({
  provedor: 'claude', modelo_ia: 'claude-opus-5-5', esforco: 'medium',
  ...(tipo === 'peticionamento' ? { modulo: 'inaugurais', modelo_estilo_id: null, modelo_estilo_texto: '', instrucoes: '', usar_jurisprudencia: true } : {}),
  ...(tipo === 'atendimento' ? { avatar: '', wa_numero_id: null, prompt: '', acoes: ['passar_humano'], modelo: null } : {}),
  ...(tipo === 'analise' ? { tarefa: 'resumir_publicacao', instrucoes: '', campos_saida: [] } : {}),
});

export function PaginaAgentes({ sessao }: { sessao: SessaoRito }) {
  const [opcoes, setOpcoes] = useState<OpcoesAgentes | null>(null);
  const [agentes, setAgentes] = useState<Agente[] | null>(null);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const [editor, setEditor] = useState<{ agente: Agente | null } | null>(null);
  const [aberto, setAberto] = useState<Agente | null>(null);
  const podeEditar = sessao.permissoes.advogado;
  const dono = sessao.usuario.papel === 'dono';

  const carregar = useCallback(async () => {
    try {
      const [o, l] = await Promise.all([agentesApi.opcoes(), agentesApi.listar()]);
      setOpcoes(o); setAgentes(l.agentes); setFalha(null);
    } catch (e) { setFalha(falhaDe(e)); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const semDados = falha && <FalhaAoCarregar oQue="os agentes" motivo={falha.motivo} onTentar={() => { setFalha(null); void carregar(); }} />;
  const topo = (
    <Topo titulo="Agentes de IA" sub="Monte agentes que escrevem rascunhos, atendem e analisam. Quem decide e aprova é sempre uma pessoa."
      acoes={podeEditar && <Botao escuro icone={Plus} disabled={!opcoes} onClick={() => setEditor({ agente: null })}>Novo agente</Botao>} />
  );
  if (!opcoes || !agentes) return <div className="space-y-5">{topo}{semDados || <div className="k-tabela-caixa"><Blocos tipo="tabela" linhas={4} /></div>}</div>;

  return (
    <div className="space-y-5">
      {topo}
      {semDados}

      <Tabela<Agente>
        colunas={[
          { id: 'nome', titulo: 'Agente', celula: (a) => <span className="font-medium">{a.nome}</span>, ordem: (a) => a.nome },
          { id: 'tipo', titulo: 'Tipo', celula: (a) => opcoes.tipos[a.tipo] },
          { id: 'versao', titulo: 'Versão', celula: (a) => `v${a.versao}` },
          { id: 'sit', titulo: 'Situação', celula: (a) => <Pilula tom={a.ativo ? 'ok' : 'suave'}>{a.ativo ? 'Ligado' : 'Desligado'}</Pilula> },
          { id: 'em', titulo: 'Atualizado', celula: (a) => dataDoMomento(a.atualizado_em), ordem: (a) => a.atualizado_em },
        ]}
        linhas={agentes} chave={(a) => a.id} onLinha={(a) => setAberto(a)} rotulo="agentes"
        vazio={<Vazio icone={Bot} titulo="Nenhum agente ainda">{podeEditar ? 'Clique em “Novo agente” para montar o primeiro.' : 'Um advogado pode criar os agentes.'}</Vazio>}
      />

      <CaixaJusratio opcoes={opcoes} dono={dono} onMudou={carregar} />

      {editor && (
        <EditorAgente agente={editor.agente} opcoes={opcoes} dono={dono} onMudouProvedor={carregar} onFechar={() => setEditor(null)}
          onSalvo={(a) => { setEditor(null); setAberto(a); void carregar(); }} />
      )}
      {aberto && !editor && (
        <DetalheAgente id={aberto.id} opcoes={opcoes} podeEditar={podeEditar} onFechar={() => { setAberto(null); void carregar(); }}
          onEditar={(a) => { setAberto(null); setEditor({ agente: a }); }} />
      )}
    </div>
  );
}

// ---------- Jusratio ----------
function CaixaJusratio({ opcoes, dono, onMudou }: { opcoes: OpcoesAgentes; dono: boolean; onMudou: () => void }) {
  const [cfg, setCfg] = useState<ConfigJusratio>(opcoes.jusratio);
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function salvar(extra: Record<string, unknown> = {}) {
    setMsg(null); setOcupado(true);
    try {
      const r = await agentesApi.salvarJusratio({ ativo: cfg.ativo, teto_por_peca: cfg.teto_por_peca, ...(token ? { token } : {}), ...extra });
      setCfg(r.config); setToken(''); setMsg({ tom: 'ok', texto: 'Jusratio salvo.' }); onMudou();
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  async function testar() {
    setMsg(null); setOcupado(true);
    try {
      const r = await agentesApi.testarJusratio();
      if (!r.ok) setMsg({ tom: 'erro', texto: r.mensagem || 'Não consegui falar com o Jusratio.' });
      else {
        const saldo = r.saldo?.length ? ` Saldo informado: ${r.saldo.map((s) => `${s.nome} ${s.valor}`).join(', ')}.` : '';
        setMsg({ tom: r.faltam?.length ? 'erro' : 'ok', texto: r.faltam?.length ? `Conectou, mas faltam estas ferramentas: ${r.faltam.join(', ')}.` : `Conectado: ${r.ferramentas} ferramentas disponíveis.${saldo}` });
      }
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }

  return (
    <section className={CAIXA}>
      <h3 className="font-medium flex items-center gap-2"><Scale className="w-4 h-4" strokeWidth={1.8} />Jurisprudência (Jusratio)</h3>
      <p className="k-campo-dica">Os agentes de peça só citam julgados que vieram da pesquisa do Jusratio. Só a <b>tese jurídica</b> vai para lá, nunca nome, CPF ou fato do cliente. Cada pesquisa gasta 1 crédito do plano do Jusratio. Sem crédito ou com a pesquisa desligada, a peça sai sem julgados e toda citação fica “não verificada”.</p>
      {msg && <div className={msg.tom === 'ok' ? 'k-texto-ok' : 'k-modal-erro'} role={msg.tom === 'ok' ? 'status' : 'alert'}>{msg.texto}</div>}
      {!dono ? (
        <p className="text-[13.5px]">{cfg.ativo ? 'Pesquisa ligada' : 'Pesquisa desligada'} · até {cfg.teto_por_peca} consultas por peça. Só o responsável pelo escritório muda isto.</p>
      ) : (
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={cfg.ativo} onChange={(e) => setCfg({ ...cfg, ativo: e.target.checked })} />Pesquisar no Jusratio ao escrever peças</label>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo={cfg.chave ? `Chave de integração (hoje ${cfg.chave})` : 'Chave de integração (começa com jusmcp_)'}>
              <input className="k-input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={cfg.chave ? 'deixe vazio para manter' : 'cole a chave criada no painel do Jusratio'} />
            </Campo>
            <Campo rotulo="Máximo de consultas por peça">
              <input className="k-input" type="number" min={1} max={30} value={cfg.teto_por_peca} onChange={(e) => setCfg({ ...cfg, teto_por_peca: Number(e.target.value) || 1 })} />
            </Campo>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Botao escuro disabled={ocupado} onClick={() => void salvar()}>Salvar</Botao>
            <Botao disabled={ocupado || !cfg.chave} onClick={() => void testar()}>Testar conexão</Botao>
            {cfg.chave && <Botao disabled={ocupado} onClick={() => void salvar({ apagar_token: true, ativo: false })}>Apagar a chave</Botao>}
          </div>
        </div>
      )}
    </section>
  );
}

// ---------- criador em passos ----------
function EditorAgente({ agente, opcoes, dono, onMudouProvedor, onFechar, onSalvo }: { agente: Agente | null; opcoes: OpcoesAgentes; dono: boolean; onMudouProvedor: () => void; onFechar: () => void; onSalvo: (a: Agente) => void }) {
  const [passo, setPasso] = useState(agente ? 1 : 0);
  const [tipo, setTipo] = useState<TipoAgente>(agente?.tipo || 'peticionamento');
  const [nome, setNome] = useState(agente?.nome || '');
  const [cfg, setCfg] = useState<ConfigAgente>(agente?.config || configVazia('peticionamento'));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const mudar = (x: Partial<ConfigAgente>) => setCfg({ ...cfg, ...x });
  const escolherTipo = (t: TipoAgente) => { setTipo(t); setCfg(configVazia(t)); };
  const provedor = opcoes.provedores.find((p) => p.id === (cfg.provedor || 'claude')) || opcoes.provedores[0];
  const trocarProvedor = (id: string) => { const p = opcoes.provedores.find((x) => x.id === id); mudar({ provedor: id, modelo_ia: p?.modelo_padrao || '' }); };
  const alternar = (lista: string[] | undefined, v: string) => (lista?.includes(v) ? lista.filter((x) => x !== v) : [...(lista || []), v]);

  async function salvar() {
    setErro(''); setSalvando(true);
    try {
      const r = agente ? await agentesApi.editar(agente.id, { nome, config: cfg }) : await agentesApi.criar({ tipo, nome, config: cfg });
      onSalvo(r.agente);
    } catch (e) { setErro(mensagem(e)); } finally { setSalvando(false); }
  }
  const podeAvancar = passo === 1 ? nome.trim().length > 0 && (tipo !== 'analise' || !!cfg.tarefa) : true;
  const ultimo = passo === PASSOS.length - 1;

  return (
    <Modal titulo={agente ? `Editar “${agente.nome}”` : 'Novo agente de IA'} sub={agente ? 'Salvar cria uma versão nova; as anteriores ficam guardadas.' : `Passo ${passo + 1} de ${PASSOS.length}: ${PASSOS[passo]}`} onFechar={onFechar} largura={720}
      rodape={(
        <>
          {passo > (agente ? 1 : 0) && <Botao icone={ChevronLeft} onClick={() => setPasso(passo - 1)}>Voltar</Botao>}
          <Botao onClick={onFechar}>Cancelar</Botao>
          {ultimo ? <Botao escuro disabled={salvando} onClick={() => void salvar()}>{agente ? 'Salvar nova versão' : 'Criar agente'}</Botao>
            : <Botao escuro disabled={!podeAvancar} onClick={() => setPasso(passo + 1)}>Continuar<ChevronRight className="w-4 h-4" /></Botao>}
        </>
      )}>
      <div className="p-4 space-y-4">
        {erro && <div className="k-modal-erro" role="alert">{erro}</div>}

        {passo === 0 && (
          <div className="grid gap-3">
            {(Object.keys(opcoes.tipos) as TipoAgente[]).map((t) => (
              <button key={t} type="button" data-ativo={tipo === t} onClick={() => escolherTipo(t)} className="text-left rounded-[var(--rito-canto)] border border-contorno p-4 data-[ativo=true]:border-tinta data-[ativo=true]:bg-recuo">
                <b>{opcoes.tipos[t]}</b><br /><span className="k-campo-dica">{DICA_TIPO[t]}</span>
              </button>
            ))}
          </div>
        )}

        {passo === 1 && (
          <div className="space-y-3">
            <Campo rotulo="Nome do agente"><input className="k-input" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} autoFocus /></Campo>
            {tipo === 'peticionamento' && (
              <Campo rotulo="Módulo">
                <select value={cfg.modulo} onChange={(e) => mudar({ modulo: e.target.value })}>{Object.entries(opcoes.modulos).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
              </Campo>
            )}
            {tipo === 'atendimento' && <Campo rotulo="Avatar (um emoji, opcional)"><input className="k-input" value={cfg.avatar || ''} maxLength={4} onChange={(e) => mudar({ avatar: e.target.value })} /></Campo>}
            {tipo === 'analise' && (
              <Campo rotulo="O que ele faz">
                <select value={cfg.tarefa} onChange={(e) => mudar({ tarefa: e.target.value })}>{Object.entries(opcoes.tarefas).map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
              </Campo>
            )}
          </div>
        )}

        {passo === 2 && tipo === 'peticionamento' && (
          <div className="space-y-3">
            <Campo rotulo="Modelo de estilo do escritório (escolha um dos seus modelos)">
              <select value={cfg.modelo_estilo_id ?? ''} onChange={(e) => mudar({ modelo_estilo_id: Number(e.target.value) || null })}>
                <option value="">— nenhum —</option>{opcoes.modelos_peca.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </Campo>
            <Campo rotulo="…ou cole aqui uma peça sua como exemplo de estilo (sem dados de cliente)">
              <textarea className="k-textarea" rows={7} maxLength={20000} value={cfg.modelo_estilo_texto || ''} onChange={(e) => mudar({ modelo_estilo_texto: e.target.value })} />
            </Campo>
            <Campo rotulo="Instruções (tom, o que sempre incluir, o que evitar)">
              <textarea className="k-textarea" rows={4} maxLength={8000} value={cfg.instrucoes || ''} onChange={(e) => mudar({ instrucoes: e.target.value })} />
            </Campo>
          </div>
        )}
        {passo === 2 && tipo === 'atendimento' && (
          <div className="space-y-3">
            <Campo rotulo="Número de WhatsApp (o pessoal nunca tem agente)">
              <select value={cfg.wa_numero_id ?? ''} onChange={(e) => mudar({ wa_numero_id: Number(e.target.value) || null })}>
                <option value="">— nenhum (só para teste) —</option>{opcoes.numeros.map((n) => <option key={n.id} value={n.id}>{n.nome} ({n.funcao})</option>)}
              </select>
            </Campo>
            <Campo rotulo="Roteiro pronto">
              <select value={cfg.modelo ?? ''} onChange={(e) => mudar({ modelo: e.target.value || null })}>
                <option value="">— escrever o meu próprio prompt —</option>{Object.entries(opcoes.modelos_atendimento).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
              </select>
            </Campo>
            {cfg.modelo ? <p className="k-campo-dica">Este roteiro identifica o cliente pelo telefone, responde só o andamento com os resumos que o Rito já tem e passa dúvida jurídica ou reclamação para uma pessoa. Fica desligado até você testar e ligar.</p> : (
              <Campo rotulo="Prompt (como o agente deve atender)">
                <textarea className="k-textarea" rows={7} maxLength={8000} value={cfg.prompt || ''} onChange={(e) => mudar({ prompt: e.target.value })} />
              </Campo>
            )}
            <div className="k-campo">
              <span>Ações que ele pode pedir</span>
              <div className="flex flex-wrap gap-3">
                {Object.entries(opcoes.acoes).map(([v, r]) => (
                  <label key={v} className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={!!cfg.acoes?.includes(v)} onChange={() => mudar({ acoes: alternar(cfg.acoes, v) })} />{r}</label>
                ))}
              </div>
            </div>
          </div>
        )}
        {passo === 2 && tipo === 'analise' && (
          <div className="space-y-3">
            <Campo rotulo="Instruções (opcional)"><textarea className="k-textarea" rows={4} maxLength={8000} value={cfg.instrucoes || ''} onChange={(e) => mudar({ instrucoes: e.target.value })} /></Campo>
            {cfg.tarefa === 'preencher_campos' && (
              <Campo rotulo="Chaves dos campos que ele pode preencher (separadas por vírgula)">
                <input className="k-input" value={(cfg.campos_saida || []).join(', ')} onChange={(e) => mudar({ campos_saida: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} placeholder="valor_causa, tipo_de_acao" />
              </Campo>
            )}
          </div>
        )}

        {passo === 3 && (
          <div className="space-y-3">
            <Campo rotulo="Qual IA este agente usa">
              <select value={provedor.id} onChange={(e) => trocarProvedor(e.target.value)}>
                {opcoes.provedores.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.pronto ? '' : ' — falta configurar'}</option>)}
              </select>
            </Campo>
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo={provedor.id === 'claude' ? 'Modelo' : 'Modelo (escolha ou digite o nome exato)'}>
                {provedor.id === 'claude' ? (
                  <select value={cfg.modelo_ia} onChange={(e) => mudar({ modelo_ia: e.target.value })}>
                    {provedor.modelos.map((m) => <option key={m} value={m}>{m === 'claude-opus-5-5' ? 'Claude Opus 5.5 (mais capaz)' : 'Claude Sonnet 5.5 (mais barato)'}</option>)}
                  </select>
                ) : (
                  <>
                    <input className="k-input" list="modelos-provedor" value={cfg.modelo_ia} maxLength={80} onChange={(e) => mudar({ modelo_ia: e.target.value })} />
                    <datalist id="modelos-provedor">{provedor.modelos.map((m) => <option key={m} value={m} />)}</datalist>
                  </>
                )}
              </Campo>
              {provedor.id === 'claude' && (
                <Campo rotulo="Esforço (mais esforço = mais cuidado, mais custo)">
                  <select value={cfg.esforco} onChange={(e) => mudar({ esforco: e.target.value })}><option value="low">Baixo</option><option value="medium">Médio</option><option value="high">Alto</option></select>
                </Campo>
              )}
            </div>
            <BlocoProvedor provedor={provedor} dono={dono} onMudou={onMudouProvedor} />
            {tipo === 'peticionamento' && (
              <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={cfg.usar_jurisprudencia !== false} onChange={(e) => mudar({ usar_jurisprudencia: e.target.checked })} />Pesquisar jurisprudência no Jusratio e citar só o que ele devolver</label>
            )}
            <div className={CAIXA}>
              <b>{nome || 'Sem nome'}</b> · {opcoes.tipos[tipo]}
              <p className="k-campo-dica">O agente nasce <b>desligado</b>. Depois de salvar, use a aba “Testar” com dados fictícios e só então ligue. Antes de sair para a IA, CPF, telefone, e-mail e nomes viram marcadores.</p>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- chave e autorização da IA escolhida ----------
// Uma chave por IA no escritório, reaproveitada por todos os agentes dela. Só o dono cola/troca e autoriza (a API confere).
function BlocoProvedor({ provedor, dono, onMudou }: { provedor: ProvedorIa; dono: boolean; onMudou: () => void }) {
  const [atual, setAtual] = useState<ProvedorIa>(provedor);
  const [token, setToken] = useState('');
  const [url, setUrl] = useState(provedor.url || '');
  const [msg, setMsg] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { setAtual(provedor); setUrl(provedor.url || ''); setToken(''); setMsg(null); }, [provedor]);

  async function enviar(d: { token?: string; url?: string; aceite_nuvem?: boolean; apagar_token?: boolean }, ok: string) {
    setMsg(null); setOcupado(true);
    try { const r = await agentesApi.salvarProvedor(atual.id, d); setAtual(r.provedor); setToken(''); setMsg({ tom: 'ok', texto: ok }); onMudou(); } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  async function testar() {
    setMsg(null); setOcupado(true);
    try { const r = await agentesApi.testarProvedor(atual.id); setMsg({ tom: r.ok ? 'ok' : 'erro', texto: r.mensagem }); } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); } finally { setOcupado(false); }
  }
  const temChave = atual.sem_chave || !!atual.chave;
  return (
    <div className={CAIXA}>
      <b>{atual.nome}</b> · {atual.pronto ? <Pilula tom="ok">Pronta para usar</Pilula> : <Pilula tom="alerta">Falta configurar</Pilula>}
      {atual.aviso && <p className="k-campo-dica" role="note"><b>{atual.aviso}</b></p>}
      {msg && <div className={msg.tom === 'ok' ? 'k-texto-ok' : 'k-modal-erro'} role={msg.tom === 'ok' ? 'status' : 'alert'}>{msg.texto}</div>}
      {atual.sem_chave && <p className="k-campo-dica">Roda no próprio servidor do escritório: não precisa de chave nem de autorização. O sigilo continua valendo.</p>}
      {!atual.sem_chave && !dono && (
        <p className="k-campo-dica">{atual.pronto ? 'A chave e a autorização já estão cadastradas pelo responsável do escritório.' : 'Peça ao responsável pelo escritório para cadastrar a chave e autorizar o uso desta IA. Você pode salvar o agente; ele só roda depois disso.'}</p>
      )}
      {!atual.sem_chave && dono && (
        <div className="space-y-3">
          {atual.precisa_url && (
            <Campo rotulo="Endereço da API (https://…/v1)">
              <div className="flex gap-2"><input className="k-input flex-1" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.exemplo.com/v1" />
                <Botao disabled={ocupado || !url.trim() || url === atual.url} onClick={() => void enviar({ url }, 'Endereço salvo. Autorize de novo o envio de dados para este endereço.')}>Salvar endereço</Botao></div>
            </Campo>
          )}
          <Campo rotulo={atual.chave ? `Chave (hoje ${atual.chave}) — vale para todos os agentes desta IA` : `Chave da API${atual.onde_chave ? ` (crie em ${atual.onde_chave})` : ''}`}>
            <div className="flex gap-2"><input className="k-input flex-1" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={atual.chave ? 'cole outra para trocar' : 'cole a chave aqui'} />
              <Botao disabled={ocupado || !token.trim()} onClick={() => void enviar({ token }, 'Chave guardada (cifrada).')}>Guardar chave</Botao></div>
          </Campo>
          {atual.nuvem && (
            <label className="flex items-start gap-2 text-[13.5px]">
              <input type="checkbox" className="mt-1" disabled={ocupado || !temChave || (atual.precisa_url && !atual.url)} checked={atual.aceite_nuvem} onChange={(e) => void enviar({ aceite_nuvem: e.target.checked }, e.target.checked ? 'Envio autorizado para esta IA.' : 'Autorização retirada.')} />
              <span>Autorizo enviar dados do escritório para {atual.nome}, na nuvem. CPF, nomes e contatos viram marcadores antes de sair. Vale só para esta IA.</span>
            </label>
          )}
          <div className="flex gap-2 flex-wrap">
            <Botao disabled={ocupado || !atual.pronto} onClick={() => void testar()}>Testar conexão</Botao>
            {atual.chave && <Botao disabled={ocupado} onClick={() => void enviar({ apagar_token: true }, 'Chave apagada.')}>Apagar a chave</Botao>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- um agente: testar, versões, execuções ----------
function DetalheAgente({ id, opcoes, podeEditar, onFechar, onEditar }: { id: number; opcoes: OpcoesAgentes; podeEditar: boolean; onFechar: () => void; onEditar: (a: Agente) => void }) {
  const [agente, setAgente] = useState<Agente | null>(null);
  const [aba, setAba] = useState<'testar' | 'versoes' | 'execucoes'>('testar');
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => agentesApi.ver(id).then((r) => setAgente(r.agente)).catch((e) => setErro(mensagem(e))), [id]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function alternar() {
    if (!agente) return;
    setErro('');
    try { setAgente((await agentesApi.editar(agente.id, { ativo: !agente.ativo })).agente); } catch (e) { setErro(mensagem(e)); }
  }
  async function arquivar() {
    if (!agente || !await confirmar({ titulo: `Arquivar “${agente.nome}”?`, texto: 'Ele sai da lista e deixa de rodar.', botao: 'Arquivar' })) return;
    try { await agentesApi.editar(agente.id, { arquivado: true }); onFechar(); } catch (e) { setErro(mensagem(e)); }
  }
  if (!agente) return <Modal titulo="Agente" onFechar={onFechar}><div className="p-4">{erro ? <p className="fx-dica">{erro}</p> : <Blocos linhas={4} />}</div></Modal>;
  return (
    <Modal titulo={<span className="flex items-center gap-2"><Sparkles className="w-4 h-4" />{agente.nome}</span>} sub={`${opcoes.tipos[agente.tipo]} · versão ${agente.versao} · ${agente.ativo ? 'ligado' : 'desligado'}`} onFechar={onFechar} largura={820}
      rodape={podeEditar ? (
        <>
          <Botao onClick={() => void arquivar()}>Arquivar</Botao>
          <Botao onClick={() => onEditar(agente)}>Editar (nova versão)</Botao>
          <Botao escuro icone={Power} onClick={() => void alternar()}>{agente.ativo ? 'Desligar' : 'Ligar agente'}</Botao>
        </>
      ) : undefined}>
      <div className="p-4 space-y-4">
        {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
        <Abas opcoes={[{ id: 'testar', rotulo: 'Testar', icone: Play }, { id: 'versoes', rotulo: 'Versões', icone: History }, { id: 'execucoes', rotulo: 'Execuções' }]} valor={aba} onChange={setAba} />
        <TrocaSuave chave={aba}>
          {aba === 'testar' && <Teste agente={agente} podeTestar={podeEditar} />}
          {aba === 'versoes' && <Versoes id={agente.id} />}
          {aba === 'execucoes' && <Execucoes id={agente.id} />}
        </TrocaSuave>
      </div>
    </Modal>
  );
}

function Teste({ agente, podeTestar }: { agente: Agente; podeTestar: boolean }) {
  const [texto, setTexto] = useState('');
  const [tese, setTese] = useState('');
  const [telefone, setTelefone] = useState('');
  const [r, setR] = useState<ResultadoAgente | null>(null);
  const [erro, setErro] = useState('');
  const [rodando, setRodando] = useState(false);
  const comoEsta = agente.config?.modelo === 'como_esta_meu_processo';
  const rotuloTexto = agente.tipo === 'peticionamento' ? 'Fatos do caso (use só dados fictícios no teste)' : agente.tipo === 'atendimento' ? 'Mensagem do cliente' : 'Texto para analisar';

  async function rodar() {
    setErro(''); setR(null); setRodando(true);
    try { setR(await agentesApi.testar(agente.id, { texto, ...(tese ? { tese } : {}), ...(telefone ? { telefone } : {}) })); } catch (e) { setErro(mensagem(e)); } finally { setRodando(false); }
  }
  if (!podeTestar) return <p className="k-campo-dica">Só advogado roda testes (cada teste gasta crédito do Claude).</p>;
  return (
    <div className="space-y-3">
      <p className="k-campo-dica">O teste usa a versão {agente.versao}. Nada é enviado a ninguém. {agente.tipo === 'peticionamento' && 'Gera uma peça em rascunho, com a conferência de citações.'}</p>
      <Campo rotulo={rotuloTexto}><textarea className="k-textarea" rows={5} value={texto} onChange={(e) => setTexto(e.target.value)} /></Campo>
      {agente.tipo === 'peticionamento' && <Campo rotulo="Tese jurídica a pesquisar (opcional; se vazio, a IA formula sem dados do caso)"><input className="k-input" maxLength={600} value={tese} onChange={(e) => setTese(e.target.value)} /></Campo>}
      {comoEsta && <Campo rotulo="Telefone do cliente cadastrado (para identificar)"><input className="k-input" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="5592999990000" /></Campo>}
      <Botao escuro icone={Play} disabled={rodando || !texto.trim()} onClick={() => void rodar()}>{rodando ? 'Rodando…' : 'Rodar teste'}</Botao>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {r && <Resultado r={r} />}
    </div>
  );
}

function Resultado({ r }: { r: ResultadoAgente }) {
  const res = r.resultado;
  const naoVerif = res.nao_verificadas || [];
  return (
    <div className={CAIXA}>
      <h3 className="font-medium">Resultado · {r.agente.nome} (versão {r.agente.versao})</h3>
      {r.saidaTipo === 'peca' && (
        <>
          <p className="text-[13.5px]">Rascunho da peça nº {r.pecaId} criado. <b>Falta a revisão e a aprovação de um advogado.</b>{' '}
            <a className="underline inline-flex items-center gap-1" href="#/pecas">Abrir em Peças<ExternalLink className="w-3 h-3" /></a></p>
          {res.cortado && <p className="k-modal-erro" role="alert">A IA parou no meio: o texto veio cortado. Revise com atenção ou rode de novo (um modelo com mais fôlego ajuda).</p>}
          {res.aviso_jusratio && <p className="k-campo-dica">Jusratio: {res.aviso_jusratio}</p>}
          {!!res.julgados?.length && (
            <div>
              <b className="text-[13px]">Julgados da pesquisa usados</b>
              <ul className="text-[13px] list-disc pl-5">
                {res.julgados.map((j) => <li key={j.ident}>{j.ident}: {[j.tribunal, j.numero].filter(Boolean).join(', ')}{j.data_julgamento ? ` (${j.data_julgamento})` : ''}{j.link && <> · <a className="underline" href={j.link} target="_blank" rel="noreferrer">inteiro teor</a></>}{j.superado === null && ' · superação não conferida'}</li>)}
              </ul>
            </div>
          )}
          {!!res.superados?.length && <p className="k-campo-dica">Precedente(s) superado(s), não usado(s): {res.superados.map((j) => [j.tribunal, j.numero].filter(Boolean).join(' ')).join('; ')}.</p>}
          {naoVerif.length ? (
            <div>
              <b className="text-[13px]">Citações NÃO verificadas ({naoVerif.length}) — confira na fonte</b>
              <ul className="text-[13px] list-disc pl-5">{naoVerif.map((n, i) => <li key={i}><code>{n.trecho}</code> — {n.motivo}</li>)}</ul>
            </div>
          ) : <p className="k-campo-dica">Todas as citações encontradas foram conferidas.</p>}
          <details><summary className="text-[13px] cursor-pointer">Ver o início do texto</summary><pre className="whitespace-pre-wrap text-[13px] mt-2">{r.texto}</pre></details>
        </>
      )}
      {r.saidaTipo === 'resposta' && (
        <>
          <p className="text-[13.5px] whitespace-pre-wrap">{res.resposta}</p>
          {res.acao && <p className="k-campo-dica">Decisão: {res.acao === 'equipe' ? `passa para uma pessoa (${res.motivo})` : res.acao === 'resposta' ? 'responde ao cliente' : res.acao}</p>}
          {res.acao_pedida && <p className="k-campo-dica">Ação pedida pela IA: {res.acao_pedida} ({res.acao_permitida ? 'permitida' : 'NÃO permitida: ignorada'}). No teste nenhuma ação é executada.</p>}
        </>
      )}
      {r.saidaTipo === 'analise' && (
        <>
          <p className="text-[13.5px] whitespace-pre-wrap">{r.texto}</p>
          {r.campos && <p className="k-campo-dica">Campos sugeridos: {Object.keys(r.campos).length ? Object.entries(r.campos).map(([k, v]) => `${k} = ${String(v)}`).join('; ') : 'nenhum'}</p>}
        </>
      )}
    </div>
  );
}

function Versoes({ id }: { id: number }) {
  const [v, setV] = useState<VersaoAgente[] | null>(null);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const carregar = useCallback(() => { agentesApi.versoes(id).then((r) => { setV(r.versoes); setFalha(null); }).catch((e) => setFalha(falhaDe(e))); }, [id]);
  useEffect(() => { carregar(); }, [carregar]);
  if (falha) return <FalhaAoCarregar oQue="as versões" motivo={falha.motivo} onTentar={() => { setFalha(null); carregar(); }} />;
  if (!v) return <Blocos linhas={3} />;
  return (
    <ul className="space-y-2 text-[13.5px]">
      {v.map((x) => <li key={x.versao} className={CAIXA}><b>Versão {x.versao}</b> · {dataDoMomento(x.criado_em)}{x.criado_por_nome ? ` · ${x.criado_por_nome}` : ''}
        <div className="k-campo-dica">{x.config.provedor || 'claude'} · {x.config.modelo_ia}{(x.config.provedor || 'claude') === 'claude' ? ` · esforço ${x.config.esforco}` : ''}</div></li>)}
    </ul>
  );
}

function Execucoes({ id }: { id: number }) {
  const [e, setE] = useState<ExecucaoAgente[] | null>(null);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);
  const carregar = useCallback(() => { agentesApi.execucoes(id).then((r) => { setE(r.execucoes); setFalha(null); }).catch((x) => setFalha(falhaDe(x))); }, [id]);
  useEffect(() => { carregar(); }, [carregar]);
  if (falha) return <FalhaAoCarregar oQue="as execuções" motivo={falha.motivo} onTentar={() => { setFalha(null); carregar(); }} />;
  if (!e) return <Blocos linhas={3} />;
  if (!e.length) return <Vazio titulo="Ainda não rodou">As execuções aparecem aqui, com a versão usada.</Vazio>;
  return (
    <Tabela<ExecucaoAgente> colunas={[
      { id: 'q', titulo: 'Quando', celula: (x) => dataDoMomento(x.criado_em) },
      { id: 'o', titulo: 'Origem', celula: (x) => ROTULO_ORIGEM[x.origem] || x.origem },
      { id: 'v', titulo: 'Versão', celula: (x) => `v${x.versao}` },
      { id: 'u', titulo: 'Quem', celula: (x) => x.usuario_nome || 'Automação' },
      { id: 's', titulo: 'Resultado', celula: (x) => <Pilula tom={x.situacao === 'ok' ? 'ok' : x.situacao === 'rodando' ? 'suave' : 'alerta'}>{ROTULO_SITUACAO[x.situacao] || x.situacao}</Pilula> },
      { id: 'j', titulo: 'Consultas Jusratio', celula: (x) => x.consultas_jusratio ?? '—' },
    ]} linhas={e} chave={(x) => x.id} rotulo="execuções" />
  );
}
