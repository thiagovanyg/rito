// Aba "Relato do caso" do cartão (WhatsApp, etapa 9). A IA lê a conversa e escreve um rascunho; uma pessoa corrige, apaga,
// acrescenta e aprova. O rascunho só chega aqui para quem pode abrir a conversa (a API garante).
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import {
  Check, CircleDollarSign, FilePenLine, FileText, History, Image as Foto, LoaderCircle, Lock, MessageCircle, Mic, Pencil, Plus, RotateCcw, Sparkles, Trash2, TriangleAlert, Undo2, UserRound, X,
} from 'lucide-react';
import { relatoApi, type AnaliseRelato, type FatoRelato, type OrigemFato, type TelaRelato, type VersaoRelato } from '../../lib/api-relato';
import { custo, dataDoFato, dolar, lerData, levarApontamentos, passosDaAnalise } from '../../lib/relato';
import { fusoDoEscritorio } from '../../lib/format';
import { AvisoErro, Blocos, Botao, Campo, Modal, Pilula } from '../../ui/kit';
import { ErroApi } from '../../lib/api';
import { avisar, confirmar } from '../../ui/perguntas';
import { urlDaMidia } from '../MidiaWhatsapp';
import { AnalisarConversa, Caixa, juntarNaoLidos } from './AnalisarConversa';
import { EstadoDaPeticao, UsarNaPeticao, escrevendoPeca } from './UsarNaPeticao';
import { mensagem } from './Modais';

const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() }).replace(/(\d\d):(\d\d)$/, '$1h$2') : '');
const ICONE = { mensagem: MessageCircle, audio: Mic, imagem: Foto, pdf: FileText };
const FALHA: Record<string, [string, string]> = {
  interrompida: ['Interrompida', 'O Rito foi reiniciado no meio da análise. Nenhum relato foi gravado, e a conversa continua como estava.'],
  cancelada: ['Cancelada', 'A análise foi cancelada. Nenhum relato foi gravado, e a conversa continua como estava.'],
  falhou: ['Não terminou', 'Nenhum relato foi gravado, e a conversa continua como estava.'],
};

