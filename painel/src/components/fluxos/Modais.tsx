// Janelas curtas dos quadros: novo cartão, mover de fase e enviar para outro quadro.
import { useMemo, useState, type FormEvent } from 'react';
import { ErroApi } from '../../lib/api';
import { fluxosApi, type Card, type DetalheFluxo, type FluxoComFases, type ItemFormulario, type Valores } from '../../lib/api-fluxos';
import { mudancas } from '../../lib/fluxos';
import { moverComDesfazer } from '../../lib/mover-cartao';
import { CAMPO_FATAL, CAMPOS_DO_TOPO, destinos as destinosDe, prazoResolvido } from '../../lib/quadros-cartao';
import { AvisoErro, Botao, Campo, Modal } from '../../ui/kit';
import { CamposFormulario, paraRascunho, type Opcao } from './CamposFormulario';
import { avisar } from '../../ui/perguntas';

export const mensagem = (e: unknown) => (e instanceof ErroApi ? e.message : 'Algo deu errado. Tente de novo.');

export const formularioDe = (d: DetalheFluxo, faseId: number | null): ItemFormulario[] =>
  d.formularios.find((f) => f.fase_id === faseId)?.itens || [];

/** Itens cobrados para o cartão sair de onde está (na primeira fase, também os anexos do formulário inicial). */
export function itensDeSaida(d: DetalheFluxo, faseId: number): ItemFormulario[] {
  const itens = [...formularioDe(d, faseId)];
  if (d.fases.find((f) => f.ativo)?.id === faseId) {
    const arquivos = new Set(d.campos.filter((c) => c.tipo === 'arquivo').map((c) => c.id));
    itens.push(...formularioDe(d, null).filter((i) => arquivos.has(i.campo_id) && !itens.some((x) => x.campo_id === i.campo_id)));
  }
  return itens;
}

/** Nas janelas de mover e enviar: o palpite da IA nunca aparece; o prazo fatal, só se ainda falta definir ou conferir. */
function semOTopo(itens: ItemFormulario[], d: DetalheFluxo, card: Card): ItemFormulario[] {
  const chaves = new Map(d.campos.map((c) => [c.id, c.chave]));
  return itens.filter((i) => {
    const chave = chaves.get(i.campo_id) ?? '';
    return !CAMPOS_DO_TOPO.includes(chave) || (chave === CAMPO_FATAL && !prazoResolvido(card));
  });
}

export function NovoCard({ detalhe, pessoas, onFechar, onCriado }: {
  detalhe: DetalheFluxo; pessoas: Opcao[]; onFechar: () => void; onCriado: (c: Card) => void;
}) {
  const [escrito, setTitulo] = useState<string | null>(null);
  const [valores, setValores] = useState<Valores>({});
  // enquanto ninguém escreve um título, vale o nome digitado no formulário
  const titulo = escrito ?? String(valores.nome_completo ?? '');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  async function criar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro('');
    try {
      const r = await fluxosApi.criarCard(detalhe.fluxo.id, { titulo, valores: mudancas({}, valores) });
      if (r.possiveis_duplicados.length) void avisar({ titulo: 'Já existe um cartão parecido', texto: 'Há outro cartão com o mesmo título, telefone ou CPF/CNPJ neste quadro.' });
      onCriado(r.card);
    } catch (x) { setErro(mensagem(x)); setSalvando(false); }
  }
  return (
    <Modal titulo="Novo cartão" sub={detalhe.fluxo.nome} onFechar={onFechar} largura={680}>
      <form className="k-form" onSubmit={criar}>
        <Campo rotulo="Título *"><input className="k-input" value={titulo} onChange={(e) => setTitulo(e.target.value)} required maxLength={200} autoFocus /></Campo>
        <CamposFormulario itens={formularioDe(detalhe, null)} campos={detalhe.campos} valores={valores} onChange={setValores} pessoas={pessoas} />
        {erro && <AvisoErro texto={erro} />}
        <div className="k-modal-rodape">
          <Botao onClick={onFechar}>Cancelar</Botao>
          <Botao escuro type="submit" disabled={salvando}>Criar</Botao>
        </div>
      </form>
    </Modal>
  );
}

