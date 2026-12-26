// A escolha do caso, igual em despesa, horas e fatura.
import { useEffect, useState } from 'react';
import { horasApi, type CasoParaLancar } from '../../lib/api-faturamento';
import { Campo } from '../../ui/kit';

// eslint-disable-next-line react-refresh/only-export-components
export function useCasos() {
  const [casos, setCasos] = useState<CasoParaLancar[] | null>([]); // nulo: não carregou
  useEffect(() => { horasApi.casos().then((r) => setCasos(r.casos)).catch(() => setCasos(null)); }, []);
  return casos;
}
export function SeletorCaso({ casos, valor, onChange }: { casos: CasoParaLancar[] | null; valor: string; onChange: (v: string) => void }) {
  return (
    <Campo rotulo="Caso">
      <select className="k-input" value={valor} onChange={(e) => onChange(e.target.value)}>
        <option value="">{casos ? 'Escolha o caso…' : 'Não consegui carregar os casos. Feche e abra de novo.'}</option>
        {(casos || []).map((c) => <option key={c.id} value={c.id}>{c.cliente_nome} — {c.titulo}{c.codigo ? ` (${c.codigo})` : ''}</option>)}
      </select>
    </Campo>
  );
}
