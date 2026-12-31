// "Criar cartão" / "Ver cartão" na conversa do WhatsApp (E10). Abre um painel ao lado da conversa com quadro, fase e
// responsável (sugestão: o destino do número). No número pessoal, oferece transcrever os áudios recebidos. O cartão fica
// ligado à conversa e abre por cima da caixa de entrada.
import { useCallback, useEffect, useRef, useState } from 'react';
import { KanbanSquare } from 'lucide-react';
import type { SessaoRito } from '../../lib/api';
import { fluxosApi, type FluxoComFases } from '../../lib/api-fluxos';
import { crmApi, type CardDaConversa, type DadosCartaoConversa } from '../../lib/api-crm';
import { avisar } from '../../ui/perguntas';
import { Botao, Campo, Modal } from '../../ui/kit';
import { CardDetalhe } from './CardDetalhe';
import { adiados } from '../../lib/adiados';
import { mensagem } from './Modais';
import type { Opcao } from './CamposFormulario';
import { trocarNoEndereco } from '../../lib/endereco';

export function CartaoDaConversa({ conversaId, sessao, pessoas }: { conversaId: number; sessao: SessaoRito; pessoas: Opcao[] }) {
  const eu = sessao.usuario.id;
  const [cards, setCards] = useState<CardDaConversa[]>([]);
  const [fluxos, setFluxos] = useState<FluxoComFases[]>([]);
  const [veio, setVeio] = useState(false);
  const [aberto, setAberto] = useState<number | null>(null);
  const [analisar, setAnalisar] = useState(false); // abre o cartão novo já no "Analisar com IA"
  const [criando, setCriando] = useState<DadosCartaoConversa | null>(null);
  const [escolha, setEscolha] = useState({ fluxo: 0, fase: 0, responsavel: eu, transcrever: true, analisar: false });
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  // a resposta que chegar depois de trocar de conversa é de outra: não abre painel nem cartão
  const daTela = useRef(conversaId);
  daTela.current = conversaId;

  const carregar = useCallback(async () => {
    try { const r = await crmApi.cardsDaConversa(conversaId); if (daTela.current === conversaId) setCards(r.cards); } catch { if (daTela.current === conversaId) setCards([]); }
  }, [conversaId]);
  useEffect(() => { setCards([]); setCriando(null); void carregar(); }, [carregar]);
  useEffect(() => adiados.aoGravar(carregar), [carregar]);
  useEffect(() => {
    fluxosApi.listar().then((r) => setFluxos(r.fluxos.filter((f) => f.ativo))).catch(() => setFluxos([])).finally(() => setVeio(true));
  }, []);

  // o lugar do botão fica guardado, para as mensagens não descerem quando ele chega
  if (!veio && !cards.length) return <span className="invisible" aria-hidden="true"><Botao className="k-botao-mini" icone={KanbanSquare} disabled>Criar cartão</Botao></span>;
  if (!fluxos.length && !cards.length) return null; // sem acesso a nenhum quadro: nada a mostrar

  async function abrirCriar() {
    setErro('');
    try {
      // pedido na hora: o destino, os áudios e o que a pessoa pode fazer são os de agora
      const r = await crmApi.cardsDaConversa(conversaId);
      if (daTela.current !== conversaId) return;
      setCards(r.cards);
      if (r.cards.length) return;
      const sugerido = fluxos.find((f) => f.id === r.sugestao?.fluxo_id);
      setEscolha({ fluxo: (sugerido || fluxos[0])?.id || 0, fase: sugerido ? r.sugestao!.fase_id : 0, responsavel: eu, transcrever: true, analisar: false });
      setCriando(r);
    } catch (e) { await avisar({ titulo: 'Não foi possível abrir', texto: mensagem(e) }); }
  }
  async function criar() {
    if (!criando) return;
    setErro(''); setOcupado(true);
    try {
      const temAudio = !!criando.audios?.quantos && criando.audios.pronta;
      const r = await crmApi.criarCardDaConversa(conversaId, { fluxo_id: escolha.fluxo, ...(escolha.fase ? { fase_id: escolha.fase } : {}),
        responsavel_id: escolha.responsavel, ...(criando.pessoal ? { transcrever_audios: escolha.transcrever && !!criando.audios?.quantos } : {}) });
      if (daTela.current !== conversaId) return;
      setCriando(null);
      await carregar();
      if (!r.criado) await avisar({ titulo: 'Este contato já tem cartão', texto: 'Já existia um cartão deste contato neste quadro. Ele foi aberto, sem criar outro.' });
      else if (r.audios?.motivo) await avisar({ titulo: 'Cartão criado, sem transcrever os áudios', texto: r.audios.motivo });
      else if (temAudio && r.audios?.fora) await avisar({ titulo: 'Cartão criado', texto: `${r.audios.pedidos} áudios entraram na fila de transcrição e ${r.audios.fora} ficaram de fora. Os demais continuam com o botão "Tentar transcrever".` });
      if (daTela.current === conversaId) { setAnalisar(escolha.analisar && !!criando.pode_analisar); setAberto(r.card_id); }
    } catch (e) { setErro(mensagem(e)); } finally { setOcupado(false); }
  }

  const fluxoEscolhido = fluxos.find((f) => f.id === escolha.fluxo);
  const fasesAtivas = fluxoEscolhido?.fases.filter((f) => f.ativo) ?? [];
  const audios = criando?.audios;
  const n = Math.min(audios?.quantos ?? 0, audios?.por_vez ?? 0);
  const equipe = pessoas.some((p) => p.id === eu) ? pessoas : [{ id: eu, nome: sessao.usuario.nome }, ...pessoas];

  return (
    <>
      {cards.length > 0
        ? <Botao className="k-botao-mini" icone={KanbanSquare} onClick={() => { setAnalisar(false); setAberto(cards[0].id); }}>Ver cartão{cards.length > 1 ? ` (${cards.length})` : ''}</Botao>
        : fluxos.length > 0 && <Botao className="k-botao-mini" icone={KanbanSquare} onClick={() => void abrirCriar()}>Criar cartão</Botao>}
      {criando && (
        <Modal lateral titulo="Criar cartão" sub="O cartão nasce com o nome e o telefone da conversa e fica ligado a ela." onFechar={() => setCriando(null)} largura={420}
          rodape={<><Botao onClick={() => setCriando(null)}>Cancelar</Botao><Botao escuro disabled={!escolha.fluxo || ocupado} onClick={() => void criar()}>{ocupado ? 'Criando…' : 'Criar cartão'}</Botao></>}>
          <div className="k-form">
            {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
            {criando.pessoal && <p className="k-campo-dica">Esta conversa é do seu número pessoal. A equipe verá o cartão, não a conversa. Se um dia você excluir a conversa do Rito, o histórico dela é guardado no cartão, e quem vê este quadro poderá ler.</p>}
            <Campo rotulo="Quadro">
              <select value={escolha.fluxo} onChange={(e) => setEscolha({ ...escolha, fluxo: Number(e.target.value), fase: 0 })}>
                {fluxos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </Campo>
            {fluxoEscolhido && (
              <Campo rotulo="Fase">
                <select value={escolha.fase} onChange={(e) => setEscolha({ ...escolha, fase: Number(e.target.value) })}>
                  <option value={0}>a primeira fase</option>
                  {(criando.so_primeira_fase ? fasesAtivas.slice(0, 1) : fasesAtivas).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </Campo>
            )}
            <Campo rotulo="Responsável">
              <select value={escolha.responsavel} disabled={!criando.pode_responsavel} onChange={(e) => setEscolha({ ...escolha, responsavel: Number(e.target.value) })}>
                {equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.id === eu ? ' (você)' : ''}</option>)}
              </select>
            </Campo>
            {!criando.pode_responsavel && <p className="k-campo-dica">Seu cargo não permite passar o cartão para outra pessoa.</p>}
            {!!audios?.quantos && (audios.pronta ? (
              <label className="flex items-start gap-2 text-[14px]">
                <input type="checkbox" className="mt-1" checked={escolha.transcrever} onChange={(e) => setEscolha({ ...escolha, transcrever: e.target.checked })} />
                <span>
                  <b>{n === 1 ? 'Transcrever o áudio recebido' : `Transcrever os ${n} áudios recebidos`}{audios.quantos > n ? ' mais recentes' : ''}</b>
                  <span className="k-campo-dica block">O som {n === 1 ? 'desse áudio' : 'desses áudios'} será enviado à OpenAI. O texto fica na conversa, que só você vê.{audios.quantos > n ? ` Há mais ${audios.quantos - n}, que continuam com o botão "Tentar transcrever".` : ''}</span>
                </span>
              </label>
            ) : (
              <p className="k-campo-dica">{audios.motivo} O cartão é criado do mesmo jeito, e os áudios continuam com o botão "Tentar transcrever".</p>
            ))}
            {criando.pode_analisar && (
              <label className="flex items-start gap-2 text-[14px]">
                <input type="checkbox" className="mt-1" checked={escolha.analisar} onChange={(e) => setEscolha({ ...escolha, analisar: e.target.checked })} />
                <span><b>Analisar com IA depois de criar</b><span className="k-campo-dica block">Antes de começar, você confere o que será lido e quanto custa.</span></span>
              </label>
            )}
          </div>
        </Modal>
      )}
      {aberto && <CardDetalhe cardId={aberto} fluxos={fluxos} pessoas={pessoas} sessao={sessao} analisar={analisar} onFechar={() => { setAberto(null); trocarNoEndereco('parte', null); }} onMudou={() => void carregar()} />}
    </>
  );
}
