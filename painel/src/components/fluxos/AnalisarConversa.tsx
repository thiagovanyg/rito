// "Analisar com IA" (WhatsApp, etapa 9): antes de gastar, a pessoa vê o que a IA vai ler, o que fica de fora e quanto custa.
import { useEffect, useRef, useState } from 'react';
import { FileX, Lock, MessageSquareText, ShieldCheck, Sparkles, VideoOff, VolumeX } from 'lucide-react';
import { relatoApi, type NaoLido, type PreviaRelato } from '../../lib/api-relato';
import { dolar } from '../../lib/relato';
import { fusoDoEscritorio } from '../../lib/format';
import { AvisoErro, Blocos, Botao, Modal } from '../../ui/kit';
import { mensagem } from './Modais';

const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: fusoDoEscritorio() });
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const NOMES: Record<string, [string, string]> = { video: ['vídeo', 'vídeos'], audio: ['áudio', 'áudios'], imagem: ['foto', 'fotos'], mensagem: ['mensagem', 'mensagens'] };
const iconeDe = (f: NaoLido) => (f.tipo === 'video' ? VideoOff : f.tipo === 'audio' ? VolumeX : /senha/.test(f.motivo) ? Lock : FileX);

/** o que fica de fora, juntando os iguais ("3 vídeos: a IA não lê vídeo"); documento sai pelo nome */
export function juntarNaoLidos(lista: NaoLido[]): Array<{ titulo: string; motivo: string; item: NaoLido }> {
  const grupos = new Map<string, { n: number; item: NaoLido }>();
  for (const f of lista) { const k = `${f.tipo}|${f.nome || ''}|${f.motivo}`; const g = grupos.get(k); if (g) g.n += 1; else grupos.set(k, { n: 1, item: f }); }
  return [...grupos.values()].map(({ n, item }) => ({ item, motivo: item.motivo, titulo: item.nome ? `${item.nome}${n > 1 ? ` (${n} vezes)` : ''}` : plural(n, ...(NOMES[item.tipo] || ['arquivo', 'arquivos'])) }));
}

