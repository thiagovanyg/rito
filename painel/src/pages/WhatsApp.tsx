import { Pagina, Topo, emCartoes, Blocos } from '../ui/kit';
// WhatsApp do escritório: conversas (secretária + assistente), conexão por QR, secretária e fila de lembretes,
// IA do assistente e simulador. Referência funcional: api/hud/whatsapp.html. Todo texto vindo da API entra como
// texto do React (nunca como HTML).
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { PaginaAtendimentoWhatsapp } from './AtendimentoWhatsapp';
import { PaginaConexoesCanais } from './ConexoesCanais';
import { TranscricaoConfig } from '../components/TranscricaoConfig';
import {
  whatsappApi,
  type ChaveModelo,
  type ConfigSecretaria,
  type IaAssistente,
  type ItemFila,
  type LoginContaChatgpt,
  type MudancaIa,
  type ProvedorIa,
  type RespostaIa,
  type SituacaoContaChatgpt,
  type SituacaoContaClaude,
  type StatusWhatsapp,
  type TesteIa,
} from '../lib/api-whatsapp';
import { confirmar } from '../ui/perguntas';
import { fusoDoEscritorio } from '../lib/format';
import { useAba } from '../lib/endereco';
import { TrocaSuave } from '../ui/troca';

// ---------------------------------------------------------------- estilos e utilidades
const campoCls = 'k-input';
const botaoPrimario = 'k-botao k-botao-escuro';
const botaoSecundario = 'k-botao';
const rotuloCls = 'block text-[13px] font-medium text-apoio mb-1';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const dataHora = (v: string) =>
  new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() });
const fone = (n: string | null | undefined) => {
  const d = String(n || '');
  return d.length >= 12 ? `+${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, -4)}-${d.slice(-4)}` : d;
};

/** link do login da conta do ChatGPT: só https da OpenAI */
const linkSeguro = (v: string | undefined) => (v && /^https:\/\/auth\.openai\.com\//.test(v) ? v : null);


/** repete fn a cada ms enquanto ativo e a aba do navegador estiver visível */
function useRepetir(fn: () => void, ms: number, ativo: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!ativo) return;
    const t = setInterval(() => {
      if (!document.hidden) ref.current();
    }, ms);
    return () => clearInterval(t);
  }, [ms, ativo]);
}

