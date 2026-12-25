// "Perguntar aos autos" (api/src/autos.js): o advogado pergunta e o Rito responde com base nos documentos do processo,
// citando a peça e a página de cada afirmação. Os documentos são baixados pelo MNI com a credencial do advogado,
// convertidos no servidor e não ficam guardados; à IA vão só os trechos que respondem à pergunta.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookMarked, BookOpenText, Check, FileText, Loader2, RefreshCw, Search } from 'lucide-react';
import { api, ErroApi } from '../lib/api';
import { acervoApi } from '../lib/api-acervo';
import { Grupo, Botao } from '../ui/kit';

// atos do juízo que podem ir para o acervo de jurisprudência (petições e documentos das partes não)
const EH_DECISAO = /senten|ac[oó]rd|decis|ementa|liminar|tutela/i;

interface DocAutos { id_documento: string; tipo: string | null; descricao: string | null; data_hora: string | null; mimetype: string | null }
interface Trecho { n: number; id_documento: string; descricao: string | null; tipo: string | null; data: string | null; pagina: number; texto: string }
interface Lido { id_documento: string; descricao: string | null; paginas: number; situacao: 'lido' | 'erro' | 'escaneado' | 'formato'; erro?: string }
interface Resposta { resposta: string | null; citacoes: number[]; provedor: string | null; aviso: string | null; documentos: Lido[]; trechos: Trecho[] }

const dataBr = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');
const nomeDoc = (d: { descricao: string | null; tipo?: string | null }) => d.descricao || d.tipo || 'Documento';
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

/** texto com [n] clicáveis que levam ao trecho citado */
export function ComCitacoes({ texto, onCitar }: { texto: string; onCitar: (n: number) => void }) {
  const partes = texto.split(/(\[\d+\])/g);
  return (
    <p className="whitespace-pre-line text-[13px] leading-relaxed text-tinta">
      {partes.map((p, i) => {
        const m = p.match(/^\[(\d+)\]$/);
        return m ? (
          <button key={i} type="button" onClick={() => onCitar(Number(m[1]))}
            className="mx-0.5 rounded-[var(--rito-canto-etiqueta)] bg-recuo px-1 text-[13px] font-semibold text-tinta hover:bg-recuo-forte cursor-pointer">
            {m[1]}
          </button>
        ) : <span key={i}>{p}</span>;
      })}
    </p>
  );
}

