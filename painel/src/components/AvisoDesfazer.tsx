// Aviso depois de cumprir um prazo, com "Desfazer" (usa o reabrir da API; as duas ações ficam na auditoria).
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { ErroApi, prazosApi } from '../lib/api';

export interface PrazoCumprido { id: number; descricao: string }

export function AvisoDesfazer({ prazo, onDesfeito, onFechar }: { prazo: PrazoCumprido; onDesfeito: () => void; onFechar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function desfazer() {
    setOcupado(true);
    setErro(null);
    try {
      await prazosApi.reabrir(prazo.id);
      onDesfeito();
      onFechar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não consegui desfazer. O prazo continua como cumprido.');
    } finally {
      setOcupado(false);
    }
  }

  return createPortal(
    <div className="k-desfazer" role="status">
      <span>{erro || `Prazo cumprido: ${prazo.descricao}`}</span>
      <button type="button" data-acao disabled={ocupado} onClick={() => void desfazer()}>Desfazer</button>
      <button type="button" aria-label="Fechar aviso" onClick={onFechar}><X className="w-4 h-4" /></button>
    </div>,
    document.body,
  );
}
