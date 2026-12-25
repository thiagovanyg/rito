// As parcelas dentro do contrato: receber, mudar data ou valor, acrescentar meses e encerrar daqui para a frente.
import { useState } from 'react';
import { CalendarPlus, CalendarX2, Pencil, Plus } from 'lucide-react';
import { honorariosApi, type Cobranca, type Honorario } from '../../lib/api';
import { lerReais, reaisParaCampo } from '../../lib/api-faturamento';
import { hojeIso } from '../../lib/format';
import { emAberto } from '../../lib/parcelas';
import { Botao, Campo, dataBr, Modal, Pilula, reais } from '../../ui/kit';
import { ErroForm, exigir, Rodape, useForm, type Feito } from './form';

const SITUACAO: Record<Cobranca['situacao'], { rotulo: string; tom: 'ok' | 'urgente' | 'azul' | 'suave' }> = {
  paga: { rotulo: 'Paga', tom: 'ok' }, atrasada: { rotulo: 'Atrasada', tom: 'urgente' }, aberta: { rotulo: 'A receber', tom: 'azul' }, cancelada: { rotulo: 'Cancelada', tom: 'suave' },
};
const quantia = (v: number | null) => (v === null || v === undefined ? '—' : reais(v));

export function Parcelas({ contrato: h, recebe, edita, onReceber, onFeito }: {
  contrato: Honorario; recebe: boolean; edita: boolean; onReceber: (parcelaId: number) => void; onFeito: Feito;
}) {
  const [mudando, setMudando] = useState<Cobranca | null>(null);
  const [janela, setJanela] = useState<'meses' | 'encerrar' | null>(null);
  const lista = h.cobrancas || [];
  const abertas = emAberto(h);
  const feito: Feito = async (msg) => { setMudando(null); setJanela(null); await onFeito(msg); };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="text-[13px] k-suave flex-1">{h.modalidade === 'mensal' ? 'Meses' : 'Parcelas'}: {lista.filter((p) => p.situacao === 'paga').length} de {lista.length} pagas</span>
        {edita && h.modalidade === 'mensal' && h.situacao !== 'cancelado' && <Botao icone={CalendarPlus} onClick={() => setJanela('meses')}>Acrescentar meses</Botao>}
        {edita && abertas.length > 0 && <Botao icone={CalendarX2} onClick={() => setJanela('encerrar')}>Encerrar</Botao>}
      </div>
      <div className="k-lista max-h-[300px] overflow-y-auto">
        {lista.map((p) => (
          <div key={p.id} className="k-linha">
            <span className="k-linha-corpo">
              <b className="tabular-nums">{p.ordem}ª · {p.vencimento ? dataBr(p.vencimento) : 'sem data'}</b>
              <small className="tabular-nums">{quantia(p.valor_centavos)}{p.pago_centavos > 0 && p.falta_centavos > 0 ? ` · falta ${reais(p.falta_centavos)}` : ''}</small>
            </span>
            <Pilula tom={SITUACAO[p.situacao].tom}>{SITUACAO[p.situacao].rotulo}</Pilula>
            {(p.situacao === 'aberta' || p.situacao === 'atrasada') && (<>
              {edita && <button type="button" className="sl-icone-btn k-icone-borda" title="Mudar data ou valor" aria-label={`Mudar data ou valor da ${p.ordem}ª parcela`} onClick={() => setMudando(p)}><Pencil className="w-3.5 h-3.5" /></button>}
              {recebe && <button type="button" className="sl-btn-escuro sl-btn-mini" aria-label={`Receber a ${p.ordem}ª parcela`} onClick={() => onReceber(p.id)}><Plus className="w-3.5 h-3.5" /> Receber</button>}
            </>)}
          </div>
        ))}
      </div>
      {mudando && <FormParcela h={h} p={mudando} onFechar={() => setMudando(null)} onFeito={feito} />}
      {janela === 'meses' && <FormMeses h={h} onFechar={() => setJanela(null)} onFeito={feito} />}
      {janela === 'encerrar' && <FormEncerrar h={h} onFechar={() => setJanela(null)} onFeito={feito} />}
    </div>
  );
}

