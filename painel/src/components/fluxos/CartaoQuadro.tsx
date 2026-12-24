// O cartão dentro da coluna do quadro: prazo em cima, título, parte, processo (ou valor), responsável e a seta.
import type { PointerEvent, ReactNode } from 'react';
import { ArrowRight, CalendarOff, MessageCircle } from 'lucide-react';
import type { Card } from '../../lib/api-fluxos';
import type { PrazoNoCartao } from '../../lib/quadros-cartao';
import { Avatar } from '../../ui/kit';

export interface LinhaDoCartao { rotulo?: string; texto: string }

export function CartaoQuadro({ card, prazo, tarefa, criado, linhas, onSegurar, onAbrir, onAvancar }: {
  card: Card; prazo: PrazoNoCartao | null; tarefa: { texto: string; alerta: boolean } | null; /** "dd/mm", quando a ordem é por criação */ criado: string | null; linhas: LinhaDoCartao[];
  onSegurar: (e: PointerEvent<HTMLDivElement>) => void; onAbrir: () => void; onAvancar?: () => void;
}) {
  const falta = !!card.formulario_pendente && !card.prazo_a_conferir;
  const topo: ReactNode = (prazo || falta || criado) && (
    <div className="fx-card-topo">
      {prazo && (
        <span className="fx-prazo" data-cor={prazo.cor} data-conferir={prazo.conferir} title={prazo.completo}>
          {prazo.conferir && <CalendarOff aria-hidden className="w-3 h-3" />}
          <span aria-hidden="true">{prazo.texto}</span><span className="sr-only">{prazo.completo}</span>
        </span>
      )}
      {falta && <span className="fx-falta">Falta preencher</span>}
      {criado && <span className="fx-criado">Criado {criado}</span>}
    </div>
  );
  return (
    <div className="fx-card" role="button" tabIndex={0} draggable={false} data-seta={!!onAvancar} onPointerDown={onSegurar} onClick={onAbrir}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onAbrir(); }}>
      {topo}
      {onAvancar && (
        <button type="button" className="fx-avancar" title="Avançar de fase" aria-label={`Avançar de fase: ${card.titulo}`}
          onClick={(e) => { e.stopPropagation(); onAvancar(); }}>
          <ArrowRight className="w-4 h-4" />
        </button>
      )}
      <b>{card.titulo}</b>
      <div className="fx-card-pe">
        <div>
          {tarefa && <p className="fx-tarefa" data-alerta={tarefa.alerta} title={`${tarefa.texto}: ${card.tarefa?.titulo ?? ''}`}>{tarefa.texto}</p>}
          {linhas.map((l, n) => <p key={n} title={l.texto}>{l.rotulo && <>{l.rotulo}: </>}{l.texto}</p>)}
          {(card.tags.length > 0 || card.conversa_id) && (
            <p className="fx-marcas">
              {card.conversa_id && <MessageCircle className="w-4 h-4" aria-label="Tem conversa no WhatsApp" />}
              {card.tags.join(' · ')}
            </p>
          )}
        </div>
        {card.responsavel_nome && <span title={`Responsável: ${card.responsavel_nome}`}><Avatar nome={card.responsavel_nome} tamanho={28} /></span>}
      </div>
    </div>
  );
}
