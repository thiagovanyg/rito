// O contrato do cartão no ZapSign (E10): gerar, ver a situação e, no modo simulado, fazer de conta que o cliente assinou.
// O link de assinatura vai para o campo do cartão (e dali, por uma automação, para o WhatsApp do cliente).
import { useCallback, useEffect, useState } from 'react';
import { FileSignature } from 'lucide-react';
import { crmApi, type ContratoCard } from '../../lib/api-crm';
import { Botao, Pilula } from '../../ui/kit';
import { mensagem } from './Modais';
import { fusoDoEscritorio } from '../../lib/format';

const SITUACAO: Record<string, { rotulo: string; tom: 'ok' | 'alerta' | 'urgente' | 'suave' }> = {
  enviado: { rotulo: 'Aguardando assinatura', tom: 'alerta' }, assinado: { rotulo: 'Assinado', tom: 'ok' },
  recusado: { rotulo: 'Recusado', tom: 'urgente' }, expirado: { rotulo: 'Vencido', tom: 'suave' },
};
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() });

export function CardContrato({ cardId, onMudou }: { cardId: number; onMudou: () => void }) {
  const [contratos, setContratos] = useState<ContratoCard[]>([]);
  const [zap, setZap] = useState<{ pronto: boolean; modo: string } | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try { const r = await crmApi.contratos(cardId); setContratos(r.contratos); setZap(r.zapsign); } catch (e) { setErro(mensagem(e)); }
  }, [cardId]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function fazer(f: () => Promise<unknown>, ok: string) {
    setOcupado(true); setErro(''); setAviso('');
    try { await f(); setAviso(ok); await carregar(); onMudou(); } catch (e) { setErro(mensagem(e)); } finally { setOcupado(false); }
  }
  const aguardando = contratos.find((c) => c.situacao === 'enviado');
  const assinado = contratos.some((c) => c.situacao === 'assinado');

  return (
    <div className="fx-secao k-form">
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {aviso && <p className="k-texto-ok" role="status">{aviso}</p>}
      {zap && !zap.pronto && <p className="fx-dica">O ZapSign ainda não está configurado. O responsável cadastra o modelo e a chave em Integrações › CRM e contratos.</p>}
      {zap?.modo === 'simulado' && zap.pronto && <p className="fx-dica">O ZapSign está em <b>modo simulado</b>: nada sai do servidor e o contrato é de mentira, só para testar o caminho inteiro.</p>}
      <div className="fx-linha">
        <Botao escuro icone={FileSignature} disabled={ocupado || !zap?.pronto || !!aguardando || assinado}
          onClick={() => void fazer(() => crmApi.gerarContrato(cardId), 'Contrato gerado. O link e a situação foram para os campos do cartão.')}>Gerar contrato no ZapSign</Botao>
        {zap?.modo === 'simulado' && aguardando && (
          <>
            <Botao disabled={ocupado} onClick={() => void fazer(() => crmApi.simularContrato(cardId, 'assinar'), 'Assinatura simulada.')}>Simular: cliente assinou</Botao>
            <Botao disabled={ocupado} onClick={() => void fazer(() => crmApi.simularContrato(cardId, 'recusar'), 'Recusa simulada.')}>Simular: cliente recusou</Botao>
          </>
        )}
      </div>
      {contratos.length === 0 ? <p className="fx-dica">Nenhum contrato gerado para este cartão.</p> : (
        <ul className="fx-historico">
          {contratos.map((c) => (
            <li key={c.id}>
              <Pilula tom={SITUACAO[c.situacao]?.tom ?? 'suave'}>{SITUACAO[c.situacao]?.rotulo ?? c.situacao}</Pilula>
              {c.simulado && <Pilula tom="suave">simulado</Pilula>}
              <small> gerado em {quando(c.criado_em)}{c.situacao !== 'enviado' ? ` · atualizado em ${quando(c.atualizado_em)}` : ''}</small>
              {c.documento_id && <> · <a href={`/api/documentos/${c.documento_id}/download`} target="_blank" rel="noreferrer">PDF assinado</a></>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
