import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Download, FileText, Loader2, RotateCw } from 'lucide-react';
import { transcricaoApi, type WaMidia } from '../lib/api-atendimento';

// Mídia nas conversas do WhatsApp: como aparece na conversa, gravação de áudio no navegador e leitura do arquivo.

export const urlDaMidia = (id: number) => `/api/whatsapp/midias/${id}`;
const tamanhoTexto = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

// o texto "[áudio]", "[imagem]"... é só o rótulo da mídia: não repete na bolha
export const ehRotuloDeMidia = (t: string) => /^\[(áudio|imagem|vídeo|documento)\]/.test(t) || /^\(mensagem sem texto/.test(t);

// o envio falhou (o servidor guarda o motivo): a mensagem não pode parecer entregue. `incerto`: o WhatsApp não confirmou,
// então ela pode ter chegado; pede para conferir antes de repetir (senão o cliente recebe duas vezes)
export function FalhaDeEnvio({ motivo, incerto }: { motivo: string; incerto?: boolean }) {
  if (incerto) {
    return (
      <div className="mt-1.5 flex items-start gap-1.5 rounded-[var(--rito-canto-etiqueta)] bg-[var(--sem-amarelo-vivo)] px-2.5 py-1.5 text-left text-[13px] text-[var(--sem-sobre-vivo)]">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 break-words"><b>Envio não confirmado.</b> Confira no celular antes de mandar de novo.</span>
      </div>
    );
  }
  return (
    <div className="mt-1.5 flex items-start gap-1.5 rounded-[var(--rito-canto-etiqueta)] bg-[var(--sem-vermelho)] px-2.5 py-1.5 text-left text-[13px] text-[var(--sem-sobre)]">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-words"><b>Não foi enviada.</b> Motivo: {motivo}</span>
    </div>
  );
}

// transcrição automática do áudio que o cliente mandou: sempre rotulada, porque pode errar
// aoPedir: a conversa relê as mensagens e passa a esperar o texto; sem isso, a tela ficaria em "Transcrevendo…"
function TranscricaoDoAudio({ midiaId, t, aoPedir }: { midiaId: number; t: NonNullable<WaMidia['transcricao']>; aoPedir?: () => void }) {
  const [situacao, setSituacao] = useState(t.situacao);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => setSituacao(t.situacao), [t.situacao]);
  async function repetir() {
    setErro(null);
    try { await transcricaoApi.repetir(midiaId); setSituacao('pendente'); aoPedir?.(); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível pedir a transcrição.'); }
  }
  if (situacao === 'pendente') {
    return <p className="mt-1 flex items-center gap-1.5 text-[13px] opacity-70"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Transcrevendo o áudio… (atualize a conversa em instantes)</p>;
  }
  if (situacao === 'pronta') {
    return (
      <div className="mt-1 max-w-[16rem] sm:max-w-sm text-left">
        <p className="text-[11px] uppercase tracking-wide opacity-60">Transcrição automática, pode conter erros</p>
        <p className="whitespace-pre-wrap break-words text-[14px]">{t.texto ? t.texto : '(nenhuma fala reconhecida)'}</p>
      </div>
    );
  }
  return (
    <div className="mt-1 max-w-[16rem] sm:max-w-sm text-left text-[13px] opacity-80">
      <p>{t.aviso || 'Não foi possível transcrever este áudio.'}</p>
      <button type="button" onClick={() => void repetir()} className="mt-0.5 inline-flex items-center gap-1 underline">
        <RotateCw className="h-3 w-3" /> Tentar transcrever
      </button>
      {erro && <p className="mt-0.5">{erro}</p>}
    </div>
  );
}

export function MidiaNaMensagem({ midia, clara, aoPedirTranscricao }: { midia: WaMidia; clara: boolean; aoPedirTranscricao?: () => void }) {
  const url = urlDaMidia(midia.id);
  if (midia.tipo === 'imagem') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mb-1">
        <img src={url} alt={midia.nome} loading="lazy" className="max-h-64 max-w-full rounded-[var(--rito-canto)] object-contain bg-recuo" />
      </a>
    );
  }
  if (midia.tipo === 'audio') {
    return (
      <div className="mb-1">
        <audio controls preload="metadata" src={url} className="h-10 w-64 max-w-full" />
        {midia.transcricao && <TranscricaoDoAudio midiaId={midia.id} t={midia.transcricao} aoPedir={aoPedirTranscricao} />}
      </div>
    );
  }
  if (midia.tipo === 'video') return <video controls preload="metadata" src={url} className="mb-1 max-h-64 max-w-full rounded-[var(--rito-canto)]" />;
  return (
    <a
      href={url}
      className={`mb-1 flex items-center gap-2 rounded-[var(--rito-canto)] px-3 py-2 text-[13px] ${clara ? 'bg-recuo text-tinta' : 'bg-botao-letra/15 text-botao-letra'}`}
    >
      <FileText className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{midia.nome}</span>
      <span className="shrink-0 opacity-70">{tamanhoTexto(midia.tamanho)}</span>
      <Download className="h-3.5 w-3.5 shrink-0" />
    </a>
  );
}

