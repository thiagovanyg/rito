// WhatsApp › Mensagens automáticas: tudo o que sai sozinho pelo número do escritório, num lugar só. Cada bloco liga e
// desliga na hora; os textos abrem com "Editar". Só o responsável muda (a API confere); a equipe jurídica vê e revisa os
// avisos de novidade do processo (src/cerebro.js).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, Loader2, Trash2 } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import { cerebroApi, type AvisoCliente } from '../lib/api-cerebro';
import { triagemApi, type ConfigTriagem } from '../lib/api-triagem';
import { whatsappApi, type ChaveModelo, type ConfigSecretaria, type LimitesRitmo, type ModoAviso, type MudancaSecretaria, type RitmoRespostas } from '../lib/api-whatsapp';
import { Blocos, Campo, Chave, FalhaAoCarregar, Pagina, Salvo, Topo, useSalvo } from '../ui/kit';
import { abrirConfigWhatsApp } from './WhatsApp';

/** a bolinha da aba (App.tsx) relê a situação quando algo é ligado ou desligado aqui */
export const EVENTO_MENSAGENS = 'rito:mensagens';
const irPara = (tela: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: tela }));
const motivo = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

const cartao = 'rounded-[var(--rito-canto-painel)] card-superficie p-4 sm:p-5';
const linhaDe = 'border-t border-linha pt-3 mt-3';

type ChaveTexto = Extract<ChaveModelo, 'saudacao_lead' | `cliente_${string}`>;
interface Texto { chave: ChaveTexto; nome: string; quando: string; max: number; variaveis: string[] }
const RESPOSTAS: Texto[] = [
  { chave: 'cliente_menu', nome: 'Cumprimento (menu)', quando: 'quando diz “oi”, “bom dia” ou “menu”', max: 1000, variaveis: ['nome', 'escritorio', 'opcoes'] },
  { chave: 'cliente_recebida', nome: 'Qualquer outra mensagem', quando: 'quando o Rito não entende o pedido', max: 1000, variaveis: ['nome', 'escritorio'] },
  { chave: 'cliente_atendente', nome: 'Pediu para falar com alguém', quando: 'quando responde 2 ou “atendente”', max: 1000, variaveis: ['nome', 'escritorio'] },
  { chave: 'cliente_sem_consulta', nome: 'Andamento não liberado', quando: 'pede o andamento sem ter a consulta liberada', max: 1000, variaveis: ['nome', 'escritorio'] },
  { chave: 'cliente_sem_compromisso', nome: 'Sem compromisso marcado', quando: 'pede a agenda e não há nada marcado', max: 1000, variaveis: ['nome', 'escritorio'] },
];
const SAUDACAO: Texto = { chave: 'saudacao_lead', nome: 'Saudação', quando: 'uma vez; só repete depois de 30 dias de conversa parada', max: 500, variaveis: ['nome', 'escritorio'] };
const OPCOES_EXEMPLO = '1 - Andamento do seu processo\n2 - Falar com a equipe\n3 - Seus próximos compromissos';

/** como o texto chega a quem se chama Maria */
const previa = (modelo: string, escritorio: string) => modelo.replace(/\{\{(\w+)\}\}/g, '{$1}')
  .replace(/\{nome\}/g, 'Maria').replace(/\{escritorio\}/g, escritorio).replace(/\{opcoes\}/g, OPCOES_EXEMPLO);