export function RelatoDoCaso({ cardId, pedir, onPediu, onVerMensagem, onSujo, onMudou }: {
  cardId: number; /** já abre o "Analisar com IA" (veio do "Criar cartão") */ pedir?: boolean; onPediu?: () => void;
  onVerMensagem: (mensagemId: number) => void; onSujo: (sujo: boolean) => void; onMudou: () => void;
}) {
  const [tela, setTela] = useState<TelaRelato | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [janela, setJanela] = useState<'pedir' | 'versoes' | 'peticao' | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // o que ainda não foi salvo nunca some sozinho: se o rascunho mudar no servidor (análise nova ou outra pessoa), o aberto fica preso na tela
  const [preso, setPreso] = useState<VersaoRelato | null>(null);
  const [montagem, setMontagem] = useState<{ n: number; id?: number; levar?: Levar }>({ n: 0 }); // muda quando o rascunho da tela precisa recomeçar
  const sujo = useRef(false);
  const mostrado = useRef<VersaoRelato | null>(null);
  const antesDeAnalisar = useRef<(() => Promise<boolean>) | null>(null);
  const vez = useRef(0); // uma leitura que começou antes de um clique não passa por cima da resposta dele
  const receber = useCallback((t: TelaRelato) => {
    const m = mostrado.current;
    if (m && (t.rascunho?.id !== m.id || t.rascunho.revisao !== m.revisao)) { if (sujo.current) setPreso(m); else setMontagem((x) => ({ n: x.n + 1 })); }
    setTela(t);
  }, []);
  const carregar = useCallback(async () => {
    const n = vez.current;
    try { const t = await relatoApi.ver(cardId); if (vez.current === n) receber(t); } catch (e) { setErro(mensagem(e)); }
  }, [cardId, receber]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { if (pedir && tela?.pode_analisar) { setJanela('pedir'); onPediu?.(); } }, [pedir, tela?.pode_analisar]);

  // análise em andamento: olha de novo a cada 4 s, até terminar
  const andando = tela?.analise?.situacao === 'fila' || tela?.analise?.situacao === 'rodando';
  const escrevendo = escrevendoPeca(tela?.peticao);
  useEffect(() => {
    if (!andando && !escrevendo) return undefined;
    const t = window.setInterval(() => void carregar(), 4000);
    return () => window.clearInterval(t);
  }, [andando, escrevendo, carregar]);
  // a peça ficou pronta com o cartão aberto: o histórico e a aba "Peça e protocolo" mudaram
  const escrevia = useRef(false);
  useEffect(() => { if (escrevia.current && !escrevendo && tela?.peticao?.peca) onMudou(); escrevia.current = escrevendo; }, [escrevendo]);

  async function fazer(f: () => Promise<TelaRelato>, ok = ''): Promise<boolean> {
    setErro(''); setAviso(''); setOcupado(true); vez.current += 1;
    try { const t = await f(); vez.current += 1; setTela(t); setAviso(ok); return true; } catch (e) {
      setErro(mensagem(e));
      if (e instanceof ErroApi && e.status === 409) void carregar(); // mostra como ficou, sem perder o que não foi salvo
      return false;
    } finally { setOcupado(false); }
  }
  async function cancelar(f = relatoApi.cancelar) {
    setErro(''); setAviso(''); setOcupado(true);
    try { receber(await f(cardId)); } catch (e) { setErro(mensagem(e)); } finally { setOcupado(false); }
  }
  const mudouSujo = (s: boolean) => {
    sujo.current = s; onSujo(s);
    // nada mais por salvar: mostra o atual do zero, senão o texto antigo da caixa passaria por mudança desta pessoa
    if (!s && preso) { setPreso(null); setMontagem((x) => ({ n: x.n + 1 })); }
  };

  if (!tela) return <div className="fx-secao">{erro ? <AvisoErro texto={erro} /> : <Blocos linhas={4} />}</div>;
  const { analise, aprovado } = tela;
  const rascunho = preso ?? tela.rascunho;
  mostrado.current = rascunho;
  const abrirPedido = async () => { if (!antesDeAnalisar.current || await antesDeAnalisar.current()) setJanela('pedir'); };
  const peticao = tela.peticao && <EstadoDaPeticao p={tela.peticao} pode={tela.pode_usar_na_peticao} ocupado={ocupado} onCancelar={() => void cancelar(relatoApi.cancelarPeticao)} />;
  const abrirAtual = (l: Levar) => { sujo.current = false; setMontagem((x) => ({ n: x.n + 1, id: tela.rascunho?.id, levar: l })); setPreso(null); };
  return (
    <div className="fx-secao" data-livre>
      {erro && <AvisoErro texto={erro} />}
      {aviso && <p className="k-texto-ok" role="status" style={{ marginBottom: 12 }}>{aviso}</p>}
      {analise && andando && <Andamento a={analise} pode={tela.pode_analisar} ocupado={ocupado} onCancelar={() => void cancelar()} />}
      {analise && !andando && <Parou a={analise} pode={tela.pode_analisar} onDeNovo={() => void abrirPedido()} />}
      {rascunho && escrevendo && <section className="rl-bloco"><h3>Petição a partir do relato aprovado</h3>{peticao}</section>}
      {rascunho ? (
        <Rascunho key={`${rascunho.id}-${montagem.n}`} tela={tela} r={rascunho} cardId={cardId} ocupado={ocupado} fazer={fazer} inicio={montagem.id === rascunho.id ? montagem.levar : undefined}
          preso={!!preso} onAbrirAtual={abrirAtual} antesDeAnalisar={antesDeAnalisar} onSujo={mudouSujo} onMudou={onMudou} onVerMensagem={onVerMensagem}
          onDeNovo={tela.pode_analisar && !andando && !preso ? () => void abrirPedido() : undefined} onVersoes={tela.versoes.length > 1 ? () => setJanela('versoes') : undefined} />
      ) : aprovado ? (
        <Aprovado tela={tela} r={aprovado} onVerMensagem={onVerMensagem} onDeNovo={tela.pode_analisar && !andando ? () => void abrirPedido() : undefined}
          peticao={(tela.pode_usar_na_peticao || peticao) && (
            <section><h3>Usar na petição</h3>
              {!escrevendo && tela.pode_usar_na_peticao && <p className="rl-texto">Estes fatos entram no agente de petição, que escreve só o rascunho da peça.</p>}
              {peticao}
              {!escrevendo && tela.pode_usar_na_peticao && <Botao escuro={!tela.peticao?.peca} icone={FilePenLine} disabled={ocupado} onClick={() => setJanela('peticao')}>{tela.peticao?.peca ? 'Gerar outro rascunho' : 'Usar este relato na petição'}</Botao>}
            </section>
          )}
          rodape={(
            <div className="rl-rodape">
              <small>{tela.pode_editar_aprovado ? `Editar cria a versão ${Math.max(...tela.versoes.map((v) => v.versao)) + 1}, que precisa ser aprovada de novo. ` : ''}Quem não pode abrir a conversa vê a origem, mas sem o link.</small>
              {tela.versoes.length > 1 && <Botao icone={History} onClick={() => setJanela('versoes')}>Ver versões</Botao>}
              {tela.pode_editar_aprovado && <Botao icone={Pencil} disabled={ocupado} onClick={() => void fazer(() => relatoApi.editar(cardId))}>Editar</Botao>}
            </div>
          )} />
      ) : !analise && (
        <>
          <h3>Relato do caso</h3>
          <p className="rl-texto">A IA lê a conversa, os áudios, as fotos e os PDFs e escreve um rascunho do relato. Uma pessoa confere e aprova.</p>
          {tela.pode_analisar ? <div className="rl-fila"><Botao escuro icone={Sparkles} onClick={() => void abrirPedido()}>Analisar com IA</Botao><small>Nada é enviado ao contato.</small></div>
            : <p className="rl-texto">{tela.tem_conversa ? 'Quem pede a análise é dono, advogado ou assistente jurídico.' : 'Ainda não há relato aprovado neste cartão.'}</p>}
        </>
      )}
      {janela === 'pedir' && <AnalisarConversa cardId={cardId} onFechar={() => setJanela(null)} onPediu={() => { setJanela(null); setAviso(''); void carregar(); }} />}
      {/* ao fechar, lê de novo: o aviso "o relato aprovado mudou" manda fechar e conferir os fatos novos */}
      {janela === 'peticao' && aprovado && <UsarNaPeticao cardId={cardId} r={aprovado} onFechar={() => { setJanela(null); void carregar(); }} onPediu={(t) => { setJanela(null); setAviso(''); setErro(''); vez.current += 1; receber(t); }} />}
      {janela === 'versoes' && <Versoes tela={tela} cardId={cardId} onVerMensagem={onVerMensagem} onFechar={() => setJanela(null)} />}
    </div>
  );
}

