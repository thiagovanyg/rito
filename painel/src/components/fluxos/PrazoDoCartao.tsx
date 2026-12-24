// O topo do cartão aberto: UM prazo (o fatal, com a situação da conferência) e o vencimento da tarefa que vence primeiro.
// Prazo é só o fatal; o de quem faz o trabalho é o vencimento da tarefa. Concluir a tarefa não cumpre o prazo.
// Em cartão de publicação, só advogado ou assistente jurídico confirma (a API confere de novo e registra quem clicou).
import { useState } from 'react';
import type { Card, DetalheCard, EventoCard, TarefaCard } from '../../lib/api-fluxos';
import { fluxosApi } from '../../lib/api-fluxos';
import { diffDiasIso } from '../../lib/format';
import { CAMPO_FATAL, prazoNoCartao } from '../../lib/quadros-cartao';
import { semaforoPorDias, TOM_DA_COR } from '../../lib/semaforo';
import { Botao, Campo, dataBr, Pilula } from '../../ui/kit';
import type { Opcao } from './CamposFormulario';
import { FormTarefa } from './FormTarefa';

type Fazer = (f: () => Promise<unknown>, manterRascunho?: boolean, ok?: string) => Promise<boolean>;
const iso = (d: string | null | undefined) => d?.slice(0, 10) || null;

/** A última conferência feita por uma pessoa no cartão. */
const ultimaConferencia = (eventos: EventoCard[]) => [...eventos].reverse().find((e) => typeof e.dados?.conferido === 'boolean');