function LinhaTexto({ t, salvo, padrao, escritorio, podeMudar, onSalvar, chave, acrescimo }: {
  t: Texto; salvo: string; padrao: string; escritorio: string; podeMudar: boolean;
  onSalvar: (chave: ChaveTexto, texto: string | null) => Promise<string>;
  /** o liga/desliga desta mensagem, quando ela tem um só dela */
  chave?: ReactNode;
  /** frase que o Rito acrescenta sozinho depois do texto */
  acrescimo?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState(salvo);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const id = `texto-${t.chave}`;

  async function gravar(valor: string | null) {
    setOcupado(true);
    setErro(null);
    setOk(false);
    try {
      setTexto(await onSalvar(t.chave, valor));
      setOk(true);
    } catch (e) {
      setErro(motivo(e, 'Não foi possível salvar.'));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className={linhaDe}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <b className="block text-[14px] text-tinta">{t.nome}</b>
          <span className="block text-[13px] text-apoio">{t.quando}</span>
          {!aberto && <p className="truncate text-[13px] text-tinta">“{previa(salvo, escritorio).replace(/\n/g, ' ')}”</p>}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {chave}
          {salvo !== padrao && <span className="rounded-[var(--rito-canto-etiqueta)] bg-amarelo/10 px-2 py-0.5 text-[12px] font-medium text-amarelo">editado</span>}
          <button type="button" className="k-botao k-botao-mini" aria-expanded={aberto} aria-controls={id}
            aria-label={`${aberto ? 'Fechar' : podeMudar ? 'Editar' : 'Ver'}: ${t.nome}`}
            onClick={() => { setTexto(salvo); setErro(null); setOk(false); setAberto((v) => !v); }}>
            {aberto ? 'Fechar' : podeMudar ? 'Editar' : 'Ver'}
          </button>
        </div>
      </div>
      {aberto && (
        <div id={id} className="mt-3 space-y-2">
          <Campo rotulo="Texto da mensagem">
            <textarea className="k-textarea text-[13px]!" rows={t.chave === 'cliente_menu' ? 6 : 4} maxLength={t.max} value={texto} disabled={!podeMudar || ocupado}
              onChange={(e) => { setTexto(e.target.value); setOk(false); }} />
          </Campo>
          <p className="flex flex-wrap justify-between gap-2 text-[12px] text-apoio">
            <span>
              Pode usar {t.variaveis.map((v) => <code key={v} className="mr-1 rounded bg-recuo px-1">{`{${v}}`}</code>)}
              {t.variaveis.includes('opcoes') && <>(<code>{'{opcoes}'}</code> é a lista numerada e não pode faltar)</>}
            </span>
            <span>{texto.length}/{t.max}</span>
          </p>
          <div className="rounded-[var(--rito-canto)] bg-recuo px-3 py-2 text-[13px] text-tinta">
            <span className="block text-apoio">Como a pessoa vai ver:</span>
            <span className="whitespace-pre-line">{previa(texto, escritorio)}</span>
            {acrescimo && <span className="text-apoio"> {acrescimo}</span>}
          </div>
          {acrescimo && <p className="text-[12px] text-apoio">A parte em cinza o Rito acrescenta sozinho quando há processo liberado.</p>}
          {erro && <p role="alert" className="text-[13px] text-vermelho">{erro}</p>}
          {podeMudar && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {ok && <span role="status" className="text-[13px] text-verde">Salvo.</span>}
              <button type="button" className="k-botao k-botao-mini" disabled={ocupado || (salvo === padrao && texto === padrao)} onClick={() => void gravar(null)}>
                Restaurar o texto padrão
              </button>
              <button type="button" className="k-botao k-botao-escuro k-botao-mini" disabled={ocupado || !texto.trim() || texto === salvo} onClick={() => void gravar(texto)}>
                {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Salvar texto
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** lembrete de compromisso: liga/desliga na hora e, ligado, quantas horas antes sai */
function Lembrete({ nome, rotuloHoras, valor, podeMudar, ocupado, estado, onSalvar }: {
  nome: string; rotuloHoras: string; valor: { ativo: boolean; horas: number }; podeMudar: boolean; ocupado: boolean;
  estado: 'sim' | 'nao' | null; onSalvar: (v: { ativo?: boolean; horas?: number }) => void;
}) {
  const [horas, setHoras] = useState(String(valor.horas));
  useEffect(() => setHoras(String(valor.horas)), [valor.horas]);
  const confirmar = () => {
    const n = Math.trunc(Number(horas));
    if (n >= 1 && n <= 168 && n !== valor.horas) onSalvar({ horas: n });
    else setHoras(String(valor.horas));
  };
  return (
    <div className={linhaDe}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-[14px] text-tinta">{nome}</b>
        <span className="ml-auto flex items-center gap-2">
          <Salvo estado={estado} />
          <Chave rotulo={nome} ligada={valor.ativo} disabled={!podeMudar || ocupado} onMudar={(ativo) => onSalvar({ ativo })} />
        </span>
      </div>
      <label className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-apoio">
        {rotuloHoras}
        <input type="number" min={1} max={168} className="k-input w-20!" value={horas} disabled={!podeMudar || ocupado || !valor.ativo}
          onChange={(e) => setHoras(e.target.value)} onBlur={confirmar} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        horas antes
      </label>
    </div>
  );
}

/** quanto o Rito espera antes de responder sozinho (api/src/wa-ritmo.js) */
function Ritmo({ valor, padrao, limites, podeMudar, onSalvar }: {
  valor: RitmoRespostas; padrao: RitmoRespostas; limites: LimitesRitmo; podeMudar: boolean; onSalvar: (v: Partial<RitmoRespostas> | null) => Promise<void>;
}) {
  const campos = (v: RitmoRespostas) => ({ espera_min_s: String(v.espera_min_s), espera_max_s: String(v.espera_max_s), intervalo_s: String(v.intervalo_s), digitando: v.digitando });
  const [form, setForm] = useState(campos(valor));
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  useEffect(() => setForm(campos(valor)), [valor]);
  const igual = (v: RitmoRespostas) => JSON.stringify(campos(v)) === JSON.stringify(form);

  async function gravar(v: Partial<RitmoRespostas> | null) {
    setOcupado(true);
    setErro(null);
    setOk(false);
    try {
      await onSalvar(v);
      setOk(true);
    } catch (e) {
      setErro(motivo(e, 'Não foi possível salvar.'));
    } finally {
      setOcupado(false);
    }
  }
  const numero = (chave: keyof LimitesRitmo, rotulo: string) => (
    <input type="number" inputMode="numeric" min={limites[chave][0]} max={limites[chave][1]} required aria-label={rotulo} className="k-input w-20!" value={form[chave]}
      disabled={!podeMudar || ocupado} onChange={(e) => { setForm((f) => ({ ...f, [chave]: e.target.value })); setOk(false); }} />
  );
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      void gravar({ espera_min_s: Number(form.espera_min_s), espera_max_s: Number(form.espera_max_s), intervalo_s: Number(form.intervalo_s), digitando: form.digitando });
    }}>
      <div className={linhaDe}>
        <div className="flex flex-wrap items-center gap-2 text-[14px] text-tinta">
          <b>Esperar antes de responder</b>
          <span className="flex items-center gap-2 text-[13px] text-apoio">
            de {numero('espera_min_s', 'Espera mínima, em segundos')} a {numero('espera_max_s', 'Espera máxima, em segundos')} s
          </span>
        </div>
        <p className="mt-1 text-[13px] text-apoio">O tempo é sorteado a cada resposta. Mensagem nova do contato recomeça a espera, até 3 minutos no total.</p>
      </div>
      <div className={linhaDe}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b className="text-[14px] text-tinta">Mostrar “digitando…”</b>
          <Chave rotulo="Mostrar digitando" ligada={form.digitando} disabled={!podeMudar || ocupado} onMudar={(v) => { setForm((f) => ({ ...f, digitando: v })); setOk(false); }} />
        </div>
        <p className="text-[13px] text-apoio">Aparece para o contato um pouco antes de a resposta sair.</p>
      </div>
      <div className={linhaDe}>
        <div className="flex flex-wrap items-center gap-2 text-[14px] text-tinta">
          <b>Intervalo mínimo entre respostas</b>
          <span className="flex items-center gap-2 text-[13px] text-apoio">{numero('intervalo_s', 'Intervalo mínimo entre respostas, em segundos')} s</span>
        </div>
        <p className="mt-1 text-[13px] text-apoio">Na mesma conversa.</p>
      </div>
      {erro && <p role="alert" className="mt-2 text-[13px] text-vermelho">{erro}</p>}
      {podeMudar && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {ok && <span role="status" className="text-[13px] text-verde">Salvo.</span>}
          <button type="button" className="k-botao k-botao-mini" disabled={ocupado || (igual(valor) && igual(padrao))} onClick={() => void gravar(null)}>Voltar ao padrão</button>
          <button type="submit" className="k-botao k-botao-escuro k-botao-mini" disabled={ocupado || igual(valor)}>
            {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Salvar
          </button>
        </div>
      )}
    </form>
  );
}

const SITUACAO: Record<AvisoCliente['situacao'], { rotulo: string; tom: string }> = {
  revisao: { rotulo: 'Esperando revisão', tom: 'bg-amarelo/10 text-amarelo' },
  pendente: { rotulo: 'Na fila', tom: 'bg-azul/10 text-azul' },
  enviada: { rotulo: 'Enviado', tom: 'bg-verde/10 text-verde' },
  cancelada: { rotulo: 'Cancelado', tom: 'bg-recuo text-apoio' },
  incerta: { rotulo: 'Envio não confirmado', tom: 'bg-amarelo/10 text-amarelo' },
  erro: { rotulo: 'Erro', tom: 'bg-vermelho/10 text-vermelho' },
};
const MODOS: Array<{ id: ModoAviso; rotulo: string; ajuda: string }> = [
  { id: 'automatico', rotulo: 'Automático', ajuda: 'O aviso sai sozinho, no horário permitido.' },
  { id: 'revisar', rotulo: 'Revisar antes', ajuda: 'O aviso espera um advogado aprovar (pode editar o texto).' },
  { id: 'desligado', rotulo: 'Desligado', ajuda: 'Nenhum aviso é enviado.' },
];

/** histórico dos avisos de novidade; os que esperam revisão abrem a lista sozinhos */
function HistoricoAvisos({ versao, desligados }: { versao: number; desligados: boolean }) {
  const [avisos, setAvisos] = useState<AvisoCliente[] | null>(null);
  const [editando, setEditando] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState<number | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<boolean | null>(null);

  const carregar = useCallback(async () => {
    try {
      setAvisos((await cerebroApi.avisos()).avisos);
    } catch (e) {
      setErro(motivo(e, 'Erro ao carregar os avisos.'));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar, versao]);

  async function decidir(a: AvisoCliente, acao: 'aprovar' | 'descartar') {
    setOcupado(a.id);
    setErro(null);
    try {
      if (acao === 'aprovar') await cerebroApi.aprovar(a.id, editando[a.id] !== undefined && editando[a.id] !== a.texto ? editando[a.id] : undefined);
      else await cerebroApi.descartar(a.id);
      await carregar();
    } catch (e) {
      setErro(motivo(e, 'Não foi possível concluir.'));
    } finally {
      setOcupado(null);
    }
  }

  const esperando = avisos?.filter((a) => a.situacao === 'revisao').length ?? 0;
  const mostrar = aberto ?? esperando > 0;
  return (
    <div className={linhaDe}>
      {erro && <p role="alert" className="mb-2 text-[13px] text-vermelho">{erro}</p>}
      {!avisos ? null : avisos.length === 0 ? <p className="text-[13px] text-apoio">Nenhum aviso ainda.</p> : (
        <>
          <button type="button" className="k-botao k-botao-mini w-full justify-between!" aria-expanded={mostrar} onClick={() => setAberto(!mostrar)}>
            <span>{esperando ? `${esperando} esperando revisão` : `Histórico de avisos (${avisos.length})`}</span>
            <span aria-hidden="true">{mostrar ? '–' : '+'}</span>
          </button>
          {mostrar && (
            <div className="mt-3 max-h-[420px] space-y-3 overflow-y-auto">
              {avisos.map((a) => (
                <div key={a.id} className="space-y-2 rounded-[var(--rito-canto)] border border-linha p-3">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className={`rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 font-semibold ${SITUACAO[a.situacao].tom}`}>{SITUACAO[a.situacao].rotulo}</span>
                    <b className="text-tinta">{a.cliente_nome || 'Cliente'}</b>
                    <span className="text-apoio">processo {a.numero_cnj}</span>
                  </div>
                  {a.situacao === 'revisao' && !desligados ? (
                    <textarea rows={6} aria-label={`Texto do aviso para ${a.cliente_nome || 'cliente'}`} className="k-textarea text-[13px]!"
                      value={editando[a.id] ?? a.texto} onChange={(e) => setEditando((x) => ({ ...x, [a.id]: e.target.value }))} />
                  ) : (
                    <p className="whitespace-pre-line text-[13px] text-tinta">{a.texto}</p>
                  )}
                  {a.erro && <p className="text-[13px] text-apoio">{a.erro}</p>}
                  {a.situacao === 'revisao' && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" className="k-botao k-botao-mini" disabled={ocupado === a.id} onClick={() => void decidir(a, 'descartar')}>
                        <Trash2 className="h-3.5 w-3.5" /> Descartar
                      </button>
                      {desligados ? <p className="order-first w-full text-[13px] text-apoio">Com os avisos desligados, este não pode ser enviado.</p> : (
                        <button type="button" className="k-botao k-botao-escuro k-botao-mini" disabled={ocupado === a.id} onClick={() => void decidir(a, 'aprovar')}>
                          {ocupado === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Aprovar e enviar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface Dados { config: ConfigSecretaria; padrao: ConfigSecretaria; limites: LimitesRitmo; respostas: boolean; assistente: ConfigTriagem }

export function PaginaMensagensAutomaticas({ sessao }: { sessao: SessaoRito }) {
  const dono = sessao.usuario.papel === 'dono';
  const escritorio = sessao.conta.nome;
  const [dados, setDados] = useState<Dados | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [versaoAvisos, setVersaoAvisos] = useState(0);
  const [salvo, marcar] = useSalvo();

  const carregar = useCallback(async () => {
    setFalha(null);
    try {
      const [c, s, t] = await Promise.all([whatsappApi.config(), whatsappApi.status(), triagemApi.painel()]);
      setDados({ config: c.config, padrao: c.padrao, limites: c.limites_ritmo, respostas: s.assistente.ligado, assistente: t.config });
    } catch (e) {
      setFalha(motivo(e, 'Não foi possível carregar.'));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  /** um liga/desliga: grava na hora, mostra o "certo" ao lado e avisa a bolinha da aba */
  async function mudar(chave: string, ligou: boolean, gravar: () => Promise<Partial<Dados>>) {
    setOcupado(chave);
    setErro(null);
    try {
      const parte = await gravar();
      setDados((d) => d && { ...d, ...parte });
      marcar(chave, ligou);
      window.dispatchEvent(new Event(EVENTO_MENSAGENS));
    } catch (e) {
      setErro(motivo(e, 'Não foi possível salvar. Tente de novo.'));
    } finally {
      setOcupado(null);
    }
  }
  const mudarConfig = (chave: string, ligou: boolean, m: MudancaSecretaria) => mudar(chave, ligou, async () => ({ config: (await whatsappApi.salvarConfig(m)).config }));

  async function salvarTexto(chave: ChaveTexto, texto: string | null): Promise<string> {
    const { config } = await whatsappApi.salvarConfig({ modelos: { [chave]: texto } });
    setDados((d) => d && { ...d, config });
    return config.modelos[chave];
  }

  async function salvarRitmo(ritmo: Partial<RitmoRespostas> | null) {
    const { config } = await whatsappApi.salvarConfig({ ritmo });
    setDados((d) => d && { ...d, config });
  }

  const textoDe = (t: Texto) => ({ t, salvo: dados!.config.modelos[t.chave], padrao: dados!.padrao.modelos[t.chave], escritorio, podeMudar: dono, onSalvar: salvarTexto });
  const modo = dados?.config.atualizar_cliente?.modo ?? 'automatico';

  return (
    <Pagina>
      <Topo titulo="Mensagens automáticas" sub="O que o Rito envia sozinho pelo WhatsApp do escritório. Ligar e desligar vale na hora." />
      <p className="text-[13px] text-apoio">
        Valem para o <b className="text-tinta">número do escritório</b> (e números da API oficial). No número pessoal e nos extras por QR Code,{' '}
        <b className="text-tinta">nada sai sozinho</b>. Pedido de SAIR e resposta a lembrete (1 ou 2) funcionam sempre.
        {!dono && ' Só o responsável pelo escritório liga, desliga ou edita.'}
      </p>
      <p className="text-[13px] text-apoio">
        Não aparecem aqui: as mensagens das automações que você criar (menu <b className="text-tinta">Quadros e automações</b>) e o aviso a quem
        preenche um formulário de anúncio (<b className="text-tinta">Integrações › Instagram</b>).
      </p>
      {erro && <p role="alert" className="rounded-[var(--rito-canto)] border border-vermelho/30 bg-vermelho/10 px-3 py-2 text-[13px] text-vermelho">{erro}</p>}

      {falha ? <FalhaAoCarregar oQue="as mensagens automáticas" motivo={falha} onTentar={() => void carregar()} /> : !dados ? <Blocos linhas={5} /> : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <section className={cartao} aria-labelledby="ma-clientes">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 id="ma-clientes" className="text-base font-semibold text-tinta">Clientes cadastrados</h2>
                <p className="text-[13px] text-apoio">Quando um cliente com telefone no cadastro escreve</p>
              </div>
              <span className="ml-auto flex items-center gap-2">
                <Salvo estado={salvo('respostas')} />
                <Chave rotulo="Respostas automáticas a clientes" textoLigada="Ligadas" textoDesligada="Desligadas" ligada={dados.respostas}
                  disabled={!dono || ocupado === 'respostas'}
                  onMudar={(v) => void mudar('respostas', v, async () => ({ respostas: (await whatsappApi.ligarAssistente(v)).assistente.ligado }))} />
              </span>
            </div>
            <p className="mt-2 text-[13px] text-apoio">
              {dados.respostas
                ? 'O Rito responde sozinho. Se a equipe respondeu há pouco, ele fica quieto. Desligando, nada sai: a conversa vai para a fila da equipe.'
                : 'Desligadas: nada sai sozinho para clientes e a conversa vai para a fila da equipe. Os textos abaixo ficam guardados.'}
            </p>
            {RESPOSTAS.map((t) => (
              <LinhaTexto key={t.chave} {...textoDe(t)} acrescimo={t.chave === 'cliente_recebida' ? 'Se quiser o resumo do andamento do seu processo, responda 1.' : undefined} />
            ))}
            <p className={`${linhaDe} text-[12px] text-apoio`}>
              O resumo do processo e a lista de compromissos são montados com os dados do Rito: não têm texto para editar. Fora do expediente, a frase
              com o horário de atendimento sai junto.
            </p>
          </section>

          <div className="space-y-4">
            <section className={cartao} aria-labelledby="ma-novo">
              <h2 id="ma-novo" className="text-base font-semibold text-tinta">Contato novo</h2>
              <p className="text-[13px] text-apoio">Quem escreve pela primeira vez e não é cliente</p>
              <LinhaTexto {...textoDe(SAUDACAO)} chave={
                <>
                  <Salvo estado={salvo('saudacao')} />
                  <Chave rotulo="Saudação ao contato novo" ligada={dados.config.saudacao_lead.ativo} disabled={!dono || ocupado === 'saudacao'}
                    onMudar={(v) => void mudarConfig('saudacao', v, { saudacao_lead: { ativo: v } })} />
                </>
              } />
              <div className={linhaDe}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b className="text-[14px] text-tinta">Assistente de contatos novos</b>
                  <span className="ml-auto flex items-center gap-2">
                    <Salvo estado={salvo('assistente')} />
                    <Chave rotulo="Assistente de contatos novos" textoLigada="Ligado" textoDesligada="Desligado" ligada={dados.assistente.ativo}
                      disabled={!dono || ocupado === 'assistente'}
                      onMudar={(v) => void mudar('assistente', v, async () => ({ assistente: (await triagemApi.salvar({ ...dados.assistente, ativo: v })).config }))} />
                  </span>
                </div>
                <p className="text-[13px] text-apoio">Ligado, conversa com a pessoa e faz a triagem no lugar da saudação.</p>
                <button type="button" className="k-botao k-botao-mini mt-2" onClick={() => irPara('ia-assistente')}>Configurar e testar o assistente</button>
              </div>
            </section>

            <section className={cartao} aria-labelledby="ma-ritmo">
              <h2 id="ma-ritmo" className="text-base font-semibold text-tinta">Ritmo das respostas</h2>
              <p className="text-[13px] text-apoio">
                Vale para o que o Rito responde sozinho pelo número da Organização. O que uma pessoa da equipe escreve sai sempre na hora.
              </p>
              <Ritmo valor={dados.config.ritmo} padrao={dados.padrao.ritmo} limites={dados.limites} podeMudar={dono} onSalvar={salvarRitmo} />
            </section>

            <section className={cartao} aria-labelledby="ma-lembretes">
              <h2 id="ma-lembretes" className="text-base font-semibold text-tinta">Lembretes de compromisso</h2>
              <p className="text-[13px] text-apoio">
                Só para o cliente que autorizou mensagens. Desligados, o botão “Enviar lembrete agora” da Agenda continua enviando.
              </p>
              <Lembrete nome="Confirmação de atendimento" rotuloHoras="Sai" valor={dados.config.confirmar_atendimento} podeMudar={dono}
                ocupado={ocupado === 'confirmacao'} estado={salvo('confirmacao')}
                onSalvar={(v) => void mudarConfig('confirmacao', v.ativo !== false, { confirmar_atendimento: v })} />
              <Lembrete nome="Instruções de audiência e perícia" rotuloHoras="Saem" valor={dados.config.instrucoes_audiencia} podeMudar={dono}
                ocupado={ocupado === 'instrucoes'} estado={salvo('instrucoes')}
                onSalvar={(v) => void mudarConfig('instrucoes', v.ativo !== false, { instrucoes_audiencia: v })} />
              {dono && (
                <button type="button" className="k-botao k-botao-mini mt-3" onClick={() => abrirConfigWhatsApp('secretaria')}>
                  Textos e horários dos lembretes (Secretária)
                </button>
              )}
            </section>

            <section className={cartao} aria-labelledby="ma-avisos">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 id="ma-avisos" className="text-base font-semibold text-tinta">Novidades do processo</h2>
                <Salvo estado={salvo('avisos')} />
              </div>
              <p className="text-[13px] text-apoio">
                Citação, audiência, decisão, sentença, acórdão, trânsito ou baixa, em palavras simples (sem prazo, valor nem opinião), para o cliente
                que autorizou e tem a consulta do processo liberada.
              </p>
              <div className="k-chips mt-3" role="radiogroup" aria-label="Aviso de novidade do processo">
                {MODOS.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={modo === m.id} data-ativo={modo === m.id} className="k-chip"
                    disabled={!dono || ocupado === 'avisos'}
                    onClick={() => { if (modo !== m.id) void mudarConfig('avisos', m.id !== 'desligado', { atualizar_cliente: { modo: m.id } }).then(() => setVersaoAvisos((n) => n + 1)); }}>
                    {m.rotulo}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[13px] text-apoio">{MODOS.find((m) => m.id === modo)?.ajuda}</p>
              <HistoricoAvisos versao={versaoAvisos} desligados={modo === 'desligado'} />
            </section>
          </div>
        </div>
      )}
    </Pagina>
  );
}
