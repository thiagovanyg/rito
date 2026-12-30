// Ficha do cliente: grupo "Arquivos" (os documentos guardados no Rito) com Pasta no Drive e envio de um ou vários.
import { useCallback, useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { arquivosApi, type DocumentoArquivo } from '../lib/api';
import { dataBr, Grupo } from '../ui/kit';
import { EnviarAoDrive, PastaNoDrive, SeloDrive, useEstadoDrive } from './EnviarAoDrive';

export function ArquivosDoCliente({ clienteId, nome }: { clienteId: number; nome: string }) {
  const [docs, setDocs] = useState<DocumentoArquivo[] | null>(null);
  const estado = useEstadoDrive();
  const carregar = useCallback(async () => {
    try { setDocs((await arquivosApi.listar(clienteId)).documentos); } catch { setDocs([]); }
  }, [clienteId]);
  useEffect(() => { void carregar(); }, [carregar]);
  if (!docs) return null;
  return (
    <Grupo icone={FileText} titulo="Arquivos" extra={<>
      <PastaNoDrive alvo={{ cliente_id: clienteId }} />
      <EnviarAoDrive docs={docs} onFeito={() => void carregar()} destino={`Os arquivos vão para a pasta do cliente ${nome} (os de processo, para a pasta do processo).`} />
    </>}>
      {docs.length ? (
        <div className="k-lista">
          {docs.map((d) => (
            <div key={d.id} className="k-linha">
              <span className="k-linha-corpo"><b><a href={arquivosApi.urlDownload(d.id)}>{d.titulo}</a></b><small>{d.numero_cnj ? `${d.numero_cnj} · ` : ''}{d.nome_arquivo} · {dataBr(d.criado_em)}</small></span>
              {estado?.ligado && d.no_drive && <SeloDrive link={d.drive_link} />}
            </div>
          ))}
        </div>
      ) : <div className="k-lista"><div className="k-vazio">Nenhum arquivo guardado.</div></div>}
    </Grupo>
  );
}