export function AnalisarConversa({ cardId, onFechar, onPediu }: { cardId: number; onFechar: () => void; onPediu: () => void }) {
  const [p, setP] = useState<PreviaRelato | null>(null);
  const [agente, setAgente] = useState<number | undefined>(undefined);
  const [fora, setFora] = useState<number[]>([]);
  const [transcrever, setTranscrever] = useState(true);
  const [calculando, setCalculando] = useState(true);
  const [erro, setErro] = useState('');
  const [pedindo, setPedindo] = useState(false);
  const vez = useRef(0);

  // cada escolha refaz a conta no servidor; só a última resposta vale
  useEffect(() => {
    const n = ++vez.current;
    setCalculando(true);
    const t = window.setTimeout(() => {
      relatoApi.previa(cardId, { agente_id: agente, desmarcados: fora, transcrever })
        .then((r) => { if (vez.current === n) { setP(r); setErro(''); } }).catch((e) => { if (vez.current === n) setErro(mensagem(e)); })
        .finally(() => { if (vez.current === n) setCalculando(false); });
    }, vez.current === 1 ? 0 : 300);
    return () => window.clearTimeout(t);
  }, [cardId, agente, fora, transcrever]);

  async function analisar() {
    if (!p?.agente) return;
    setPedindo(true); setErro('');
    try {
      await relatoApi.analisar(cardId, { agente_id: p.agente.id, desmarcados: fora, transcrever: transcrever && !!p.audios?.a_transcrever && p.transcricao.pronta, ate_mensagem_id: p.ate_mensagem_id });
      onPediu();
    } catch (e) { setErro(mensagem(e)); setPedindo(false); }
  }

  const a = p?.agente;
  const faltam = p?.audios?.a_transcrever || 0;
  const audios = faltam + (p?.audios?.com_texto || 0);
  const jaTem = p?.audios?.com_texto ? `${p.audios.com_texto} já ${p.audios.com_texto === 1 ? 'tem' : 'têm'} texto. ` : '';
  const umDia = p?.mensagens?.de && p.mensagens.ate && dia(p.mensagens.de) === dia(p.mensagens.ate);
  return (
    <Modal lateral titulo="Analisar com IA" sub={p ? `Conversa com ${p.conversa.nome || 'o contato'}, pelo ${p.pessoal ? 'seu número pessoal' : `número “${p.conversa.numero_wa || 'do escritório'}”`}` : undefined} onFechar={onFechar} largura={470} semAviso
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Sparkles} disabled={!a || calculando || pedindo || !p?.cabe || p?.vazio || !!p?.aviso} onClick={() => void analisar()}>{pedindo ? 'Pedindo…' : 'Analisar conversa'}</Botao></>}>
      <div className="k-form">
        {erro && <AvisoErro texto={erro} />}
        {!p && !erro && <Blocos linhas={4} />}
        {p && !a && <p className="rl-aviso"><Sparkles /><span><b>Falta o agente que monta o relato.</b> Em Agentes de IA, crie um agente de análise que faz “Ler a conversa e montar o relato” e ligue-o.</span></p>}
        {p && a && (
          <>
            <div className="rl-grupo"><h3>O que a IA vai ler</h3>
              {!!p.mensagens?.textos && <p className="rl-linha"><MessageSquareText /><span><b>{plural(p.mensagens.textos, 'mensagem de texto', 'mensagens de texto')}</b><small>Do escritório e do contato, {umDia ? `de ${dia(p.mensagens.de!)}` : `de ${dia(p.mensagens.de!)} a ${dia(p.mensagens.ate!)}`}</small></span></p>}
              {audios > 0 && (faltam > 0 && p.transcricao.pronta ? (
                <Caixa titulo={plural(audios, 'áudio', 'áudios')} marcada={transcrever} onMudar={setTranscrever}
                  sub={transcrever ? `${jaTem}${jaTem ? `${faltam === 1 ? 'Falta 1, que será transcrito' : `Faltam ${faltam}, que serão transcritos`}` : faltam === 1 ? 'Será transcrito' : 'Serão transcritos'} pela OpenAI${faltam > p.transcricao.por_vez ? `, até ${p.transcricao.por_vez} por vez` : ''}`
                    : `${jaTem}${plural(faltam, 'ficará', 'ficarão')} de fora, sem transcrição`} />
              ) : (
                <p className="rl-linha"><MessageSquareText /><span><b>{plural(audios, 'áudio', 'áudios')}</b><small>{faltam ? `${jaTem}${plural(faltam, 'fica', 'ficam')} de fora: ${p.transcricao.motivo || 'sem transcrição'}` : 'A IA lê a transcrição'}</small></span></p>
              ))}
              {p.arquivos?.map((x) => {
                const marcada = !fora.includes(x.midia_id);
                const oQue = x.tipo === 'pdf' ? `PDF, ${plural(x.paginas || 0, 'página', 'páginas')}` : `Foto de ${dia(x.quando)}`;
                return <Caixa key={x.midia_id} titulo={x.nome} sub={marcada ? oQue : `${oQue}. Você desmarcou: não será ${x.tipo === 'pdf' ? 'enviado' : 'enviada'}`} marcada={marcada}
                  onMudar={(m) => setFora((l) => (m ? l.filter((i) => i !== x.midia_id) : [...l, x.midia_id]))} />;
              })}
              {p.vazio && <p className="k-campo-dica">Não há nada marcado que a IA possa ler.</p>}
            </div>
            {!!p.fora?.length && (
              <div className="rl-grupo"><h3>O que fica de fora</h3>
                {juntarNaoLidos(p.fora).map(({ titulo, motivo, item }, i) => { const I = iconeDe(item); return <p key={i} className="rl-linha"><I /><span><b>{titulo}</b><small>{motivo}</small></span></p>; })}
              </div>
            )}
            <div className="rl-grupo"><h3>IA e custo</h3>
              <dl className="rl-dados" aria-busy={calculando}>
                <dt>Agente</dt><dd>{p.agentes.length > 1 ? <select className="k-select" aria-label="Agente" value={a.id} onChange={(e) => setAgente(Number(e.target.value))}>{p.agentes.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select> : a.nome}</dd>
                <dt>IA</dt><dd>{a.modelo_nome}</dd>
                <dt>Custo estimado</dt><dd><b>{calculando ? 'calculando…' : p.custo_estimado == null ? 'não calculado para este modelo' : `até ${dolar(p.custo_estimado, true)}`}</b></dd>
                <dt>Resta hoje no escritório</dt><dd>{dolar(p.limite.resta_usd)} de {dolar(p.limite.teto_usd)}</dd>
              </dl>
              {transcrever && faltam > 0 && p.transcricao.pronta && <p className="k-campo-dica">A transcrição dos áudios é cobrada à parte pela OpenAI e não entra neste valor.</p>}
              {(p.partes || 0) > 1 && <p className="k-campo-dica">A conversa é longa: a IA lê em {p.partes} partes.</p>}
            </div>
            {!calculando && !p.cabe && <p className="k-modal-erro" role="alert">Esta análise passa do que resta hoje no limite do escritório. Espere até amanhã, desmarque arquivos ou peça ao dono para aumentar o limite no agente.</p>}
            {p.aviso && <p className="k-modal-erro" role="alert">{p.aviso}</p>}
            {a.nuvem && <p className="rl-aviso"><ShieldCheck /><span>No texto, CPF, telefone e nome do contato viram códigos antes de sair. {!!p.arquivos?.length && <b>Fotos e PDFs vão como estão.</b>}</span></p>}
          </>
        )}
      </div>
    </Modal>
  );
}

export function Caixa({ titulo, sub, marcada, onMudar, disabled }: { titulo: string; sub?: string; marcada: boolean; onMudar: (m: boolean) => void; disabled?: boolean }) {
  return <label className="rl-caixa"><input type="checkbox" checked={marcada} disabled={disabled} onChange={(e) => onMudar(e.target.checked)} /><span><b>{titulo}</b>{sub && <small>{sub}</small>}</span></label>;
}