export function PerguntarAutos({ processoId }: { processoId: number }) {
  const [docs, setDocs] = useState<DocAutos[] | null>(null);
  const [sigiloso, setSigiloso] = useState(false);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [verDocs, setVerDocs] = useState(false);
  const [pergunta, setPergunta] = useState('');
  const [lendo, setLendo] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const [res, setRes] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);
  const [guardados, setGuardados] = useState<Record<string, 'indo' | 'ok'>>({});

  async function guardar(idDocumento: string) {
    setGuardados((g) => ({ ...g, [idDocumento]: 'indo' }));
    setErro(null);
    try {
      await acervoApi.guardarDoProcesso(processoId, idDocumento);
      setGuardados((g) => ({ ...g, [idDocumento]: 'ok' }));
    } catch (e) {
      setGuardados((g) => { const n = { ...g }; delete n[idDocumento]; return n; });
      setErro(mensagem(e, 'Não foi possível guardar no acervo.'));
    }
  }

  const carregar = useCallback(async () => {
    try {
      const r = await api<{ documentos: DocAutos[]; sigiloso: boolean }>(`/api/processos/${processoId}/mni`);
      setDocs(r.documentos);
      setSigiloso(r.sigiloso);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler a lista de documentos.'));
    }
  }, [processoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function atualizarLista() {
    setAtualizando(true);
    setErro(null);
    try {
      await api(`/api/processos/${processoId}/mni`, { method: 'POST', body: {} });
      await carregar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível consultar o processo pelo MNI.'));
    } finally {
      setAtualizando(false);
    }
  }

  async function perguntar(e: FormEvent) {
    e.preventDefault();
    if (pergunta.trim().length < 5 || lendo) return;
    setLendo(true);
    setErro(null);
    setRes(null);
    setDestaque(null);
    try {
      setRes(await api<Resposta>(`/api/processos/${processoId}/autos/perguntar`, {
        method: 'POST', body: { pergunta: pergunta.trim(), ...(marcados.size ? { documentos: [...marcados] } : {}) },
      }));
    } catch (err) {
      setErro(mensagem(err, 'Não foi possível ler os autos.'));
    } finally {
      setLendo(false);
    }
  }

  function citar(n: number) {
    setDestaque(n);
    document.getElementById(`trecho-autos-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const alternar = (id: string) => setMarcados((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else if (n.size < 8) n.add(id);
    return n;
  });

  return (
    <Grupo icone={BookOpenText} titulo="Perguntar aos autos" className="k-pilha"
      extra={docs && docs.length > 0 ? <Botao onClick={() => setVerDocs((v) => !v)}>{marcados.size ? `${marcados.size} documento(s) escolhido(s)` : 'Escolher documentos'}</Botao> : undefined}>

      {docs === null && !erro ? (
        <p className="flex items-center gap-1.5 text-[13px] text-apoio"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando a lista de documentos…</p>
      ) : sigiloso ? (
        <p className="text-[13px] text-apoio">Processo em segredo de justiça: o Rito não lê os documentos. Consulte no PJe.</p>
      ) : docs && docs.length === 0 ? (
        <div className="space-y-2">
          <p className="text-[13px] text-apoio">Ainda não há lista de documentos. Consulte o processo pelo MNI (com a sua credencial do PJe, ou com a do responsável, se ele autorizou) para começar.</p>
          <button type="button" onClick={() => void atualizarLista()} disabled={atualizando}
            className="k-botao k-botao-mini">
            {atualizando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Consultar pelo MNI
          </button>
        </div>
      ) : (
        <>
          {verDocs && docs && (
            <ul className="max-h-44 space-y-1 overflow-y-auto rounded-[var(--rito-canto)] bg-recuo p-2">
              {docs.map((d) => (
                <li key={d.id_documento}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-[var(--rito-canto)] px-2 py-1 text-[13px] hover:bg-recuo-forte">
                    <input type="checkbox" checked={marcados.has(d.id_documento)} onChange={() => alternar(d.id_documento)} className="accent-tinta" />
                    <FileText className="h-3.5 w-3.5 shrink-0 text-apoio" />
                    <span className="truncate text-tinta">{nomeDoc(d)}</span>
                    <span className="ml-auto shrink-0 text-[13px] text-apoio">{dataBr(d.data_hora)}</span>
                    {EH_DECISAO.test(`${d.descricao || ''} ${d.tipo || ''}`) && (
                      <button type="button" title="Guardar no acervo de jurisprudência do escritório" disabled={!!guardados[d.id_documento]}
                        onClick={(e) => { e.preventDefault(); void guardar(d.id_documento); }}
                        className="shrink-0 rounded-[var(--rito-canto-etiqueta)] p-1 text-tinta hover:bg-recuo-forte cursor-pointer disabled:cursor-default">
                        {guardados[d.id_documento] === 'ok' ? <Check className="h-3.5 w-3.5" /> : guardados[d.id_documento] === 'indo' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BookMarked className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </label>
                </li>
              ))}
              <li className="px-2 pt-1 text-[13px] text-apoio">Até 8. Sem escolha, o Rito pega as decisões e os documentos cujo nome casa com a pergunta.</li>
            </ul>
          )}
          <form onSubmit={(e) => void perguntar(e)} className="flex gap-2">
            <input value={pergunta} onChange={(e) => setPergunta(e.target.value)} maxLength={600}
              placeholder='Ex.: "qual foi o valor da condenação?"'
              className="k-input flex-1 min-w-0" />
            <button type="submit" disabled={lendo || pergunta.trim().length < 5}
              className="k-botao k-botao-escuro">
              {lendo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />} {lendo ? 'Lendo…' : 'Perguntar'}
            </button>
          </form>
        </>
      )}

      {erro && <p className="k-aviso" data-tom="urgente" role="alert">{erro}</p>}

      {res && (
        <div className="space-y-2.5">
          {res.resposta && (
            <div className="space-y-1 rounded-[var(--rito-canto)] border border-contorno bg-recuo p-3">
              <ComCitacoes texto={res.resposta} onCitar={citar} />
              {res.provedor && <p className="text-[13px] text-tinta">IA · {res.provedor}</p>}
            </div>
          )}
          {res.aviso && <p className="text-[13px] text-apoio">{res.aviso}</p>}

          {res.trechos.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[13px] font-medium text-apoio">Trechos lidos ({res.trechos.length})</p>
              {res.trechos.map((t) => (
                <details key={t.n} id={`trecho-autos-${t.n}`} open={destaque === t.n}
                  className={`rounded-[var(--rito-canto)] border px-3 py-2 text-[13px] transition ${destaque === t.n ? 'border-contorno bg-solido' : 'border-linha bg-recuo'}`}>
                  <summary className="cursor-pointer text-tinta">
                    <b className="text-tinta">[{t.n}]</b> {nomeDoc(t)}{t.data ? ` · ${dataBr(t.data)}` : ''} · pág. {t.pagina}
                  </summary>
                  <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-tinta">{t.texto}</p>
                </details>
              ))}
            </div>
          )}

          <p className="text-[13px] text-apoio">
            Lidos: {res.documentos.map((d) => `${nomeDoc(d)}${d.situacao === 'lido' ? ` (${d.paginas} pág.)` : ` (${d.erro})`}`).join(' · ')}
          </p>
        </div>
      )}

      <p className="text-[13px] text-apoio">
        Os documentos são baixados pelo MNI e lidos no servidor, sem OCR na nuvem, e não ficam guardados. À IA do escritório vão só os
        trechos que respondem à pergunta; resposta sem citação ou com número que não está nos autos é descartada. Confira sempre no trecho.
      </p>
    </Grupo>
  );
}
