// Novo contrato de honorários. Aberto pelo Financeiro ou pela tela do processo: é o mesmo contrato, guardado num lugar só.
import { useEffect, useState } from 'react';
import { clientesApi, honorariosApi, processosApi, type ProcessoResumo } from '../../lib/api';
import { lerReais } from '../../lib/api-faturamento';
import { datasMensais } from '../../lib/parcelas';
import { Campo, Chips, dataBr, Modal, reais } from '../../ui/kit';
import { ErroForm, exigir, Rodape, useForm, type Feito } from './form';

type Modalidade = 'fixo' | 'parcelado' | 'mensal' | 'exito';
interface Pessoa { id: number; nome: string }

export const lerPercentual = (s: string) => Number(s.replace('%', '').replace(',', '.').trim());

export function FormContrato({ onFechar, onFeito, processo }: {
  onFechar: () => void; onFeito: Feito;
  /** aberto na tela do processo: já vem ligado a ele, e quem paga é um dos clientes dele */
  processo?: { id: number; numero: string; clientes: Pessoa[] };
}) {
  const doProcesso = processo?.clientes.length ? processo.clientes : null;
  const [clientes, setClientes] = useState<Pessoa[] | null>(doProcesso ?? []); // nulo: não carregou
  const [cliente, setCliente] = useState(doProcesso?.length === 1 ? String(doProcesso[0].id) : '');
  const [descricao, setDescricao] = useState(processo ? 'Honorários contratuais' : '');
  const [modalidade, setModalidade] = useState<Modalidade>(processo ? 'exito' : 'fixo');
  const [valor, setValor] = useState('');
  const [parcelas, setParcelas] = useState('');
  const [percentual, setPercentual] = useState('');
  const [vencimento, setVencimento] = useState('');
  const [processoId, setProcessoId] = useState('');
  const [processos, setProcessos] = useState<ProcessoResumo[] | null>([]); // nulo: não carregou
  const f = useForm(onFeito);
  const temProcesso = !!processo;
  useEffect(() => {
    if (temProcesso) return undefined;
    setProcessoId(''); setProcessos([]);
    if (!cliente) return undefined;
    let vivo = true;
    processosApi.doCliente(Number(cliente)).then((r) => { if (vivo) setProcessos(r.processos); }).catch(() => { if (vivo) setProcessos(null); });
    return () => { vivo = false; };
  }, [cliente, temProcesso]);
  const buscarClientes = !doProcesso;
  useEffect(() => {
    if (buscarClientes) clientesApi.listar('', 'ativos', 500).then((r) => setClientes(r.clientes)).catch(() => setClientes(null));
  }, [buscarClientes]);

  const mensal = modalidade === 'mensal';
  const exito = modalidade === 'exito';
  const qtd = Number(parcelas);
  const qtdValida = Number.isInteger(qtd) && qtd >= 1 && qtd <= 120;
  const porMes = lerReais(valor);
  const datas = mensal && vencimento && qtdValida ? datasMensais(vencimento, qtd) : null;

  return (
    <Modal titulo="Novo contrato de honorários" sub={processo ? `Processo ${processo.numero}` : 'O que foi combinado com o cliente.'} onFechar={onFechar} largura={600}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(cliente, 'Escolha o cliente.');
        exigir(descricao.trim(), 'Descreva o contrato.');
        const v = exito && !valor.trim() ? 0 : lerReais(valor);
        exigir(v != null && (exito || v > 0), mensal ? 'Informe o valor de cada mês.' : 'Informe o valor combinado.');
        const pct = exito && percentual.trim() ? lerPercentual(percentual) : undefined;
        exigir(pct === undefined || (pct > 0 && pct <= 100), 'O percentual de êxito vai de 0 a 100.');
        exigir(!exito || v! > 0 || pct, 'Informe o percentual de êxito.');
        if (mensal || modalidade === 'parcelado') exigir(qtdValida, mensal ? 'Informe por quantos meses (de 1 a 120).' : 'Informe em quantas parcelas (de 1 a 120).');
        exigir(!mensal || vencimento, 'Informe o primeiro vencimento.');
        await honorariosApi.criar({
          cliente_id: Number(cliente), processo_id: processo?.id ?? (processoId ? Number(processoId) : undefined), descricao: descricao.trim(), modalidade,
          ...(mensal ? { valor_parcela_centavos: v! } : { valor_total_centavos: v! }),
          parcelas: mensal || modalidade === 'parcelado' ? qtd : undefined, percentual_exito: pct, vencimento: vencimento || undefined,
        });
        return mensal ? `Contrato cadastrado, com ${qtd} ${qtd === 1 ? 'cobrança' : 'cobranças'} a receber.` : 'Contrato cadastrado.';
      })}>
        <Campo rotulo={doProcesso && doProcesso.length > 1 ? 'Quem paga' : 'Cliente'}>
          <select className="k-input" value={cliente} onChange={(e) => setCliente(e.target.value)}>
            <option value="">Escolha o cliente…</option>
            {!clientes && <option value="" disabled>Não consegui carregar os clientes. Feche e abra de novo.</option>}
            {(clientes || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        {!processo && cliente && (
          <Campo rotulo="Processo (opcional)">
            <select className="k-input" value={processoId} onChange={(e) => setProcessoId(e.target.value)}>
              <option value="">Sem processo</option>
              {!processos && <option value="" disabled>Não consegui carregar os processos. Feche e abra de novo.</option>}
              {(processos || []).map((p) => <option key={p.id} value={p.id}>{p.numero_cnj}{p.classe ? ` · ${p.classe}` : ''}</option>)}
            </select>
          </Campo>
        )}
        <Campo rotulo="Descrição"><input className="k-input" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Consultoria mensal, ação revisional" /></Campo>
        <Chips valor={modalidade} onChange={setModalidade} opcoes={[{ id: 'fixo', rotulo: 'Fixo' }, { id: 'parcelado', rotulo: 'Parcelado' }, { id: 'mensal', rotulo: 'Mensal' }, { id: 'exito', rotulo: 'Êxito' }]} />
        <div className="k-form k-form-2">
          {exito && <Campo rotulo="Percentual de êxito (%)"><input className="k-input" inputMode="decimal" value={percentual} onChange={(e) => setPercentual(e.target.value)} placeholder="Ex.: 30" /></Campo>}
          <Campo rotulo={exito ? 'Valor fixo, ganhando ou não (opcional)' : mensal ? 'Valor por mês (R$)' : 'Valor combinado (R$)'}><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Campo>
          {(mensal || modalidade === 'parcelado') && <Campo rotulo={mensal ? 'Por quantos meses' : 'Parcelas'}><input className="k-input" inputMode="numeric" value={parcelas} onChange={(e) => setParcelas(e.target.value)} placeholder={mensal ? 'Ex.: 12' : 'Ex.: 3'} /></Campo>}
          <Campo rotulo={mensal || modalidade === 'parcelado' ? '1º vencimento' : exito ? 'Vencimento do valor fixo' : 'Vencimento'}><input className="k-input" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
        </div>
        {datas && (
          <p className="k-suave text-[13px]">
            {datas.length === 1 ? 'Uma cobrança' : `${datas.length} cobranças`}{porMes ? ` de ${reais(porMes)}, ${reais(porMes * datas.length)} no total` : ''}:{' '}
            {datas.length <= 4 ? datas.map(dataBr).join(', ') : `${datas.slice(0, 3).map(dataBr).join(', ')} … ${dataBr(datas.at(-1))}`}.
          </p>
        )}
        {exito && <p className="k-suave text-[13px]">{processo ? 'O êxito possível é o percentual sobre o valor da causa.' : 'Para o êxito entrar na estimativa, ligue o processo e preencha o valor da causa na tela dele.'}</p>}
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Cadastrar contrato" onFechar={onFechar} />
      </form>
    </Modal>
  );
}
