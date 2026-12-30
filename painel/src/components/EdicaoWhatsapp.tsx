import { useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { atendimentoWhatsappApi, type WaMensagem } from '../lib/api-atendimento';
import { horaLocal } from '../lib/format';
import { AvisoErro, Botao, Campo, Modal } from '../ui/kit';
import { TextoWhatsapp } from './TextoWhatsapp';

/** "editada" ao lado da hora; o clique abre os textos de antes */
export function MarcaEditada({ m }: { m: WaMensagem }) {
  const [aberta, setAberta] = useState(false);
  if (!m.editada_em) return null;
  if (!m.edicoes?.length) return <span>editada</span>;
  return (
    <>
      <button type="button" className="underline underline-offset-2 cursor-pointer" aria-expanded={aberta} title="Ver o texto de antes" onClick={() => setAberta(!aberta)}>
        editada
      </button>
      {aberta && (
        <div className="order-first basis-full text-left space-y-1.5 border-t border-current/25 pt-1.5 mb-1">
          {m.edicoes.map((e, i) => (
            <div key={i}>
              <div className="font-medium">Antes · trocado às {horaLocal(e.trocado_em)}{e.por ? ` por ${e.por}` : m.direcao === 'saida' ? ' pelo celular' : ''}</div>
              <TextoWhatsapp texto={e.texto} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function EditarMensagem({ m, onFechar, onEditada }: { m: WaMensagem; onFechar: () => void; onEditada: () => void }) {
  const [texto, setTexto] = useState(m.edicao?.texto ?? '');
  const [original] = useState(texto);
  const [ate] = useState(m.edicao?.ate);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (salvando || !texto.trim() || texto.trim() === original.trim()) return;
    setSalvando(true); setErro(null);
    try {
      await atendimentoWhatsappApi.editarMensagem(m.conversa_id, m.id, texto.trim());
      onEditada();
    } catch (x) {
      setErro(x instanceof ErroApi ? x.message : 'Não foi possível editar. Confira a internet e tente de novo.');
      setSalvando(false);
    }
  }
  return (
    <Modal titulo="Editar mensagem" sub={<>O contato vê o texto novo com a marca “editada”.{ate && <> Dá para editar até {horaLocal(ate)}.</>}</>} onFechar={onFechar} largura={520}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Pencil} type="submit" form="editar-mensagem-wa" disabled={salvando || !texto.trim() || texto.trim() === original.trim()}>{salvando ? 'Salvando…' : 'Salvar edição'}</Botao></>}>
      <form id="editar-mensagem-wa" className="k-form" onSubmit={(e) => void salvar(e)}>
        {erro && <AvisoErro texto={erro} />}
        <Campo rotulo="Mensagem">
          <textarea className="k-textarea" rows={5} maxLength={4000} autoFocus onFocus={(e) => e.currentTarget.setSelectionRange(texto.length, texto.length)} value={texto} onChange={(e) => setTexto(e.target.value)} />
        </Campo>
      </form>
    </Modal>
  );
}