export function paraBase64(arquivo: Blob): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => erro(new Error('Não foi possível ler o arquivo.'));
    r.readAsDataURL(arquivo);
  });
}

// formato da gravação: OGG/Opus quando o navegador grava assim (Firefox); senão WebM/Opus (Chrome/Edge), que o
// servidor converte para OGG/Opus, o formato da mensagem de voz do WhatsApp
function formatoGravacao() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus']) if (MediaRecorder.isTypeSupported(t)) return t;
  return null;
}

export type EstadoGravacao = 'parado' | 'gravando' | 'pronto';
const MAX_SEGUNDOS = 15 * 60;

export function useGravadorAudio(onErro: (msg: string) => void) {
  const [estado, setEstado] = useState<EstadoGravacao>('parado');
  const [segundos, setSegundos] = useState(0);
  const [audio, setAudio] = useState<{ blob: Blob; url: string; nome: string } | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const partes = useRef<Blob[]>([]);
  const relogio = useRef<number | null>(null);
  const descartar = useRef(false);

  const pararRelogio = () => { if (relogio.current) window.clearInterval(relogio.current); relogio.current = null; };

  const limpar = useCallback(() => {
    setAudio((a) => { if (a) URL.revokeObjectURL(a.url); return null; });
    setEstado('parado');
    setSegundos(0);
  }, []);

  const iniciar = useCallback(async () => {
    const tipo = formatoGravacao();
    if (!tipo || !navigator.mediaDevices?.getUserMedia) return onErro('Este navegador não grava áudio. Use Chrome, Edge ou Firefox.');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      return onErro('Sem acesso ao microfone. Libere o microfone para este site no navegador.');
    }
    partes.current = [];
    descartar.current = false;
    const r = new MediaRecorder(stream, { mimeType: tipo, audioBitsPerSecond: 32000 });
    r.ondataavailable = (e) => { if (e.data.size) partes.current.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      pararRelogio();
      if (descartar.current) { limpar(); return; }
      const blob = new Blob(partes.current, { type: tipo.split(';')[0] });
      setAudio({ blob, url: URL.createObjectURL(blob), nome: `audio.${tipo.includes('ogg') ? 'ogg' : 'webm'}` });
      setEstado('pronto');
    };
    rec.current = r;
    r.start();
    setSegundos(0);
    setEstado('gravando');
    relogio.current = window.setInterval(() => setSegundos((s) => {
      if (s + 1 >= MAX_SEGUNDOS) rec.current?.stop();
      return s + 1;
    }), 1000);
  }, [limpar, onErro]);

  const parar = useCallback(() => { if (rec.current?.state === 'recording') rec.current.stop(); }, []);
  const cancelar = useCallback(() => {
    if (rec.current?.state === 'recording') { descartar.current = true; rec.current.stop(); } else limpar();
  }, [limpar]);

  useEffect(() => () => { pararRelogio(); if (rec.current?.state === 'recording') { descartar.current = true; rec.current.stop(); } }, []);

  return { estado, segundos, audio, iniciar, parar, cancelar, limpar };
}

export const relogioTexto = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