// ---------- análise em andamento ou que não terminou ----------
function Passos({ a }: { a: AnaliseRelato }) {
  return (
    <ol className="rl-passos">
      {passosDaAnalise(a).map((p) => (
        <li key={p.texto} data-estado={p.estado}>
          {p.estado === 'ok' ? <Check /> : p.estado === 'agora' ? <LoaderCircle className="animate-spin" /> : p.estado === 'erro' ? <X /> : <i />}
          <span>{p.texto}{p.sub && <small>{p.sub}</small>}</span>
        </li>
      ))}
    </ol>
  );
}
function Andamento({ a, pode, ocupado, onCancelar }: { a: AnaliseRelato; pode: boolean; ocupado: boolean; onCancelar: () => void }) {
  return (
    <section className="rl-bloco" role="status">
      <div className="rl-fila rl-entre"><h3>Analisando a conversa</h3><Pilula tom="azul">{a.situacao === 'fila' ? 'Na fila' : 'Em andamento'}</Pilula></div>
      <p className="rl-texto">{a.situacao === 'fila' ? 'O Rito faz uma análise por vez; esta começa logo. ' : ''}Pode fechar o cartão e continuar trabalhando. O sino do Rito avisa quem pediu quando terminar.</p>
      <Passos a={a} />
      {pode && <div className="rl-fila"><Botao disabled={ocupado} onClick={onCancelar}>Cancelar análise</Botao><small>O que a IA já leu pode ser cobrado.</small></div>}
    </section>
  );
}
function Parou({ a, pode, onDeNovo }: { a: AnaliseRelato; pode: boolean; onDeNovo: () => void }) {
  const [rotulo, texto] = FALHA[a.situacao] || FALHA.falhou;
  return (
    <section className="rl-bloco">
      <div className="rl-fila rl-entre"><h3>A análise não terminou</h3><Pilula tom={a.situacao === 'cancelada' ? 'suave' : 'urgente'}>{rotulo}</Pilula></div>
      <p className="rl-texto">{a.situacao === 'falhou' && a.motivo ? `${a.motivo} ` : ''}{texto}</p>
      {a.situacao !== 'cancelada' && <Passos a={a} />}
      <p className="rl-aviso"><CircleDollarSign /><span>{a.cobrada ? `Esta tentativa pode ter sido cobrada${a.custo_usd ? ` (cerca de ${dolar(a.custo_usd, true)})` : ''}.` : 'Esta tentativa não chegou a ser cobrada pela IA.'} O Rito não tenta de novo sozinho, porque cada tentativa é cobrada.</span></p>
      {pode && <div className="rl-fila"><Botao escuro icone={RotateCcw} onClick={onDeNovo}>Analisar de novo</Botao></div>}
    </section>
  );
}

