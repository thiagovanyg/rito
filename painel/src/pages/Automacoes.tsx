// Automações de um quadro (aba da configuração): lista, editor em três blocos "Quando / Se / Então", teste com um cartão
// sem gravar nada, registro do que cada uma fez e os números de WhatsApp liberados para envio automático.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, RotateCw, Trash2, X } from 'lucide-react';
import { fluxosApi, type DetalheFluxo } from '../lib/api-fluxos';
import {
  automacoesApi, type Acao, type Automacao, type Condicao, type Definicao, type Execucao, type Gatilho, type Opcoes, type Situacao,
} from '../lib/api-automacoes';
import { Abas, Botao, Campo, Modal, Pilula, Vazio, Blocos } from '../ui/kit';
import { mensagem } from '../components/fluxos/Modais';
import { confirmar } from '../ui/perguntas';
import { fusoDoEscritorio } from '../lib/format';
import { TrocaSuave } from '../ui/troca';

const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const OPERADORES: Record<string, string> = {
  igual: 'é igual a', diferente: 'é diferente de', preenchido: 'está preenchido', vazio: 'está vazio', contem: 'contém',
  maior: 'é maior que', menor: 'é menor que', antes_de: 'é antes de', depois_de: 'é depois de',
};
const SITUACOES: Record<Situacao, [string, 'ok' | 'urgente' | 'alerta' | 'suave']> = {
  ok: ['Feita', 'ok'], erro: ['Erro', 'urgente'], aguardando: ['Esperando', 'alerta'], pendente: ['Na fila', 'suave'],
  rodando: ['Rodando', 'suave'], ignorada: ['Não rodou', 'suave'],
};
const FIXOS: Array<[string, string]> = [['titulo', 'Título'], ['fase_id', 'Fase'], ['responsavel_id', 'Responsável'], ['tags', 'Etiquetas'], ['prazo', 'Prazo']];
const PROTEGIDOS = ['arquivo', 'responsavel', 'vinculo_cliente', 'vinculo_processo', 'vinculo_caso'];
const NOMES_VARIAVEIS: Record<string, string> = {
  hoje: 'data de hoje (use {{hoje+3}} para daqui a 3 dias)', 'card.titulo': 'título do cartão', 'card.fase': 'fase atual', 'card.responsavel': 'responsável',
  'card.prazo': 'prazo fatal do cartão', 'card.id': 'número do cartão', 'cliente.nome': 'nome do cliente', 'contato.nome': 'nome no WhatsApp',
  'contato.telefone': 'telefone do contato', 'mensagem.texto': 'mensagem recebida', 'intimacao.processo': 'número do processo',
  'intimacao.tribunal': 'tribunal', 'intimacao.tipo': 'tipo da intimação', 'intimacao.data': 'data da publicação',
};
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() });

