// Achar um processo digitando. A tela já tem os mais recentes; num escritório com mais do que isso, a busca também
// pergunta ao servidor, que olha todos.
import { useEffect, useState } from 'react';
import { LIMITE_DAS_LISTAS, processosApi, type ProcessoResumo } from './api';
import { combina } from './combina-processo';

/** `procurando`: o servidor ainda não respondeu (não é hora de dizer "nenhum" nem de escolher por Enter) */
export function useBuscaDeProcessos(processos: ProcessoResumo[], busca: string, porEquipe = false) {
  const t = busca.trim();
  const incompleta = processos.length >= LIMITE_DAS_LISTAS;
  const [doServidor, setDoServidor] = useState<{ busca: string; processos: ProcessoResumo[]; falhou?: boolean } | null>(null);
  useEffect(() => {
    if (!incompleta || !t) return;
    let vivo = true;
    const espera = window.setTimeout(() => {
      processosApi.listar(t, { porEquipe })
        .then((r) => { if (vivo) setDoServidor({ busca: t, processos: r.processos }); })
        .catch(() => { if (vivo) setDoServidor({ busca: t, processos: [], falhou: true }); });
    }, 300);
    return () => { vivo = false; window.clearTimeout(espera); };
  }, [incompleta, t, porEquipe]);

  const daqui = processos.filter((p) => combina(p, t));
  const respondeu = doServidor?.busca === t ? doServidor : null;
  const ids = new Set(daqui.map((p) => p.id));
  return {
    achados: t && incompleta && respondeu ? [...daqui, ...respondeu.processos.filter((p) => !ids.has(p.id))] : daqui,
    procurando: !!t && incompleta && !respondeu,
    falhou: !!t && incompleta && !!respondeu?.falhou,
    incompleta,
  };
}