// ---------- pedaços comuns ----------
function Prescricao({ motivos }: { motivos: string[] }) {
  if (!motivos.length) return null;
  return <div className="rl-alerta"><TriangleAlert /><span><b>Possível prescrição, conferir</b>{motivos.map((m) => <span key={m} className="block">{m.charAt(0).toUpperCase() + m.slice(1)}</span>)}Este aviso é interno: não é dito ao contato.</span></div>;
}
function Origem({ o, onVerMensagem }: { o: OrigemFato; onVerMensagem: (id: number) => void }) {
  const I = ICONE[o.tipo] || MessageCircle;
  if (o.midia_id && (o.tipo === 'pdf' || o.tipo === 'imagem')) return <a className="rl-elo" href={`${urlDaMidia(o.midia_id)}${o.pagina ? `#page=${o.pagina}` : ''}`} target="_blank" rel="noreferrer"><I />{o.rotulo}</a>;
  if (o.mensagem_id) return <button type="button" className="rl-elo" onClick={() => onVerMensagem(o.mensagem_id!)}><I />{o.rotulo}</button>;
  return <small><I />{o.rotulo}</small>;
}
function Fato({ f, onVerMensagem, acoes }: { f: FatoRelato; onVerMensagem: (id: number) => void; acoes?: ReactNode }) {
  const [verIa, setVerIa] = useState(false);
  return (
    <li>
      <time>{dataDoFato(f.data)}</time>
      <div>
        <span className="rl-escrito">{f.texto}</span>
        {(f.origem || !f.acrescentado_por) && <div className="rl-origem">{f.origem ? <Origem o={f.origem} onVerMensagem={onVerMensagem} /> : <Pilula tom="alerta">Sem origem, conferir</Pilula>}</div>}
        {f.acrescentado_por && <div className="rl-origem"><small><UserRound />Acrescentado por {f.acrescentado_por}</small></div>}
        {f.corrigido_por && <div className="rl-origem"><small><UserRound />Corrigido por {f.corrigido_por}</small>{f.texto_ia && <button type="button" className="rl-elo" aria-expanded={verIa} onClick={() => setVerIa(!verIa)}>{verIa ? 'Esconder texto da IA' : 'Ver texto da IA'}</button>}</div>}
        {verIa && f.texto_ia && <p className="rl-texto-ia"><b>{dataDoFato(f.texto_ia.data)}</b> {f.texto_ia.texto}</p>}
      </div>
      {acoes && <span className="rl-acoes">{acoes}</span>}
    </li>
  );
}

function EditarFato({ f, limite, ocupado, onSalvar, onFechar }: { f?: FatoRelato; limite: number; ocupado: boolean; onSalvar: (d: { data: string | null; texto: string }) => void; onFechar: () => void }) {
  const [data, setData] = useState(f?.data ? dataDoFato(f.data) : '');
  const [texto, setTexto] = useState(f?.texto || '');
  const lida = lerData(data);
  return (
    <li className="rl-editando">
      <div className="k-form">
        <div className="rl-fila rl-entre"><b>{f ? 'Editar fato' : 'Acrescentar fato'}</b>{f?.origem && <small>Origem: {f.origem.rotulo}</small>}</div>
        <Campo rotulo="Data (dia, só mês e ano, ou só o ano; pode ficar vazia)"><input className="k-input" value={data} maxLength={20} placeholder="14/11/2024, 11/2024 ou 2024" onChange={(e) => setData(e.target.value)} /></Campo>
        {lida === undefined && <p className="k-texto-urgente" role="alert">Não entendi esta data. Escreva como 14/11/2024, 11/2024 ou 2024.</p>}
        <Campo rotulo="O que aconteceu"><textarea className="k-textarea" rows={3} autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} /></Campo>
        <Contagem n={texto.trim().length} limite={limite} />
        <div className="rl-fila rl-fim"><Botao className="k-botao-mini" onClick={onFechar}>Cancelar</Botao><Botao escuro className="k-botao-mini" disabled={ocupado || !texto.trim() || lida === undefined || texto.trim().length > limite} onClick={() => onSalvar({ data: lida ?? null, texto: texto.trim() })}>Salvar fato</Botao></div>
      </div>
    </li>
  );
}
/** avisa perto do limite; nada é cortado */
function Contagem({ n, limite, sempre }: { n: number; limite: number; sempre?: boolean }) {
  if (!sempre && n < limite * 0.8) return null;
  const t = (x: number) => x.toLocaleString('pt-BR');
  return <small className={n > limite ? 'k-texto-urgente' : 'k-campo-dica'} role={n > limite ? 'alert' : undefined}>{n > limite ? `Passou do limite: ${t(n)} de ${t(limite)} letras. Reduza para salvar; nada foi cortado.` : `${t(n)} de ${t(limite)} letras`}</small>;
}

