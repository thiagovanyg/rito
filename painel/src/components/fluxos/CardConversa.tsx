// A conversa de WhatsApp dentro do cartão (E10): lê as mensagens e responde sem sair do quadro.
// A resposta sai pelo número em que a pessoa escreveu. Conversa de número pessoal só chega aqui para a pessoa dele (a API garante).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { crmApi, type MensagemCard } from '../../lib/api-crm';
import { Botao, Pilula, Blocos } from '../../ui/kit';
import { mensagem } from './Modais';
import { fusoDoEscritorio } from '../../lib/format';
import { FalhaDeEnvio, MidiaNaMensagem, ehRotuloDeMidia } from '../MidiaWhatsapp';

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() });
const AUTOR: Record<string, string> = { contato: 'Contato', equipe: 'Equipe', sistema: 'Mensagem automática', ia: 'Assistente', modelo: 'Resumo automático' };

export function CardConversa({ cardId, podeResponder, alvo = null, onSoltarAlvo }: { cardId: number; podeResponder: boolean; /** abre no trecho desta mensagem (a origem de um fato do relato) */ alvo?: number | null; onSoltarAlvo?: () => void }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof crmApi.conversaDoCard>> | null>(null);
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const marcada = useRef<HTMLDivElement>(null);

  const carregar = useCallback(async () => {
    try { setDados(await crmApi.conversaDoCard(cardId, alvo)); } catch (e) { setErro(mensagem(e)); }
  }, [cardId, alvo]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { (marcada.current || fim.current)?.scrollIntoView({ block: marcada.current ? 'center' : 'end' }); }, [dados?.mensagens.length, alvo]);
  // há áudio na fila de transcrição (ex.: pedido ao criar o cartão): olha de novo até o texto chegar
  useEffect(() => {
    if (!dados?.mensagens.some((m) => m.midia?.transcricao?.situacao === 'pendente')) return;
    const t = window.setTimeout(() => void carregar(), 5000);
    return () => window.clearTimeout(t);
  }, [dados, carregar]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!texto.trim()) return;
    setEnviando(true); setErro('');
    try { await crmApi.enviarNoCard(cardId, texto.trim()); setTexto(''); if (alvo) onSoltarAlvo?.(); else await carregar(); } catch (x) { setErro(mensagem(x)); await carregar(); } finally { setEnviando(false); }
  }

  if (!dados) return erro ? <div className="k-modal-erro" role="alert">{erro}</div> : <Blocos linhas={3} />;
  if (!dados.conversa) return <p className="fx-dica fx-secao">Este cartão ainda não tem conversa de WhatsApp. Quando a pessoa escrever para um dos números do escritório, a conversa aparece aqui. Conversa de número pessoal só aparece para quem usa o número.</p>;
  return (
    <div className="fx-secao">
      <div className="fx-linha" style={{ marginBottom: 8 }}>
        <b>{dados.conversa.nome || 'Contato'}</b>
        {dados.conversa.numero && <small>+{dados.conversa.numero}</small>}
        {dados.conversa.numero_wa && <Pilula tom="suave">pelo número “{dados.conversa.numero_wa.nome}”</Pilula>}
        {dados.conversa.numero_wa?.funcao === 'pessoal' && <Pilula tom="suave">só você vê esta conversa</Pilula>}
      </div>
      <div className="k-conversa-cartao" style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--k-borda, #0001)', borderRadius: 12 }}>
        {dados.mensagens.length === 0 && <p className="fx-dica">Sem mensagens ainda.</p>}
        {dados.mensagens.map((m: MensagemCard) => (
          <div key={m.id} ref={m.id === alvo ? marcada : undefined} className={m.id === alvo ? 'rl-mensagem-alvo' : undefined} style={{ alignSelf: m.direcao === 'entrada' ? 'flex-start' : 'flex-end', maxWidth: '78%', background: m.direcao === 'entrada' ? 'var(--rito-recuo)' : 'var(--rito-recuo-forte)', borderRadius: 12, padding: '6px 10px' }}>
            {m.midia && <MidiaNaMensagem midia={m.midia} clara aoPedirTranscricao={() => void carregar()} />}
            {!(m.midia && ehRotuloDeMidia(m.texto)) && <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5 }}>{m.texto}</div>}
            <small className="k-campo-dica">{m.direcao === 'entrada' ? 'Contato' : (m.usuario_nome || AUTOR[m.autor] || m.autor)}{m.pelo_celular ? ' · pelo celular' : ''} · {quando(m.criado_em)}{m.editada_em ? ' · editada' : ''}</small>
            {m.erro && <FalhaDeEnvio motivo={m.erro} incerto={m.envio_incerto} />}
          </div>
        ))}
        <div ref={fim} />
      </div>
      {dados.trecho_antigo && <p className="fx-dica">Este é um trecho antigo da conversa. <button type="button" className="underline" onClick={() => onSoltarAlvo?.()}>Ver as mensagens mais recentes</button></p>}
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {podeResponder ? (
        <form className="fx-linha" style={{ marginTop: 8 }} onSubmit={enviar}>
          <textarea className="k-textarea" rows={2} maxLength={4000} placeholder="Escreva a resposta…" value={texto} onChange={(e) => setTexto(e.target.value)} style={{ flex: 1 }} />
          <Botao escuro icone={Send} type="submit" disabled={enviando || !texto.trim()}>{enviando ? 'Enviando…' : 'Enviar'}</Botao>
        </form>
      ) : <p className="fx-dica">Seu acesso permite ler a conversa, mas não responder.</p>}
    </div>
  );
}
