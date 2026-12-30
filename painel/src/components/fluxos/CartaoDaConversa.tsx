// "Criar cartão" / "Ver cartão" na conversa do WhatsApp (E10). Cria o cartão no quadro do CRM (ou no que a pessoa escolher),
// ligado à conversa, e abre o cartão por cima da caixa de entrada.
import { useCallback, useEffect, useState } from 'react';
import { KanbanSquare } from 'lucide-react';
import type { SessaoRito } from '../../lib/api';
import { fluxosApi, type FluxoComFases } from '../../lib/api-fluxos';
import { crmApi, type CardDaConversa, type ConfigCrm } from '../../lib/api-crm';
import { Botao, Campo, Modal } from '../../ui/kit';
import { CardDetalhe } from './CardDetalhe';
import { adiados } from '../../lib/adiados';
import { mensagem } from './Modais';
import type { Opcao } from './CamposFormulario';
import { trocarNoEndereco } from '../../lib/endereco';

export function CartaoDaConversa({ conversaId, sessao, pessoas }: { conversaId: number; sessao: SessaoRito; pessoas: Opcao[] }) {
  const [cards, setCards] = useState<CardDaConversa[]>([]);
  const [fluxos, setFluxos] = useState<FluxoComFases[]>([]);
  const [veio, setVeio] = useState(false);
  const [cfg, setCfg] = useState<ConfigCrm | null>(null);
  const [aberto, setAberto] = useState<number | null>(null);
  const [criando, setCriando] = useState(false);
  const [escolha, setEscolha] = useState({ fluxo: 0, fase: 0 });
  const [erro, setErro] = useState('');
  const [pessoal, setPessoal] = useState(false);

  const carregar = useCallback(async () => {
    try { const r = await crmApi.cardsDaConversa(conversaId); setCards(r.cards); setPessoal(!!r.pessoal); } catch { setCards([]); }
  }, [conversaId]);
  useEffect(() => { setCards([]); void carregar(); }, [carregar]);
  useEffect(() => adiados.aoGravar(carregar), [carregar]);
  useEffect(() => {
    fluxosApi.listar().then((r) => setFluxos(r.fluxos.filter((f) => f.ativo))).catch(() => setFluxos([])).finally(() => setVeio(true));
    crmApi.config().then((r) => setCfg(r.config)).catch(() => setCfg(null));
  }, []);

  // o lugar do botão fica guardado, para as mensagens não descerem quando ele chega
  if (!veio && !cards.length) return <span className="invisible" aria-hidden="true"><Botao className="k-botao-mini" icone={KanbanSquare} disabled>Criar cartão</Botao></span>;
  if (!fluxos.length && !cards.length) return null; // sem acesso a nenhum quadro: nada a mostrar
  const fluxoEscolhido = fluxos.find((f) => f.id === escolha.fluxo);

  function abrirCriar() {
    const padrao = fluxos.find((f) => f.id === cfg?.fluxo_id) || fluxos[0];
    setEscolha({ fluxo: padrao?.id || 0, fase: cfg?.fluxo_id === padrao?.id ? cfg?.fase_id || 0 : 0 });
    setErro(''); setCriando(true);
  }
  async function criar() {
    setErro('');
    try {
      const r = await crmApi.criarCardDaConversa(conversaId, { fluxo_id: escolha.fluxo, ...(escolha.fase ? { fase_id: escolha.fase } : {}) });
      setCriando(false); await carregar(); setAberto(r.card_id);
    } catch (e) { setErro(mensagem(e)); }
  }

  return (
    <>
      {cards.length > 0
        ? <Botao className="k-botao-mini" icone={KanbanSquare} onClick={() => setAberto(cards[0].id)}>Ver cartão{cards.length > 1 ? ` (${cards.length})` : ''}</Botao>
        : fluxos.length > 0 && <Botao className="k-botao-mini" icone={KanbanSquare} onClick={abrirCriar}>Criar cartão</Botao>}
      {criando && (
        <Modal titulo="Criar cartão desta conversa" sub="O cartão nasce com o nome e o telefone da conversa e fica ligado a ela." onFechar={() => setCriando(false)} largura={520}
          rodape={<><Botao onClick={() => setCriando(false)}>Cancelar</Botao><Botao escuro disabled={!escolha.fluxo} onClick={() => void criar()}>Criar cartão</Botao></>}>
          <div className="k-form">
            {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
            {pessoal && <p className="k-campo-dica">Esta conversa é do seu número pessoal. A equipe verá o cartão, não a conversa. Se um dia você excluir a conversa do Rito, o histórico dela é guardado no cartão, e quem vê este quadro poderá ler.</p>}
            <Campo rotulo="Quadro">
              <select value={escolha.fluxo} onChange={(e) => setEscolha({ fluxo: Number(e.target.value), fase: 0 })}>
                {fluxos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </Campo>
            {fluxoEscolhido && (
              <Campo rotulo="Fase">
                <select value={escolha.fase} onChange={(e) => setEscolha({ ...escolha, fase: Number(e.target.value) })}>
                  <option value={0}>a primeira fase</option>
                  {fluxoEscolhido.fases.filter((f) => f.ativo).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </Campo>
            )}
          </div>
        </Modal>
      )}
      {aberto && <CardDetalhe cardId={aberto} fluxos={fluxos} pessoas={pessoas} sessao={sessao} onFechar={() => { setAberto(null); trocarNoEndereco('parte', null); }} onMudou={() => void carregar()} />}
    </>
  );
}
