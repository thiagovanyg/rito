// A busca no texto das conversas, na tela (WhatsApp, etapa 6). Com 3 letras ou mais, espera a pessoa parar de digitar, pergunta
// ao servidor e ignora a resposta atrasada de uma busca anterior. O trecho aparece como TEXTO, com a palavra destacada.
import { useEffect, useState } from 'react';
import { ErroApi } from '../lib/api';
import { atendimentoWhatsappApi, type WaConversaInbox } from '../lib/api-atendimento';
import { buscaNoServidor, criarSequencia, destacar } from '../lib/numeros-whatsapp';

export const ESPERA_DA_BUSCA_MS = 400;
export interface ResultadoDaBusca { conversas: WaConversaInbox[]; mais: boolean }

/** rodada: muda para procurar de novo (depois de fixar ou excluir um resultado) */
export function useBuscaNoTexto(termo: string, numero: number | 'todos' | 'meu', rodada: number) {
  const [resultado, setResultado] = useState<ResultadoDaBusca | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [sequencia] = useState(criarSequencia);
  const ligada = buscaNoServidor(termo) && numero !== 'meu';

  useEffect(() => {
    const vez = sequencia.proxima();
    setErro(null);
    if (!ligada) { setResultado(null); return; }
    const t = window.setTimeout(() => {
      atendimentoWhatsappApi.buscar(termo.trim(), typeof numero === 'number' ? numero : undefined)
        .then((r) => { if (sequencia.atual(vez)) setResultado(r); })
        .catch((e) => { if (sequencia.atual(vez)) setErro(e instanceof ErroApi ? e.message : 'A busca não respondeu. Confira a internet.'); });
    }, ESPERA_DA_BUSCA_MS);
    return () => window.clearTimeout(t);
  }, [termo, numero, rodada, ligada]);

  return { ligada, resultado, erro };
}

export function TrechoAchado({ trecho, termo }: { trecho: string; termo: string }) {
  return <>{destacar(trecho, termo).map((p, i) => (p.achado ? <mark key={i} className="rounded-sm bg-[var(--sem-amarelo-vivo)] px-0.5 text-[var(--sem-sobre-vivo)]">{p.t}</mark> : <span key={i}>{p.t}</span>))}</>;
}
