// Botões "Pasta no Drive" e "Enviar ao Drive" e o selo "No Drive" (cartão, ficha do cliente e Documentos › Arquivos).
// Quem pode o quê é decidido na API (/api/drive/estado diz o que desenhar); aqui só se esconde o que a pessoa não pode usar.
import { useEffect, useState } from 'react';
import { CloudUpload, FolderOpen, FolderPlus } from 'lucide-react';
import { AvisoErro, Botao, Campo, Modal, Pilula } from '../ui/kit';
import { driveApi, type AlvoPasta, type EstadoDrive, type PedidoEnvio } from '../lib/api-google';
import { ErroApi } from '../lib/api';

// o estado vale por meio minuto: vários botões na mesma tela perguntam uma vez só
let cache: { em: number; p: Promise<EstadoDrive | null> } | null = null;
function estadoDoDrive(): Promise<EstadoDrive | null> {
  if (!cache || Date.now() - cache.em > 30_000) cache = { em: Date.now(), p: driveApi.estado().catch(() => null) };
  return cache.p;
}
export function useEstadoDrive() {
  const [estado, setEstado] = useState<EstadoDrive | null>(null);
  useEffect(() => {
    let vivo = true;
    void estadoDoDrive().then((e) => { if (vivo) setEstado(e); });
    return () => { vivo = false; };
  }, []);
  return estado;
}

const msgErro = (e: unknown) => (e instanceof ErroApi ? e.message : 'Não consegui falar com o servidor. Tente de novo.');

/** Selo "No Drive": abre o arquivo no Google Drive. */
export function SeloDrive({ link }: { link?: string | null }) {
  const selo = <Pilula tom="ok" semPonto>No Drive</Pilula>;
  return link ? <a href={link} target="_blank" rel="noreferrer" title="Abrir o arquivo no Google Drive" aria-label="No Drive: abrir o arquivo">{selo}</a> : selo;
}

/** Aviso curto quando o Google não está ligado (só para quem usaria o botão). */
function AvisoDrive() {
  return <span className="k-suave text-[13px]">O Google Drive não está ligado. Peça ao responsável para ligar em Integrações.</span>;
}

/** "Criar pasta no Drive" (ainda não existe) ou "Abrir pasta no Drive". */
export function PastaNoDrive({ alvo }: { alvo: AlvoPasta }) {
  const e = useEstadoDrive();
  const [pasta, setPasta] = useState<{ link: string | null } | null | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const chave = JSON.stringify(alvo);
  useEffect(() => {
    if (!e?.ligado || !e.pode_enviar) return;
    let vivo = true;
    setPasta(undefined);
    driveApi.pasta(JSON.parse(chave) as AlvoPasta).then((r) => { if (vivo) setPasta(r.pasta); }).catch(() => { if (vivo) setPasta(null); });
    return () => { vivo = false; };
  }, [e?.ligado, e?.pode_enviar, chave]);

  if (!e || !e.pode_enviar) return null;
  if (!e.ligado) return <AvisoDrive />;
  if (pasta === undefined) return null;
  const criar = async () => {
    if (ocupado) return;
    setOcupado(true); setErro(null);
    try { setPasta((await driveApi.criarPasta(alvo)).pasta); } catch (x) { setErro(msgErro(x)); } finally { setOcupado(false); }
  };
  return (
    <span className="inline-flex flex-col gap-1">
      {pasta?.link
        ? <a className="k-botao" href={pasta.link} target="_blank" rel="noreferrer"><FolderOpen className="w-4 h-4" strokeWidth={1.8} />Abrir pasta no Drive</a>
        : <Botao icone={FolderPlus} disabled={ocupado} onClick={() => void criar()}>{ocupado ? 'Criando…' : 'Criar pasta no Drive'}</Botao>}
      {erro && <span className="k-texto-urgente text-[13px]" role="alert">{erro}</span>}
    </span>
  );
}

