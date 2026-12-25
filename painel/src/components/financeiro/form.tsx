// O que os formulários do Financeiro têm em comum: enviar, mostrar o erro e os botões do rodapé.
import { useState, type FormEvent } from 'react';

export type Feito = (msg: string) => Promise<void> | void;
export const FORMA: Record<string, string> = { pix: 'Pix', boleto: 'Boleto', transferencia: 'Transferência', dinheiro: 'Dinheiro', cartao: 'Cartão', outro: 'Outro' };

export function Rodape({ salvando, rotulo, onFechar, desabilitado }: { salvando: boolean; rotulo: string; onFechar: () => void; desabilitado?: boolean }) {
  return (
    <div className="k-modal-rodape">
      <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={onFechar}>Cancelar</button>
      <button type="submit" className="sl-btn-escuro" disabled={salvando || desabilitado}>{salvando ? 'Salvando…' : rotulo}</button>
    </div>
  );
}
export function useForm(onFeito: Feito) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const enviar = (fn: () => Promise<string>) => async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation(); // janela aberta por cima de outra: só este formulário é enviado
    setErro(null); setSalvando(true);
    try { await onFeito(await fn()); } catch (err) { setErro(err instanceof Error ? err.message : 'Não foi possível salvar.'); } finally { setSalvando(false); }
  };
  return { salvando, erro, enviar, setErro };
}
// eslint-disable-next-line react-refresh/only-export-components
export const exigir = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
export const ErroForm = ({ erro }: { erro: string | null }) => (erro ? <div className="k-modal-erro">{erro}</div> : null);
