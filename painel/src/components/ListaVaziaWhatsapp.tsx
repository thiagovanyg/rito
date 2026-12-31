// O que aparece quando a lista de conversas está vazia (WhatsApp, etapa 6): o convite para ligar o próprio número, o número
// desconectado com o motivo e o botão, ou o aviso de sempre.
import { QrCode } from 'lucide-react';
import type { MeuNumero, NumeroWhatsapp } from '../lib/api';
import { meuPessoal, situacaoDoCartao } from '../lib/numeros-whatsapp';
import { Botao } from '../ui/kit';

export function ListaVazia({ numero, convite, meu, onLigar, onConectar, onNumeros }: {
  numero?: NumeroWhatsapp; convite: boolean; meu: MeuNumero | null;
  onLigar: () => void; onConectar: (n: NumeroWhatsapp) => void; onNumeros: () => void;
}) {
  const texto = 'text-[13px] text-apoio';
  if (convite && meu?.liberado && meu.pode) {
    return (
      <div className="space-y-2">
        <p className="text-[14px] font-semibold text-tinta">Conecte seu WhatsApp</p>
        <p className={texto}>Só você verá as suas conversas no Rito.</p>
        <Botao escuro icone={QrCode} disabled={meu.limite_atingido} onClick={onLigar}>Ligar meu WhatsApp</Botao>
        {meu.limite_atingido && <p className={texto}>O escritório já usa todos os números por QR Code. O responsável pode aumentar o limite.</p>}
      </div>
    );
  }
  const cartao = numero ? situacaoDoCartao(numero, !!meu?.liberado) : null;
  if (numero && cartao && numero.ativo && numero.conectado === false) {
    const meuQr = meuPessoal(numero) && numero.provedor === 'baileys';
    return (
      <div className="space-y-2">
        <p className="text-[14px] font-semibold text-tinta">{numero.nome}: {cartao.texto?.toLowerCase()}</p>
        {(cartao.motivo || cartao.nota) && <p className={texto}>{cartao.motivo || cartao.nota}</p>}
        {meuQr
          ? meu?.liberado && meu.pode && <Botao escuro icone={QrCode} onClick={() => onConectar(numero)}>{cartao.acao === 'mostrar-qr' ? 'Mostrar QR Code' : 'Conectar'}</Botao>
          : <Botao onClick={onNumeros}>Abrir Números</Botao>}
      </div>
    );
  }
  return <div className={texto}>Nenhuma conversa nesta fila.</div>;
}