export interface DocDrive { id: number; titulo: string; nome_arquivo: string; no_drive?: boolean; drive_link?: string | null }
type Situacao = 'espera' | 'enviando' | 'ok' | 'erro' | 'apagada';
interface Linha { marcado: boolean; tipo: string; subpasta: string; nome: string; situacao: Situacao; erro?: string; link?: string | null; alvo?: AlvoPasta }

/**
 * Botão "Enviar ao Drive": abre a janela com os arquivos, o tipo, a subpasta e o nome final de cada um.
 * `destino` diz em que pasta eles vão cair (ex.: "Pasta do cliente Maria da Silva").
 */
export function EnviarAoDrive({ docs, destino, rotulo = 'Enviar ao Drive', onFeito, mini, soIcone, marcados = true }: {
  docs: DocDrive[]; destino: string; rotulo?: string; onFeito?: () => void; mini?: boolean;
  /** só o ícone (linha de tabela) */ soIcone?: boolean;
  /** os que ainda não estão no Drive já vêm marcados? (numa lista grande, a pessoa escolhe) */ marcados?: boolean;
}) {
  const e = useEstadoDrive();
  const [aberto, setAberto] = useState(false);
  if (!e || !e.pode_enviar) return null;
  if (!e.ligado) return docs.length ? <AvisoDrive /> : null;
  if (!docs.length) return null;
  const faltam = docs.filter((d) => !d.no_drive).length;
  return (
    <>
      {soIcone
        ? <button type="button" className="sl-icone-btn k-icone-borda" title={rotulo} aria-label={rotulo} onClick={() => setAberto(true)}><CloudUpload className="w-3.5 h-3.5" /></button>
        : <Botao icone={CloudUpload} className={mini ? 'k-botao-mini' : ''} onClick={() => setAberto(true)}>{rotulo}{faltam ? ` (${faltam})` : ''}</Botao>}
      {aberto && <JanelaEnvio docs={docs} destino={destino} estado={e} marcados={marcados} onFechar={(mudou) => { setAberto(false); if (mudou) onFeito?.(); }} />}
    </>
  );
}

