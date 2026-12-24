// Aviso com "Desfazer" depois de mover ou arquivar cartão. Fica no esqueleto do painel: continua à vista (e avisa
// se a gravação falhar) mesmo depois de trocar de tela.
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, X } from 'lucide-react';
import { adiados } from '../../lib/adiados';

export function AvisoCartoes() {
  const { fila, falhas } = useSyncExternalStore(adiados.assinar, adiados.estado);
  if (!fila.length && !falhas.length) return null;
  return createPortal(
    <div className="fx-avisos">
      {falhas.map((f) => (
        <div key={`falha-${f.id}`} className="k-desfazer" role="alert">
          <AlertCircle className="w-5 h-5" aria-hidden />
          <span>{f.texto}</span>
          <button type="button" aria-label="Fechar aviso" onClick={() => adiados.fecharFalha(f.id)}><X className="w-4 h-4" /></button>
        </div>
      ))}
      {fila.filter((a) => !a.enviando).map((a) => (
        <div key={a.id} className="k-desfazer" role="status">
          <span>{a.texto}</span>
          <button type="button" data-acao onClick={() => adiados.desfazer(a.id)}>Desfazer</button>
          <button type="button" aria-label="Gravar agora e fechar o aviso" onClick={() => void adiados.gravarAgora(a.id)}><X className="w-4 h-4" /></button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
