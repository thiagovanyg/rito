// Registrar o que o cliente pagou. Contrato com parcelas: escolhe-se a parcela; sem escolher, vale a mais antiga em aberto.
import { useEffect, useState } from 'react';
import { honorariosApi, type Honorario } from '../../lib/api';
import { lerReais, reaisParaCampo } from '../../lib/api-faturamento';
import { hojeIso } from '../../lib/format';
import { emAberto } from '../../lib/parcelas';
import { Campo, Chips, dataBr, Modal, reais } from '../../ui/kit';
import { ErroForm, exigir, FORMA, Rodape, useForm, type Feito } from './form';

const FORMAS = ['pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro'] as const;

export function FormRecebimento({ contratos, contratoId, parcelaId, onFechar, onFeito }: {
  contratos: Honorario[]; contratoId?: number; parcelaId?: number; onFechar: () => void; onFeito: Feito;
}) {
  const [id, setId] = useState(contratoId ? String(contratoId) : '');
  const sel = contratos.find((c) => String(c.id) === id);
  const [parcela, setParcela] = useState(parcelaId ? String(parcelaId) : '');
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeIso());
  const [forma, setForma] = useState<(typeof FORMAS)[number]>('pix');
  const f = useForm(onFeito);
  const abertas = sel ? emAberto(sel) : [];
  const alvo = abertas.find((p) => String(p.id) === parcela) ?? abertas[0];
  const sugestao = alvo ? alvo.falta_centavos : sel?.em_aberto_centavos;
  // sem valor combinado (êxito) ou sem acesso a valores: não há o que sugerir
  useEffect(() => { setValor(sugestao ? reaisParaCampo(sugestao) : ''); }, [id, alvo?.id, sugestao]);
  const digitado = lerReais(valor);
  return (
    <Modal titulo="Registrar recebimento" sub="Dinheiro que o cliente pagou." onFechar={onFechar}>
      {contratos.length === 0 ? <div className="k-vazio">Nenhum contrato em aberto. Cadastre um contrato primeiro.</div> : (
        <form className="k-form" onSubmit={f.enviar(async () => {
          exigir(sel, 'Escolha o contrato.');
          const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor recebido.');
          await honorariosApi.registrarPagamento(sel!.id, { valor_centavos: v!, data_pagamento: data, forma, parcela_id: alvo?.id });
          return `Recebimento de ${reais(v!)} registrado.`;
        })}>
          <Campo rotulo="Contrato">
            <select className="k-input" value={id} onChange={(e) => { setId(e.target.value); setParcela(''); }}>
              <option value="">Escolha o contrato…</option>
              {contratos.map((c) => <option key={c.id} value={c.id}>{c.cliente_nome} — {c.descricao}{c.em_aberto_centavos ? ` (falta ${reais(c.em_aberto_centavos)})` : c.modalidade === 'exito' ? ' (êxito)' : ''}</option>)}
            </select>
          </Campo>
          {alvo && (
            <Campo rotulo="Qual parcela">
              <select className="k-input" value={String(alvo.id)} onChange={(e) => setParcela(e.target.value)}>
                {abertas.map((p) => (
                  <option key={p.id} value={p.id}>{p.ordem}ª de {sel!.parcelas}{p.vencimento ? ` · vence ${dataBr(p.vencimento)}` : ''}{p.falta_centavos ? ` · falta ${reais(p.falta_centavos)}` : ''}{p.situacao === 'atrasada' ? ' · atrasada' : ''}</option>
                ))}
              </select>
            </Campo>
          )}
          <div className="k-form k-form-2">
            <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
            <Campo rotulo="Data"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          </div>
          {alvo && abertas.length > 1 && !!alvo.falta_centavos && digitado !== null && digitado > alvo.falta_centavos && (
            <p className="k-suave text-[13px]">O que passar desta parcela abate a mais antiga em aberto.</p>
          )}
          <Chips valor={forma} onChange={setForma} opcoes={FORMAS.map((x) => ({ id: x, rotulo: FORMA[x] }))} />
          <ErroForm erro={f.erro} />
          <Rodape salvando={f.salvando} rotulo="Registrar" onFechar={onFechar} />
        </form>
      )}
    </Modal>
  );
}
