// Monitoramento > Configurações > Certificado e PJe: o responsável pelo escritório envia aqui o certificado A1 (.pfx) e/ou a senha do PJe de cada tribunal
// e roda o teste e a coleta direto no servidor, sem instalar o Rito Coletor. Token A3 (USB ou cartão) não tem como sair
// do computador: para ele continua valendo o Rito Coletor.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileKey2, Loader2, Play, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  arquivoEmBase64,
  pjeApi,
  type Coleta,
  type CredencialPje,
  type ItemColeta,
  type LinhaLog,
  type TribunalSistema,
} from '../lib/api-pje';
import { confirmar } from '../ui/perguntas';
import { fusoDoEscritorio } from '../lib/format';
import { Blocos } from '../ui/kit';

const CLASSE_INPUT = 'k-input';
const CLASSE_PRIMARIO = 'k-botao k-botao-escuro k-botao-mini';
const CLASSE_SECUNDARIO = 'k-botao k-botao-mini';
const LIMITE_PFX = 64 * 1024;

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const data = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: fusoDoEscritorio() }) : '—');
const dataHora = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() }) : '—';
const emAndamento = (c: Coleta | null) => !!c && (c.status === 'pendente' || c.status === 'andamento');

const TOM_LOG: Record<LinhaLog['nivel'], string> = {
  info: 'text-apoio',
  ok: 'text-verde',
  aviso: 'text-amarelo',
  erro: 'text-vermelho',
};
const ROTULO_STATUS: Record<Coleta['status'], string> = {
  pendente: 'na fila',
  andamento: 'em andamento',
  concluida: 'concluída',
  erro: 'com erro',
  cancelada: 'cancelada',
};