export function AbaAutomacoes({ detalhe }: { detalhe: DetalheFluxo }) {
  const fluxoId = detalhe.fluxo.id;
  const [opcoes, setOpcoes] = useState<Opcoes | null>(null);
  const [lista, setLista] = useState<Automacao[]>([]);
  const [execucoes, setExecucoes] = useState<Execucao[]>([]);
  const [parte, setParte] = useState<'lista' | 'registro' | 'numeros'>('lista');
  const [editando, setEditando] = useState<Automacao | 'nova' | null>(null);
  const [segredos, setSegredos] = useState<{ endereco?: string; segredo?: string } | null>(null);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    try {
      const [o, a, e] = await Promise.all([automacoesApi.opcoes(), automacoesApi.listar(fluxoId), automacoesApi.execucoes(fluxoId)]);
      setOpcoes(o); setLista(a.automacoes); setExecucoes(e.execucoes); setErro('');
    } catch (x) { setErro(mensagem(x)); }
  }, [fluxoId]);
  useEffect(() => { carregar(); }, [carregar]);

  const tentar = async (f: () => Promise<unknown>) => {
    setErro('');
    try { await f(); await carregar(); } catch (x) { setErro(mensagem(x)); }
  };

  if (!opcoes) return erro ? <p className="k-modal-erro">{erro}</p> : <Blocos linhas={3} />;
  if (editando) {
    return (
      <Editor key={editando === 'nova' ? 'nova' : editando.id} detalhe={detalhe} opcoes={opcoes} automacao={editando === 'nova' ? null : editando}
        onFechar={() => setEditando(null)} onSalva={(r) => { setEditando(null); if (r.endereco || r.segredo) setSegredos(r); carregar(); }} />
    );
  }
  return (
    <div style={{ maxWidth: 980 }}>
      <div className="fx-barra">
        <Abas valor={parte} onChange={setParte} opcoes={[
          { id: 'lista', rotulo: 'Automações' }, { id: 'registro', rotulo: 'O que foi feito' },
          ...(opcoes.responsavel ? [{ id: 'numeros' as const, rotulo: 'Números de WhatsApp' }] : []),
        ]} />
        <span className="fx-fim fx-linha">
          <Botao icone={RotateCw} onClick={carregar}>Atualizar</Botao>
          {parte === 'lista' && <Botao escuro icone={Plus} onClick={() => setEditando('nova')}>Nova automação</Botao>}
        </span>
      </div>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}

      <TrocaSuave chave={parte}>
        {parte === 'lista' && (
          <>
            {!lista.length && <Vazio titulo="Nenhuma automação neste quadro">Crie regras como: quando o cartão entrar em uma fase, criar uma tarefa.</Vazio>}
            {lista.map((a) => (
              <div key={a.id} className="fx-item">
                <div>
                  <b>{a.nome}</b>
                  <small>
                    Quando: {opcoes.gatilhos[a.gatilho.tipo]} · {a.acoes.length} {a.acoes.length === 1 ? 'ação' : 'ações'}
                    {a.ultima_execucao ? ` · última vez ${quando(a.ultima_execucao.criado_em)}` : ' · ainda não rodou'}
                  </small>
                </div>
                {!!a.erros && <Pilula tom="urgente">{a.erros} {a.erros === 1 ? 'erro' : 'erros'} em 7 dias</Pilula>}
                <Pilula tom={a.ativa ? 'ok' : 'suave'}>{a.ativa ? 'Ligada' : 'Desligada'}</Pilula>
                {(opcoes.responsavel || !a.so_responsavel) && (
                  <span className="fx-linha">
                    <Botao onClick={() => tentar(() => automacoesApi.atualizar(a.id, { ativa: !a.ativa }))}>{a.ativa ? 'Desligar' : 'Ligar'}</Botao>
                    <Botao icone={Pencil} aria-label={`Editar ${a.nome}`} onClick={() => setEditando(a)}>Editar</Botao>
                    <Botao icone={Trash2} aria-label={`Apagar ${a.nome}`} onClick={() => {
                      void confirmar({ titulo: `Apagar a automação “${a.nome}”?`, texto: 'A automação e o registro do que ela já fez são apagados.', botao: 'Apagar' }).then((ok) => { if (ok) tentar(() => automacoesApi.apagar(a.id)); });
                    }}>Apagar</Botao>
                  </span>
                )}
              </div>
            ))}
          </>
        )}

        {parte === 'registro' && (
          <>
            {!execucoes.length && <Vazio titulo="Nada foi executado ainda" />}
            {execucoes.map((e) => (
              <div key={e.id} className="fx-item">
                <div>
                  <b>{e.automacao_nome}</b>{e.card_titulo ? ` · ${e.card_titulo}` : ''}
                  <small>{quando(e.criado_em)}{e.situacao === 'aguardando' ? ` · continua em ${quando(e.rodar_em)}` : ''}</small>
                  {e.passos.map((p, n) => <small key={n}>{p.ok === false ? '✕' : '✓'} {p.texto}</small>)}
                  {e.situacao === 'ignorada' && e.erro && <small>{e.erro}</small>}
                </div>
                <Pilula tom={SITUACOES[e.situacao][1]}>{SITUACOES[e.situacao][0]}</Pilula>
                {['ok', 'erro', 'ignorada'].includes(e.situacao) && (
                  <Botao icone={RotateCw} onClick={() => {
                    void (e.situacao === 'erro' ? Promise.resolve(true) : confirmar({ titulo: 'Rodar de novo?', texto: 'Todas as ações desta automação se repetem.', botao: 'Rodar de novo' }))
                      .then((ok) => { if (ok) tentar(() => automacoesApi.rodarDeNovo(e.id)); });
                  }}>Rodar de novo</Botao>
                )}
              </div>
            ))}
          </>
        )}

        {parte === 'numeros' && (
          <>
            <p className="k-campo-dica" style={{ marginBottom: 12 }}>
              Só os números marcados aqui enviam mensagem por automação, e apenas para quem já escreveu para eles. Deixe o seu número pessoal desmarcado.
            </p>
            {!opcoes.numeros.length && <Vazio titulo="Nenhum número de WhatsApp cadastrado" />}
            <div className="fx-opcoes" data-vertical="true">
              {opcoes.numeros.map((n) => (
                <label key={n.id}>
                  <input type="checkbox" checked={n.envia_automacao} disabled={n.provedor === 'baileys'} onChange={(e) => {
                    const liberar = e.target.checked;
                    void (!liberar ? Promise.resolve(true) : confirmar({ titulo: `Liberar o número “${n.nome}”?`, texto: 'As automações passam a enviar mensagens por ele, sem ninguém clicar.', botao: 'Liberar' }))
                      .then((ok) => { if (ok) tentar(() => automacoesApi.liberarNumero(n.id, liberar)); });
                  }} />
                  {n.nome}{n.ativo ? '' : ' (desligado)'}{n.provedor === 'baileys' && <span className="k-campo-dica"> (QR Code: só a equipe envia)</span>}
                </label>
              ))}
            </div>
          </>
        )}
      </TrocaSuave>

      {segredos && (
        <Modal titulo="Guarde agora: não aparece de novo" onFechar={() => setSegredos(null)}>
          <div className="k-form">
            {segredos.endereco && <Campo rotulo="Endereço que recebe os dados (cole no outro sistema)"><input className="k-input" readOnly value={segredos.endereco} onFocus={(e) => e.target.select()} /></Campo>}
            {segredos.segredo && <Campo rotulo="Chave que assina os avisos (para o outro sistema conferir)"><input className="k-input" readOnly value={segredos.segredo} onFocus={(e) => e.target.select()} /></Campo>}
            <span className="k-campo-dica">Trate como senha. Se perder ou vazar, abra a automação e crie outro.</span>
            <div className="k-modal-rodape"><Botao escuro onClick={() => setSegredos(null)}>Já guardei</Botao></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------- editor ----------
const acaoNova = (tipo: string): Acao => ({
  atribuir: { tipo, usuarios: [] },
  criar_card: { tipo, titulo: '', valores: [], so_sem_cartao: true },
  criar_tarefa: { tipo, titulo: '', prazo_dias_uteis: 1 },
  criar_compromisso: { tipo, titulo: '', em_dias_uteis: 1, hora: '09:00', tipo_compromisso: 'outro' },
  google_evento: { tipo, titulo: '', em_dias_uteis: 1, hora: '09:00', duracao_min: 60 },
  webhook: { tipo, url: 'https://', campos: [], gravar: null },
  esperar: { tipo, quantidade: 1, unidade: 'dias' },
  agente_ia: { tipo, agente_id: null, entrada: '{{titulo}}', tese: '', saida: 'comentario', campo: '' },
}[tipo] || { tipo });

function Editor({ detalhe, opcoes, automacao, onFechar, onSalva }: {
  detalhe: DetalheFluxo; opcoes: Opcoes; automacao: Automacao | null; onFechar: () => void; onSalva: (r: { endereco?: string; segredo?: string }) => void;
}) {
  const fluxoId = detalhe.fluxo.id;
  const fases = detalhe.fases.filter((f) => f.ativo);
  const [d, setD] = useState<Definicao>(() => (automacao
    ? { nome: automacao.nome, descricao: automacao.descricao || '', ativa: automacao.ativa, gatilho: automacao.gatilho, condicoes: automacao.condicoes, acoes: automacao.acoes }
    : { nome: '', descricao: '', ativa: false, gatilho: { tipo: 'entrou_fase', fase_id: fases[0]?.id ?? null }, condicoes: { modo: 'todas', itens: [] }, acoes: [acaoNova('criar_tarefa')] }));
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [extra, setExtra] = useState<{ endereco?: string; segredo?: string }>({});
  const g = d.gatilho;
  const gatilho = (x: Partial<Gatilho>) => setD({ ...d, gatilho: { ...g, ...x } });
  const condicoes = (itens: Condicao[]) => setD({ ...d, condicoes: { ...d.condicoes, itens } });
  const acoes = (lista: Acao[]) => setD({ ...d, acoes: lista });
  const acao = (i: number, x: Partial<Acao>) => acoes(d.acoes.map((a, n) => (n === i ? { ...a, ...x } : a)));
  const trocar = (i: number, j: number) => { const l = [...d.acoes]; [l[i], l[j]] = [l[j], l[i]]; acoes(l); };
  const tiposGatilho = Object.entries(opcoes.gatilhos).filter(([t]) => opcoes.responsavel || t !== 'webhook');
  const tiposAcao = Object.entries(opcoes.acoes).filter(([t]) => opcoes.responsavel || t !== 'webhook');
  const campoPorChave = (chave: string) => opcoes.campos.find((c) => c.chave === chave);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro('');
    try { onSalva({ ...extra, ...(automacao ? await automacoesApi.atualizar(automacao.id, d) : await automacoesApi.criar(fluxoId, d)) }); } catch (x) { setErro(mensagem(x)); setSalvando(false); }
  }
  async function novoCodigo(qual: 'endereco' | 'segredo') {
    if (!automacao || !(await confirmar(qual === 'endereco'
      ? { titulo: 'Criar um endereço novo?', texto: 'O endereço atual para de funcionar na hora.', botao: 'Criar endereço' }
      : { titulo: 'Criar uma chave nova?', texto: 'O outro sistema precisa ser atualizado com a chave nova.', botao: 'Criar chave' }))) return;
    try {
      const r = qual === 'endereco' ? await automacoesApi.endereco(automacao.id) : await automacoesApi.segredo(automacao.id);
      setExtra({ ...extra, ...r });
    } catch (x) { setErro(mensagem(x)); }
  }

  const selFase = (valor: number | null | undefined, onChange: (v: number | null) => void, vazio: string | null, lista = fases) => (
    <select value={valor ?? ''} onChange={(e) => onChange(Number(e.target.value) || null)} required={vazio === null}>
      <option value="">{vazio ?? '— escolha —'}</option>
      {lista.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
    </select>
  );
  const selPessoa = (valor: number | null | undefined, onChange: (v: number | null) => void, vazio: string) => (
    <select value={valor ?? ''} onChange={(e) => onChange(Number(e.target.value) || null)}>
      <option value="">{vazio}</option>
      {opcoes.membros.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
    </select>
  );
  const selCampo = (valor: string | null | undefined, onChange: (v: string) => void, filtro: (tipo: string) => boolean = () => true, fixos: Array<[string, string]> = []) => (
    <select value={valor ?? ''} onChange={(e) => onChange(e.target.value)} required>
      <option value="">— escolha o campo —</option>
      {fixos.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
      {opcoes.campos.filter((c) => filtro(c.tipo)).map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}
    </select>
  );
  const caixas = (marcados: string[], onChange: (v: string[]) => void) => (
    <div className="fx-opcoes">
      {opcoes.campos.map((c) => (
        <label key={c.chave}><input type="checkbox" checked={marcados.includes(c.chave)}
          onChange={(e) => onChange(e.target.checked ? [...marcados, c.chave] : marcados.filter((x) => x !== c.chave))} />{c.rotulo}</label>
      ))}
      {!opcoes.campos.length && <span className="k-campo-dica">Crie os campos na aba “Campos”.</span>}
    </div>
  );
  const sugestoes = (id: string, chave: string) => {
    const l = campoPorChave(chave)?.opcoes?.lista;
    return l ? <datalist id={id}>{l.map((x) => <option key={x} value={x} />)}</datalist> : null;
  };

  return (
    <form className="k-form" onSubmit={enviar} style={{ maxWidth: 820 }}>
      <Campo rotulo="Nome da automação"><input className="k-input" value={d.nome} required maxLength={120} autoFocus placeholder="Ex.: Novo lead vira tarefa de ligação" onChange={(e) => setD({ ...d, nome: e.target.value })} /></Campo>

      <Bloco titulo="Quando">
        <select value={g.tipo} aria-label="Quando" onChange={(e) => setD({ ...d, gatilho: novoGatilho(e.target.value, fases[0]?.id) })}>
          {tiposGatilho.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          {Object.entries(opcoes.em_breve.gatilhos).map(([v, r]) => <option key={v} value={v} disabled>{r} (em breve)</option>)}
        </select>
        {(g.tipo === 'entrou_fase' || g.tipo === 'saiu_fase') && <Campo rotulo="Fase">{selFase(g.fase_id, (v) => gatilho({ fase_id: v }), null)}</Campo>}
        {['card_criado', 'prazo_vence', 'prazo_venceu', 'agendado', 'webhook', 'documento_assinado'].includes(g.tipo) && (
          <Campo rotulo={g.tipo === 'webhook' ? 'Fase onde o cartão novo entra' : 'Somente na fase'}>
            {selFase(g.fase_id, (v) => gatilho({ fase_id: v }), g.tipo === 'webhook' ? 'a primeira' : g.tipo === 'card_criado' ? 'qualquer fase' : 'todas (menos as de conclusão)')}
          </Campo>
        )}
        {g.tipo === 'card_criado' && (
          <Campo rotulo="Criado por">
            <select value={g.origem ?? ''} onChange={(e) => gatilho({ origem: e.target.value || null })}>
              <option value="">qualquer origem</option><option value="manual">uma pessoa</option><option value="automacao">outra automação</option><option value="webhook">outro sistema (webhook)</option>
            </select>
          </Campo>
        )}
        {g.tipo === 'campo_atualizado' && (
          <>
            {caixas(g.campos || [], (campos) => gatilho({ campos }))}
            <Campo rotulo="Disparar quando mudar">
              <select value={g.modo || 'qualquer'} onChange={(e) => gatilho({ modo: e.target.value as 'qualquer' | 'todos' })}>
                <option value="qualquer">qualquer um dos campos marcados</option><option value="todos">todos os marcados de uma vez</option>
              </select>
            </Campo>
          </>
        )}
        {g.tipo === 'prazo_vence' && <Campo rotulo="Quantos dias antes (0 = no dia)"><input className="k-input" type="number" min={0} max={365} required value={g.dias ?? 1} onChange={(e) => gatilho({ dias: e.target.value })} /></Campo>}
        {(g.tipo === 'prazo_vence' || g.tipo === 'prazo_venceu') && <span className="k-campo-dica">O prazo é o do cartão ou, sem ele, o prazo da fase. Os avisos saem a partir das 08:00.</span>}
        {g.tipo === 'agendado' && (
          <>
            <Campo rotulo="Horário"><input className="k-input" type="time" required value={g.hora || ''} onChange={(e) => gatilho({ hora: e.target.value })} /></Campo>
            <div className="fx-opcoes">
              {DIAS_SEMANA.map((r, n) => (
                <label key={r}><input type="checkbox" checked={(g.dias_semana || []).includes(n)}
                  onChange={(e) => gatilho({ dias_semana: e.target.checked ? [...(g.dias_semana || []), n] : (g.dias_semana || []).filter((x) => x !== n) })} />{r}</label>
              ))}
            </div>
            <span className="k-campo-dica">Roda uma vez em cada cartão do quadro (até 500).</span>
          </>
        )}
        {g.tipo === 'whatsapp_recebida' && (
          <>
            <Campo rotulo="No número">
              <select value={g.numero_id ?? ''} onChange={(e) => gatilho({ numero_id: Number(e.target.value) || null })}>
                <option value="">qualquer número</option>{opcoes.numeros.map((n) => <option key={n.id} value={n.id}>{n.nome}</option>)}
              </select>
            </Campo>
            <span className="k-campo-dica">Vale para os cartões ligados à conversa ou ao cliente. Se não houver cartão, comece com a ação “Criar um cartão”.</span>
          </>
        )}
        {g.tipo === 'intimacao_nova' && (
          <>
            <Campo rotulo="Da OAB">
              <select value={g.oab_id ?? ''} onChange={(e) => gatilho({ oab_id: Number(e.target.value) || null })}>
                <option value="">qualquer OAB acompanhada</option>{opcoes.oabs.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </select>
            </Campo>
            <span className="k-campo-dica">Vale para os cartões ligados ao processo da intimação. Sem cartão, comece com “Criar um cartão”.</span>
          </>
        )}
        {g.tipo === 'webhook' && (
          <>
            <span className="k-campo-dica">Diga o nome de cada dado que o outro sistema envia e onde guardar. O endereço aparece ao salvar.</span>
            {(g.mapa || []).map((m, i) => (
              <div key={i} className="fx-linha">
                <input className="k-input" aria-label="Nome do dado recebido" placeholder="nome do dado (ex.: telefone)" required value={m.de}
                  onChange={(e) => gatilho({ mapa: (g.mapa || []).map((x, n) => (n === i ? { ...x, de: e.target.value } : x)) })} />
                <span>vai para</span>
                <select aria-label="Onde guardar" required value={m.para} onChange={(e) => gatilho({ mapa: (g.mapa || []).map((x, n) => (n === i ? { ...x, para: e.target.value } : x)) })}>
                  <option value="">— escolha —</option><option value="titulo">Título do cartão</option><option value="id_externo">Código no outro sistema</option>
                  {opcoes.campos.filter((c) => !PROTEGIDOS.includes(c.tipo)).map((c) => <option key={c.chave} value={`campo:${c.chave}`}>{c.rotulo}</option>)}
                </select>
                <button type="button" className="sl-icone-btn" aria-label="Tirar este dado" onClick={() => gatilho({ mapa: (g.mapa || []).filter((_, n) => n !== i) })}><X className="w-4 h-4" /></button>
              </div>
            ))}
            <div><Botao icone={Plus} onClick={() => gatilho({ mapa: [...(g.mapa || []), { de: '', para: '' }] })}>Outro dado</Botao></div>
            <Campo rotulo="Para não repetir cartão, procurar um já existente por">
              <select value={g.buscar_por ?? ''} onChange={(e) => gatilho({ buscar_por: e.target.value || null })}>
                <option value="">não procurar (sempre cria)</option><option value="telefone">telefone</option><option value="cpf">CPF</option><option value="id_externo">código no outro sistema</option>
              </select>
            </Campo>
            {automacao?.tem_endereco && <div><Botao onClick={() => novoCodigo('endereco')}>Criar outro endereço</Botao></div>}
            {extra.endereco && <Campo rotulo="Endereço novo (copie agora)"><input className="k-input" readOnly value={extra.endereco} onFocus={(e) => e.target.select()} /></Campo>}
          </>
        )}
      </Bloco>

      <Bloco titulo="Se (opcional)">
        {d.condicoes.itens.length > 1 && (
          <select aria-label="Como combinar" value={d.condicoes.modo} onChange={(e) => setD({ ...d, condicoes: { ...d.condicoes, modo: e.target.value as 'todas' | 'qualquer' } })}>
            <option value="todas">todas as condições valem</option><option value="qualquer">basta uma condição</option>
          </select>
        )}
        {d.condicoes.itens.map((c, i) => {
          const mudar = (x: Partial<Condicao>) => condicoes(d.condicoes.itens.map((y, n) => (n === i ? { ...y, ...x } : y)));
          const semValor = c.operador === 'vazio' || c.operador === 'preenchido';
          return (
            <div key={i} className="fx-linha">
              {selCampo(c.campo, (campo) => mudar({ campo, valor: '' }), () => true, FIXOS)}
              <select aria-label="Comparação" value={c.operador} onChange={(e) => mudar({ operador: e.target.value })}>
                {opcoes.operadores.map((o) => <option key={o} value={o}>{OPERADORES[o] || o}</option>)}
              </select>
              {!semValor && (c.campo === 'fase_id' ? selFase(Number(c.valor) || null, (v) => mudar({ valor: v ? String(v) : '' }), null)
                : c.campo === 'responsavel_id' ? selPessoa(Number(c.valor) || null, (v) => mudar({ valor: v ? String(v) : '' }), '— escolha —')
                  : <><input className="k-input" aria-label="Valor" list={`cond-${i}`} value={c.valor ?? ''} onChange={(e) => mudar({ valor: e.target.value })} />{sugestoes(`cond-${i}`, c.campo)}</>)}
              <button type="button" className="sl-icone-btn" aria-label="Tirar condição" onClick={() => condicoes(d.condicoes.itens.filter((_, n) => n !== i))}><X className="w-4 h-4" /></button>
            </div>
          );
        })}
        <div><Botao icone={Plus} onClick={() => condicoes([...d.condicoes.itens, { campo: '', operador: 'igual', valor: '' }])}>Condição</Botao></div>
      </Bloco>

      <Bloco titulo="Então">
        {d.acoes.map((a, i) => (
          <div key={i} className="fx-item">
            <div className="k-form">
              <div className="fx-linha">
                <b>{i + 1}.</b>
                <select aria-label={`Ação ${i + 1}`} value={a.tipo} onChange={(e) => acoes(d.acoes.map((x, n) => (n === i ? acaoNova(e.target.value) : x)))}>
                  {tiposAcao.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                  {Object.entries(opcoes.em_breve.acoes).map(([v, r]) => <option key={v} value={v} disabled>{r} (em breve)</option>)}
                </select>
                <span className="fx-fim fx-linha">
                  <button type="button" className="sl-icone-btn" aria-label="Subir" disabled={i === 0} onClick={() => trocar(i, i - 1)}><ArrowUp className="w-4 h-4" /></button>
                  <button type="button" className="sl-icone-btn" aria-label="Descer" disabled={i === d.acoes.length - 1} onClick={() => trocar(i, i + 1)}><ArrowDown className="w-4 h-4" /></button>
                  <button type="button" className="sl-icone-btn" aria-label="Tirar ação" onClick={() => acoes(d.acoes.filter((_, n) => n !== i))}><X className="w-4 h-4" /></button>
                </span>
              </div>

              {a.tipo === 'mover' && <Campo rotulo="Para a fase">{selFase(a.fase_id, (v) => acao(i, { fase_id: v }), null, opcoes.fluxos.find((f) => f.id === fluxoId)?.fases.filter((f) => f.ativo) as typeof fases)}</Campo>}
              {(a.tipo === 'enviar' || a.tipo === 'criar_card') && (
                <div className="fx-duas">
                  <Campo rotulo="Quadro">
                    <select value={a.fluxo_id ?? (a.tipo === 'criar_card' ? fluxoId : '')} required onChange={(e) => acao(i, { fluxo_id: Number(e.target.value), fase_id: null })}>
                      <option value="">— escolha —</option>
                      {opcoes.fluxos.filter((f) => f.ativo && (a.tipo === 'criar_card' || f.id !== fluxoId)).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Fase">
                    <select value={a.fase_id ?? ''} onChange={(e) => acao(i, { fase_id: Number(e.target.value) || null })}>
                      <option value="">a primeira</option>
                      {opcoes.fluxos.find((f) => f.id === (a.fluxo_id ?? fluxoId))?.fases.filter((f) => f.ativo).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                    </select>
                  </Campo>
                </div>
              )}
              {a.tipo === 'criar_card' && (
                <>
                  <Campo rotulo="Título do novo cartão"><input className="k-input" required maxLength={200} value={a.titulo || ''} onChange={(e) => acao(i, { titulo: e.target.value })} /></Campo>
                  {(a.valores || []).map((v, j) => (
                    <div key={j} className="fx-linha">
                      {selCampo(v.campo, (campo) => acao(i, { valores: (a.valores || []).map((x, n) => (n === j ? { ...x, campo } : x)) }), (t) => !PROTEGIDOS.includes(t))}
                      <input className="k-input" aria-label="Valor" value={v.valor} onChange={(e) => acao(i, { valores: (a.valores || []).map((x, n) => (n === j ? { ...x, valor: e.target.value } : x)) })} />
                      <button type="button" className="sl-icone-btn" aria-label="Tirar campo" onClick={() => acao(i, { valores: (a.valores || []).filter((_, n) => n !== j) })}><X className="w-4 h-4" /></button>
                    </div>
                  ))}
                  <div><Botao icone={Plus} onClick={() => acao(i, { valores: [...(a.valores || []), { campo: '', valor: '' }] })}>Preencher um campo</Botao></div>
                  <div className="fx-opcoes"><label><input type="checkbox" checked={a.so_sem_cartao ?? true} onChange={(e) => acao(i, { so_sem_cartao: e.target.checked })} />Não criar se o quadro de destino já tiver cartão deste caso ou contato</label></div>
                </>
              )}
              {a.tipo === 'atualizar_campo' && (
                <div className="fx-duas">
                  <Campo rotulo="Campo">{selCampo(a.campo, (campo) => acao(i, { campo }), (t) => !PROTEGIDOS.includes(t), [['titulo', 'Título'], ['prazo', 'Prazo'], ['tags', 'Etiquetas (acrescenta)']])}</Campo>
                  <Campo rotulo="Preencher com"><input className="k-input" list={`acao-${i}`} value={a.valor || ''} placeholder="Ex.: {{hoje+3}}" onChange={(e) => acao(i, { valor: e.target.value })} />{sugestoes(`acao-${i}`, a.campo || '')}</Campo>
                </div>
              )}
              {a.tipo === 'atribuir' && (
                <>
                  <div className="fx-opcoes">
                    {opcoes.membros.map((m) => (
                      <label key={m.id}><input type="checkbox" checked={(a.usuarios || []).includes(m.id)}
                        onChange={(e) => acao(i, { usuarios: e.target.checked ? [...(a.usuarios || []), m.id] : (a.usuarios || []).filter((x) => x !== m.id) })} />{m.nome}</label>
                    ))}
                  </div>
                  <span className="k-campo-dica">Marcando mais de uma pessoa, os cartões são divididos igualmente entre elas.</span>
                </>
              )}
              {(a.tipo === 'criar_tarefa' || a.tipo === 'criar_compromisso') && (
                <>
                  <Campo rotulo="Título"><input className="k-input" required maxLength={200} value={a.titulo || ''} onChange={(e) => acao(i, { titulo: e.target.value })} /></Campo>
                  <div className="fx-duas">
                    <Campo rotulo="Responsável">{selPessoa(a.responsavel_id, (v) => acao(i, { responsavel_id: v }), 'o responsável do cartão')}</Campo>
                    {a.tipo === 'criar_tarefa'
                      ? <Campo rotulo="Vencimento em dias úteis (vazio = sem vencimento)"><input className="k-input" type="number" min={0} max={365} value={a.prazo_dias_uteis ?? ''} onChange={(e) => acao(i, { prazo_dias_uteis: e.target.value === '' ? null : e.target.value })} /></Campo>
                      : <Campo rotulo="Daqui a quantos dias úteis"><input className="k-input" type="number" min={0} max={365} required value={a.em_dias_uteis ?? 0} onChange={(e) => acao(i, { em_dias_uteis: e.target.value })} /></Campo>}
                    {a.tipo === 'criar_tarefa' && (
                      <>
                        <Campo rotulo="Ou vencer antes da data de">
                          <select className="k-input" value={a.data_do_campo || ''} onChange={(e) => acao(i, { data_do_campo: e.target.value || undefined, dias_antes: a.dias_antes ?? 3 })}>
                            <option value="">(não usar)</option>
                            <option value="prazo">Prazo fatal do cartão</option>
                            {opcoes.campos.filter((c) => c.tipo === 'data' && (c.chave !== 'prazo_peticao' || a.data_do_campo === c.chave)).map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}
                          </select>
                        </Campo>
                        {a.data_do_campo && <Campo rotulo="Quantos dias antes"><input className="k-input" type="number" min={0} max={365} value={a.dias_antes ?? 3} onChange={(e) => acao(i, { dias_antes: e.target.value })} /></Campo>}
                        <label className="fx-linha"><input type="checkbox" checked={!!a.so_sem_tarefa} onChange={(e) => acao(i, { so_sem_tarefa: e.target.checked || undefined })} />Só se o cartão não tiver tarefa aberta</label>
                      </>
                    )}
                    {a.tipo === 'criar_compromisso' && (
                      <>
                        <Campo rotulo="Horário"><input className="k-input" type="time" required value={a.hora || ''} onChange={(e) => acao(i, { hora: e.target.value })} /></Campo>
                        <Campo rotulo="Tipo">
                          <select value={a.tipo_compromisso || 'outro'} onChange={(e) => acao(i, { tipo_compromisso: e.target.value })}>
                            <option value="atendimento">Atendimento</option><option value="audiencia">Audiência</option><option value="pericia">Perícia</option><option value="outro">Outro</option>
                          </select>
                        </Campo>
                      </>
                    )}
                  </div>
                </>
              )}
              {a.tipo === 'agente_ia' && (() => {
                const ag = (opcoes.agentes || []).find((x) => x.id === a.agente_id);
                return (
                  <>
                    <p className="k-campo-dica">O agente só escreve um <b>rascunho</b> ou um comentário/campo no cartão. Aprovar e protocolar continuam sendo de um advogado. O texto abaixo passa pelo sigilo antes de ir para a IA.</p>
                    <Campo rotulo="Agente">
                      <select value={a.agente_id ?? ''} onChange={(e) => acao(i, { agente_id: Number(e.target.value) || null, saida: 'comentario' })}>
                        <option value="">— escolha —</option>
                        {(opcoes.agentes || []).filter((x) => x.tipo !== 'atendimento').map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                      </select>
                    </Campo>
                    <Campo rotulo="Texto que o agente recebe (pode usar as variáveis do cartão)"><textarea className="k-textarea" rows={3} required maxLength={5000} value={a.entrada || ''} onChange={(e) => acao(i, { entrada: e.target.value })} /></Campo>
                    {ag?.tipo === 'peticionamento' && <Campo rotulo="Tese a pesquisar no Jusratio (opcional)"><input className="k-input" maxLength={600} value={a.tese || ''} onChange={(e) => acao(i, { tese: e.target.value })} /></Campo>}
                    {ag?.tipo === 'analise' && (
                      <>
                        <Campo rotulo="Onde guardar o resultado">
                          <select value={a.saida || 'comentario'} onChange={(e) => acao(i, { saida: e.target.value })}>
                            <option value="comentario">Comentário no cartão</option><option value="campo">Em um campo do cartão</option><option value="campos">Preencher os campos que o agente sugerir</option>
                          </select>
                        </Campo>
                        {a.saida === 'campo' && <Campo rotulo="Campo"><select value={a.campo || ''} onChange={(e) => acao(i, { campo: e.target.value })}><option value="">— escolha —</option>{opcoes.campos.map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}</select></Campo>}
                      </>
                    )}
                  </>
                );
              })()}
              {a.tipo === 'comentar' && <Campo rotulo="Comentário"><textarea className="k-textarea" rows={3} required maxLength={5000} value={a.texto || ''} onChange={(e) => acao(i, { texto: e.target.value })} /></Campo>}
              {a.tipo === 'whatsapp' && (
                <>
                  <div className="fx-duas">
                    <Campo rotulo="Enviar pelo número">
                      <select required value={a.numero_id ?? ''} onChange={(e) => acao(i, { numero_id: Number(e.target.value) || null })}>
                        <option value="">— escolha —</option>
                        {opcoes.numeros.filter((n) => n.envia_automacao).map((n) => <option key={n.id} value={n.id}>{n.nome}</option>)}
                      </select>
                    </Campo>
                    <Campo rotulo="Para">
                      <select value={a.telefone_campo ?? ''} onChange={(e) => acao(i, { telefone_campo: e.target.value || null })}>
                        <option value="">a conversa ligada ao cartão</option>
                        {opcoes.campos.filter((c) => c.tipo === 'telefone').map((c) => <option key={c.chave} value={c.chave}>o telefone em “{c.rotulo}”</option>)}
                      </select>
                    </Campo>
                  </div>
                  {!opcoes.numeros.some((n) => n.envia_automacao) && <span className="k-campo-dica">Nenhum número liberado ainda: o responsável libera na aba “Números de WhatsApp”.</span>}
                  <Campo rotulo="Mensagem"><textarea className="k-textarea" rows={4} required maxLength={2000} value={a.texto || ''} onChange={(e) => acao(i, { texto: e.target.value })} /></Campo>
                  <span className="k-campo-dica">Só sai para quem já escreveu para este número (cliente: precisa ter autorizado na ficha). Pela API da Meta, até 24 horas depois da última mensagem.</span>
                  {opcoes.numeros.find((n) => n.id === a.numero_id)?.provedor === 'meta' && (
                    <details open={!!a.modelo_meta}>
                      <summary>Modelo aprovado pela Meta (para depois de 24 horas)</summary>
                      <div className="k-form">
                        <span className="k-campo-dica">Depois de 24 horas da última mensagem da pessoa, a Meta só deixa enviar um modelo que ela já aprovou. Escreva aqui o nome exato do modelo; as variáveis entram em {'{{1}}'}, {'{{2}}'}… do texto do modelo, na ordem.</span>
                        <div className="fx-duas">
                          <Campo rotulo="Nome do modelo"><input className="k-input" placeholder="ex.: retorno_contato" value={a.modelo_meta?.nome || ''}
                            onChange={(e) => acao(i, { modelo_meta: e.target.value || a.modelo_meta?.variaveis?.length ? { nome: e.target.value, idioma: a.modelo_meta?.idioma || 'pt_BR', variaveis: a.modelo_meta?.variaveis || [] } : null })} /></Campo>
                          <Campo rotulo="Idioma"><input className="k-input" value={a.modelo_meta?.idioma || 'pt_BR'} maxLength={10}
                            onChange={(e) => acao(i, { modelo_meta: { nome: a.modelo_meta?.nome || '', idioma: e.target.value, variaveis: a.modelo_meta?.variaveis || [] } })} /></Campo>
                        </div>
                        <Campo rotulo="Variáveis (uma por linha)"><textarea className="k-textarea" rows={3} value={(a.modelo_meta?.variaveis || []).join('\n')}
                          onChange={(e) => acao(i, { modelo_meta: { nome: a.modelo_meta?.nome || '', idioma: a.modelo_meta?.idioma || 'pt_BR', variaveis: e.target.value.split('\n').filter((x) => x.trim()) } })} /></Campo>
                      </div>
                    </details>
                  )}
                </>
              )}
              {a.tipo === 'ativar_cliente' && <span className="k-campo-dica">Cria o cliente e abre o caso com o nome do cartão, o CPF, o telefone e o tipo de ação (campos escolhidos em Integrações › CRM e contratos › Ativação). Se o CPF já existe, usa o cliente que já está cadastrado. Só preenche o que está vazio na ficha.</span>}
              {a.tipo === 'pedir_documentos' && <span className="k-campo-dica">Anota no cartão os documentos da lista do tipo de ação (a lista é sua, em Integrações › CRM e contratos › Ativação). Se você escolheu um campo de texto para a lista, ele fica com o que ainda falta; use-o numa ação de WhatsApp com {'{{campo.documentos_pendentes}}'}.</span>}
              {a.tipo === 'zapsign_contrato' && <span className="k-campo-dica">Cria o contrato no ZapSign com o modelo e as variáveis cadastrados em Integrações › CRM e contratos, e guarda o link e a situação nos campos do cartão. Não envia nada ao cliente: use uma ação de WhatsApp em seguida.</span>}
              {a.tipo === 'drive_pasta' && (
                <>
                  <span className="k-campo-dica">Cria (ou reaproveita) a pasta do cliente ou do caso no Google Drive, com as subpastas configuradas em Integrações › Google. Sem cliente no cartão, usa “Sem cliente cadastrado”.</span>
                  <Campo rotulo="Guardar o link da pasta no campo (opcional)">
                    <select className="k-input" value={a.campo_link || ''} onChange={(e) => acao(i, { campo_link: e.target.value || undefined })}>
                      <option value="">(não guardar)</option>
                      {opcoes.campos.filter((c) => c.tipo === 'link' || c.tipo === 'texto_curto').map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}
                    </select>
                  </Campo>
                </>
              )}
              {a.tipo === 'drive_enviar' && <span className="k-campo-dica">Envia ao Google Drive os arquivos anexados ao cartão (os que já foram não vão de novo). O Google precisa estar conectado em Integrações › Google.</span>}
              {a.tipo === 'google_evento' && (
                <>
                  <Campo rotulo="Título do evento"><input className="k-input" required maxLength={200} value={a.titulo || ''} onChange={(e) => acao(i, { titulo: e.target.value })} /></Campo>
                  <div className="fx-duas">
                    <Campo rotulo="Daqui a quantos dias úteis"><input className="k-input" type="number" min={0} max={365} required value={a.em_dias_uteis ?? 0} onChange={(e) => acao(i, { em_dias_uteis: e.target.value })} /></Campo>
                    <Campo rotulo="Horário"><input className="k-input" type="time" required value={a.hora || ''} onChange={(e) => acao(i, { hora: e.target.value })} /></Campo>
                    <Campo rotulo="Duração (minutos)"><input className="k-input" type="number" min={5} max={1440} value={a.duracao_min ?? 60} onChange={(e) => acao(i, { duracao_min: e.target.value })} /></Campo>
                  </div>
                  <span className="k-campo-dica">Cria o evento na agenda escolhida em Integrações › Google.</span>
                </>
              )}
              {a.tipo === 'webhook' && (
                <>
                  <Campo rotulo="Endereço do outro sistema (https://)"><input className="k-input" type="url" required value={a.url || ''} onChange={(e) => acao(i, { url: e.target.value })} /></Campo>
                  <span className="k-campo-dica">Vão o título, o quadro e a fase do cartão, e só os campos marcados abaixo.</span>
                  {caixas(a.campos || [], (campos) => acao(i, { campos }))}
                  <div className="fx-duas">
                    <Campo rotulo="Guardar da resposta o dado (opcional)"><input className="k-input" placeholder="ex.: protocolo" value={a.gravar?.caminho || ''}
                      onChange={(e) => acao(i, { gravar: e.target.value || a.gravar?.campo ? { caminho: e.target.value, campo: a.gravar?.campo || '' } : null })} /></Campo>
                    <Campo rotulo="No campo">
                      <select value={a.gravar?.campo || ''} onChange={(e) => acao(i, { gravar: e.target.value || a.gravar?.caminho ? { caminho: a.gravar?.caminho || '', campo: e.target.value } : null })}>
                        <option value="">— nenhum —</option>{opcoes.campos.filter((c) => !PROTEGIDOS.includes(c.tipo)).map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}
                      </select>
                    </Campo>
                  </div>
                  {automacao?.acoes.some((x) => x.tipo === 'webhook') && <div><Botao onClick={() => novoCodigo('segredo')}>Criar outra chave de assinatura</Botao></div>}
                  {extra.segredo && <Campo rotulo="Chave nova (copie agora)"><input className="k-input" readOnly value={extra.segredo} onFocus={(e) => e.target.select()} /></Campo>}
                </>
              )}
              {a.tipo === 'esperar' && (
                <div className="fx-duas">
                  <Campo rotulo="Esperar"><input className="k-input" type="number" min={1} max={999} required value={a.quantidade ?? 1} onChange={(e) => acao(i, { quantidade: e.target.value })} /></Campo>
                  <Campo rotulo="Unidade">
                    <select value={a.unidade || 'dias'} onChange={(e) => acao(i, { unidade: e.target.value })}><option value="minutos">minutos</option><option value="horas">horas</option><option value="dias">dias</option></select>
                  </Campo>
                </div>
              )}
            </div>
          </div>
        ))}
        <div><Botao icone={Plus} onClick={() => acoes([...d.acoes, acaoNova('comentar')])}>Outra ação</Botao></div>
        <details>
          <summary className="k-campo-dica">Trechos que o Rito troca sozinho (nos textos)</summary>
          {opcoes.variaveis.map((v) => <small key={v} className="k-campo-dica" style={{ display: 'block' }}><code>{`{{${v}}}`}</code> {NOMES_VARIAVEIS[v]}</small>)}
          {opcoes.campos.map((c) => <small key={c.chave} className="k-campo-dica" style={{ display: 'block' }}><code>{`{{campo.${c.chave}}}`}</code> {c.rotulo}</small>)}
        </details>
      </Bloco>

      <Simular fluxoId={fluxoId} definicao={d} />

      <div className="fx-opcoes"><label><input type="checkbox" checked={d.ativa} onChange={(e) => setD({ ...d, ativa: e.target.checked })} />Automação ligada</label></div>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" disabled={salvando}>Salvar</Botao></div>
    </form>
  );
}

function novoGatilho(tipo: string, primeiraFase?: number): Gatilho {
  if (tipo === 'entrou_fase' || tipo === 'saiu_fase') return { tipo, fase_id: primeiraFase ?? null };
  if (tipo === 'campo_atualizado') return { tipo, campos: [], modo: 'qualquer' };
  if (tipo === 'prazo_vence') return { tipo, dias: 1 };
  if (tipo === 'agendado') return { tipo, hora: '09:00', dias_semana: [1, 2, 3, 4, 5] };
  if (tipo === 'webhook') return { tipo, buscar_por: 'telefone', mapa: [{ de: 'nome', para: 'titulo' }] };
  return { tipo };
}

function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return <section className="fx-bloco"><h3>{titulo}</h3>{children}</section>;
}

/** Mostra o que a automação faria com um cartão, sem gravar nem enviar nada. */
function Simular({ fluxoId, definicao }: { fluxoId: number; definicao: Definicao }) {
  const [cards, setCards] = useState<Array<{ id: number; titulo: string }>>([]);
  const [card, setCard] = useState(0);
  const [resultado, setResultado] = useState<{ atende: boolean; passos: string[] } | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => { fluxosApi.cards(fluxoId, new URLSearchParams()).then((r) => setCards(r.cards)).catch(() => setCards([])); }, [fluxoId]);
  useEffect(() => { setResultado(null); }, [definicao, card]);
  async function testar() {
    setErro('');
    try { setResultado(await automacoesApi.simular(fluxoId, card, definicao)); } catch (x) { setErro(mensagem(x)); }
  }
  return (
    <Bloco titulo="Testar antes (não grava nem envia nada)">
      <div className="fx-linha">
        <select aria-label="Cartão de exemplo" value={card || ''} onChange={(e) => setCard(Number(e.target.value))}>
          <option value="">— escolha um cartão —</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.titulo}</option>)}
        </select>
        <Botao disabled={!card} onClick={testar}>Simular</Botao>
      </div>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {resultado && (resultado.atende
        ? resultado.passos.map((p, i) => <small key={i}>{i + 1}. {p}</small>)
        : <small>Com este cartão, as condições não são atendidas: nada seria feito.</small>)}
    </Bloco>
  );
}
