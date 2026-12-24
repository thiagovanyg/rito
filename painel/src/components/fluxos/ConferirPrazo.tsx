// No cartão aberto, quando o prazo de uma publicação ainda não foi conferido: "Confirmar prazo" ou "Não há prazo".
// Só advogado ou assistente jurídico (a API confere de novo e registra quem clicou).
import { useState } from 'react';
import { CalendarOff } from 'lucide-react';
import type { Card } from '../../lib/api-fluxos';
import { Botao, Campo, dataBr } from '../../ui/kit';

export function ConferirPrazo({ card, podeConferir, onConferir }: {
  card: Card; podeConferir: boolean; onConferir: (dados: { prazo: string } | { sem_prazo: true }) => Promise<void>;
}) {
  const [data, setData] = useState(card.prazo_sugerido?.slice(0, 10) || '');
  const [semPrazo, setSemPrazo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(dados: { prazo: string } | { sem_prazo: true }) {
    setOcupado(true);
    await onConferir(dados);
    setOcupado(false);
    setSemPrazo(false);
  }
  return (
    <section className="fx-conferir" aria-label="Conferência do prazo">
      <p><CalendarOff aria-hidden className="w-4 h-4" /><b>{card.prazo_refazer ? 'O prazo deste cartão precisa ser conferido de novo.' : 'Ninguém conferiu o prazo deste cartão ainda.'}</b>
        {card.prazo_refazer && <span>A data da publicação foi corrigida{card.prazo ? ` e o prazo que está no cartão (${dataBr(card.prazo)}) pode ter sido contado da data antiga` : ''}. Calcule de novo antes de confirmar.</span>}
        {card.prazo_sugerido && <span>Data sugerida: {dataBr(card.prazo_sugerido)}.</span>}</p>
      {!podeConferir ? <p>Um advogado ou assistente jurídico precisa conferir.</p> : semPrazo ? (
        <div className="fx-linha">
          <span>Confirma que esta publicação não tem prazo?</span>
          <Botao escuro disabled={ocupado} onClick={() => void enviar({ sem_prazo: true })}>Sim, não há prazo</Botao>
          <Botao disabled={ocupado} onClick={() => setSemPrazo(false)}>Voltar</Botao>
        </div>
      ) : (
        <div className="fx-linha fx-conferir-acoes">
          <Campo rotulo="Prazo"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          <Botao escuro disabled={ocupado || !data} onClick={() => void enviar({ prazo: data })}>Confirmar prazo</Botao>
          <Botao disabled={ocupado} onClick={() => setSemPrazo(true)}>Não há prazo</Botao>
        </div>
      )}
    </section>
  );
}