// ---------- rascunho ----------
type Fazer = (f: () => Promise<TelaRelato>, ok?: string) => Promise<boolean>;
/** o que a pessoa ainda não salvou e vai junto para o rascunho atual */
type Levar = { notas?: string; marcados?: Record<number, boolean> };
function Rascunho({ tela, r, cardId, ocupado: salvando, fazer, inicio, preso, onAbrirAtual, antesDeAnalisar, onSujo, onMudou, onVerMensagem, onDeNovo, onVersoes }: {
  tela: TelaRelato; r: VersaoRelato; cardId: number; ocupado: boolean; fazer: Fazer; inicio?: Levar; /** o rascunho atual já é outro: aqui só se lê e se copia */ preso: boolean;
  onAbrirAtual: (l: Levar) => void; antesDeAnalisar: MutableRefObject<(() => Promise<boolean>) | null>; onSujo: (s: boolean) => void; onMudou: () => void; onVerMensagem: (id: number) => void; onDeNovo?: () => void; onVersoes?: () => void;
}) {
  const pode = tela.pode_mexer_rascunho || preso;
  const ocupado = salvando || preso;
  const [editando, setEditando] = useState<string | null>(null); // id do fato, ou 'novo'
  const [notas, setNotas] = useState(inicio?.notas ?? r.apontamentos);
  const [marcados, setMarcados] = useState<Record<number, boolean>>(inicio?.marcados || {});
  const [faltas, setFaltas] = useState<string | null>(null); // lista em edição, uma por linha
  const docs = r.privado?.documentos || [];
  const marcado = (id: number) => marcados[id] ?? !!docs.find((d) => d.midia_id === id)?.marcado;
  const mudouDoc = docs.some((d) => marcado(d.midia_id) !== d.marcado);
  const mudouNota = notas.trim() !== r.apontamentos.trim();
  const longo = notas.trim().length > tela.limites.apontamentos;
  const sujo = pode && (mudouDoc || mudouNota || editando !== null || faltas !== null);
  useEffect(() => { onSujo(sujo); }, [sujo]);
  useEffect(() => () => onSujo(false), []);

  const qual = { relato_id: r.id, revisao: r.revisao };
  const pendente = () => ({ ...(mudouNota ? { apontamentos: notas.trim() } : {}), ...(mudouDoc ? { documentos: docs.map((d) => ({ midia_id: d.midia_id, marcado: marcado(d.midia_id) })) } : {}) });
  const temPendente = mudouNota || mudouDoc;
  const mudarFato = (id: string, d: { data?: string | null; texto?: string; apagado?: boolean }) => fazer(() => relatoApi.mudarFato(cardId, id, { ...qual, ...d }));
  async function aprovar() {
    const quantos = docs.filter((d) => marcado(d.midia_id)).length;
    if (!await confirmar({ titulo: 'Aprovar este relato?', texto: `Quem vê este cartão passa a ver o relato e os apontamentos.${quantos ? ` ${quantos === 1 ? '1 documento vai' : `${quantos} documentos vão`} para Arquivos.` : ' Nenhum documento vai para Arquivos.'}`, botao: 'Aprovar relato' })) return;
    let atual = qual;
    if (temPendente && !await fazer(async () => { const t = await relatoApi.salvar(cardId, { ...qual, ...pendente() }); atual = { ...qual, revisao: t.rascunho!.revisao }; return t; })) return;
    if (await fazer(() => relatoApi.aprovar(cardId, atual), 'Relato aprovado.')) onMudou();
  }
  // "Analisar de novo": a análise leva os apontamentos salvos, então salva antes o que estiver pendente
  async function preparar() {
    const falta = preso ? 'Este rascunho já não é o atual. Abra o atual, no aviso no alto da tela.'
      : editando !== null ? 'Salve ou cancele o fato que está aberto. Assim nada do que você escreveu se perde.'
        : faltas !== null ? 'Salve ou cancele a lista "O que parece faltar", que está aberta. Assim nada do que você escreveu se perde.'
          : longo ? 'Os apontamentos passaram do limite de letras. Reduza e salve o rascunho.' : '';
    if (falta) { await avisar({ titulo: 'Antes de analisar de novo', texto: falta }); return false; }
    return !pode || !temPendente || fazer(() => relatoApi.salvar(cardId, { ...qual, ...pendente() }), 'Rascunho salvo antes da nova análise.');
  }
  useEffect(() => { antesDeAnalisar.current = preparar; return () => { antesDeAnalisar.current = null; }; });

  const novo = tela.rascunho; // só difere de r quando este está preso
  async function abrirAtual() {
    const perde = [editando !== null && 'o fato que está aberto', faltas !== null && 'a lista "O que parece faltar"', !novo && mudouNota && 'os apontamentos por salvar', !novo && mudouDoc && 'as marcas nos documentos'].filter(Boolean);
    if (perde.length && !await confirmar({ titulo: 'Abrir o relato atual?', texto: `Não vai junto: ${perde.join(', ')}. Copie antes o que quiser guardar.`, botao: 'Abrir o atual' })) return;
    onAbrirAtual({ ...(mudouNota && novo ? { notas: levarApontamentos(notas, r.apontamentos, novo.apontamentos) } : {}), marcados });
  }
  async function descartar() {
    if (await confirmar({ titulo: 'Descartar este rascunho?', texto: 'O rascunho, as correções e os apontamentos desta versão são apagados. A conversa e as versões anteriores continuam.', botao: 'Descartar' })) await fazer(() => relatoApi.descartar(cardId, qual), 'Rascunho descartado.');
  }

  return (
    <>
      <div className="rl-fila rl-entre">
        <div className="rl-fila"><h3>Relato do caso</h3><Pilula tom="alerta">Rascunho</Pilula>{tela.pessoal && <Pilula tom="suave" semPonto><Lock className="h-3.5 w-3.5" /> Só você vê</Pilula>}</div>
        <small>{r.modelo_nome} · {quando(r.analisado_em)} · {custo(r.custo_usd)}</small>
      </div>
      {preso && (
        <div className="rl-alerta" role="alert"><TriangleAlert /><span><b>{!novo ? 'Este rascunho já foi aprovado ou descartado' : novo.id !== r.id ? 'O relato novo ficou pronto' : 'Este rascunho mudou em outra tela'}</b>
          O que você ainda não salvou continua aqui na tela. {novo ? 'Ao abrir o atual, seus apontamentos e as marcas nos documentos vão junto, para você conferir e salvar.' : 'Copie o que quiser guardar e abra o atual.'}</span>
          <Botao className="k-botao-mini" disabled={salvando} onClick={() => void abrirAtual()}>{novo && novo.id !== r.id ? 'Abrir o relato novo' : 'Abrir o atual'}</Botao></div>
      )}
      {!preso && <Novas n={tela.mensagens_novas} onDeNovo={onDeNovo} />}
      <Prescricao motivos={r.prescricao} />
      <div className="rl-colunas">
        <section>
          <h3>Fatos, em ordem de data</h3>
          {!r.fatos.length && <p className="rl-texto">A IA não encontrou fatos nesta conversa.</p>}
          <ol className="rl-fatos">
            {r.fatos.map((f) => (editando === f.id
              ? <EditarFato key={f.id} f={f} limite={tela.limites.fato} ocupado={ocupado} onFechar={() => setEditando(null)} onSalvar={(d) => void mudarFato(f.id, d).then((ok) => { if (ok) setEditando(null); })} />
              : <Fato key={f.id} f={f} onVerMensagem={onVerMensagem} acoes={pode && (
                <>
                  <button type="button" className="sl-icone-btn" aria-label={`Editar fato: ${f.texto.slice(0, 60)}`} disabled={ocupado || editando !== null} onClick={() => setEditando(f.id)}><Pencil className="h-4 w-4" /></button>
                  <button type="button" className="sl-icone-btn" aria-label={`Apagar fato: ${f.texto.slice(0, 60)}`} disabled={ocupado || editando !== null} onClick={() => void mudarFato(f.id, { apagado: true })}><Trash2 className="h-4 w-4" /></button>
                </>
              )} />))}
            {r.privado?.apagados.map((f) => (
              <li key={f.id} className="rl-apagado"><div>Fato apagado: “{f.texto}”</div>{pode && <Botao className="k-botao-mini" icone={Undo2} disabled={ocupado} onClick={() => void mudarFato(f.id, { apagado: false })}>Desfazer</Botao>}</li>
            ))}
            {editando === 'novo' && <EditarFato limite={tela.limites.fato} ocupado={ocupado} onFechar={() => setEditando(null)} onSalvar={(d) => void fazer(() => relatoApi.acrescentar(cardId, { ...qual, ...d })).then((ok) => { if (ok) setEditando(null); })} />}
          </ol>
          {pode && editando === null && <Botao className="k-botao-mini" icone={Plus} disabled={ocupado} onClick={() => setEditando('novo')}>Acrescentar fato</Botao>}
          <section className="rl-notas">
            <h3 id="rl-notas">Apontamentos e apurações</h3>
            <p className="rl-texto">Texto livre da equipe, sem data. A IA não escreve aqui.</p>
            {pode ? (
              <>
                <textarea className="k-textarea" aria-labelledby="rl-notas" rows={Math.min(14, Math.max(4, notas.split('\n').length + 2))} placeholder="Escreva o que você apurou, impressões, dúvidas e o que conferir" value={notas} onChange={(e) => setNotas(e.target.value)} />
                <Contagem n={notas.trim().length} limite={tela.limites.apontamentos} sempre />
              </>
            ) : <p className="rl-escrito">{r.apontamentos || 'Nada escrito.'}</p>}
            {r.apontamentos_por && <div className="rl-origem"><small><UserRound />Por {r.apontamentos_por}, em {quando(r.apontamentos_em)}</small></div>}
          </section>
        </section>
        <div className="rl-lado">
          <section>
            <h3>O que parece faltar</h3>
            {faltas === null ? (
              <>
                {r.faltas.length ? <ul className="rl-lista">{r.faltas.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="rl-texto">Nada na lista.</p>}
                {pode && <button type="button" className="rl-elo" disabled={ocupado} onClick={() => setFaltas(r.faltas.join('\n'))}><Pencil />Editar esta lista</button>}
              </>
            ) : (
              <>
                <textarea className="k-textarea" aria-label="O que parece faltar, um item por linha" rows={6} autoFocus value={faltas} onChange={(e) => setFaltas(e.target.value)} />
                <p className="k-campo-dica">Um item por linha.</p>
                <div className="rl-fila rl-fim"><Botao className="k-botao-mini" onClick={() => setFaltas(null)}>Cancelar</Botao>
                  <Botao escuro className="k-botao-mini" disabled={ocupado} onClick={() => void fazer(() => relatoApi.salvar(cardId, { ...qual, faltas: faltas.split('\n') })).then((ok) => { if (ok) setFaltas(null); })}>Salvar lista</Botao></div>
              </>
            )}
          </section>
          {!!r.privado?.nao_lidos.length && <section><h3>O que a IA não leu</h3><ul className="rl-lista">{juntarNaoLidos(r.privado.nao_lidos).map((x, i) => <li key={i}>{x.titulo}: {x.motivo.charAt(0).toLowerCase() + x.motivo.slice(1)}</li>)}</ul></section>}
          {!!docs.length && (
            <section>
              <h3>Documentos para o cartão</h3>
              <p className="rl-texto">{tela.pessoal ? 'Marque os que vão para Arquivos. Vêm desmarcados porque a conversa é pessoal, e a equipe que vê o quadro poderá abrir os que você marcar.' : 'Os marcados vão para Arquivos quando o relato for aprovado. Quem vê o quadro poderá abri-los.'}</p>
              {docs.map((d) => <Caixa key={d.midia_id} titulo={d.nome} sub={d.tipo || (d.tipo_arquivo === 'pdf' ? 'PDF' : 'Foto')} marcada={marcado(d.midia_id)} disabled={!pode} onMudar={(m) => setMarcados({ ...marcados, [d.midia_id]: m })} />)}
            </section>
          )}
        </div>
      </div>
      {pode && (
        <div className="rl-rodape">
          <small>{preso ? 'Este rascunho já não é o atual. Para salvar ou aprovar, abra o atual no aviso no alto da tela.' : `Ao aprovar, quem vê este cartão passa a ver o relato e os apontamentos.${tela.pessoal ? ' A conversa continua só sua.' : ''}`}</small>
          {onVersoes && <Botao icone={History} onClick={onVersoes}>Ver versões</Botao>}
          <Botao icone={Trash2} disabled={ocupado} onClick={() => void descartar()}>Descartar</Botao>
          <Botao disabled={ocupado || !temPendente || longo} onClick={() => void fazer(() => relatoApi.salvar(cardId, { ...qual, ...pendente() }), 'Rascunho salvo.')}>Salvar rascunho</Botao>
          <Botao escuro icone={Check} disabled={ocupado || longo || editando !== null || faltas !== null} onClick={() => void aprovar()}>Aprovar relato</Botao>
        </div>
      )}
    </>
  );
}

function Novas({ n, onDeNovo }: { n: number; onDeNovo?: () => void }) {
  if (!n) return null;
  return (
    <div className="rl-alerta" data-neutro><MessageCircle /><span><b>{n === 1 ? 'Chegou 1 mensagem' : `Chegaram ${n} mensagens`} depois da análise</b>O relato não mudou sozinho. Analisar de novo cria um rascunho novo e guarda este.</span>
      {onDeNovo && <Botao className="k-botao-mini" icone={RotateCcw} onClick={onDeNovo}>Analisar de novo</Botao>}</div>
  );
}

// ---------- aprovado (e versões antigas, só para ler) ----------
function Aprovado({ tela, r, rodape, peticao, onVerMensagem, onDeNovo, antiga }: { tela: TelaRelato; r: VersaoRelato; rodape?: ReactNode; peticao?: ReactNode; onVerMensagem: (id: number) => void; onDeNovo?: () => void; antiga?: boolean }) {
  return (
    <>
      <div className="rl-fila rl-entre">
        <div className="rl-fila"><h3>Relato do caso</h3>{r.situacao === 'aprovado' ? <Pilula tom="ok">Aprovado</Pilula> : <Pilula tom="suave">Não aprovado</Pilula>}</div>
        <small>{r.aprovado_por ? `Por ${r.aprovado_por}, em ${quando(r.aprovado_em)}` : quando(r.analisado_em)} · versão {r.versao} · {custo(r.custo_usd)}</small>
      </div>
      {!antiga && <Novas n={tela.mensagens_novas} onDeNovo={onDeNovo} />}
      <Prescricao motivos={r.prescricao} />
      <div className="rl-colunas">
        <section>
          <h3>Fatos, em ordem de data</h3>
          <ol className="rl-fatos">{r.fatos.map((f) => <Fato key={f.id} f={f} onVerMensagem={onVerMensagem} />)}</ol>
          {r.apontamentos && <section className="rl-notas"><h3>Apontamentos e apurações</h3><p className="rl-escrito">{r.apontamentos}</p>{r.apontamentos_por && <div className="rl-origem"><small><UserRound />Por {r.apontamentos_por}, em {quando(r.apontamentos_em)}</small></div>}</section>}
        </section>
        <div className="rl-lado">
          {peticao}
          {!!r.faltas.length && <section><h3>Ainda falta</h3><ul className="rl-lista">{r.faltas.map((x, i) => <li key={i}>{x}</li>)}</ul></section>}
          {!!r.documentos.length && <section><h3>Documentos em Arquivos</h3>{r.documentos.map((d, i) => <p key={i} className="rl-linha"><FileText /><span>{d.nome}{d.tipo && <small>{d.tipo}</small>}</span></p>)}</section>}
        </div>
      </div>
      {rodape}
    </>
  );
}

function Versoes({ tela, cardId, onVerMensagem, onFechar }: { tela: TelaRelato; cardId: number; onVerMensagem: (id: number) => void; onFechar: () => void }) {
  const [aberta, setAberta] = useState<VersaoRelato | null>(null);
  const [erro, setErro] = useState('');
  const vez = useRef(0);
  const abrir = (id: number) => { const n = ++vez.current; setErro(''); relatoApi.versao(cardId, id).then((r) => { if (vez.current === n) setAberta(r.relato); }).catch((e) => setErro(mensagem(e))); };
  return (
    <Modal titulo={aberta ? `Versão ${aberta.versao}` : 'Versões do relato'} sub="As versões anteriores ficam guardadas, só para ler." onFechar={onFechar} largura={960} semAviso
      rodape={<>{aberta && <Botao onClick={() => setAberta(null)}>Ver todas</Botao>}<Botao onClick={onFechar}>Fechar</Botao></>}>
      {erro && <AvisoErro texto={erro} />}
      {aberta ? <Aprovado tela={tela} r={aberta} antiga onVerMensagem={(id) => { onFechar(); onVerMensagem(id); }} /> : tela.versoes.map((v) => (
        <div key={v.id} className="fx-item">
          <div>Versão {v.versao}<small>{v.aprovado_em ? `Aprovada por ${v.aprovado_por || 'pessoa removida'}, em ${quando(v.aprovado_em)}` : `Criada por ${v.criado_por || 'pessoa removida'}, em ${quando(v.criado_em)}`}</small></div>
          <Pilula tom={v.situacao === 'aprovado' ? 'ok' : v.situacao === 'rascunho' ? 'alerta' : 'suave'}>{v.situacao === 'aprovado' ? 'Aprovada' : v.situacao === 'rascunho' ? 'Rascunho atual' : 'Não aprovada'}</Pilula>
          <Botao className="k-botao-mini" onClick={() => abrir(v.id)}>Abrir</Botao>
        </div>
      ))}
    </Modal>
  );
}
