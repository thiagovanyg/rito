// Lançar e corrigir despesa: o mesmo formulário. O caso não muda depois de lançada (a API não permite).
import { useEffect, useRef, useState } from 'react';
import { arquivosApi, type SessaoRito } from '../../lib/api';
import { despesasApi, lerReais, tiposDespesaApi, type Despesa, type TipoDespesa } from '../../lib/api-faturamento';
import { hojeIso } from '../../lib/format';
import { cargoPode } from '../../lib/permissoes';
import { Campo, Chips, Modal } from '../../ui/kit';
import { arquivoEmBase64 } from '../fluxos/CamposFormulario';
import { ErroForm, exigir, Rodape, useForm, type Feito } from './form';
import { SeletorCaso, useCasos } from './SeletorCaso';

// eslint-disable-next-line react-refresh/only-export-components
export const TIPOS_COMPROVANTE = '.pdf,.png,.jpg,.jpeg,.webp';
/** guarda o arquivo nos Documentos do cliente e devolve o número dele */
// eslint-disable-next-line react-refresh/only-export-components
export async function enviarComprovante(arquivo: File, clienteId: number): Promise<number> {
  const r = await arquivosApi.enviar({
    cliente_id: clienteId, titulo: `Comprovante de despesa: ${arquivo.name}`.slice(0, 200), nome_arquivo: arquivo.name, conteudo_base64: await arquivoEmBase64(arquivo),
  });
  return r.documento.id;
}

export function FormDespesa({ sessao, casoId, processoId, despesa, onFechar, onFeito, onSalva }: {
  sessao: SessaoRito; casoId?: number; processoId?: number | null; onFechar: () => void; onFeito: Feito;
  /** corrigir esta despesa, em vez de lançar outra */
  despesa?: Despesa; onSalva?: (d: Despesa) => void;
}) {
  const casos = useCasos();
  const [tipos, setTipos] = useState<TipoDespesa[] | null>([]); // nulo: não carregou
  const [caso, setCaso] = useState(casoId ? String(casoId) : '');
  const [tipo, setTipo] = useState(despesa?.tipo_despesa_id ? String(despesa.tipo_despesa_id) : '');
  const [descricao, setDescricao] = useState(despesa?.descricao ?? '');
  // sem "ver valores" no cargo, a API manda o valor vazio: em branco aqui quer dizer "não mudar"
  const semValor = !!despesa && despesa.valor_centavos == null;
  const [valor, setValor] = useState(despesa && !semValor ? (despesa.valor_centavos / 100).toFixed(2).replace('.', ',') : '');
  const [data, setData] = useState(despesa ? despesa.data.slice(0, 10) : hojeIso());
  const [reembolsavel, setReembolsavel] = useState(despesa?.reembolsavel ?? true);
  const [pagoPor, setPagoPor] = useState<'escritorio' | 'profissional'>(despesa?.pago_por ?? 'escritorio');
  const [arquivo, setArquivo] = useState<File | null>(null);
  // já enviado: se o lançamento falhar, a nova tentativa não guarda o arquivo duas vezes
  const enviado = useRef<{ arquivo: File; cliente: number; id: number } | null>(null);
  const f = useForm(onFeito);
  useEffect(() => { tiposDespesaApi.listar().then((r) => setTipos(r.tipos.filter((x) => x.ativo))).catch(() => setTipos(null)); }, []);
  const tipoSaiu = despesa?.tipo_despesa_id && !(tipos || []).some((x) => x.id === despesa.tipo_despesa_id);
  const deOutro = despesa && despesa.usuario_id !== sessao.usuario.id;

  async function comprovante(): Promise<number | null> {
    if (!arquivo) return null;
    const cliente = casos?.find((c) => c.id === Number(caso))?.cliente_id;
    exigir(cliente, 'Escolha o caso de novo: não achei o cliente dele para guardar o comprovante.');
    if (enviado.current?.arquivo === arquivo && enviado.current.cliente === cliente) return enviado.current.id;
    try {
      const id = await enviarComprovante(arquivo, cliente!);
      enviado.current = { arquivo, cliente: cliente!, id };
      return id;
    } catch (e) {
      throw new Error(`A despesa não foi lançada, porque o comprovante não foi enviado: ${e instanceof Error ? e.message : 'falha no envio.'} Tente de novo ou tire o arquivo.`);
    }
  }

  return (
    <Modal titulo={despesa ? 'Corrigir despesa' : 'Lançar despesa'} sub={despesa ? `${despesa.cliente_nome} · ${despesa.caso_titulo}` : 'Custas, cartório, deslocamento… Vai para aprovação.'} onFechar={onFechar} largura={600}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        if (!despesa) exigir(caso, 'Escolha o caso.');
        exigir(descricao.trim(), 'Descreva a despesa.');
        const v = lerReais(valor); const manter = semValor && !valor.trim();
        exigir(manter || (v != null && v > 0), 'Informe o valor.');
        exigir(data, 'Informe a data.');
        const dados = { tipo_despesa_id: tipo ? Number(tipo) : null, descricao: descricao.trim(), data, reembolsavel, pago_por: pagoPor };
        if (despesa) {
          const r = await despesasApi.editar(despesa.id, { ...dados, ...(manter ? {} : { valor_centavos: v! }) });
          onSalva?.(r.despesa);
          return 'Despesa corrigida.';
        }
        await despesasApi.criar({ caso_id: Number(caso), processo_id: processoId ?? null, valor_centavos: v!, ...dados, comprovante_id: await comprovante() });
        return arquivo ? 'Despesa lançada, com o comprovante.' : 'Despesa lançada.';
      })}>
        {despesa ? <p className="k-suave text-[13px]">O caso não muda aqui. Se ele estiver errado, exclua a despesa e lance de novo.</p>
          : <SeletorCaso casos={casos} valor={caso} onChange={setCaso} />}
        <div className="k-form k-form-2">
          <Campo rotulo="Tipo">
            <select className="k-input" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Sem tipo</option>
              {!tipos && <option value="" disabled>Não consegui carregar os tipos. Feche e abra de novo.</option>}
              {tipoSaiu && <option value={despesa!.tipo_despesa_id!}>{despesa!.tipo_despesa_nome || 'Tipo atual'}</option>}
              {(tipos || []).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Data"><input className="k-input" type="date" max={hojeIso()} value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          <Campo rotulo="Descrição"><input className="k-input" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Guia de custas iniciais" /></Campo>
          <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder={semValor ? 'em branco, não muda' : '0,00'} /></Campo>
        </div>
        <Chips valor={pagoPor} onChange={setPagoPor} opcoes={[{ id: 'escritorio', rotulo: 'Pago pelo escritório' }, { id: 'profissional', rotulo: deOutro ? `Pago por ${despesa.usuario_nome}` : 'Paguei do meu bolso' }]} />
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={reembolsavel} onChange={(e) => setReembolsavel(e.target.checked)} /> Cobrar do cliente na fatura</label>
        {!despesa && cargoPode(sessao, 'documentos', 'criar') && (
          <Campo rotulo="Comprovante (se tiver)">
            <input className="k-arquivo" type="file" accept={TIPOS_COMPROVANTE} onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
            <small className="k-suave text-[13px]">PDF ou imagem de até 5 MB. Fica nos Documentos do cliente.</small>
          </Campo>
        )}
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo={despesa ? 'Salvar' : 'Lançar despesa'} onFechar={onFechar} />
      </form>
    </Modal>
  );
}