function Editar({ card, podeConferir, fazer, onFim, onConfirmado }: {
  card: Card; podeConferir: boolean; fazer: Fazer; /** nulo = não dá para cancelar (falta conferir) */ onFim: (() => void) | null; onConfirmado: () => void;
}) {
  const conferindo = !!card.publicacao && podeConferir;
  const [data, setData] = useState((card.prazo_a_conferir ? iso(card.prazo_sugerido) : iso(card.prazo_fatal)) || '');
  const [semPrazo, setSemPrazo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(f: () => Promise<unknown>, ok: string, definiu: boolean) {
    setOcupado(true);
    const foi = await fazer(f, true, ok);
    setOcupado(false);
    if (!foi) return;
    onFim?.();
    if (definiu) onConfirmado();
  }
  if (semPrazo) {
    return (
      <div className="fx-linha">
        <span>Confirma que esta publicação não tem prazo?</span>
        <Botao escuro disabled={ocupado} onClick={() => void enviar(() => fluxosApi.conferirPrazo(card.id, { sem_prazo: true }), 'Prazo conferido: não há prazo.', false)}>Sim, não há prazo</Botao>
        <Botao disabled={ocupado} onClick={() => setSemPrazo(false)}>Voltar</Botao>
      </div>
    );
  }
  return (
    <div className="fx-linha fx-conferir-acoes">
      <Campo rotulo="Prazo fatal"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
      {conferindo ? (
        <>
          <Botao escuro disabled={ocupado || !data} onClick={() => void enviar(() => fluxosApi.conferirPrazo(card.id, { prazo: data }), 'Prazo fatal conferido.', true)}>Confirmar prazo</Botao>
          <Botao disabled={ocupado} onClick={() => setSemPrazo(true)}>Não há prazo</Botao>
        </>
      ) : (
        <Botao escuro disabled={ocupado || (!!card.publicacao && !data)} onClick={() => void enviar(() => fluxosApi.editarCard(card.id, { prazo: data || null }), card.publicacao ? 'Data anotada. Falta um advogado ou assistente jurídico conferir.' : 'Prazo fatal salvo.', !!data)}>Salvar</Botao>
      )}
      {onFim && <Botao disabled={ocupado} onClick={onFim}>Cancelar</Botao>}
    </div>
  );
}

/** Tarefa que vence depois do fatal, ou cujo fatal mudou: pede para acertar (ou manter) o vencimento. */
function AcertarVencimento({ tarefa, fatal, fazer }: { tarefa: TarefaCard; fatal: string | null; fazer: Fazer }) {
  const [data, setData] = useState(iso(tarefa.vencimento) || '');
  const passou = !!fatal && !!tarefa.vencimento && iso(tarefa.vencimento)! > fatal;
  return (
    <div className="fx-prazos-aviso">
      <p className="fx-alerta">{passou
        ? `A tarefa “${tarefa.titulo}” vence depois do prazo fatal.`
        : `O prazo mudou depois que a tarefa “${tarefa.titulo}” foi marcada. Confira o vencimento dela.`}</p>
      <div className="fx-linha fx-conferir-acoes">
        <Campo rotulo="Vencimento da tarefa"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Botao disabled={!data} onClick={() => void fazer(() => fluxosApi.vencimentoDaTarefa(tarefa.id, data), true, 'Vencimento da tarefa salvo.')}>
          {data === iso(tarefa.vencimento) && !passou ? 'Manter esta data' : 'Salvar'}
        </Botao>
      </div>
    </div>
  );
}

export function PrazoDoCartao({ dados, desfecho, podeConferir, pessoas, eu, fazer, onVerTarefas }: {
  dados: DetalheCard; desfecho: { conclusao?: boolean; perda?: boolean }; podeConferir: boolean; pessoas: Opcao[]; eu: Opcao; fazer: Fazer; onVerTarefas: () => void;
}) {
  const { card } = dados;
  const [editar, setEditar] = useState(false);
  const [nova, setNova] = useState(false);
  const fatal = iso(card.prazo_fatal);
  const conferir = !!card.prazo_a_conferir;
  const sit = prazoNoCartao(fatal ? diffDiasIso(fatal) : null, card, desfecho);
  const ev = ultimaConferencia(dados.eventos);
  const porPessoa = ev?.dados?.conferido === true && iso(ev.dados.data as string | null) === fatal && ev.usuario_nome;
  const emPrazos = !!card.publicacao && !!card.prazo_conferido && !!fatal && fatal !== iso(card.prazo);
  const daIA = iso(card.valores.data_prazo_ia as string | undefined);
  const sugerida = iso(card.prazo_sugerido);
  // cartões de antes da mudança podem ter ficado com duas datas; definir o prazo de novo acerta as duas
  const campoAntigo = iso(card.valores[CAMPO_FATAL] as string | undefined);
  const abertas = dados.tarefas.filter((t) => t.situacao === 'aberta');
  const [tarefa] = abertas;
  const comAviso = card.arquivado ? [] : abertas.filter((t) => t.conferir_vencimento || (!conferir && !!fatal && !!t.vencimento && iso(t.vencimento)! > fatal));
  const st = tarefa && semaforoPorDias(tarefa.vencimento ? diffDiasIso(iso(tarefa.vencimento)!) : null, {});

  return (
    <section className="fx-prazos" aria-label="Prazo fatal e tarefa">
      <div className="fx-prazos-linha">
        <b>Prazo fatal</b>
        {/* no quadro, “Definir prazo” é um pedido; aqui, ao lado dos botões, diz a situação */}
        {sit && <Pilula tom={TOM_DA_COR[sit.cor]} completo={sit.completo}>{fatal && !conferir ? `${dataBr(fatal)} · ${sit.texto}` : sit.texto.replace('Definir prazo', 'Falta conferir')}</Pilula>}
        {!conferir && (
          <span>
            {card.prazo_reservado ? 'Cadastrado na tela Prazos; o seu cargo não vê a data.'
              : !fatal ? (porPessoa ? `Não há prazo, conferido por ${porPessoa}` : card.publicacao ? 'Sem prazo em aberto' : 'Sem prazo definido')
                : emPrazos ? 'cadastrado na tela Prazos: para mudar a data, use essa tela'
                  : porPessoa ? `conferido por ${porPessoa}` : card.publicacao ? 'ninguém conferiu' : ''}
          </span>
        )}
        {/* prazo já definido só muda pela mão de advogado ou assistente jurídico; onde não há data, qualquer um anota */}
        {!conferir && !editar && !card.arquivado && !emPrazos && !card.prazo_reservado && (podeConferir || !fatal) && (
          <button type="button" className="fx-elo" onClick={() => setEditar(true)}>{fatal ? 'Alterar' : 'Definir prazo'}</button>
        )}
        {!conferir && !!fatal && !card.arquivado && !emPrazos && !podeConferir && <span>Só advogado ou assistente jurídico altera.</span>}
      </div>
      {conferir && !card.arquivado && (
        <>
          <p>{card.prazo_refazer
            ? `A data da publicação foi corrigida${card.prazo ? ` e o prazo que está no cartão (${dataBr(card.prazo)}) pode ter sido contado da data antiga` : ''}. Calcule de novo antes de confirmar.`
            : sugerida ? `${sugerida === daIA || sugerida !== iso(card.prazo) ? 'A IA sugere' : 'Data anotada no cartão:'} ${dataBr(sugerida)}.` : 'Ninguém conferiu o prazo desta publicação ainda.'}</p>
          {!podeConferir && <p>Um advogado ou assistente jurídico precisa conferir.</p>}
          {!podeConferir && !editar && <div><button type="button" className="fx-elo" onClick={() => setEditar(true)}>Anotar uma data</button></div>}
        </>
      )}
      {!card.arquivado && (editar || (conferir && podeConferir)) && (
        <Editar key={`${card.prazo_sugerido}-${fatal}`} card={card} podeConferir={podeConferir} fazer={fazer}
          onFim={conferir && podeConferir ? null : () => setEditar(false)} onConfirmado={() => { if (!abertas.length && (podeConferir || !card.publicacao)) setNova(true); }} />
      )}
      {card.publicacao && daIA && (conferir ? sugerida && daIA !== sugerida : fatal && daIA !== fatal) && <p className="k-campo-dica">A IA tinha sugerido {dataBr(daIA)}.</p>}
      {campoAntigo && campoAntigo !== iso(card.prazo) && <p className="fx-alerta">O campo antigo “Prazo da petição” deste cartão tem outra data: {dataBr(campoAntigo)}. Confira qual vale.</p>}
      {card.vence_na_fase_em && !card.fase_fechada && <p className="k-campo-dica">Limite para sair desta fase: {dataBr(card.vence_na_fase_em)}.</p>}

      {tarefa && (
        <div className="fx-prazos-linha">
          <b>Vencimento da tarefa</b>
          <Pilula tom={st.tom} completo={st.completo}>{tarefa.vencimento ? `${dataBr(tarefa.vencimento)} · ${st.rotulo}` : 'Sem data'}</Pilula>
          <span>{tarefa.responsavel_nome || 'sem responsável'}, “{tarefa.titulo}”</span>
          <button type="button" className="fx-elo" onClick={onVerTarefas}>{abertas.length > 1 ? `+ ${abertas.length - 1} tarefa${abertas.length > 2 ? 's' : ''}` : 'Ver tarefa'}</button>
        </div>
      )}
      {comAviso.map((t) => <AcertarVencimento key={`${t.id}-${t.vencimento}-${fatal}`} tarefa={t} fatal={conferir ? null : fatal} fazer={fazer} />)}
      {!tarefa && !card.arquivado && !card.fase_fechada && !conferir && fatal && (nova ? (
        <div className="fx-prazos-aviso">
          <p><b>Criar a tarefa deste prazo</b></p>
          <FormTarefa key={dados.vencimento_sugerido || ''} pessoas={pessoas} eu={eu} fatal={fatal} onCancelar={() => setNova(false)}
            inicial={{ titulo: String(card.valores.titulo_resumo_ato || card.titulo).slice(0, 200), vencimento: dados.vencimento_sugerido }}
            onCriar={async (t) => { const foi = await fazer(() => fluxosApi.criarTarefa(card.id, t), true, 'Tarefa criada.'); if (foi) setNova(false); return foi; }} />
        </div>
      ) : <div><Botao onClick={() => setNova(true)}>Criar tarefa</Botao></div>)}
    </section>
  );
}
