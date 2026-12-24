import { useEffect, useState, type FormEvent } from 'react';
import { Campo, Modal } from './kit';
import { ligarJanelas, type Pedido } from './perguntas';

export function Dialogos() {
  const [fila, setFila] = useState<Pedido[]>([]);
  useEffect(() => {
    ligarJanelas((p) => setFila((f) => [...f, p]));
    return () => ligarJanelas(null);
  }, []);
  const p = fila[0];
  if (!p) return null;
  return <Janela key={fila.length} pedido={p} onResponder={(r) => { setFila((f) => f.slice(1)); p.responder(r); }} />;
}

function Janela({ pedido: p, onResponder }: { pedido: Pedido; onResponder: (r: string | null) => void }) {
  const [valor, setValor] = useState(p.campo?.valor || '');
  const enviar = (e: FormEvent) => { e.preventDefault(); onResponder(p.campo ? valor : ''); };
  return (
    <div className="k-dialogo">
      <Modal titulo={p.titulo} onFechar={() => onResponder(null)} largura={480} semAviso>
        <form onSubmit={enviar}>
          {p.texto && <p className="k-dialogo-texto">{p.texto}</p>}
          {p.campo && (
            <Campo rotulo={p.campo.rotulo} className="mt-3">
              <input className="k-input" autoFocus value={valor} onChange={(e) => setValor(e.target.value)} />
            </Campo>
          )}
          <div className="k-modal-rodape">
            {/* o foco começa em quem não faz nada: Enter sem querer não apaga */}
            {!p.soAviso && <button type="button" className="k-botao" autoFocus={!p.campo} onClick={() => onResponder(null)}>{p.cancelar || 'Cancelar'}</button>}
            <button type="submit" className="k-botao k-botao-escuro" autoFocus={p.soAviso}>{p.botao || (p.soAviso ? 'Entendi' : 'Confirmar')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
