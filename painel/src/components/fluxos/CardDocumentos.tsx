// Documentos pedidos ao cliente na Ativação (E10): o que falta e o que já chegou. Os arquivos em si ficam na aba Arquivos.
import { useCallback, useEffect, useState } from 'react';
import { ativacaoApi, type DocumentoPedido } from '../../lib/api-crm';
import { mensagem } from './Modais';
import { Blocos } from '../../ui/kit';

export function CardDocumentos({ cardId, onMudou }: { cardId: number; onMudou: () => void }) {
  const [docs, setDocs] = useState<DocumentoPedido[] | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    try { setDocs((await ativacaoApi.documentos(cardId)).documentos); } catch (e) { setErro(mensagem(e)); }
  }, [cardId]);
  useEffect(() => { void carregar(); }, [carregar]);
  async function marcar(d: DocumentoPedido, recebido: boolean) {
    setErro('');
    try { setDocs((await ativacaoApi.marcar(cardId, d.id, recebido)).documentos); onMudou(); } catch (e) { setErro(mensagem(e)); }
  }
  if (!docs) return erro ? <div className="k-modal-erro" role="alert">{erro}</div> : <Blocos linhas={3} />;
  const faltam = docs.filter((d) => !d.recebido).length;
  return (
    <div className="fx-secao k-form">
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {docs.length === 0 ? <p className="fx-dica">Nenhum documento pedido. A lista nasce sozinha quando o contrato é assinado (Integrações › CRM e contratos › Ativação). Anexe os arquivos que chegarem na aba Arquivos.</p> : (
        <>
          <p className="fx-dica">{faltam === 0 ? 'Todos os documentos chegaram.' : `Faltam ${faltam} de ${docs.length}. Anexe o arquivo na aba Arquivos e marque aqui.`}</p>
          <ul className="fx-checklist" style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 6 }}>
            {docs.map((d) => (
              <li key={d.id}><label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={d.recebido} onChange={(e) => void marcar(d, e.target.checked)} />{d.nome}</label></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
