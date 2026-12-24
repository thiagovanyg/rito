// Nova tarefa de um cartão: o que fazer, quem e até quando. Avisa se passar do prazo fatal.
import { useState, type FormEvent } from 'react';
import { Botao, Campo, dataBr } from '../../ui/kit';
import type { Opcao } from './CamposFormulario';

export function FormTarefa({ pessoas, eu, fatal, inicial = {}, onCriar, onCancelar }: {
  pessoas: Opcao[]; eu: Opcao; /** prazo fatal do cartão */ fatal: string | null; inicial?: { titulo?: string; vencimento?: string | null };
  onCriar: (t: { titulo: string; vencimento: string | null; responsavel_id: number }) => Promise<boolean>; onCancelar?: () => void;
}) {
  const [titulo, setTitulo] = useState(inicial.titulo ?? '');
  const [vencimento, setVencimento] = useState(inicial.vencimento ?? '');
  const [responsavel, setResponsavel] = useState(eu.id);
  const [ocupado, setOcupado] = useState(false);
  async function criar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    if (await onCriar({ titulo, vencimento: vencimento || null, responsavel_id: responsavel })) { setTitulo(''); setVencimento(''); }
    setOcupado(false);
  }
  return (
    <form className="fx-duas" onSubmit={criar}>
      <Campo rotulo="O que fazer" className="fx-campo-largo"><input className="k-input" value={titulo} required maxLength={200} onChange={(e) => setTitulo(e.target.value)} /></Campo>
      <Campo rotulo="Vencimento da tarefa"><input className="k-input" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
      <Campo rotulo="Quem faz">
        <select value={responsavel} onChange={(e) => setResponsavel(Number(e.target.value))}>
          {!pessoas.some((p) => p.id === eu.id) && <option value={eu.id}>{eu.nome}</option>}
          {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
      </Campo>
      {fatal && vencimento > fatal && <p className="fx-campo-largo fx-alerta" role="status">Este vencimento passa do prazo fatal ({dataBr(fatal)}).</p>}
      <div className="k-modal-rodape fx-campo-largo">
        {onCancelar && <Botao onClick={onCancelar}>Agora não</Botao>}
        <Botao escuro type="submit" disabled={ocupado}>Criar tarefa</Botao>
      </div>
    </form>
  );
}
