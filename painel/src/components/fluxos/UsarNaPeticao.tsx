// "Usar este relato na petição" (WhatsApp, etapa 9, segunda entrega): a pessoa escolhe o agente e os fatos, vê o custo e pede o
// rascunho da peça. A tela manda só quais fatos foram marcados; o texto quem lê é a API, do relato aprovado.
import { useEffect, useRef, useState } from 'react';
import { CircleDollarSign, FilePenLine, LoaderCircle, Scale, ShieldCheck, Sparkles, TriangleAlert } from 'lucide-react';
import { relatoApi, type PeticaoDoRelato, type PreviaPeticao, type TelaRelato, type VersaoRelato } from '../../lib/api-relato';
import { dataDoFato, dolar, etapaDaPeticao } from '../../lib/relato';
import { AvisoErro, Blocos, Botao, Campo, Modal } from '../../ui/kit';
import { Caixa } from './AnalisarConversa';
import { mensagem } from './Modais';

export function UsarNaPeticao({ cardId, r, onFechar, onPediu }: { cardId: number; r: VersaoRelato; onFechar: () => void; onPediu: (t: TelaRelato) => void }) {
  const [p, setP] = useState<PreviaPeticao | null>(null);
  const [agente, setAgente] = useState<number | undefined>(undefined);
  const [fora, setFora] = useState<string[]>([]);
  const [apontamentos, setApontamentos] = useState(false); // sempre começa desmarcado: pode ter anotação interna
  const [tese, setTese] = useState('');
  const [calculando, setCalculando] = useState(true);
  const [erro, setErro] = useState('');
  const [pedindo, setPedindo] = useState(false);
  const vez = useRef(0);
  const comTese = !!tese.trim();
  const fatos = r.fatos.map((f) => f.id).filter((id) => !fora.includes(id));

  // cada escolha refaz a conta no servidor; só a última resposta vale
  useEffect(() => {
    const n = ++vez.current;
    setCalculando(true);
    const t = window.setTimeout(() => {
      relatoApi.previaPeticao(cardId, { agente_id: agente, relato_id: r.id, fatos, apontamentos, com_tese: comTese })
        .then((x) => { if (vez.current === n) { setP(x); setErro(''); } }).catch((e) => { if (vez.current === n) setErro(mensagem(e)); })
        .finally(() => { if (vez.current === n) setCalculando(false); });
    }, n === 1 ? 0 : 300);
    return () => window.clearTimeout(t);
  }, [cardId, r.id, agente, fora, apontamentos, comTese]);

  async function gerar() {
    if (!p?.agente) return;
    setPedindo(true); setErro('');
    try { onPediu(await relatoApi.pedirPeticao(cardId, { agente_id: p.agente.id, relato_id: r.id, fatos, apontamentos, tese: p.jusratio?.pesquisa && comTese ? tese.trim() : undefined })); } catch (e) { setErro(mensagem(e)); setPedindo(false); }
  }

  const a = p?.agente;
  return (
    <Modal lateral titulo="Usar o relato na petição" sub={`Relato aprovado, versão ${r.versao}`} onFechar={onFechar} largura={500} semAviso={!comTese}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Sparkles} disabled={!a || calculando || pedindo || !p?.cabe || !fatos.length || !!p?.aviso || !!erro} onClick={() => void gerar()}>{pedindo ? 'Pedindo…' : 'Gerar rascunho da peça'}</Botao></>}>
      <div className="k-form">
        {erro && <AvisoErro texto={erro} />}
        {!p && !erro && <Blocos linhas={4} />}
        {p && !a && <p className="rl-aviso"><Sparkles /><span>{p.desligados.length
          ? <><b>O agente que escreve a petição está desligado.</b> Em Agentes de IA, abra “{p.desligados[0]}”, teste e clique em “Ligar agente”. Depois volte aqui.</>
          : <><b>Falta o agente que escreve a petição.</b> Em Agentes de IA, crie um agente de peticionamento, teste e clique em “Ligar agente”. Depois volte aqui.</>}</span></p>}
        {p && a && (
          <>
            <Campo rotulo="Agente que vai escrever">
              <select value={a.id} onChange={(e) => setAgente(Number(e.target.value))}>{p.agentes.map((x) => <option key={x.id} value={x.id}>{x.nome} ({x.modelo_nome})</option>)}</select>
            </Campo>
            <div className="rl-grupo">
              <div className="rl-fila rl-entre"><h3>Fatos que serão enviados</h3>
                <button type="button" className="rl-elo" onClick={() => setFora(fora.length ? [] : r.fatos.map((f) => f.id))}>{fora.length ? 'Marcar todos' : 'Desmarcar todos'}</button></div>
              {r.fatos.map((f) => <Caixa key={f.id} titulo={dataDoFato(f.data)} sub={f.texto} marcada={!fora.includes(f.id)} onMudar={(m) => setFora((l) => (m ? l.filter((x) => x !== f.id) : [...l, f.id]))} />)}
              <p className="k-campo-dica" role="status">{fatos.length ? `${fatos.length} de ${r.fatos.length} ${r.fatos.length === 1 ? 'fato marcado' : 'fatos marcados'}.` : 'Marque pelo menos um fato.'}</p>
            </div>
            {!!r.apontamentos && (
              <div className="rl-grupo"><h3>Apontamentos e apurações</h3>
                <Caixa titulo="Enviar também os apontamentos da equipe" sub="Vêm desmarcados, porque podem ter anotações internas." marcada={apontamentos} onMudar={setApontamentos} />
              </div>
            )}
            {p.jusratio?.pesquisa ? (
              <Campo rotulo="Tese para pesquisar no Jusratio (opcional)">
                <textarea className="k-textarea" rows={3} maxLength={p.max_tese} value={tese} onChange={(e) => setTese(e.target.value)} />
                <small className="k-campo-dica">Só o tema de direito, sem nomes. Em branco, a IA escreve a tese.</small>
              </Campo>
            ) : <p className="k-campo-dica">{p.jusratio?.agente_usa ? 'A pesquisa no Jusratio está desligada' : 'Este agente não pesquisa no Jusratio'}: a peça sai sem julgados.</p>}
            <dl className="rl-dados" aria-busy={calculando}>
              <dt>Custo estimado da IA</dt><dd><b>{calculando ? 'calculando…' : p.custo_estimado == null ? 'não calculado para este modelo' : `até ${dolar(p.custo_estimado, true)}`}</b></dd>
              <dt>Resta hoje no escritório</dt><dd>{dolar(p.limite.resta_usd)} de {dolar(p.limite.teto_usd)}</dd>
            </dl>
            {!calculando && !p.cabe && <p className="k-modal-erro" role="alert">Este pedido passa do que resta hoje no limite do escritório. Espere até amanhã ou peça ao dono para aumentar o limite em Agentes de IA.</p>}
            {p.aviso && <p className="k-modal-erro" role="alert">{p.aviso}</p>}
            <p className="rl-aviso"><Scale /><span>A peça nasce como <b>rascunho</b>, em Peça e protocolo. Só advogado aprova, e nada é protocolado sozinho.</span></p>
            {a.nuvem && <p className="rl-aviso"><ShieldCheck /><span>CPF, telefone e nome do contato viram códigos antes de sair. A conversa, as fotos e os PDFs não vão.</span></p>}
          </>
        )}
      </div>
    </Modal>
  );
}

