// Seções extras do detalhe do processo (capa, clientes, resumo ao cliente, equipe), modais de edição e importação
// e o card de monitoramento. Usadas por Processos.tsx.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  FileText,
  Gavel,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  equipeApi,
  ErroApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  processosExtraApi,
  type AcessoProcesso,
  type CapaProcesso,
  type ClienteDoProcesso,
  type EnvolvidosProcesso,
  type Polo,
  type ResultadoImportacao,
  type ResumoCliente,
  type SituacaoMonitoramento,
} from '../lib/api-processos-extra';
import { formatarDataCurta, formatarDataDiaMes, fusoDoEscritorio, iniciais, tomAvatar } from '../lib/format';
import { CamposPersonalizados } from '../components/CamposPersonalizados';
import { confirmar } from '../ui/perguntas';
import { Modal as Janela } from '../ui/kit';
import { lerReais, reaisParaCampo } from '../lib/api-faturamento';

const msgErro = (err: unknown, padrao: string) => (err instanceof ErroApi ? err.message : padrao);

const BTN_PRIMARIO = 'k-botao k-botao-escuro k-botao-mini';
const BTN_SECUNDARIO = 'k-botao k-botao-mini';
const ROTULO_POLO: Record<string, string> = { ativo: 'Polo ativo', passivo: 'Polo passivo', terceiro: 'Terceiro' };

function Erro({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <div className="k-aviso" data-tom="urgente" role="alert">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span>{texto}</span>
    </div>
  );
}