function Alerta({ tipo, children, onFechar }: { tipo: 'erro' | 'ok'; children: ReactNode; onFechar?: () => void }) {
  return tipo === 'erro' ? (
    <div className="flex items-start gap-2.5 rounded-[var(--rito-canto)] bg-vermelho/10 border border-vermelho/30 p-3.5 text-sm text-vermelho">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span className="flex-1 whitespace-pre-wrap">{children}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  ) : (
    <div className="flex items-center justify-between gap-3 rounded-[var(--rito-canto)] bg-verde/10 border border-verde/30 px-4 py-2.5 text-[13px] font-medium text-verde">
      <span className="whitespace-pre-wrap">{children}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

function Etiqueta({ tom, children }: { tom: 'cliente' | 'lead' | 'neutro' | 'alerta' | 'ok'; children: ReactNode }) {
  const cls = {
    cliente: 'bg-recuo text-tinta',
    lead: 'bg-amarelo/10 text-amarelo',
    neutro: 'bg-recuo text-apoio',
    alerta: 'bg-vermelho/10 text-vermelho',
    ok: 'bg-verde/10 text-verde',
  }[tom];
  return <span className={`rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 text-[13px] font-semibold ${cls}`}>{children}</span>;
}

function SoDono() {
  return (
    <p className="text-[13px] text-apoio">Só o responsável pelo escritório altera estes ajustes.</p>
  );
}

// ---------------------------------------------------------------- página
export type AbaWhatsApp = 'conexao' | 'secretaria' | 'ia';
type Aba = AbaWhatsApp;
export const EVENTO_CONFIG_WHATSAPP = 'rito:config-whatsapp';
/** leva para Configurações > WhatsApp (o App escuta) */
export function abrirConfigWhatsApp(aba: Aba = 'conexao') {
  window.dispatchEvent(new CustomEvent(EVENTO_CONFIG_WHATSAPP, { detail: aba }));
}

function useStatusWhatsapp(ativo: boolean) {
  const [status, setStatus] = useState<StatusWhatsapp | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(() => {
    whatsappApi
      .status()
      .then(setStatus)
      .catch((e) => setErro(mensagemDe(e, 'Não foi possível ler a conexão do WhatsApp.')));
  }, []);
  useEffect(carregar, [carregar]);
  useRepetir(carregar, 15000, ativo);
  return { status, erro, setErro, carregar };
}

function SituacaoConexao({ status, onClick }: { status: StatusWhatsapp | null; onClick?: () => void }) {
  const conexao = status?.conexao;
  if (!conexao) return null;
  // com números cadastrados, vale a situação deles: é a mesma que aparece em Integrações
  const n = status.numeros;
  const porNumeros = !!n?.total && (n.conectados > 0 || !conexao.conectado);
  const tudoCerto = porNumeros ? n!.conectados === n!.total : conexao.conectado;
  return (
    <button
      type="button"
      onClick={onClick}
      title={onClick ? 'Abrir a conexão em Integrações' : undefined}
      className={`inline-flex items-center gap-1.5 rounded-[var(--rito-canto-etiqueta)] px-3 py-1 text-[13px] font-medium ${onClick ? 'cursor-pointer' : 'cursor-default'} ${
        tudoCerto ? 'bg-verde/10 text-verde' : 'bg-amarelo/10 text-amarelo'
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${tudoCerto ? 'bg-verde' : 'bg-amarelo'}`} />
      {porNumeros
        ? `${n!.conectados} de ${n!.total} ${n!.total === 1 ? 'número conectado' : 'números conectados'}`
        : conexao.conectado
        ? `Conectado · ${fone(conexao.numero)}${conexao.provedor === 'simulador' ? ' · simulador' : ''}`
        : conexao.situacao === 'aguardando_qr'
          ? 'Aguardando a leitura do QR'
          : 'WhatsApp desconectado'}
    </button>
  );
}

// Página WhatsApp: só as conversas da equipe (src/pages/AtendimentoWhatsapp.tsx). Conexão, Secretária e IA ficam em
// Configurações > WhatsApp (ConfigWhatsApp, abaixo).
export function PaginaWhatsApp({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo: () => void }) {
  const { status, erro, setErro } = useStatusWhatsapp(true);
  const ehDono = sessao.usuario.papel === 'dono';
  return (
    <Pagina>
      <Topo titulo="WhatsApp" lado={<SituacaoConexao status={status} onClick={ehDono ? () => abrirConfigWhatsApp('conexao') : undefined} />} />
      {erro && (
        <Alerta tipo="erro" onFechar={() => setErro(null)}>
          {erro}
        </Alerta>
      )}
      <section className="k-grupo k-pasta">
        <PaginaAtendimentoWhatsapp sessao={sessao} onAtualizarResumo={onAtualizarResumo} embutido />
      </section>
    </Pagina>
  );
}

/** número do escritório (provedor) e secretária ficam em Integrações; a IA do assistente, em Inteligência artificial */
export function ConfigWhatsApp({ sessao, abaInicial = 'conexao', so }: { sessao: SessaoRito; abaInicial?: Aba; so?: Aba[] }) {
  const ehDono = sessao.usuario.papel === 'dono';
  const [aba, setAba] = useAba<Aba>(so ?? ['conexao', 'secretaria', 'ia'], abaInicial, 'sub');
  const pedida = useRef(abaInicial);
  useEffect(() => { if (pedida.current !== abaInicial) { pedida.current = abaInicial; setAba(abaInicial); } }, [abaInicial]);
  const { status, erro, setErro, carregar } = useStatusWhatsapp(aba !== 'conexao');
  const [aviso, setAviso] = useState<string | null>(null);

  const todas: Array<{ id: Aba; rotulo: string; icone: ReactNode }> = [
    { id: 'conexao', rotulo: 'Conexão', icone: <QrCode className="w-3.5 h-3.5" /> },
    { id: 'secretaria', rotulo: 'Secretária', icone: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: 'ia', rotulo: 'IA do assistente', icone: <Cpu className="w-3.5 h-3.5" /> },
  ];
  const abas = so ? todas.filter((a) => so.includes(a.id)) : todas;
  // estáveis: as abas usam como dependência dos carregamentos
  const ok = useCallback((t: string) => {
    setErro(null);
    setAviso(t);
  }, [setErro]);
  const falhou = useCallback((e: unknown, padrao: string) => {
    setAviso(null);
    setErro(mensagemDe(e, padrao));
  }, [setErro]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="k-abas" aria-label="WhatsApp">
          {abas.map((a) => (
            <button key={a.id} type="button" data-ativo={aba === a.id} onClick={() => setAba(a.id)}>
              {a.icone}
              {a.rotulo}
            </button>
          ))}
        </nav>
        {abas.some((a) => a.id === 'conexao') && <SituacaoConexao status={status} onClick={() => setAba('conexao')} />}
      </div>

      {aviso && (
        <Alerta tipo="ok" onFechar={() => setAviso(null)}>
          {aviso}
        </Alerta>
      )}
      {erro && (
        <Alerta tipo="erro" onFechar={() => setErro(null)}>
          {erro}
        </Alerta>
      )}

      <TrocaSuave chave={aba} className="space-y-4">
        {aba === 'conexao' && (ehDono ? <PaginaConexoesCanais embutido /> : <SoDono />)}
        {aba === 'secretaria' && <AbaSecretaria ehDono={ehDono} onOk={ok} onErro={falhou} />}
        {aba === 'ia' && <AbaIa ehDono={ehDono} onOk={ok} onErro={falhou} onSalva={carregar} />}
      </TrocaSuave>
    </div>
  );
}

// ---------------------------------------------------------------- secretária
const MODELOS: Array<{ chave: ChaveModelo; rotulo: string }> = [
  { chave: 'confirmacao', rotulo: 'Confirmação de atendimento' },
  { chave: 'instrucoes', rotulo: 'Instruções antes da audiência' },
  { chave: 'instrucoes_presencial', rotulo: 'Orientações: audiência presencial' },
  { chave: 'instrucoes_online', rotulo: 'Orientações: audiência on-line' },
  { chave: 'confirmou', rotulo: 'Resposta ao "1" (confirmou)' },
  { chave: 'remarcar', rotulo: 'Resposta ao "2" (remarcar atendimento)' },
  { chave: 'remarcar_audiencia', rotulo: 'Resposta ao "2" (audiência)' },
  { chave: 'sair', rotulo: 'Resposta ao SAIR' },
  { chave: 'fora_expediente', rotulo: 'Fora do expediente' },
];
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const TIPO_FILA: Record<string, string> = { confirmacao: 'confirmação', instrucoes: 'instruções', resposta: 'resposta' };
const ROTULO_FILA: Record<string, string> = { incerta: 'não confirmada' };
const TOM_FILA: Record<string, string> = {
  incerta: 'bg-amarelo/10 text-amarelo',
  pendente: 'bg-amarelo/10 text-amarelo',
  enviada: 'bg-verde/10 text-verde',
  cancelada: 'bg-recuo text-apoio',
  erro: 'bg-vermelho/10 text-vermelho',
};

function AbaSecretaria(props: { ehDono: boolean; onOk: (t: string) => void; onErro: (e: unknown, padrao: string) => void }) {
  const { ehDono, onOk, onErro } = props;
  const [form, setForm] = useState<ConfigSecretaria | null>(null);
  const [padrao, setPadrao] = useState<ConfigSecretaria | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [fila, setFila] = useState<ItemFila[] | null>(null);
  const [naoVeio, setNaoVeio] = useState({ config: false, fila: false });

  useEffect(() => {
    whatsappApi
      .config()
      .then((r) => {
        setForm(r.config);
        setPadrao(r.padrao);
      })
      .catch((e) => { setNaoVeio((n) => ({ ...n, config: true })); onErro(e, 'Não foi possível ler a configuração da secretária.'); });
  }, [onErro]);
  const carregarFila = useCallback(() => {
    whatsappApi
      .fila()
      .then((r) => setFila(r.fila))
      .catch((e) => { setNaoVeio((n) => ({ ...n, fila: true })); onErro(e, 'Não foi possível ler a fila de lembretes.'); });
  }, [onErro]);
  useEffect(carregarFila, [carregarFila]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSalvando(true);
    try {
      const r = await whatsappApi.salvarConfig({
        consulta_processos: form.consulta_processos,
        confirmar_atendimento: form.confirmar_atendimento,
        instrucoes_audiencia: form.instrucoes_audiencia,
        janela: form.janela,
        expediente: form.expediente,
        pausa_horas: form.pausa_horas,
        modelos: form.modelos,
      });
      setForm(r.config);
      onOk('Secretária salva.');
    } catch (err) {
      onErro(err, 'Não foi possível salvar a secretária.');
    } finally {
      setSalvando(false);
    }
  }

  const muda = (f: (c: ConfigSecretaria) => ConfigSecretaria) => setForm((c) => (c ? f(c) : c));
  const numero = (v: string) => (v === '' ? 0 : Math.trunc(Number(v)));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_420px] gap-5">
      <section className="rounded-[var(--rito-canto-painel)] card-superficie p-6">
        <h2 className="text-sm font-semibold text-tinta mb-4">Secretária</h2>
        {!form ? (
          naoVeio.config ? <p className="text-sm text-apoio">Não carregou. Atualize a página.</p> : <Blocos linhas={5} />
        ) : (
          <form onSubmit={(e) => void salvar(e)}>
            <fieldset disabled={!ehDono || salvando} className="space-y-4">
              <div>
                <label className={rotuloCls}>Quem pode consultar o andamento do processo pelo WhatsApp</label>
                <select
                  value={form.consulta_processos}
                  onChange={(e) => muda((c) => ({ ...c, consulta_processos: e.target.value as ConfigSecretaria['consulta_processos'] }))}
                  className={campoCls}
                >
                  <option value="alguns">Só alguns (o advogado libera processo por processo)</option>
                  <option value="todos">Todos os clientes</option>
                  <option value="nenhum">Nenhum</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['confirmar_atendimento', 'Confirmar atendimento'],
                    ['instrucoes_audiencia', 'Instruções da audiência/perícia'],
                  ] as const
                ).map(([k, rotulo]) => (
                  <div key={k} className="rounded-[var(--rito-canto)] border border-linha bg-solido p-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm font-medium text-tinta">
                      <input
                        type="checkbox"
                        className="accent-[var(--rito-tinta)]"
                        checked={form[k].ativo}
                        onChange={(e) => muda((c) => ({ ...c, [k]: { ...c[k], ativo: e.target.checked } }))}
                      />
                      {rotulo}
                    </label>
                    <label className="flex items-center gap-2 text-[13px] text-apoio">
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={form[k].horas}
                        onChange={(e) => muda((c) => ({ ...c, [k]: { ...c[k], horas: numero(e.target.value) } }))}
                        className={`${campoCls} w-20!`}
                      />
                      horas antes
                    </label>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className={rotuloCls}>Lembretes só saem entre</label>
                  <div className="flex items-center gap-2 text-[13px] text-apoio">
                    <input
                      type="time"
                      value={form.janela.ini}
                      onChange={(e) => muda((c) => ({ ...c, janela: { ...c.janela, ini: e.target.value } }))}
                      className={campoCls}
                    />
                    e
                    <input
                      type="time"
                      value={form.janela.fim}
                      onChange={(e) => muda((c) => ({ ...c, janela: { ...c.janela, fim: e.target.value } }))}
                      className={campoCls}
                    />
                  </div>
                </div>
                <div>
                  <label className={rotuloCls}>Expediente</label>
                  <div className="flex items-center gap-2 text-[13px] text-apoio">
                    <input
                      type="time"
                      value={form.expediente.ini}
                      onChange={(e) => muda((c) => ({ ...c, expediente: { ...c.expediente, ini: e.target.value } }))}
                      className={campoCls}
                    />
                    às
                    <input
                      type="time"
                      value={form.expediente.fim}
                      onChange={(e) => muda((c) => ({ ...c, expediente: { ...c.expediente, fim: e.target.value } }))}
                      className={campoCls}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className={rotuloCls}>Dias de expediente</label>
                <div className="flex flex-wrap gap-1.5">
                  {DIAS.map((d, i) => {
                    const ligado = form.expediente.dias.includes(i);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          muda((c) => ({
                            ...c,
                            expediente: {
                              ...c.expediente,
                              dias: ligado ? c.expediente.dias.filter((x) => x !== i) : [...c.expediente.dias, i].sort(),
                            },
                          }))
                        }
                        className={`rounded-[var(--rito-canto-etiqueta)] px-3 py-1 text-[13px] font-medium border transition cursor-pointer disabled:cursor-not-allowed ${
                          ligado ? 'bg-botao text-botao-letra border-tinta' : 'bg-solido text-apoio border-linha'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={rotuloCls}>Depois que a equipe responde, o assistente fica quieto na conversa por</label>
                <div className="flex items-center gap-2 text-[13px] text-apoio">
                  <input
                    type="number"
                    min={0}
                    max={72}
                    value={form.pausa_horas}
                    onChange={(e) => muda((c) => ({ ...c, pausa_horas: numero(e.target.value) }))}
                    className={`${campoCls} w-20!`}
                  />
                  horas
                </div>
              </div>

              <details className="rounded-[var(--rito-canto)] border border-linha bg-solido p-3">
                <summary className="cursor-pointer text-sm font-medium text-tinta">Textos das mensagens</summary>
                <p className="mt-2 text-[13px] text-apoio">
                  Variáveis como {'{nome}'}, {'{escritorio}'}, {'{quando}'} são trocadas na hora do envio. *negrito* e _itálico_
                  funcionam como no WhatsApp. Em branco volta ao texto padrão.
                </p>
                <div className="mt-3 space-y-3">
                  {MODELOS.map(({ chave, rotulo }) => (
                    <div key={chave}>
                      <div className="flex items-center justify-between">
                        <label className={rotuloCls}>{rotulo}</label>
                        {ehDono && padrao && form.modelos[chave] !== padrao.modelos[chave] && (
                          <button
                            type="button"
                            onClick={() => muda((c) => ({ ...c, modelos: { ...c.modelos, [chave]: padrao.modelos[chave] } }))}
                            className="text-[13px] text-apoio hover:underline cursor-pointer"
                          >
                            restaurar padrão
                          </button>
                        )}
                      </div>
                      <textarea
                        value={form.modelos[chave] ?? ''}
                        onChange={(e) => muda((c) => ({ ...c, modelos: { ...c.modelos, [chave]: e.target.value } }))}
                        rows={4}
                        maxLength={2000}
                        className={"k-textarea font-mono text-[13px]!"}
                      />
                    </div>
                  ))}
                </div>
              </details>

              {ehDono ? (
                <button type="submit" className={botaoPrimario}>
                  {salvando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Salvar secretária
                </button>
              ) : (
                <SoDono />
              )}
            </fieldset>
          </form>
        )}
      </section>

      <section className="rounded-[var(--rito-canto-painel)] card-superficie p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-tinta">Fila de lembretes</h2>
          <button type="button" onClick={carregarFila} className={botaoSecundario}>
            <RefreshCw className="w-3.5 h-3.5" />
            Atualizar
          </button>
        </div>
        {!fila ? (
          naoVeio.fila ? <p className="text-sm text-apoio">A fila não carregou.</p> : <Blocos linhas={3} />
        ) : fila.length === 0 ? (
          <p className="text-sm text-apoio">
            Fila vazia. Os lembretes entram sozinhos quando chega a hora (marque o compromisso na Agenda).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="k-cartoes w-full text-left text-sm" ref={emCartoes}>
              <thead>
                <tr className="border-b border-linha text-[13px] uppercase tracking-wider text-apoio">
                  <th className="py-2 pr-2">Cliente</th>
                  <th className="py-2 px-2">Tipo</th>
                  <th className="py-2 pl-2">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linha">
                {fila.map((x) => (
                  <tr key={x.id} title={x.texto} className="align-top">
                    <td className="py-2 pr-2">
                      <div className="font-medium text-tinta">{x.cliente_nome ?? '—'}</div>
                      <div className="text-[13px] text-apoio">{dataHora(x.enviada_em ?? x.criado_em)}</div>
                    </td>
                    <td className="py-2 px-2 text-[13px] text-apoio">{TIPO_FILA[x.tipo] ?? x.tipo}</td>
                    <td className="py-2 pl-2">
                      <span className={`rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 text-[13px] font-semibold ${TOM_FILA[x.situacao] ?? TOM_FILA.cancelada}`}>
                        {ROTULO_FILA[x.situacao] ?? x.situacao}
                      </span>
                      {x.erro && <div className="mt-0.5 text-[13px] text-apoio">{x.erro}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- IA do assistente
const ORDEM_IA: ProvedorIa[] = ['ollama', 'claude', 'openai', 'gemini', 'chatgpt_conta', 'claude_conta', 'nenhum'];
const TAG_IA: Record<ProvedorIa, string> = {
  ollama: 'grátis · no servidor',
  nenhum: 'grátis',
  gemini: 'plano gratuito',
  claude: 'pago',
  openai: 'pago',
  chatgpt_conta: 'experimental',
  claude_conta: 'experimental',
};

function AbaIa(props: {
  ehDono: boolean;
  onOk: (t: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onSalva: () => void;
}) {
  const { ehDono, onOk, onErro, onSalva } = props;
  const [info, setInfo] = useState<RespostaIa | null>(null);
  const [escolhido, setEscolhido] = useState<ProvedorIa>('nenhum');
  const [modelo, setModelo] = useState('');
  const [chave, setChave] = useState('');
  const [aceite, setAceite] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [teste, setTeste] = useState<TesteIa | 'testando' | null>(null);

  const aplicar = useCallback((ia: IaAssistente) => {
    setEscolhido(ia.provedor);
    setModelo(ia.modelo || '');
    setAceite(ia.aceite_nuvem);
    setChave('');
  }, []);
  const [naoVeio, setNaoVeio] = useState(false);
  const carregar = useCallback(() => {
    whatsappApi
      .ia()
      .then((r) => {
        setInfo(r);
        aplicar(r.ia);
      })
      .catch((e) => { setNaoVeio(true); onErro(e, 'Não foi possível ler a IA do assistente.'); });
  }, [aplicar, onErro]);
  useEffect(carregar, [carregar]);

  if (!info) return naoVeio ? <p className="text-sm text-apoio">Não carregou. Atualize a página.</p> : <Blocos linhas={4} />;
  const { ia, provedores } = info;
  const p = provedores[escolhido];
  const mesmo = escolhido === ia.provedor;
  const faltaAceite = !!p?.nuvem && !aceite;

  function escolher(k: ProvedorIa) {
    setEscolhido(k);
    setChave('');
    setModelo(k === ia.provedor ? ia.modelo || '' : '');
    setAceite(k === ia.provedor ? ia.aceite_nuvem : false);
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!p || faltaAceite) return;
    setSalvando(true);
    try {
      // uma chamada só: a API troca o provedor primeiro (apaga a chave do anterior) e depois aplica o resto
      const corpo: MudancaIa = { provedor: escolhido, modelo: modelo.trim() };
      if (p.chave && chave.trim()) corpo.chave = chave.trim();
      if (p.nuvem) corpo.aceite_nuvem = aceite;
      const r = await whatsappApi.salvarIa(corpo);
      setInfo((x) => (x ? { ...x, ia: r.ia } : x));
      aplicar(r.ia);
      setTeste(null);
      onOk(r.ia.pronta ? 'IA do assistente salva.' : 'Salvo. Falta a chave de API ou a conta para o assistente usar esta IA.');
      onSalva();
    } catch (err) {
      onErro(err, 'Não foi possível salvar a IA.');
    } finally {
      setSalvando(false);
    }
  }

  async function testar() {
    setTeste('testando');
    try {
      setTeste(await whatsappApi.testarIa());
    } catch (err) {
      setTeste(null);
      onErro(err, 'Não foi possível testar a IA.');
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-5">
      <section className="rounded-[var(--rito-canto-painel)] card-superficie p-6">
        <h2 className="text-sm font-semibold text-tinta mb-1">IA do assistente</h2>
        <p className="text-[13px] text-apoio mb-4">
          Em uso: <span className="font-medium text-tinta">{provedores[ia.provedor]?.nome ?? ia.provedor}</span>
          {ia.modelo ? ` · ${ia.modelo}` : ''}
          {ia.pronta ? '' : ' · ainda não pronta (falta chave, conta ou autorização)'}
        </p>
        <form onSubmit={(e) => void salvar(e)}>
          <fieldset disabled={!ehDono || salvando} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ORDEM_IA.filter((k) => provedores[k]).map((k) => {
                const x = provedores[k]!;
                return (
                  <label
                    key={k}
                    className={`flex items-start gap-2.5 rounded-[var(--rito-canto)] border p-3 cursor-pointer transition ${
                      escolhido === k ? 'border-tinta bg-recuo' : 'border-linha bg-solido hover:border-tinta'
                    }`}
                  >
                    <input
                      type="radio"
                      name="provedor-ia"
                      className="mt-1 accent-[var(--rito-tinta)]"
                      checked={escolhido === k}
                      onChange={() => escolher(k)}
                    />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-tinta">
                        {x.nome}
                        <Etiqueta tom={k === 'ollama' || k === 'nenhum' ? 'ok' : 'lead'}>{TAG_IA[k]}</Etiqueta>
                      </span>
                      <span className="block text-[13px] text-apoio">{x.custo}</span>
                    </span>
                  </label>
                );
              })}
            </div>

            {p && escolhido !== 'nenhum' && (
              <div>
                <label className={rotuloCls}>Modelo</label>
                <input
                  value={modelo}
                  onChange={(e) => setModelo(e.target.value)}
                  placeholder={p.modelo ? `padrão: ${p.modelo}` : 'padrão do provedor'}
                  maxLength={80}
                  className={`${campoCls} font-mono`}
                />
              </div>
            )}

            {p?.chave && (
              <div>
                <label className={rotuloCls}>
                  Chave de API{' '}
                  <span className="font-normal text-apoio">
                    {mesmo && ia.chave ? `(atual: ${ia.chave})` : '(nenhuma salva)'}
                  </span>
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={chave}
                  onChange={(e) => setChave(e.target.value)}
                  disabled={!info.pode_guardar_chave}
                  placeholder={
                    info.pode_guardar_chave
                      ? 'cole a chave para trocar (ela não volta para a tela)'
                      : 'servidor sem RITO_CHAVE_SEGREDOS: configure a chave no .env do servidor'
                  }
                  className={`${campoCls} font-mono`}
                />
              </div>
            )}

            {p?.nuvem && (
              <div className="rounded-[var(--rito-canto)] border border-amarelo/30 bg-amarelo/10 p-3 text-[13px] text-amarelo space-y-2">
                <p>
                  Este provedor roda na nuvem: o resumo do processo sai do servidor do escritório. {p.custo}.
                </p>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-[var(--rito-tinta)]"
                    checked={aceite}
                    onChange={(e) => setAceite(e.target.checked)}
                  />
                  <span>
                    Autorizo enviar ao provedor o resumo do processo (número, tribunal, datas e andamentos).{' '}
                    <b>O nome do cliente não é enviado.</b>
                  </span>
                </label>
              </div>
            )}

            {escolhido === 'chatgpt_conta' && <ContaChatgpt ehDono={ehDono} onModelo={setModelo} onErro={onErro} onMudou={carregar} />}
            {escolhido === 'claude_conta' && <ContaClaude ehDono={ehDono} onModelo={setModelo} onErro={onErro} onMudou={carregar} />}

            {ehDono ? (
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" disabled={faltaAceite} className={botaoPrimario}>
                  {salvando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Salvar
                </button>
                {faltaAceite && <span className="text-[13px] text-apoio">Marque a autorização para usar uma IA na nuvem.</span>}
              </div>
            ) : (
              <SoDono />
            )}
          </fieldset>
        </form>
      </section>

      <section className="rounded-[var(--rito-canto-painel)] card-superficie p-6 space-y-4">
        <h2 className="text-sm font-semibold text-tinta">Testar a IA salva</h2>
        <p className="text-[13px] text-apoio">
          Usa um processo fictício: nenhum dado de cliente vai para o provedor. A IA só reescreve em linguagem simples um
          resumo montado com os dados do DataJud e do DJEN; se inventar data, prazo ou valor, o cliente recebe o texto original.
        </p>
        {ehDono ? (
          <button type="button" onClick={() => void testar()} disabled={teste === 'testando'} className={botaoSecundario}>
            {teste === 'testando' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cpu className="w-3.5 h-3.5" />}
            Testar
          </button>
        ) : (
          <SoDono />
        )}
        {teste && teste !== 'testando' && (
          teste.ok ? (
            <div className="rounded-[var(--rito-canto)] bg-verde/10 border border-verde/30 p-3 text-[13px] text-verde whitespace-pre-wrap">
              {teste.aviso
                ? teste.aviso
                : `Funcionou em ${((teste.ms ?? 0) / 1000).toFixed(1)} s${
                    teste.confiavel ? '' : ' (mas a resposta não passou na trava: o cliente receberia o texto original)'
                  }:\n\n${teste.texto ?? ''}`}
            </div>
          ) : (
            <Alerta tipo="erro">Não funcionou: {teste.erro ?? 'sem resposta da IA.'}</Alerta>
          )
        )}
      </section>
      <div className="xl:col-span-2"><TranscricaoConfig ehDono={ehDono} onOk={onOk} onErro={onErro} /></div>
    </div>
  );
}

function ContaChatgpt(props: {
  ehDono: boolean;
  onModelo: (m: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onMudou: () => void;
}) {
  const { ehDono, onModelo, onErro, onMudou } = props;
  const [sit, setSit] = useState<SituacaoContaChatgpt | null>(null);
  const [login, setLogin] = useState<LoginContaChatgpt | null>(null);
  const [modelos, setModelos] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const [naoVeio, setNaoVeio] = useState(false);
  const ler = useCallback(() => {
    whatsappApi
      .contaChatgpt()
      .then((r) => {
        setSit(r);
        setLogin(r.login);
      })
      .catch((e) => { setNaoVeio(true); onErro(e, 'Não foi possível ler a conta do ChatGPT.'); });
  }, [onErro]);
  useEffect(ler, [ler]);

  const aguardando = !sit?.conta && login?.situacao === 'aguardando';
  // enquanto espera a aprovação, consulta a cada 3 s
  useRepetir(
    () => {
      whatsappApi
        .contaChatgpt()
        .then((r) => {
          if (r.conta || r.login.situacao !== 'aguardando') {
            setSit(r);
            setLogin(r.login);
            if (r.conta) onMudou();
          }
        })
        .catch(() => undefined);
    },
    3000,
    aguardando,
  );

  const conectada = !!sit?.conta;
  useEffect(() => {
    if (!conectada || !ehDono) return;
    whatsappApi
      .modelosContaChatgpt()
      .then((r) => setModelos(r.modelos))
      .catch(() => setModelos([]));
  }, [conectada, ehDono]);

  async function entrar() {
    setOcupado(true);
    try {
      setLogin((await whatsappApi.entrarContaChatgpt()).login);
    } catch (e) {
      onErro(e, 'Não foi possível iniciar o login.');
    } finally {
      setOcupado(false);
    }
  }
  async function sair() {
    if (!await confirmar({ titulo: 'Sair da conta do ChatGPT?', texto: 'O acesso guardado no Rito é apagado.', botao: 'Sair da conta' })) return;
    setOcupado(true);
    try {
      await whatsappApi.sairContaChatgpt();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível sair da conta.');
    } finally {
      setOcupado(false);
    }
  }

  const link = linkSeguro(login?.url);
  return (
    <div className="rounded-[var(--rito-canto)] border border-linha bg-solido p-3 space-y-3 text-[13px]">
      <p className="rounded-[var(--rito-canto)] bg-amarelo/10 border border-amarelo/30 p-2.5 text-amarelo">
        Experimental: usa a sua assinatura do ChatGPT pelo login do aplicativo Codex. Não é oficial para outros apps: pode
        parar de funcionar e a OpenAI pode bloquear a conta. O resumo do processo passa pela sua conta pessoal.
      </p>
      {!sit ? (
        naoVeio ? <p className="text-apoio">Não carregou. Atualize a página.</p> : <Blocos tipo="texto" linhas={2} />
      ) : sit.conta ? (
        <>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-verde" />
            <span className="font-medium text-tinta">Conta conectada</span>
            <span className="text-apoio">
              {sit.conta.email ?? ''}
              {sit.conta.plano ? ` · plano ${sit.conta.plano}` : ''}
            </span>
          </div>
          {modelos.length > 0 && (
            <label className="flex items-center gap-2">
              Modelo da conta:
              <select onChange={(e) => onModelo(e.target.value)} defaultValue="" className={`${campoCls} w-auto`}>
                <option value="" disabled>
                  escolher…
                </option>
                {modelos.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ehDono && (
            <button type="button" onClick={() => void sair()} disabled={ocupado} className={botaoSecundario}>
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          )}
        </>
      ) : aguardando && login ? (
        <div className="space-y-2">
          <p>
            1. Abra{' '}
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-apoio hover:underline">
                auth.openai.com/codex/device <ExternalLink className="w-3 h-3" />
              </a>
            ) : (
              'auth.openai.com/codex/device'
            )}{' '}
            e entre na sua conta do ChatGPT.
          </p>
          <p>2. Digite este código:</p>
          <div className="inline-block rounded-[var(--rito-canto)] bg-botao text-botao-letra px-4 py-2 font-mono text-lg tracking-[0.2em]">
            {login.codigo}
          </div>
          <p className="flex items-center gap-1.5 text-apoio">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Aguardando você aprovar… (vale 15 min)
          </p>
        </div>
      ) : (
        <>
          {login?.situacao === 'expirado' && <p className="text-vermelho">O código expirou. Gere outro.</p>}
          {login?.situacao === 'erro' && login.erro && <p className="text-vermelho">{login.erro}</p>}
          {ehDono ? (
            <button type="button" onClick={() => void entrar()} disabled={ocupado} className={botaoPrimario}>
              Entrar com a conta do ChatGPT
            </button>
          ) : (
            <SoDono />
          )}
        </>
      )}
    </div>
  );
}


function ContaClaude(props: {
  ehDono: boolean;
  onModelo: (m: string) => void;
  onErro: (e: unknown, padrao: string) => void;
  onMudou: () => void;
}) {
  const { ehDono, onModelo, onErro, onMudou } = props;
  const [sit, setSit] = useState<SituacaoContaClaude | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const [naoVeio, setNaoVeio] = useState(false);
  const ler = useCallback(() => {
    whatsappApi
      .contaClaude()
      .then(setSit)
      .catch((e) => { setNaoVeio(true); onErro(e, 'Não foi possível ler a conta da Claude.'); });
  }, [onErro]);
  useEffect(ler, [ler]);

  async function entrar() {
    setOcupado(true);
    try {
      await whatsappApi.entrarContaClaude();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível conectar a conta da Claude.');
    } finally {
      setOcupado(false);
    }
  }
  async function sair() {
    if (!await confirmar({ titulo: 'Sair da conta da Claude?', texto: 'O Claude Code continua ligado no servidor; só o Rito deixa de usar.', botao: 'Sair da conta' })) return;
    setOcupado(true);
    try {
      await whatsappApi.sairContaClaude();
      ler();
      onMudou();
    } catch (e) {
      onErro(e, 'Não foi possível sair da conta.');
    } finally {
      setOcupado(false);
    }
  }

  const conectada = !!sit?.conta;
  const instrucao = sit?.status?.instalado
    ? 'O Claude Code já está no servidor. Se ainda não entrou, rode no terminal do servidor: claude auth login (e escolha a conta claude.ai). Depois clique abaixo.'
    : 'Instale o Claude Code no servidor (claude.com/code) e rode no terminal: claude auth login. Depois clique abaixo.';
  return (
    <div className="rounded-[var(--rito-canto)] border border-linha bg-solido p-3 space-y-3 text-[13px]">
      <p className="rounded-[var(--rito-canto)] bg-amarelo/10 border border-amarelo/30 p-2.5 text-amarelo">
        Experimental: usa a sua assinatura claude.ai (Pro/Max) pelo Claude Code instalado no servidor, sem chave de API. Não é
        oficial para outros apps: pode parar de funcionar e a Anthropic pode limitar a conta. O resumo do processo passa pela
        sua conta pessoal.
      </p>
      {!sit ? (
        naoVeio ? <p className="text-apoio">Não carregou. Atualize a página.</p> : <Blocos tipo="texto" linhas={2} />
      ) : conectada ? (
        <>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-verde" />
            <span className="font-medium text-tinta">Conta conectada</span>
            <span className="text-apoio">{sit.status?.detalhe || (sit.conta?.plano ? `plano ${sit.conta.plano}` : '')}</span>
          </div>
          {sit.modelos.length > 0 && (
            <label className="flex items-center gap-2">
              Modelo:
              <select onChange={(e) => onModelo(e.target.value)} defaultValue="" className={`${campoCls} w-auto`}>
                <option value="" disabled>
                  escolher…
                </option>
                {sit.modelos.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ehDono && (
            <button type="button" onClick={() => void sair()} disabled={ocupado} className={botaoSecundario}>
              <LogOut className="w-3.5 h-3.5" />
              Sair da conta
            </button>
          )}
        </>
      ) : (
        <>
          <p className="text-apoio">{sit.status?.detalhe || 'Conta não conectada.'}</p>
          <p className="text-apoio">{instrucao}</p>
          {ehDono ? (
            <button type="button" onClick={() => void entrar()} disabled={ocupado} className={botaoPrimario}>
              Conectar a conta da Claude
            </button>
          ) : (
            <SoDono />
          )}
        </>
      )}
    </div>
  );
}