export function ConfigPje({ sessao }: { sessao: SessaoRito }) {
  const advogado = sessao.permissoes.advogado;
  const [credenciais, setCredenciais] = useState<CredencialPje[]>([]);
  /** a primeira resposta já veio: antes disso, nada de "nenhum tribunal" */
  const [veio, setVeio] = useState(false);
  const [tribunais, setTribunais] = useState<TribunalSistema[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [formAberto, setFormAberto] = useState(false);
  const [coleta, setColeta] = useState<Coleta | null>(null);
  const [itens, setItens] = useState<ItemColeta[]>([]);
  const [log, setLog] = useState<LinhaLog[]>([]);
  const [iniciando, setIniciando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [c, t, h] = await Promise.all([pjeApi.credenciais(), pjeApi.tribunais(), pjeApi.coletas()]);
      setCredenciais(c.credenciais);
      setVeio(true);
      setTribunais(t.tribunais.filter((x) => x.mni_pje));
      // retoma o acompanhamento de uma coleta no site que ainda esteja rodando (ou mostra a última)
      const ultima = h.coletas.find((x) => x.modo === 'servidor') || null;
      if (ultima) setColeta((atual) => atual ?? ultima);
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível carregar o acesso ao PJe.'));
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  // acompanha a coleta a cada 2 s enquanto ela roda (pausa com a aba oculta e não empilha chamadas)
  const lendo = useRef(false);
  const idColeta = coleta?.id;
  const rodando = emAndamento(coleta);
  useEffect(() => {
    if (!idColeta) return;
    let vivo = true;
    const ler = async () => {
      if (lendo.current || document.hidden) return;
      lendo.current = true;
      try {
        const r = await pjeApi.coleta(idColeta);
        if (!vivo) return;
        setColeta(r.coleta);
        setItens(r.itens);
        setLog(r.log);
        if (!emAndamento(r.coleta)) void pjeApi.credenciais().then((c) => vivo && setCredenciais(c.credenciais));
      } catch {
        /* a próxima volta tenta de novo */
      } finally {
        lendo.current = false;
      }
    };
    void ler();
    if (!rodando) return () => {
      vivo = false;
    };
    const t = window.setInterval(() => void ler(), 2000);
    return () => {
      vivo = false;
      window.clearInterval(t);
    };
  }, [idColeta, rodando]);

  async function iniciar(tipo: 'teste' | 'coleta') {
    setErro(null);
    setAviso(null);
    setIniciando(true);
    try {
      const r = await pjeApi.iniciar(tipo);
      setItens([]);
      setLog([]);
      setColeta(r.coleta);
      if (r.aviso) setAviso(r.aviso);
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível iniciar.'));
    } finally {
      setIniciando(false);
    }
  }

  async function cancelar() {
    if (!coleta) return;
    try {
      await pjeApi.cancelar(coleta.id);
      setColeta({ ...coleta, status: 'cancelada' });
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível cancelar.'));
    }
  }

  async function remover(c: CredencialPje) {
    if (!await confirmar({ titulo: `Apagar o acesso ao PJe do ${c.tribunal.toUpperCase()}?`, texto: 'A senha e o certificado guardados somem do Rito.', botao: 'Apagar acesso' })) return;
    try {
      await pjeApi.remover(c.id);
      setCredenciais((l) => l.filter((x) => x.id !== c.id));
      setAviso(`Acesso ao ${c.tribunal.toUpperCase()} apagado.`);
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível apagar.'));
    }
  }

  return (
    <div className="space-y-4">
      <section className="k-cartao space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-tinta">Acesso ao PJe pelo site</h2>
            <p className="text-[13px] text-apoio mt-0.5 max-w-2xl">
              Envie o certificado A1 (.pfx) e/ou a senha do PJe de cada tribunal: o Rito consulta pelo MNI direto do servidor, sem
              instalar nada. Senha e certificado ficam cifrados, só você usa, e nunca voltam para a tela.
            </p>
          </div>
          {advogado && !formAberto && (
            <button type="button" onClick={() => setFormAberto(true)} className={CLASSE_PRIMARIO}>
              <Upload className="w-3.5 h-3.5" /> Enviar certificado
            </button>
          )}
        </div>

        <div className="k-aviso" data-tom="alerta">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Token A3 (pen-drive ou cartão) não tem como ser enviado: a chave nunca sai do dispositivo. Para ele, use o certificado A1
            do mesmo titular ou só a senha do PJe (a maioria dos tribunais aceita CPF + senha no MNI).
          </span>
        </div>

        {erro && <Faixa tipo="erro" texto={erro} onFechar={() => setErro(null)} />}
        {aviso && <Faixa tipo="ok" texto={aviso} onFechar={() => setAviso(null)} />}

        {formAberto && advogado && (
          <FormCredencial
            tribunais={tribunais}
            credenciais={credenciais}
            onCancelar={() => setFormAberto(false)}
            onSalvo={(c, msg) => {
              setCredenciais((l) => [...l.filter((x) => x.id !== c.id), c].sort((a, b) => a.tribunal.localeCompare(b.tribunal)));
              setFormAberto(false);
              setErro(null);
              setAviso(msg || `Acesso ao ${c.tribunal.toUpperCase()} salvo. Rode o teste para conferir.`);
            }}
          />
        )}

        {!veio ? (
          erro ? <p className="text-[13px] text-apoio">Não carregou.</p> : <Blocos linhas={2} />
        ) : credenciais.length === 0 ? (
          <p className="text-[13px] text-apoio">
            {advogado ? 'Nenhum tribunal cadastrado ainda.' : 'Só advogado cadastra acesso ao PJe (a credencial é pessoal).'}
          </p>
        ) : (
          <ul className="divide-y divide-linha rounded-[var(--rito-canto)] border border-linha bg-recuo">
            {credenciais.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="rounded-[var(--rito-canto-etiqueta)] bg-botao text-botao-letra px-2.5 py-0.5 text-[13px] font-semibold uppercase">{c.tribunal}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] text-tinta">
                    CPF {c.cpf}
                    {c.usa_senha && <Selo>senha do PJe</Selo>}
                    {c.usa_certificado && <Selo>certificado A1</Selo>}
                  </div>
                  <div className="text-[13px] text-apoio truncate">
                    {c.certificado?.titular
                      ? `${c.certificado.titular} · ${c.certificado.emissor || 'AC'} · válido até ${data(c.certificado.valido_ate)}`
                      : c.endpoint}
                  </div>
                  {c.ultimo_erro ? (
                    <div className="text-[13px] text-vermelho">Último uso com erro: {c.ultimo_erro}</div>
                  ) : c.ultimo_uso ? (
                    <div className="text-[13px] text-verde">Último uso OK em {dataHora(c.ultimo_uso)}</div>
                  ) : null}
                </div>
                <button type="button" onClick={() => void remover(c)} title="Apagar" aria-label="Apagar" className="k-botao k-botao-mini k-botao-icone">
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {advogado && credenciais.length > 0 && (
        <section className="k-cartao space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-tinta">Testar e coletar</h2>
              <p className="text-[13px] text-apoio mt-0.5 max-w-2xl">
                O teste confere o acesso a cada tribunal. A coleta atualiza valor da causa, partes e lista de documentos dos seus
                processos desses tribunais. Consultar pelo MNI não abre intimação nem conta prazo.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={iniciando || rodando} onClick={() => void iniciar('teste')} className={CLASSE_SECUNDARIO}>
                <ShieldCheck className="w-3.5 h-3.5" /> Testar acesso
              </button>
              <button type="button" disabled={iniciando || rodando} onClick={() => void iniciar('coleta')} className={CLASSE_PRIMARIO}>
                {iniciando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Coletar processos
              </button>
            </div>
          </div>

          {coleta && <PainelColeta coleta={coleta} itens={itens} log={log} onCancelar={() => void cancelar()} />}
        </section>
      )}
    </div>
  );
}

function Selo({ children }: { children: string }) {
  return <span className="ml-2 rounded-[var(--rito-canto-etiqueta)] bg-recuo px-2 py-0.5 text-[13px] font-medium text-apoio">{children}</span>;
}

function Faixa({ tipo, texto, onFechar }: { tipo: 'erro' | 'ok'; texto: string; onFechar: () => void }) {
  const erro = tipo === 'erro';
  return (
    <div className="k-aviso" data-tom={erro ? 'urgente' : 'ok'} role={erro ? 'alert' : 'status'}>
      {erro ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
      <span className="flex-1">{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function FormCredencial({
  tribunais,
  credenciais,
  onCancelar,
  onSalvo,
}: {
  tribunais: TribunalSistema[];
  credenciais: CredencialPje[];
  onCancelar: () => void;
  onSalvo: (c: CredencialPje, aviso?: string) => void;
}) {
  const [tribunal, setTribunal] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [cpf, setCpf] = useState('');
  const [senha, setSenha] = useState('');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senhaPfx, setSenhaPfx] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const existente = useMemo(() => credenciais.find((c) => c.tribunal === tribunal) || null, [credenciais, tribunal]);
  useEffect(() => {
    if (existente) setEndpoint(existente.endpoint);
  }, [existente]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!tribunal) return setErro('Escolha o tribunal.');
    if (!senha && !arquivo && !existente) return setErro('Informe a senha do PJe e/ou envie o certificado A1.');
    if (arquivo && arquivo.size > LIMITE_PFX) return setErro('Arquivo grande demais para um certificado A1 (.pfx até 64 KB).');
    if (arquivo && !senhaPfx) return setErro('Informe a senha do certificado.');
    setSalvando(true);
    try {
      const r = await pjeApi.salvar({
        tribunal,
        endpoint,
        cpf,
        ...(senha ? { senha } : {}),
        ...(arquivo ? { pfx_base64: await arquivoEmBase64(arquivo), pfx_senha: senhaPfx } : {}),
      });
      onSalvo(r.credencial, r.aviso);
    } catch (err) {
      setErro(mensagemDe(err, 'Não foi possível salvar.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={(e) => void salvar(e)} className="rounded-[var(--rito-canto)] border border-linha bg-solido p-4 space-y-3">
      <div className="grid gap-3 md:grid-cols-[200px_1fr_180px]">
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">Tribunal</span>
          <select value={tribunal} onChange={(e) => setTribunal(e.target.value)} className={CLASSE_INPUT} autoFocus>
            <option value="">Escolha…</option>
            {tribunais.map((t) => (
              <option key={t.sigla} value={t.sigla}>
                {t.sigla.toUpperCase()} · {t.nome}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">Endereço do PJe do tribunal</span>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://pje.tribunal.jus.br/pje (o Rito completa o endereço do MNI)"
            className={CLASSE_INPUT}
            required
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">CPF do login no PJe</span>
          <input value={cpf} onChange={(e) => setCpf(e.target.value)} inputMode="numeric" placeholder="000.000.000-00" className={CLASSE_INPUT} required />
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">Senha do PJe {existente?.usa_senha && '(vazio = manter a guardada)'}</span>
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" className={CLASSE_INPUT} />
        </label>
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">
            Certificado A1 (.pfx ou .p12) {existente?.usa_certificado && '(vazio = manter)'}
          </span>
          <span className={`${CLASSE_INPUT} flex items-center gap-2 cursor-pointer`}>
            <FileKey2 className="w-4 h-4 text-apoio shrink-0" />
            <span className="truncate text-apoio">{arquivo ? arquivo.name : 'Escolher arquivo…'}</span>
            <input
              type="file"
              accept=".pfx,.p12,application/x-pkcs12"
              className="hidden"
              onChange={(e) => setArquivo(e.target.files?.[0] || null)}
            />
          </span>
        </label>
        <label className="space-y-1">
          <span className="block text-[13px] font-medium text-apoio">Senha do certificado</span>
          <input
            type="password"
            value={senhaPfx}
            onChange={(e) => setSenhaPfx(e.target.value)}
            disabled={!arquivo}
            autoComplete="new-password"
            className={`${CLASSE_INPUT} disabled:opacity-50`}
          />
        </label>
      </div>

      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancelar} className={CLASSE_SECUNDARIO}>
          Cancelar
        </button>
        <button type="submit" disabled={salvando} className={CLASSE_PRIMARIO}>
          {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />} Salvar acesso
        </button>
      </div>
    </form>
  );
}

function PainelColeta({ coleta, itens, log, onCancelar }: { coleta: Coleta; itens: ItemColeta[]; log: LinhaLog[]; onCancelar: () => void }) {
  const rodando = emAndamento(coleta);
  const feitos = coleta.ok + coleta.falhas;
  const pct = coleta.total ? Math.round((feitos / coleta.total) * 100) : rodando ? 0 : 100;
  const comErro = itens.filter((i) => i.status === 'erro');
  return (
    <div className="rounded-[var(--rito-canto)] border border-linha bg-solido p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <span className="font-semibold text-tinta">
          {coleta.tipo === 'teste' ? 'Teste' : 'Coleta'} nº {coleta.id} · {ROTULO_STATUS[coleta.status]}
        </span>
        {coleta.total > 0 && (
          <span className="text-apoio">
            {coleta.ok} ok · {coleta.falhas} com erro · {coleta.total} no total
          </span>
        )}
        {rodando && (
          <button type="button" onClick={onCancelar} className="ml-auto text-[13px] text-tinta underline cursor-pointer">
            Cancelar
          </button>
        )}
      </div>
      {(rodando || coleta.total > 0) && (
        <div className="h-1.5 rounded-full bg-recuo overflow-hidden">
          <div className={`h-full ${rodando ? 'bg-azul' : 'bg-verde'} transition-all`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {coleta.resumo && !rodando && <p className="text-[13px] text-apoio">{coleta.resumo}</p>}
      {comErro.length > 0 && (
        <ul className="text-[13px] text-vermelho space-y-0.5">
          {comErro.slice(0, 8).map((i) => (
            <li key={i.id}>
              {i.numero_cnj || `processo ${i.processo_id}`} ({i.tribunal.toUpperCase()}): {i.erro}
            </li>
          ))}
          {comErro.length > 8 && <li>… e mais {comErro.length - 8}</li>}
        </ul>
      )}
      {log.length > 0 && (
        <div className="max-h-48 overflow-y-auto rounded-[var(--rito-canto)] bg-recuo px-3 py-2 font-mono text-[13px] space-y-0.5">
          {log.map((l) => (
            <div key={l.id} className={TOM_LOG[l.nivel]}>
              <span className="text-apoio">{new Date(l.em).toLocaleTimeString('pt-BR', { timeZone: fusoDoEscritorio() })}</span> {l.mensagem}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