function FormParcela({ h, p, onFechar, onFeito }: { h: Honorario; p: Cobranca; onFechar: () => void; onFeito: Feito }) {
  const [data, setData] = useState(p.vencimento || '');
  const [valor, setValor] = useState(reaisParaCampo(p.valor_centavos));
  const f = useForm(onFeito);
  return (
    <Modal titulo={`Mudar a ${p.ordem}ª parcela`} sub={h.descricao} onFechar={onFechar} largura={460}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor.');
        await honorariosApi.mudarParcela(h.id, p.id, { ...(v !== p.valor_centavos ? { valor_centavos: v! } : {}), ...(data && data !== p.vencimento ? { vencimento: data } : {}) });
        return 'Parcela alterada.';
      })}>
        <div className="k-form k-form-2">
          <Campo rotulo="Vencimento"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
        </div>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Salvar" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormMeses({ h, onFechar, onFeito }: { h: Honorario; onFechar: () => void; onFeito: Feito }) {
  const ultima = [...(h.cobrancas || [])].sort((a, b) => (a.vencimento ?? '').localeCompare(b.vencimento ?? '')).at(-1);
  const [meses, setMeses] = useState('');
  const [valor, setValor] = useState(reaisParaCampo(ultima?.valor_centavos));
  const f = useForm(onFeito);
  return (
    <Modal titulo="Acrescentar meses" sub={`O contrato vai hoje até ${dataBr(ultima?.vencimento)}. Os novos meses começam no seguinte.`} onFechar={onFechar} largura={460}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        const n = Number(meses); exigir(Number.isInteger(n) && n > 0, 'Informe quantos meses.');
        const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor por mês.');
        await honorariosApi.acrescentarMeses(h.id, { meses: n, valor_centavos: v! });
        return n === 1 ? 'Um mês acrescentado.' : `${n} meses acrescentados.`;
      })}>
        <div className="k-form k-form-2">
          <Campo rotulo="Quantos meses"><input className="k-input" inputMode="numeric" value={meses} onChange={(e) => setMeses(e.target.value)} placeholder="Ex.: 12" /></Campo>
          <Campo rotulo="Valor por mês (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
        </div>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Acrescentar" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormEncerrar({ h, onFechar, onFeito }: { h: Honorario; onFechar: () => void; onFeito: Feito }) {
  const [de, setDe] = useState(hojeIso());
  const f = useForm(onFeito);
  // o que já recebeu alguma coisa fica, mesmo que falte uma parte
  const saem = emAberto(h).filter((p) => p.pago_centavos === 0 && (!p.vencimento || p.vencimento >= de));
  const vencidas = emAberto(h).filter((p) => p.situacao === 'atrasada' && !saem.includes(p)).length;
  const soma = saem.reduce((s, p) => s + p.falta_centavos, 0);
  return (
    <Modal titulo="Encerrar o contrato" sub="Tira as cobranças que ainda não foram pagas, daqui para a frente." onFechar={onFechar} largura={460}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(de, 'Informe a data.'); exigir(saem.length, 'Não há cobrança a tirar a partir dessa data.');
        await honorariosApi.encerrar(h.id, { a_partir_de: de });
        return saem.length === 1 ? 'Uma cobrança retirada.' : `${saem.length} cobranças retiradas.`;
      })}>
        <Campo rotulo="Tirar as que vencem a partir de"><input className="k-input" type="date" value={de} onChange={(e) => setDe(e.target.value)} /></Campo>
        <p className="text-[13.5px]">
          {saem.length ? <>Saem <b>{saem.length === 1 ? '1 cobrança' : `${saem.length} cobranças`}</b>{soma ? `, no total de ${reais(soma)}` : ''}. O que já foi recebido fica.</> : 'Nenhuma cobrança em aberto a partir dessa data.'}
          {vencidas > 0 && ` ${vencidas === 1 ? 'A vencida continua' : `As ${vencidas} vencidas continuam`} a receber.`}
        </p>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Encerrar" onFechar={onFechar} desabilitado={!saem.length} />
      </form>
    </Modal>
  );
}
