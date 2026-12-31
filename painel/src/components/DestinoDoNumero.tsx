// "Contatos novos deste número" (WhatsApp, etapa 8): quadro, fase e se o cartão nasce sozinho, por número. Sem escolha própria,
// vale o destino geral (Configurações › CRM e contratos). No número pessoal é só a sugestão do "Criar cartão".
import type { DestinoNumero } from '../lib/api';
import type { FluxoComFases } from '../lib/api-fluxos';
import { Campo } from '../ui/kit';

export interface EscolhaDestino { fluxo_id: number; fase_id: number; auto: boolean | null }
export const escolhaDe = (d?: DestinoNumero): EscolhaDestino => ({ fluxo_id: d?.fluxo_id ?? 0, fase_id: d?.fase_id ?? 0, auto: d?.auto ?? null });
export const mudouDestino = (a: EscolhaDestino, b: EscolhaDestino) => a.fluxo_id !== b.fluxo_id || a.fase_id !== b.fase_id || a.auto !== b.auto;
export const corpoDestino = (e: EscolhaDestino, pessoal: boolean) => ({ fluxo_id: e.fluxo_id || null, fase_id: e.fase_id || null, ...(pessoal ? {} : { auto: e.auto }) });

/** A frase que resume o destino, na lista de números. */
export function fraseDoDestino(d: DestinoNumero, pessoal: boolean) {
  if (pessoal) return d.onde ? <>Cartão só pelo botão. Sugestão: <b>{d.onde}</b></> : <>Cartão só pelo botão.</>;
  if (d.cria && d.onde) return <>Contatos novos entram em: <b>{d.onde}</b>{!d.proprio && ' (destino geral)'}</>;
  return <>Contato novo não vira cartão sozinho.</>;
}

const OPCOES: Array<[boolean | null, string]> = [[null, 'Usar o geral'], [true, 'Sim'], [false, 'Não']];

export function DestinoDoNumero({ valor, onChange, pessoal, fluxos, atual }: {
  valor: EscolhaDestino; onChange: (v: EscolhaDestino) => void; pessoal: boolean; fluxos: FluxoComFases[]; atual?: DestinoNumero;
}) {
  const fluxo = fluxos.find((f) => f.id === valor.fluxo_id);
  const fases = fluxo?.fases.filter((f) => f.ativo && !f.exige) ?? [];
  const geral = atual?.geral;
  const onde = fluxo ? `${fluxo.nome} › ${(fases.find((f) => f.id === valor.fase_id) ?? fases[0])?.nome ?? 'sem fase disponível'}` : geral?.onde;
  const cria = !pessoal && (valor.auto ?? geral?.cria ?? false);
  // escolha gravada que já não serve (quadro apagado, desativado ou escondido de quem vê): continua aparecendo como está
  const foraDaLista = !!valor.fluxo_id && !fluxo;
  return (
    <div className="k-destino">
      <b>{pessoal ? 'Sugestão para os cartões deste número' : 'Contatos novos deste número'}</b>
      {atual?.aviso && <div className="k-aviso-linha" data-tom="urgente">{atual.aviso}</div>}
      {!pessoal && (
        <div className="k-campo">
          <span>Criar cartão sozinho para contato novo</span>
          <div className="k-abas">
            {OPCOES.map(([v, nome]) => <button key={nome} type="button" data-ativo={valor.auto === v} onClick={() => onChange({ ...valor, auto: v })}>{nome}</button>)}
          </div>
          {valor.auto === null && geral && <small className="k-campo-dica">O geral hoje: {geral.cria ? 'cria o cartão sozinho.' : 'não cria sozinho.'}</small>}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Campo rotulo="Quadro">
          <select value={valor.fluxo_id} onChange={(e) => onChange({ ...valor, fluxo_id: Number(e.target.value), fase_id: 0 })}>
            <option value={0}>O mesmo do destino geral</option>
            {foraDaLista && <option value={valor.fluxo_id}>Quadro indisponível</option>}
            {fluxos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Fase">
          <select value={valor.fase_id} disabled={!fluxo} onChange={(e) => onChange({ ...valor, fase_id: Number(e.target.value) })}>
            <option value={0}>{fluxo ? 'A primeira fase' : 'A do destino geral'}</option>
            {fases.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
      </div>
      <p className="k-campo-dica">
        {pessoal
          ? <>Aqui o cartão nunca nasce sozinho. No "Criar cartão", a sugestão é {onde ? <b>{onde}</b> : 'o primeiro quadro que você vê'}.</>
          : cria ? <>Contatos novos entram em: <b>{onde ?? 'nenhum quadro (escolha um)'}</b></> : <>Contato novo não vira cartão sozinho; o botão "Criar cartão" sugere {onde ? <b>{onde}</b> : 'o primeiro quadro que a pessoa vê'}.</>}
      </p>
    </div>
  );
}