function JanelaEnvio({ docs, destino, estado, marcados, onFechar }: { docs: DocDrive[]; destino: string; estado: EstadoDrive; marcados: boolean; onFechar: (mudou: boolean) => void }) {
  const [linhas, setLinhas] = useState<Record<number, Linha>>(() => Object.fromEntries(docs.map((d) => [d.id, {
    marcado: marcados && !d.no_drive, tipo: '', subpasta: estado.subpastas[0] || '', nome: '', situacao: d.no_drive ? 'ok' : 'espera', link: d.drive_link,
  } as Linha])));
  const [enviando, setEnviando] = useState(false);
  const [mudou, setMudou] = useState(false);
  const [andamento, setAndamento] = useState<{ n: number; de: number } | null>(null);
  const [resumo, setResumo] = useState<string | null>(null);
  const [erroGeral, setErroGeral] = useState<string | null>(null);

  const muda = (id: number, p: Partial<Linha>) => setLinhas((l) => ({ ...l, [id]: { ...l[id], ...p } }));
  const alvos = docs.filter((d) => !d.no_drive && linhas[d.id].marcado && linhas[d.id].situacao !== 'ok');

  const enviarUm = async (d: DocDrive): Promise<boolean> => {
    const l = linhas[d.id];
    const pedido: PedidoEnvio = { documento_id: d.id, subpasta: l.subpasta, ...(l.tipo ? { tipo: l.tipo } : {}), ...(l.nome.trim() ? { nome_final: l.nome.trim() } : {}) };
    muda(d.id, { situacao: 'enviando', erro: undefined });
    try {
      const r = (await driveApi.enviar([pedido])).resultado[0];
      if (r?.ok) { muda(d.id, { situacao: 'ok', link: r.drive_link }); setMudou(true); return true; }
      muda(d.id, { situacao: r?.codigo === 'pasta_apagada' ? 'apagada' : 'erro', erro: r?.erro || 'Não consegui enviar.', alvo: r?.alvo });
    } catch (x) { muda(d.id, { situacao: 'erro', erro: msgErro(x) }); }
    return false;
  };

  const enviarTodos = async () => {
    if (enviando || !alvos.length) return;
    setEnviando(true); setResumo(null); setErroGeral(null);
    let feitos = 0; const falhas: string[] = [];
    for (let i = 0; i < alvos.length; i += 1) {
      setAndamento({ n: i + 1, de: alvos.length });
      if (await enviarUm(alvos[i])) feitos += 1; else falhas.push(alvos[i].nome_arquivo);
    }
    setAndamento(null); setEnviando(false);
    setResumo(falhas.length ? `Enviei ${feitos} de ${alvos.length}. Faltou ${falhas.map((f) => `“${f}”`).join(', ')}. Veja o motivo ao lado e tente de novo.` : `Enviei ${feitos} de ${alvos.length}.`);
  };

  const criarDeNovo = async (d: DocDrive) => {
    const alvo = linhas[d.id].alvo;
    if (!alvo || enviando) return;
    setEnviando(true); setErroGeral(null);
    try { await driveApi.criarPasta(alvo, true); await enviarUm(d); } catch (x) { setErroGeral(msgErro(x)); }
    setEnviando(false);
  };

  return (
    <Modal titulo="Enviar ao Google Drive" sub={destino} onFechar={() => (enviando ? undefined : onFechar(mudou))} largura={640} semAviso
      rodape={<>
        <Botao disabled={enviando} onClick={() => onFechar(mudou)}>Fechar</Botao>
        <Botao escuro icone={CloudUpload} disabled={enviando || !alvos.length} onClick={() => void enviarTodos()}>
          {andamento ? `Enviando ${andamento.n} de ${andamento.de}…` : alvos.length ? `Enviar ${alvos.length} arquivo${alvos.length > 1 ? 's' : ''}` : 'Nada a enviar'}
        </Botao>
      </>}>
      <div className="space-y-3">
        {estado.simulado && <p className="k-aviso" data-tom="alerta">Modo de teste: nada sai de verdade para o Google.</p>}
        {erroGeral && <AvisoErro texto={erroGeral} />}
        {resumo && <p className="k-texto-ok" role="status">{resumo}</p>}
        {docs.map((d) => {
          const l = linhas[d.id];
          const feito = d.no_drive || l.situacao === 'ok';
          return (
            <div key={d.id} className="k-cartao p-3 space-y-2" style={{ opacity: feito ? 0.85 : 1 }}>
              <div className="flex items-center gap-2 flex-wrap">
                <label className="flex items-center gap-2 min-w-0 flex-1">
                  <input type="checkbox" checked={l.marcado && !feito} disabled={feito || enviando} onChange={(ev) => muda(d.id, { marcado: ev.target.checked })} />
                  <span className="min-w-0"><b className="truncate block">{d.titulo}</b><small className="k-suave truncate block">{d.nome_arquivo}</small></span>
                </label>
                {feito && <SeloDrive link={l.link} />}
                {l.situacao === 'enviando' && <span className="k-suave text-[13px]">Enviando…</span>}
              </div>
              {!feito && l.marcado && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Campo rotulo="Tipo">
                    <select value={l.tipo} disabled={enviando} onChange={(ev) => muda(d.id, { tipo: ev.target.value })}>
                      <option value="">Sugerido pelo nome</option>
                      {estado.tipos.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Subpasta">
                    <select value={l.subpasta} disabled={enviando} onChange={(ev) => muda(d.id, { subpasta: ev.target.value })}>
                      {estado.subpastas.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Nome final (opcional)">
                    <input className="k-input" value={l.nome} maxLength={120} disabled={enviando} onChange={(ev) => muda(d.id, { nome: ev.target.value })} />
                  </Campo>
                </div>
              )}
              {l.erro && (
                <p className="k-texto-urgente text-[13px]" role="alert">
                  {l.situacao === 'apagada' ? 'A pasta foi apagada no Drive. Quer criar de novo?' : l.erro}{' '}
                  {l.situacao === 'apagada' && <Botao className="k-botao-mini" disabled={enviando} onClick={() => void criarDeNovo(d)}>Criar de novo</Botao>}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
