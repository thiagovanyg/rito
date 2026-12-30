// Qual número está à vista no atendimento (WhatsApp, etapa 6): Todos, o próprio pessoal, a Organização e os demais, cada um
// com a situação (bolinha e texto) e quantas conversas esperam resposta. As regras estão em lib/numeros-whatsapp.ts.
import { Lock, Phone } from 'lucide-react';
import type { EscolhaNumero, ItemSeletor } from '../lib/numeros-whatsapp';

export function SeletorNumeros({ itens, escolhido, onEscolher }: { itens: ItemSeletor[]; escolhido: EscolhaNumero; onEscolher: (id: EscolhaNumero) => void }) {
  return (
    <div className="k-numeros-filtro" role="tablist" aria-label="Número do escritório">
      <Phone className="w-3.5 h-3.5" aria-hidden />
      {itens.map((i) => (
        <button key={String(i.id)} type="button" role="tab" aria-selected={escolhido === i.id} data-ativo={escolhido === i.id} onClick={() => onEscolher(i.id)}>
          {i.ligado !== null && <i style={{ background: i.ligado ? 'var(--sem-verde)' : 'var(--sem-vermelho)' }} aria-hidden />}
          {i.pessoal && <Lock className="w-3 h-3" aria-hidden />}
          {i.rotulo}
          {i.situacao === 'conectado' ? <em className="sr-only">conectado</em> : i.situacao && <em className="not-italic">· {i.situacao}</em>}
          {i.id !== 'meu' && <span>{i.aguardando}<em className="sr-only"> esperando resposta</em></span>}
        </button>
      ))}
    </div>
  );
}