/** Muda de fase. Mostra o que a fase atual cobra e, indo para "perdido", pede o motivo. */
export function MoverCard({ detalhe, card, faseInicial, pessoas, onFechar, onMovido }: {
  detalhe: DetalheFluxo; card: Card; faseInicial?: number; pessoas: Opcao[]; onFechar: () => void; onMovido: () => void;
}) {
  const destinos = destinosDe(detalhe.fases, card.fase_id, detalhe.fluxo.config.restringir_movimento, detalhe.transicoes);
  const original = useMemo(() => paraRascunho(card.valores, detalhe.campos), [card, detalhe]);
  const [fase, setFase] = useState(faseInicial ?? destinos[0]?.id ?? 0);
  const [valores, setValores] = useState<Valores>(original);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const perda = detalhe.fluxo.config.fases_perda?.includes(fase);
  const motivos = detalhe.fluxo.config.motivos_de_perda || [];
  async function mover(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro('');
    try {
      const para = destinos.find((f) => f.id === fase)!;
      await moverComDesfazer(card, para, { valores: mudancas(original, valores), ...(perda && motivo ? { motivo_perda: motivo } : {}) });
      onMovido();
    } catch (x) { setErro(mensagem(x)); setSalvando(false); }
  }
  return (
    <Modal titulo="Mover de fase" sub={card.titulo} onFechar={onFechar} largura={680}>
      {!destinos.length ? <p>Este quadro não permite sair de “{card.fase_nome}”.</p> : (
        <form className="k-form" onSubmit={mover}>
          <Campo rotulo="Para a fase">
            <select value={fase} onChange={(e) => setFase(Number(e.target.value))}>
              {destinos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
          {perda && (
            <Campo rotulo={motivos.length ? 'Motivo da perda *' : 'Motivo da perda'}>
              {motivos.length
                ? <select value={motivo} onChange={(e) => setMotivo(e.target.value)} required><option value="">— escolha —</option>{motivos.map((m) => <option key={m}>{m}</option>)}</select>
                : <input className="k-input" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={100} />}
            </Campo>
          )}
          <CamposFormulario itens={semOTopo(itensDeSaida(detalhe, card.fase_id), detalhe, card)} campos={detalhe.campos} valores={valores} onChange={setValores}
            pessoas={pessoas} cardId={card.id} nomeCliente={card.cliente_nome} />
          {erro && <AvisoErro texto={erro} />}
          <div className="k-modal-rodape">
            <Botao onClick={onFechar}>Cancelar</Botao>
            <Botao escuro type="submit" disabled={salvando || !fase}>Mover</Botao>
          </div>
        </form>
      )}
    </Modal>
  );
}

export function EnviarCard({ detalhe, card, fluxos, pessoas, onFechar, onEnviado }: {
  detalhe: DetalheFluxo; card: Card; fluxos: FluxoComFases[]; pessoas: Opcao[]; onFechar: () => void; onEnviado: (c: Card) => void;
}) {
  const [destino, setDestino] = useState<DetalheFluxo | null>(null);
  const original = useMemo(() => paraRascunho(card.valores, detalhe.campos), [card, detalhe]);
  const [valores, setValores] = useState<Valores>(original);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  async function escolher(id: number) {
    setDestino(null);
    if (id) { try { setDestino(await fluxosApi.detalhe(id)); setErro(''); } catch (x) { setErro(mensagem(x)); } }
  }
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!destino) return;
    setSalvando(true);
    setErro('');
    try {
      const r = await fluxosApi.enviar(card.id, { fluxo_id: destino.fluxo.id, valores: mudancas(original, valores) });
      onEnviado(r.card);
    } catch (x) { setErro(mensagem(x)); setSalvando(false); }
  }
  // o que falta: o que a fase de saída cobra e o formulário inicial do quadro de destino
  const itens = destino ? [...itensDeSaida(detalhe, card.fase_id), ...formularioDe(destino, null)]
    .filter((i, n, todos) => todos.findIndex((x) => x.campo_id === i.campo_id) === n) : [];
  return (
    <Modal titulo="Enviar para outro quadro" sub={card.titulo} onFechar={onFechar} largura={680}>
      <form className="k-form" onSubmit={enviar}>
        <Campo rotulo="Quadro de destino">
          <select value={destino?.fluxo.id ?? ''} onChange={(e) => escolher(Number(e.target.value))}>
            <option value="">— escolha —</option>
            {fluxos.filter((f) => f.ativo && f.id !== card.fluxo_id).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </Campo>
        <p className="k-campo-dica">O cartão leva junto os valores, o histórico e os comentários. Quem vê o quadro de destino passa a lê-los.</p>
        {destino && <CamposFormulario itens={semOTopo(itens, destino, card)} campos={destino.campos} valores={valores} onChange={setValores}
          pessoas={pessoas} cardId={card.id} nomeCliente={card.cliente_nome} />}
        {erro && <AvisoErro texto={erro} />}
        <div className="k-modal-rodape">
          <Botao onClick={onFechar}>Cancelar</Botao>
          <Botao escuro type="submit" disabled={!destino || salvando}>Enviar</Botao>
        </div>
      </form>
    </Modal>
  );
}
