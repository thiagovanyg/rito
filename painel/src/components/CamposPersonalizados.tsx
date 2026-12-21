// Campos personalizados de um cliente ou de um processo (E09): mostra e edita os valores dos campos que o escritório criou.
// Quem não vê valores em R$ não recebe os campos de moeda (a API cuida disso). Processo só advogado edita; cliente, quem edita clientes.
import { useCallback, useEffect, useState } from 'react';
import { basesApi, type AlvoBase } from '../lib/api-bases';
import type { CampoFluxo, Valores } from '../lib/api-fluxos';
import { mostrarValor } from '../lib/fluxos';
import { Botao, Grupo } from '../ui/kit';
import { EntradaCampo, paraRascunho } from './fluxos/CamposFormulario';

const SEM_TELA = ['arquivo', 'vinculo_cliente', 'vinculo_processo', 'vinculo_caso', 'responsavel'];

export function CamposPersonalizados({ alvo, id, podeEditar, comoGrupo = true }: { alvo: AlvoBase; id: number; podeEditar: boolean; comoGrupo?: boolean }) {
  const [campos, setCampos] = useState<CampoFluxo[]>([]);
  const [valores, setValores] = useState<Valores>({});
  const [rascunho, setRascunho] = useState<Valores | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [c, v] = await Promise.all([basesApi.campos(alvo), basesApi.valores(alvo, id)]);
      setCampos(c.campos.filter((x) => !SEM_TELA.includes(x.tipo)));
      setValores(v.valores);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
  }, [alvo, id]);
  useEffect(() => { setRascunho(null); void carregar(); }, [carregar]);

  if (!campos.length && !erro) return null;

  const salvar = async () => {
    if (!rascunho) return;
    setOcupado(true); setErro('');
    try {
      const mudou: Valores = {};
      for (const c of campos) {
        const novo = rascunho[c.chave];
        const antigo = paraRascunho(valores, campos)[c.chave];
        if (JSON.stringify(novo ?? '') !== JSON.stringify(antigo ?? '')) mudou[c.chave] = novo ?? '';
      }
      if (Object.keys(mudou).length) setValores((await basesApi.salvarValores(alvo, id, mudou)).valores);
      setRascunho(null);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.'); } finally { setOcupado(false); }
  };

  const corpo = (
    <div className="space-y-3">
      {erro && <div className="k-aviso" data-tom="urgente">{erro}</div>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {campos.map((c) => (
          <div key={c.id} className={c.tipo === 'texto_longo' ? 'sm:col-span-2' : ''}>
            <div className="text-xs font-medium text-neutral-600 mb-1">{c.rotulo}</div>
            {rascunho
              ? <EntradaCampo campo={c} valor={rascunho[c.chave]} pessoas={[]} onChange={(v) => setRascunho({ ...rascunho, [c.chave]: v })} />
              : <div className="text-sm whitespace-pre-wrap break-words">{mostrarValor(c, valores[c.chave])}</div>}
          </div>
        ))}
      </div>
      {podeEditar && (rascunho ? (
        <div className="flex gap-2">
          <Botao escuro onClick={() => void salvar()} disabled={ocupado}>Salvar</Botao>
          <Botao onClick={() => setRascunho(null)} disabled={ocupado}>Cancelar</Botao>
        </div>
      ) : <Botao onClick={() => setRascunho(paraRascunho(valores, campos))}>Editar campos</Botao>)}
    </div>
  );
  return comoGrupo ? <Grupo titulo="Dados do escritório">{corpo}</Grupo> : corpo;
}