function Sucesso({ texto, onFechar }: { texto: string | null; onFechar: () => void }) {
  if (!texto) return null;
  return (
    <div className="k-aviso !items-center justify-between" data-tom="ok" role="status">
      <span>{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function Titulo({ icone, children, extra }: { icone: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-tinta">
        {icone}
        {children}
      </h3>
      {extra}
    </div>
  );
}

function Campo({ rotulo, valor }: { rotulo: string; valor: ReactNode }) {
  return (
    <div className="rounded-[var(--rito-canto)] bg-recuo border border-linha px-3.5 py-2.5">
      <div className="text-[13px] font-semibold uppercase tracking-wider text-apoio">{rotulo}</div>
      <div className="text-[13px] text-tinta mt-0.5 break-words">{valor || '—'}</div>
    </div>
  );
}

function Modal({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  return <Janela titulo={titulo} onFechar={onFechar} largura={520}><div className="space-y-4">{children}</div></Janela>;
}

// ---------------------------------------------------------------- Capa e envolvidos (exigirJuridico)
const ROTULO_SITUACAO: Record<CapaProcesso['situacao'], string> = {
  ativo: 'Ativo',
  arquivado: 'Arquivado',
  desconhecida: 'Desconhecida',
};

export function SecaoCapa({ processoId, podeEditar = false }: { processoId: number; podeEditar?: boolean }) {
  const [capa, setCapa] = useState<CapaProcesso | null>(null);
  const [envolvidos, setEnvolvidos] = useState<EnvolvidosProcesso | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro(null);
    Promise.all([processosExtraApi.capa(processoId), processosExtraApi.envolvidos(processoId)])
      .then(([c, e]) => {
        if (!vivo) return;
        setCapa(c.capa);
        setEnvolvidos(e);
      })
      .catch((err) => vivo && setErro(msgErro(err, 'Erro ao carregar a capa do processo.')))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [processoId]);

  if (carregando) return <Carregando />;
  return (
    <div className="space-y-4">
      <Erro texto={erro} />
      <CamposPersonalizados alvo="processo" id={processoId} podeEditar={podeEditar} comoGrupo={false} />
      {capa && (
        <div className="space-y-2.5">
          <Titulo icone={<Gavel className="w-4 h-4 text-apoio" />}>Capa</Titulo>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Campo rotulo="Classe" valor={capa.classe ? `${capa.classe.nome}${capa.classe.codigo ? ` (${capa.classe.codigo})` : ''}` : null} />
            <Campo rotulo="Órgão julgador" valor={capa.orgao_julgador} />
            <Campo rotulo="Tribunal · segmento" valor={[capa.tribunal?.toUpperCase(), capa.segmento].filter(Boolean).join(' · ')} />
            <Campo rotulo="Grau · instâncias" valor={[capa.grau, capa.instancias.length ? capa.instancias.join(', ') : null].filter(Boolean).join(' · ')} />
            <Campo rotulo="Ajuizamento" valor={capa.data_ajuizamento ? formatarDataCurta(capa.data_ajuizamento) : null} />
            <Campo
              rotulo="Situação (estimada)"
              valor={`${ROTULO_SITUACAO[capa.situacao] ?? capa.situacao}${capa.segredo_justica ? ' · segredo de justiça' : ''}`}
            />
            <Campo rotulo="Sistema · formato" valor={[capa.sistema, capa.formato].filter(Boolean).join(' · ')} />
            <Campo
              rotulo="Movimentações · publicações DJEN"
              valor={`${capa.movimentacoes.quantidade}${capa.movimentacoes.ultima_em ? ` (última ${formatarDataDiaMes(capa.movimentacoes.ultima_em)})` : ''} · ${capa.publicacoes_djen.quantidade}${capa.publicacoes_djen.ultima_em ? ` (última ${formatarDataDiaMes(capa.publicacoes_djen.ultima_em)})` : ''}`}
            />
          </div>
          {capa.assuntos.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {capa.assuntos.map((a, i) => (
                <span key={`${a.codigo}-${i}`} className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-tinta px-2.5 py-0.5 text-[13px] font-medium">
                  {a.nome}
                  {a.codigo ? ` · ${a.codigo}` : ''}
                </span>
              ))}
            </div>
          )}
          <p className="text-[13px] text-apoio">
            Fontes: {capa.fontes.join(', ')}. Não disponível nas fontes públicas: {capa.nao_disponivel.join(', ')}.
          </p>
        </div>
      )}

      {envolvidos && (
        <div className="space-y-2.5">
          <Titulo icone={<Users className="w-4 h-4 text-apoio" />}>Partes e advogados</Titulo>
          {envolvidos.aviso && (
            <div className="rounded-[var(--rito-canto)] border border-dashed border-contorno p-4 text-center text-[13px] text-apoio">
              {envolvidos.aviso}
            </div>
          )}
          {envolvidos.partes.length > 0 && (
            <ul className="space-y-1.5">
              {envolvidos.partes.map((p, i) => (
                <li key={`${p.nome}-${i}`} className="flex items-center justify-between gap-2 rounded-[var(--rito-canto)] bg-recuo border border-linha px-3.5 py-2 text-[13px]">
                  <span className="font-medium text-tinta truncate">{p.nome}</span>
                  <span className="text-[13px] text-apoio shrink-0">
                    {p.polo ? ROTULO_POLO[p.polo] ?? p.polo : 'Polo não informado'} · {p.publicacoes} publ.
                  </span>
                </li>
              ))}
            </ul>
          )}
          {envolvidos.advogados.length > 0 && (
            <ul className="space-y-1.5">
              {envolvidos.advogados.map((a, i) => (
                <li key={`${a.oab ?? a.nome}-${i}`} className="flex items-center justify-between gap-2 rounded-[var(--rito-canto)] border border-linha px-3.5 py-2 text-[13px]">
                  <span className="text-tinta truncate">{a.nome || 'Advogado(a)'}</span>
                  <span className="text-[13px] text-apoio shrink-0 font-mono">{a.oab ? `OAB ${a.oab}` : 'sem OAB'}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[13px] text-apoio">Fonte: {envolvidos.fonte}.</p>
        </div>
      )}
    </div>
  );
}

function Carregando() {
  return (
    <div className="py-8 flex items-center justify-center text-[13px] text-apoio gap-2">
      <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
    </div>
  );
}

// ---------------------------------------------------------------- Clientes do processo
export function SecaoClientes({
  processo,
  clientes,
  sessao,
  onAlterado,
}: {
  processo: ProcessoResumo;
  clientes: Cliente[];
  sessao: SessaoRito;
  onAlterado: () => void;
}) {
  const advogado = sessao.permissoes.advogado;
  const vinculados = processo.clientes as Array<ProcessoResumo['clientes'][number] & Partial<ClienteDoProcesso>>;
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<Polo>('ativo');
  const [consulta, setConsulta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const disponiveis = clientes.filter((c) => c.ativo && !vinculados.some((v) => v.id === c.id));

  async function executar(acao: () => Promise<unknown>, sucesso: string, falha: string): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      await acao();
      setAviso(sucesso);
      onAlterado();
      return true;
    } catch (err) {
      setErro(msgErro(err, falha));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  function vincular(e: FormEvent) {
    e.preventDefault();
    if (!clienteId) return;
    void executar(
      () =>
        processosExtraApi.vincularCliente(processo.id, {
          cliente_id: Number(clienteId),
          polo,
          ...(advogado ? { whatsapp_consulta: consulta } : {}),
        }),
      'Cliente vinculado ao processo.',
      'Erro ao vincular cliente.',
    ).then((ok) => {
      if (!ok) return;
      setClienteId('');
      setConsulta(false);
    });
  }

  return (
    <div className="space-y-3">
      <Titulo icone={<Users className="w-4 h-4 text-apoio" />}>Clientes do processo ({vinculados.length})</Titulo>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />

      {vinculados.length === 0 ? (
        <div className="rounded-[var(--rito-canto)] border border-dashed border-contorno p-4 text-center text-[13px] text-apoio">
          Nenhum cliente vinculado.
        </div>
      ) : (
        <ul className="space-y-2">
          {vinculados.map((c) => (
            <li key={c.id} className="rounded-[var(--rito-canto)] bg-recuo border border-linha px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-7 h-7 rounded-full text-[13px] font-semibold flex items-center justify-center shrink-0 ${tomAvatar(c.nome)}`}>
                    {iniciais(c.nome)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-tinta truncate">{c.nome}</div>
                    <div className="text-[13px] text-apoio">
                      {ROTULO_POLO[c.polo] ?? c.polo}
                      {c.whatsapp_autorizado === false && ' · sem aceite do WhatsApp'}
                      {c.whatsapp_autorizado === true && ' · aceitou o WhatsApp'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={ocupado}
                  title="Desvincular cliente"
                  onClick={async () => {
                    if (!await confirmar({ titulo: `Desvincular ${c.nome} deste processo?`, texto: 'A ficha do cliente deixa de mostrar este processo.', botao: 'Desvincular' })) return;
                    void executar(
                      () => processosExtraApi.desvincularCliente(processo.id, c.id),
                      'Cliente desvinculado.',
                      'Erro ao desvincular cliente.',
                    );
                  }}
                  className="k-botao k-botao-mini k-botao-icone"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {advogado ? (
                <label className="mt-2 flex items-center gap-2 text-[13px] text-apoio cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={ocupado}
                    checked={!!c.whatsapp_consulta}
                    onChange={(e) =>
                      void executar(
                        () => processosExtraApi.atualizarCliente(processo.id, c.id, { whatsapp_consulta: e.target.checked }),
                        e.target.checked
                          ? `${c.nome} pode consultar este processo pelo WhatsApp.`
                          : `${c.nome} não consulta mais este processo pelo WhatsApp.`,
                        'Erro ao alterar a consulta pelo WhatsApp.',
                      )
                    }
                    className="accent-tinta"
                  />
                  Pode consultar este processo pelo WhatsApp
                </label>
              ) : (
                c.whatsapp_consulta && <div className="mt-1.5 text-[13px] text-apoio">Consulta pelo WhatsApp liberada</div>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={vincular} className="rounded-[var(--rito-canto)] border border-linha p-3 space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className="k-input k-input-mini">
            <option value="">Escolha um cliente...</option>
            {disponiveis.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
          <select value={polo} onChange={(e) => setPolo(e.target.value as Polo)} className="k-input k-input-mini">
            <option value="ativo">Polo ativo (autor)</option>
            <option value="passivo">Polo passivo (réu)</option>
            <option value="terceiro">Terceiro</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {advogado ? (
            <label className="flex items-center gap-2 text-[13px] text-apoio cursor-pointer">
              <input type="checkbox" checked={consulta} onChange={(e) => setConsulta(e.target.checked)} className="accent-tinta" />
              Liberar consulta pelo WhatsApp
            </label>
          ) : (
            <span />
          )}
          <button type="submit" disabled={ocupado || !clienteId} className={BTN_PRIMARIO}>
            <Link2 className="w-3.5 h-3.5" />
            Vincular
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Resumo para o cliente (exigirAdvogado)
export function SecaoResumoCliente({ processoId }: { processoId: number }) {
  const [resumo, setResumo] = useState<ResumoCliente | null>(null);
  const [texto, setTexto] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [gerando, setGerando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    setResumo(null);
    setTexto('');
    setClienteId('');
    setConfirmando(false);
    setErro(null);
    setAviso(null);
  }, [processoId]);

  async function gerar() {
    setGerando(true);
    setErro(null);
    setAviso(null);
    setConfirmando(false);
    try {
      const r = await processosExtraApi.resumoCliente(processoId);
      setResumo(r);
      setTexto(r.texto);
      const primeiro = r.clientes.find((c) => c.pode_enviar) ?? r.clientes[0];
      setClienteId(primeiro ? String(primeiro.id) : '');
    } catch (err) {
      setErro(msgErro(err, 'Erro ao gerar o resumo para o cliente.'));
    } finally {
      setGerando(false);
    }
  }

  async function enviar() {
    if (!clienteId || !texto.trim()) return;
    setEnviando(true);
    setErro(null);
    try {
      await processosExtraApi.avisarCliente(processoId, Number(clienteId), texto.trim());
      const nome = resumo?.clientes.find((c) => String(c.id) === clienteId)?.nome ?? 'o cliente';
      setAviso(`Mensagem enviada pelo WhatsApp para ${nome}.`);
      setConfirmando(false);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao enviar pelo WhatsApp.'));
      setConfirmando(false);
    } finally {
      setEnviando(false);
    }
  }

  const escolhido = resumo?.clientes.find((c) => String(c.id) === clienteId);

  return (
    <div className="space-y-3">
      <Titulo
        icone={<MessageCircle className="w-4 h-4 text-apoio" />}
        extra={
          <button type="button" disabled={gerando} onClick={() => void gerar()} className={BTN_SECUNDARIO}>
            {gerando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
            {resumo ? 'Gerar de novo' : 'Gerar resumo'}
          </button>
        }
      >
        Resumo para o cliente
      </Titulo>
      <p className="text-[13px] text-apoio">
        Rascunho em linguagem simples com os fatos do DataJud e do DJEN. Revise antes de enviar. O envio pelo WhatsApp só
        funciona se o cliente deu o aceite (marcado no cadastro dele) e o WhatsApp do escritório estiver conectado.
      </p>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />

      {resumo && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[13px] font-semibold uppercase tracking-wider ${
                resumo.fonte === 'ia' ? 'bg-recuo text-tinta' : 'bg-recuo text-apoio'
              }`}
            >
              {resumo.fonte === 'ia' ? 'Reescrito pela IA' : 'Texto-modelo (sem IA)'}
            </span>
            {resumo.sigilo && (
              <span className="rounded-[var(--rito-canto-etiqueta)] bg-amarelo/10 text-amarelo px-2.5 py-0.5 text-[13px] font-semibold">
                Segredo de justiça
              </span>
            )}
          </div>
          <div className={`rounded-[var(--rito-canto)] px-3.5 py-2.5 text-[13px] ${resumo.sigilo ? 'bg-amarelo/10 text-amarelo' : 'bg-recuo text-apoio'}`}>
            {resumo.aviso}
          </div>
          <textarea rows={8} value={texto} onChange={(e) => setTexto(e.target.value)} className="k-textarea" />

          {resumo.clientes.length === 0 ? (
            <div className="rounded-[var(--rito-canto)] border border-dashed border-contorno p-3 text-center text-[13px] text-apoio">
              Vincule um cliente ao processo para poder enviar.
            </div>
          ) : (
            <div className="space-y-2">
              <select
                value={clienteId}
                onChange={(e) => {
                  setClienteId(e.target.value);
                  setConfirmando(false);
                }}
                className="k-input k-input-mini"
              >
                {resumo.clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.pode_enviar ? '' : ` (${c.motivo ?? 'não pode receber'})`}
                  </option>
                ))}
              </select>
              {escolhido && !escolhido.pode_enviar && (
                <p className="text-[13px] text-amarelo">
                  Envio provavelmente recusado: {escolhido.motivo ?? 'cliente não pode receber'}.
                </p>
              )}
              {!confirmando ? (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!clienteId || !texto.trim()}
                    onClick={() => setConfirmando(true)}
                    className={BTN_PRIMARIO}
                  >
                    <Send className="w-3.5 h-3.5" />
                    Enviar pelo WhatsApp
                  </button>
                </div>
              ) : (
                <div className="rounded-[var(--rito-canto)] border border-contorno bg-recuo p-3 space-y-2">
                  <p className="text-[13px] text-tinta">
                    Enviar este texto agora para <strong>{escolhido?.nome}</strong> pelo WhatsApp do escritório? A mensagem
                    não pode ser desfeita depois de enviada.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setConfirmando(false)} className={BTN_SECUNDARIO}>
                      Cancelar
                    </button>
                    <button type="button" disabled={enviando} onClick={() => void enviar()} className={BTN_PRIMARIO}>
                      {enviando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Confirmar envio
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Equipe: quem vê + compartilhar
const ROTULO_MOTIVO: Record<string, string> = {
  responsavel: 'Responsável',
  todos: 'Vê todos os processos',
  compartilhado: 'Compartilhado',
  selecao: 'Liberado pelo responsável do escritório',
};

export function SecaoEquipe({ processoId, sessao }: { processoId: number; sessao: SessaoRito }) {
  const advogado = sessao.permissoes.advogado;
  const [acessos, setAcessos] = useState<AcessoProcesso[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [usuarioId, setUsuarioId] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    try {
      const [a, e] = await Promise.all([
        processosExtraApi.acessos(processoId),
        advogado ? equipeApi.listar().catch(() => ({ equipe: [] as MembroEquipe[] })) : Promise.resolve({ equipe: [] as MembroEquipe[] }),
      ]);
      setAcessos(a.acessos);
      setEquipe(e.equipe);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao carregar quem vê o processo.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    setCarregando(true);
    setAviso(null);
    void carregar();
  }, [processoId]);

  // a API só aceita compartilhar com advogado/dono ativo, e não consigo mesmo
  const alvos = equipe.filter(
    (m) => m.ativo && (m.papel === 'dono' || m.papel === 'advogado') && m.id !== sessao.usuario.id && !acessos.some((a) => a.id === m.id),
  );

  async function compartilhar(e: FormEvent) {
    e.preventDefault();
    if (!usuarioId) return;
    setOcupado(true);
    setErro(null);
    try {
      await processosExtraApi.compartilhar(processoId, Number(usuarioId), mensagem.trim());
      setAviso('Processo compartilhado. Aparece no Radar de quem recebeu.');
      setUsuarioId('');
      setMensagem('');
      await carregar();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao compartilhar o processo.'));
    } finally {
      setOcupado(false);
    }
  }

  async function desfazer(a: AcessoProcesso) {
    if (!await confirmar({ titulo: `Desfazer o compartilhamento com ${a.nome}?`, texto: `${a.nome} deixa de ter o acesso que veio deste compartilhamento.`, botao: 'Desfazer' })) return;
    setOcupado(true);
    setErro(null);
    try {
      await processosExtraApi.descompartilhar(processoId, a.id);
      setAviso('Compartilhamento desfeito.');
      await carregar();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao desfazer o compartilhamento.'));
    } finally {
      setOcupado(false);
    }
  }

  if (carregando) return <Carregando />;
  return (
    <div className="space-y-3">
      <Titulo icone={<Share2 className="w-4 h-4 text-apoio" />}>Quem vê este processo</Titulo>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />
      <ul className="space-y-1.5">
        {acessos.map((a) => {
          const podeDesfazer =
            advogado &&
            a.motivo === 'compartilhado' &&
            (sessao.usuario.papel === 'dono' || a.concedido_por === sessao.usuario.id || a.id === sessao.usuario.id);
          return (
            <li key={a.id} className="flex items-center justify-between gap-2 rounded-[var(--rito-canto)] bg-recuo border border-linha px-3.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`w-7 h-7 rounded-full text-[13px] font-semibold flex items-center justify-center shrink-0 ${tomAvatar(a.nome)}`}>
                  {iniciais(a.nome)}
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-tinta truncate">{a.nome}</div>
                  <div className="text-[13px] text-apoio truncate">
                    {ROTULO_MOTIVO[a.motivo ?? ''] ?? a.motivo ?? '—'}
                    {a.concedido_por_nome && ` por ${a.concedido_por_nome}`}
                    {a.mensagem && ` · "${a.mensagem}"`}
                  </div>
                </div>
              </div>
              {podeDesfazer && (
                <button type="button" disabled={ocupado} onClick={() => void desfazer(a)} className={BTN_SECUNDARIO}>
                  Desfazer
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {advogado && (
        <form onSubmit={compartilhar} className="rounded-[var(--rito-canto)] border border-linha p-3 space-y-2">
          <div className="text-[13px] font-medium text-apoio">Compartilhar com um advogado da equipe</div>
          {alvos.length === 0 ? (
            <p className="text-[13px] text-apoio">
              Nenhum outro advogado disponível. Estagiários são liberados pelo responsável do escritório em Equipe.
            </p>
          ) : (
            <>
              <select value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} className="k-input k-input-mini">
                <option value="">Escolha um advogado...</option>
                {alvos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome} ({m.papel_rotulo})
                  </option>
                ))}
              </select>
              <input
                value={mensagem}
                maxLength={500}
                onChange={(e) => setMensagem(e.target.value)}
                placeholder="Mensagem (opcional)"
                className="k-input k-input-mini"
              />
              <div className="flex justify-end">
                <button type="submit" disabled={ocupado || !usuarioId} className={BTN_PRIMARIO}>
                  <Share2 className="w-3.5 h-3.5" />
                  Compartilhar
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Editar / arquivar (exigirAdvogado)
export function ModalEditarProcesso({
  processo,
  onFechar,
  onSalvo,
  onArquivado,
}: {
  processo: ProcessoResumo;
  onFechar: () => void;
  onSalvo: (mensagem: string) => void;
  onArquivado: (mensagem: string) => void;
}) {
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [monitorar, setMonitorar] = useState(!!processo.monitoramento?.ligado);
  const [responsavelId, setResponsavelId] = useState(processo.responsavel ? String(processo.responsavel.id) : '');
  const [anotacoes, setAnotacoes] = useState(processo.anotacoes ?? '');
  const temValor = processo.valor_causa_centavos !== undefined;
  const valorInicial = reaisParaCampo(processo.valor_causa_centavos);
  const [valorCausa, setValorCausa] = useState(valorInicial);
  const [salvando, setSalvando] = useState(false);
  const [confirmarArquivo, setConfirmarArquivo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    equipeApi
      .listar()
      .then((r) => setEquipe(r.equipe.filter((m) => m.ativo)))
      .catch((err) => setErro(msgErro(err, 'Erro ao carregar a equipe.')));
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const dados: { anotacoes?: string | null; responsavel_id?: number; monitorar?: boolean; valor_causa_centavos?: number | null } = {};
    if (temValor && valorCausa.trim() !== valorInicial) {
      const v = valorCausa.trim() ? lerReais(valorCausa) : null;
      if (valorCausa.trim() && !v) { setErro('Escreva o valor da causa em reais, maior que zero. Ex.: 50.000,00. Para tirar, deixe em branco.'); return; }
      dados.valor_causa_centavos = v;
    }
    if (monitorar !== !!processo.monitoramento?.ligado) dados.monitorar = monitorar;
    if (responsavelId && Number(responsavelId) !== processo.responsavel?.id) dados.responsavel_id = Number(responsavelId);
    if (anotacoes !== (processo.anotacoes ?? '')) dados.anotacoes = anotacoes.trim() || null;
    if (Object.keys(dados).length === 0) {
      onFechar();
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await processosExtraApi.editar(processo.id, dados);
      onSalvo('Processo atualizado.');
    } catch (err) {
      setErro(msgErro(err, 'Erro ao salvar o processo.'));
    } finally {
      setSalvando(false);
    }
  }

  async function arquivar() {
    setSalvando(true);
    setErro(null);
    try {
      await processosExtraApi.arquivar(processo.id);
      onArquivado(`Processo ${processo.numero_cnj} arquivado. O monitoramento parou e o histórico foi guardado.`);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao arquivar o processo.'));
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Editar processo" onFechar={onFechar}>
      <p className="font-mono text-[14px] font-semibold">{processo.numero_cnj}</p>
      <Erro texto={erro} />
      <form onSubmit={salvar} className="k-form">
        <label className={`flex items-start gap-2.5 rounded-[var(--rito-canto)] border border-linha p-3 ${processo.tribunal ? 'cursor-pointer' : 'opacity-60'}`}>
          <input type="checkbox" checked={monitorar} disabled={!processo.tribunal && !monitorar} onChange={(e) => setMonitorar(e.target.checked)} className="mt-0.5 accent-tinta" />
          <span>
            <span className="block text-[14px] font-medium">Monitorar no DataJud</span>
            <span className="block text-[13px] k-suave">
              {processo.tribunal ? 'A rotina consulta o processo 1 a 2 vezes por dia e avisa as novidades no Radar.' : 'Este tribunal não está na API pública do DataJud.'}
            </span>
          </span>
        </label>

        <label className="k-campo">
          <span>Responsável</span>
          <select value={responsavelId} onChange={(e) => setResponsavelId(e.target.value)} className="k-input">
            {!processo.responsavel && <option value="">Sem responsável</option>}
            {processo.responsavel && !equipe.some((m) => m.id === processo.responsavel?.id) && (
              <option value={processo.responsavel.id}>{processo.responsavel.nome}</option>
            )}
            {equipe.map((m) => <option key={m.id} value={m.id}>{m.nome} ({m.papel_rotulo})</option>)}
          </select>
        </label>

        {temValor && (
          <div>
            <label className="k-campo">
              <span>Valor da causa (R$)</span>
              <input className="k-input" inputMode="decimal" value={valorCausa} onChange={(e) => setValorCausa(e.target.value)} placeholder="Ex.: 50.000,00" />
            </label>
            <p className="text-[13px] k-suave mt-1">Se a consulta com o certificado trouxer o valor, ele substitui o digitado.</p>
          </div>
        )}

        <label className="k-campo">
          <span>Anotações do escritório</span>
          <textarea rows={4} maxLength={5000} value={anotacoes} onChange={(e) => setAnotacoes(e.target.value)} className="k-textarea" />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button type="button" disabled={salvando} onClick={() => setConfirmarArquivo(true)} className="k-botao">
            <Archive className="w-4 h-4" /> Arquivar
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onFechar} className="k-botao">Cancelar</button>
            <button type="submit" disabled={salvando} className="k-botao k-botao-escuro">{salvando ? 'Salvando…' : 'Salvar'}</button>
          </div>
        </div>
      </form>

      {confirmarArquivo && (
        <div className="rounded-[var(--rito-canto)] bg-amarelo/10 p-3.5 space-y-2.5">
          <p className="text-[13px] text-tinta">
            Arquivar este processo? Ele sai da lista e para de ser monitorado no DataJud e no DJEN. Movimentações,
            prazos e clientes ficam guardados no histórico.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmarArquivo(false)} className={BTN_SECUNDARIO}>
              Voltar
            </button>
            <button
              type="button"
              disabled={salvando}
              onClick={() => void arquivar()}
              className={BTN_PRIMARIO}
            >
              <Archive className="w-3.5 h-3.5" />
              Sim, arquivar
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Importar vários (exigirAdvogado)
export function ModalImportar({ onFechar, onImportado }: { onFechar: () => void; onImportado: () => void }) {
  const [texto, setTexto] = useState('');
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const numeros = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  async function importar(e: FormEvent) {
    e.preventDefault();
    if (!numeros.length) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await processosExtraApi.importar(numeros);
      setResultado(r);
      if (r.cadastrados.length) onImportado();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao importar processos.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Modal titulo="Importar vários processos" onFechar={onFechar}>
      <Erro texto={erro} />
      {!resultado ? (
        <form onSubmit={importar} className="space-y-3.5">
          <div>
            <label className="block text-[13px] font-medium text-apoio mb-1">
              Um número CNJ por linha (até 500). A rotina de monitoramento faz a primeira consulta de cada um.
            </label>
            <textarea
              rows={9}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={'0000000-00.0000.8.26.0100\n0000000-00.0000.5.02.0001'}
              className="k-textarea font-mono"
            />
            <div className="text-[13px] text-apoio mt-1">{numeros.length} {numeros.length === 1 ? 'linha' : 'linhas'}</div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onFechar} className="k-botao k-botao-mini">
              Cancelar
            </button>
            <button type="submit" disabled={enviando || !numeros.length || numeros.length > 500} className={BTN_PRIMARIO}>
              <Upload className="w-3.5 h-3.5" />
              {enviando ? 'Importando...' : 'Importar'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-[var(--rito-canto)] bg-verde/10 text-verde p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.cadastrados.length}</div>
              <div className="text-[13px]">cadastrados</div>
            </div>
            <div className="rounded-[var(--rito-canto)] bg-recuo text-tinta p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.repetidos.length}</div>
              <div className="text-[13px]">já existiam</div>
            </div>
            <div className="rounded-[var(--rito-canto)] bg-vermelho/10 text-vermelho p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.invalidos.length}</div>
              <div className="text-[13px]">inválidos</div>
            </div>
          </div>
          <ListaImportacao titulo="Cadastrados" itens={resultado.cadastrados.map((c) => ({ numero: c.numero, extra: c.monitorado ? 'monitorado' : 'sem DataJud' }))} />
          <ListaImportacao titulo="Já cadastrados" itens={resultado.repetidos.map((c) => ({ numero: c.numero }))} />
          <ListaImportacao titulo="Inválidos" erro itens={resultado.invalidos.map((c) => ({ numero: c.numero, extra: c.erro }))} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResultado(null)} className={BTN_SECUNDARIO}>
              Importar mais
            </button>
            <button type="button" onClick={onFechar} className={BTN_PRIMARIO}>
              Concluir
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ListaImportacao({ titulo, itens, erro }: { titulo: string; itens: Array<{ numero: string; extra?: string }>; erro?: boolean }) {
  if (!itens.length) return null;
  return (
    <div>
      <div className="text-[13px] font-semibold uppercase tracking-wider text-apoio mb-1">{titulo}</div>
      <ul className="max-h-40 overflow-y-auto space-y-1">
        {itens.map((i, idx) => (
          <li key={`${i.numero}-${idx}`} className={`rounded-[var(--rito-canto)] px-3 py-1.5 text-[13px] ${erro ? 'bg-vermelho/10 text-vermelho' : 'bg-recuo text-tinta'}`}>
            <span className="font-mono">{i.numero}</span>
            {i.extra && <span className="ml-1.5">· {i.extra}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- Card de monitoramento (exigirJuridico)
const dataHora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() }) : '—';

export function CardMonitoramento({ atualizarEm }: { atualizarEm: number }) {
  const [dados, setDados] = useState<SituacaoMonitoramento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [abrirFalhas, setAbrirFalhas] = useState(false);

  useEffect(() => {
    processosExtraApi
      .monitoramento()
      .then((r) => {
        setDados(r);
        setErro(null);
      })
      .catch((err) => setErro(msgErro(err, 'Erro ao carregar o monitoramento.')));
  }, [atualizarEm]);

  if (erro) return <Erro texto={erro} />;
  if (!dados) return null;
  const n = dados.escritorio;
  const comFalha = Number(n.com_falha || 0);

  return (
    <div className="k-cartao p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-[var(--rito-canto)] bg-recuo text-apoio flex items-center justify-center">
            <Activity className={`w-4 h-4 ${dados.rotina.rodando ? 'animate-pulse' : ''}`} />
          </span>
          <div>
            <div className="text-[13px] font-semibold text-tinta">
              Rotina de monitoramento {dados.rotina.rodando ? '· rodando agora' : ''}
            </div>
            <div className="text-[13px] text-apoio">
              Última rodada {dataHora(dados.rotina.ultima_rodada)} · próxima {dataHora(dados.rotina.proxima_rodada)} · última
              sincronização {dataHora(n.ultima_sincronizacao)}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[13px] font-medium">
          <span className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-tinta px-2.5 py-0.5">{Number(n.monitorados)} monitorados</span>
          <span className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-apoio px-2.5 py-0.5">{Number(n.na_fila)} na fila</span>
          {Number(n.nao_encontrados) > 0 && (
            <span className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-apoio px-2.5 py-0.5">{Number(n.nao_encontrados)} fora do DataJud</span>
          )}
          {Number(n.sem_datajud) > 0 && (
            <span className="rounded-[var(--rito-canto-etiqueta)] bg-recuo text-apoio px-2.5 py-0.5">{Number(n.sem_datajud)} sem DataJud</span>
          )}
          {comFalha > 0 && (
            <button
              type="button"
              onClick={() => setAbrirFalhas((v) => !v)}
              className="rounded-[var(--rito-canto-etiqueta)] bg-vermelho/10 text-vermelho px-2.5 py-0.5 cursor-pointer"
            >
              {comFalha} com falha
            </button>
          )}
        </div>
      </div>
      {abrirFalhas && dados.falhas.length > 0 && (
        <ul className="space-y-1">
          {dados.falhas.map((f) => (
            <li key={f.id} className="rounded-[var(--rito-canto)] bg-vermelho/10 border border-vermelho/30 px-3 py-1.5 text-[13px] text-vermelho">
              <span className="font-mono">{f.numero_cnj}</span> · {f.falhas_seguidas} falhas seguidas
              {f.ultimo_erro && ` · ${f.ultimo_erro}`} · nova tentativa {dataHora(f.proxima_sincronizacao)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