const PAROU: Record<string, string> = { falhou: 'O rascunho da peça não terminou.', interrompida: 'O rascunho da peça foi interrompido.', cancelada: 'O rascunho da peça foi cancelado.' };
export const escrevendoPeca = (p: PeticaoDoRelato | null | undefined) => p?.situacao === 'fila' || p?.situacao === 'rodando';

/** O último pedido deste cartão: em andamento, pronto ou o motivo de não ter terminado. */
export function EstadoDaPeticao({ p, pode, ocupado, onCancelar }: { p: PeticaoDoRelato; pode: boolean; ocupado: boolean; onCancelar: () => void }) {
  if (escrevendoPeca(p)) {
    return (
      <div role="status">
        <p className="rl-linha"><LoaderCircle className="animate-spin" /><span><b>{etapaDaPeticao(p.etapa)}</b><small>Pode fechar o cartão. O sino avisa quem pediu quando terminar.</small></span></p>
        {pode && <div className="rl-fila"><Botao className="k-botao-mini" disabled={ocupado} onClick={onCancelar}>Cancelar</Botao><small>O que a IA já fez pode ser cobrado.</small></div>}
      </div>
    );
  }
  if (p.peca) {
    return (
      <>
        <p className="rl-linha"><FilePenLine /><span><b className="block">Rascunho pronto</b><button type="button" className="rl-elo" onClick={() => window.dispatchEvent(new CustomEvent('rito:abrir-peca', { detail: p.peca!.id }))}>{p.peca.titulo}</button>
          <small>Feito da versão {p.relato_versao} do relato{p.custo_usd ? `. Custou ${p.custo_usd < 0.01 ? 'menos de US$ 0,01' : dolar(p.custo_usd)}` : ''}.</small></span></p>
        {p.avisos.map((x) => <p key={x} className="rl-linha"><TriangleAlert /><span>{x}</span></p>)}
      </>
    );
  }
  return (
    <p className="rl-linha"><CircleDollarSign /><span><b>{PAROU[p.situacao] || PAROU.falhou}</b>{p.situacao !== 'cancelada' && p.motivo && <small>{p.motivo}</small>}
      <small>{p.cobrada ? 'Esta tentativa pode ter sido cobrada.' : 'Esta tentativa não foi cobrada.'} O Rito não tenta de novo sozinho.</small></span></p>
  );
}
