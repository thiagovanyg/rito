// Editor de fase, em painel lateral: nome, descrição, cor, desfecho (ganho/perda), prazo e exclusão.
import { useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { fluxosApi, type DetalheFluxo, type Fase } from '../../lib/api-fluxos';
import { Botao, Campo, Modal } from '../../ui/kit';
import { mensagem } from './Modais';
import { confirmar } from '../../ui/perguntas';

export const COR_PADRAO = '#8a8d94';
const CORES: Array<[string, string]> = [
  ['#6b7280', 'cinza'], ['#374151', 'grafite'], ['#1e3a5f', 'azul-marinho'], ['#3b82f6', 'azul'], ['#10b981', 'verde'], ['#f59e0b', 'amarelo'],
  ['#ef4444', 'vermelho'], ['#8b5cf6', 'roxo'], ['#f97316', 'laranja'], ['#06b6d4', 'ciano'], ['#84cc16', 'verde-limão'], ['#ec4899', 'rosa'],
];
type Desfecho = 'nenhum' | 'ganho' | 'perda';
const DESFECHOS: Array<[Desfecho, string, string]> = [
  ['nenhum', 'Nenhum', 'Fase normal do quadro'],
  ['ganho', 'Ganho', 'Conta como negócio ganho'],
  ['perda', 'Perda', 'Pede o motivo da perda ao entrar'],
];

export function FaseModal({ detalhe, fase, onFechar, onSalva }: { detalhe: DetalheFluxo; fase: Fase | null; onFechar: () => void; onSalva: () => void }) {
  const { fases_ganho = [], fases_perda = [] } = detalhe.fluxo.config;
  const inicial: Desfecho = fase && fases_ganho.includes(fase.id) ? 'ganho' : fase && fases_perda.includes(fase.id) ? 'perda' : 'nenhum';
  const [desfecho, setDesfecho] = useState<Desfecho>(inicial);
  const [d, setD] = useState({
    nome: fase?.nome || '', descricao: fase?.descricao || '', cor: fase?.cor || '', conclusao: !!fase?.conclusao,
    prazo_dias: fase?.prazo_dias ? String(fase.prazo_dias) : '', mover_ao_vencer_para: fase?.mover_ao_vencer_para || 0, exige: fase?.exige || '', ativo: fase?.ativo ?? true,
  });
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  /** fase nova já gravada, caso o desfecho falhe depois: salvar de novo não cria outra */
  const [criada, setCriada] = useState<number | null>(null);
  const id = detalhe.fluxo.id;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro('');
    const { ativo, ...resto } = d;
    const dados = { ...resto, cor: d.cor || null, prazo_dias: d.prazo_dias ? Number(d.prazo_dias) : null, mover_ao_vencer_para: d.mover_ao_vencer_para || null, exige: d.exige || null };
    try {
      let faseId = fase?.id ?? criada;
      if (faseId) await fluxosApi.atualizarFase(id, faseId, { ...dados, ativo });
      else { faseId = (await fluxosApi.criarFase(id, dados)).fase.id; setCriada(faseId); }
      if (desfecho !== inicial) {
        const sem = (l: number[]) => l.filter((x) => x !== faseId);
        await fluxosApi.atualizar(id, { config: {
          fases_ganho: desfecho === 'ganho' ? [...sem(fases_ganho), faseId] : sem(fases_ganho),
          fases_perda: desfecho === 'perda' ? [...sem(fases_perda), faseId] : sem(fases_perda),
        } });
      }
      onSalva();
    } catch (x) { setErro(mensagem(x)); setSalvando(false); }
  }
  async function apagar() {
    if (!fase || !await confirmar({ titulo: `Apagar a fase “${fase.nome}”?`, texto: 'A fase sai do quadro.', botao: 'Apagar fase' })) return;
    try { await fluxosApi.apagarFase(id, fase.id); onSalva(); } catch (x) { setErro(mensagem(x)); }
  }

  return (
    <div className="fx-gaveta">
      <Modal titulo={fase ? 'Editar fase' : 'Nova fase'} sub={fase?.nome} onFechar={onFechar} largura={480}>
        <form className="k-form" onSubmit={enviar}>
          <Campo rotulo="Nome da fase *"><input className="k-input" value={d.nome} required maxLength={80} autoFocus onChange={(e) => setD({ ...d, nome: e.target.value })} /></Campo>
          <Campo rotulo="Descrição (aparece no cartão aberto)">
            <textarea className="k-textarea" rows={4} value={d.descricao} maxLength={2000} placeholder="O que se faz nesta fase e quem faz" onChange={(e) => setD({ ...d, descricao: e.target.value })} />
          </Campo>
          <div className="k-campo"><span>Cor da coluna</span>
            <div className="fx-cores">{CORES.map(([cor, nome]) => (
              <button key={cor} type="button" style={{ background: cor }} title={nome} aria-label={`Cor ${nome}`} aria-pressed={d.cor === cor}
                onClick={() => setD({ ...d, cor })} />
            ))}</div>
          </div>
          <fieldset className="fx-desfechos">
            <legend>Desfecho comercial</legend>
            {DESFECHOS.map(([v, rotulo, ajuda]) => (
              <label key={v} data-ativo={desfecho === v}>
                <input type="radio" name="desfecho" checked={desfecho === v} onChange={() => setDesfecho(v)} />
                <span><b>{rotulo}</b><small>{ajuda}</small></span>
              </label>
            ))}
          </fieldset>
          <div className="fx-duas">
            <Campo rotulo="Prazo na fase (dias)"><input className="k-input" type="number" min={1} max={3650} value={d.prazo_dias} onChange={(e) => setD({ ...d, prazo_dias: e.target.value })} /></Campo>
            <Campo rotulo="Quando vencer, mover para">
              <select value={d.mover_ao_vencer_para} onChange={(e) => setD({ ...d, mover_ao_vencer_para: Number(e.target.value) })}>
                <option value={0}>— não mover —</option>
                {detalhe.fases.filter((f) => f.id !== fase?.id).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </Campo>
          </div>
          <span className="k-campo-dica">Passado o prazo, o cartão muda de fase sozinho (a partir das 8h; o que já estava vencido há mais de 3 dias fica onde está).</span>
          <Campo rotulo="Para entrar nesta fase, o cartão precisa de">
            <select value={d.exige} onChange={(e) => setD({ ...d, exige: e.target.value as typeof d.exige })}>
              <option value="">— nada —</option>
              <option value="peca">Uma peça ligada</option>
              <option value="peca_aprovada">Peça aprovada por advogado</option>
              <option value="protocolo">Protocolo feito (pelo Rito ou registrado)</option>
            </select>
          </Campo>
          <div className="fx-opcoes">
            <label><input type="checkbox" checked={d.conclusao} onChange={(e) => setD({ ...d, conclusao: e.target.checked })} />Fase de conclusão</label>
            {fase && <label><input type="checkbox" checked={d.ativo} onChange={(e) => setD({ ...d, ativo: e.target.checked })} />Fase ativa</label>}
          </div>
          {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
          <div className="k-modal-rodape" style={{ justifyContent: 'space-between' }}>
            {fase ? <Botao icone={Trash2} onClick={apagar}>Excluir fase</Botao> : <span />}
            <span className="fx-linha"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" disabled={salvando}>Salvar</Botao></span>
          </div>
        </form>
      </Modal>
    </div>
  );
}
