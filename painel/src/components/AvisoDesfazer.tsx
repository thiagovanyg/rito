// Aviso depois de cumprir ou de reabrir um prazo, com "Desfazer". Desfazer a reabertura devolve a data original do
// cumprimento (quem a guarda é a API). Tudo fica na auditoria.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { ErroApi, prazosApi } from '../lib/api';

export interface PrazoMudado { id: number; descricao: string; acao: 'cumprido' | 'reaberto' }

export function AvisoDesfazer({ prazo, onDesfeito, onFechar }: { prazo: PrazoMudado; onDesfeito: () => void; onFechar: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function desfazer() {
    setOcupado(true);
    setErro(null);
    try {
      if (prazo.acao === 'reaberto') await prazosApi.desfazerReabertura(prazo.id);
      else await prazosApi.reabrir(prazo.id);
      onDesfeito();
      onFechar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : `Não consegui desfazer. O prazo continua ${prazo.acao === 'reaberto' ? 'aberto' : 'como cumprido'}.`);
    } finally {
      setOcupado(false);
    }
  }

  return createPortal(
    <div className="k-desfazer" role="status">
      <span>{erro || `Prazo ${prazo.acao}: ${prazo.descricao}`}</span>
      <button type="button" data-acao disabled={ocupado} onClick={() => void desfazer()}>Desfazer</button>
      <button type="button" aria-label="Fechar aviso" onClick={onFechar}><X className="w-4 h-4" /></button>
    </div>,
    document.body,
  );
}
