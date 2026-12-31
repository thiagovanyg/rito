// O cartão aberto: formulário da fase, demais campos, ligações, tarefas, comentários, histórico e arquivos.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react';
import { Archive, Briefcase, MessageCircle, Paperclip, RotateCcw, Send } from 'lucide-react';
import { cargoPode, type SessaoRito } from '../../lib/api';
import { fluxosApi, type DetalheCard, type DetalheFluxo, type EventoCard, type FluxoComFases, type Valores } from '../../lib/api-fluxos';
import { mostrarValor, mudancas } from '../../lib/fluxos';
import { adiados } from '../../lib/adiados';
import { resumoDoCaso } from '../../lib/resumo-caso';
import { arquivarComDesfazer, moverComDesfazer, SEM_CONFERENCIA } from '../../lib/mover-cartao';
import { CAMPOS_DO_TOPO, corDaFase } from '../../lib/quadros-cartao';
import { FormTarefa } from './FormTarefa';
import { PrazoDoCartao } from './PrazoDoCartao';
import { diffDiasIso, fusoDoEscritorio } from '../../lib/format';
import { semaforoPorDias } from '../../lib/semaforo';
import { Abas, AvisoErro, Botao, Campo, dataBr, Modal, Pilula, Vazio, Blocos } from '../../ui/kit';
import { arquivoEmBase64, CamposFormulario, paraRascunho, Vinculo, type Opcao } from './CamposFormulario';
import { ResumoDoCaso } from './ResumoDoCaso';
import { CardJuridico } from './CardJuridico';
import { CardConversa } from './CardConversa';
import { RelatoDoCaso } from './RelatoDoCaso';
import { CardContrato } from './CardContrato';
import { CardDocumentos } from './CardDocumentos';
import { EnviarAoDrive, PastaNoDrive, SeloDrive } from '../EnviarAoDrive';
import { EnviarCard, formularioDe, itensDeSaida, mensagem, MoverCard } from './Modais';
import { confirmar } from '../../ui/perguntas';
import { useAba, useTextoNaoSalvo } from '../../lib/endereco';
import { TrocaSuave } from '../../ui/troca';

type Aba = 'dados' | 'juridico' | 'relato' | 'conversa' | 'contrato' | 'documentos' | 'tarefas' | 'comentarios' | 'historico' | 'arquivos';

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() });

const NOMES_COLUNA: Record<string, string> = {
  titulo: 'o título', responsavel_id: 'o responsável', tags: 'as etiquetas', prazo: 'o prazo fatal',
  cliente_id: 'o cliente', caso_id: 'o caso', processo_id: 'o processo',
};

function descrever(e: EventoCard): string {
  const rotulo = String(e.dados?.rotulo ?? NOMES_COLUNA[String(e.dados?.campo)] ?? 'um campo');
  switch (e.tipo) {
    case 'criado': return e.para ? `Criado na fase “${e.para}”` : 'Importado';
    case 'moveu': return `Passou de “${e.de}” para “${e.para}”${e.dados?.motivo_perda ? ` (${e.dados.motivo_perda})` : ''}`;
    case 'fluxo': return `Enviado do quadro “${e.de}” para “${e.para}”`;
    case 'campo': if (e.dados?.conferido === false) return 'Data da publicação corrigida: o prazo precisa ser conferido de novo';
      if (e.dados?.conferido && !e.dados.rotulo) return e.para ? `Conferiu o prazo: ${dataBr(e.para)}` : 'Marcou que não há prazo';
      if (e.dados?.campo === 'prazo') return `Alterou ${rotulo}: ${e.de ? dataBr(e.de) : 'vazio'} → ${e.para ? dataBr(e.para) : 'vazio'}`;
      return e.dados?.rotulo ? `${rotulo}: ${e.de || 'vazio'} → ${e.para || 'vazio'}` : `Alterou ${rotulo}`;
    case 'comentario': return 'Comentou';
    case 'tarefa': if (e.dados?.vencimento) return `Tarefa “${e.dados.titulo ?? ''}”: vencimento ${e.de ? dataBr(e.de) : 'vazio'} → ${e.para ? dataBr(e.para) : 'vazio'}`;
      return `Tarefa “${e.dados?.titulo ?? ''}”: ${e.para}`;
    case 'arquivo': return `Anexou “${e.para}”`;
    case 'peca': case 'protocolo': return e.para || '';
    case 'arquivado': return 'Arquivou o cartão';
    case 'desarquivado': return 'Desarquivou o cartão';
    default: return e.tipo;
  }
}

export function CardDetalhe({ cardId, fluxos, pessoas, sessao, onFechar, onMudou, analisar = false }: {
  /** veio do "Criar cartão" com "Analisar com IA depois de criar": abre o relato já no pedido */
  analisar?: boolean; cardId: number; fluxos: FluxoComFases[]; pessoas: Opcao[]; sessao: SessaoRito; onFechar: () => void; onMudou: () => void;
}) {
  const [dados, setDados] = useState<DetalheCard | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheFluxo | null>(null);
  const [rascunho, setRascunho] = useState<Valores>({});
  const [original, setOriginal] = useState<Valores>({});
  const [base, setBase] = useState({ titulo: '', responsavel_id: 0, tags: '', cliente_id: 0, processo_id: 0, caso_id: 0 });
  const [aba, setAba] = useAba<Aba>(['dados', 'juridico', 'relato', 'conversa', 'contrato', 'documentos', 'tarefas', 'comentarios', 'historico', 'arquivos'], 'dados', 'parte');
  const [janela, setJanela] = useState<'mover' | 'enviar' | null>(null);
  const [destino, setDestino] = useState<number | undefined>(undefined);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [comentario, setComentario] = useState('');
  const [foiPara, setFoiPara] = useState(''); // uma automação levou o cartão a outro lugar
  const [verOutros, setVerOutros] = useState(false);
  const [pedirAnalise, setPedirAnalise] = useState(analisar);
  const [relatoSujo, setRelatoSujo] = useState(false);
  const [mensagemAlvo, setMensagemAlvo] = useState<number | null>(null);
  useEffect(() => { if (analisar) setAba('relato'); }, []);
  const outrosRef = useRef<HTMLDetailsElement>(null);

  // onde o cartão estava e para onde a pessoa o mandou: qualquer outro lugar foi uma automação que escolheu
  const lugar = useRef<{ fluxo: number; fase: number } | null>(null);
  const pedida = useRef<number | undefined>(undefined);

  /** manterRascunho: depois de comentar ou anexar, o que está sendo digitado não se perde */
  const carregar = useCallback(async (manterRascunho = false) => {
    try {
      const d = await fluxosApi.card(cardId);
      const f = await fluxosApi.detalhe(d.card.fluxo_id);
      const antes = lugar.current;
      if (antes && (antes.fluxo !== d.card.fluxo_id || (antes.fase !== d.card.fase_id && d.card.fase_id !== pedida.current))) {
        setFoiPara(`O cartão seguiu sozinho para ${d.card.fluxo_nome}: ${d.card.fase_nome}.`);
      }
      lugar.current = { fluxo: d.card.fluxo_id, fase: d.card.fase_id };
      setDados(d);
      setDetalhe(f);
      if (manterRascunho) return;
      const r = paraRascunho(d.card.valores, f.campos);
      setRascunho(r);
      setOriginal(r);
      const c = d.card;
      setBase({ titulo: c.titulo, responsavel_id: c.responsavel_id || 0, tags: c.tags.join(', '),
        cliente_id: c.cliente_id || 0, processo_id: c.processo_id || 0, caso_id: c.caso_id || 0 });
    } catch (e) { setErro(mensagem(e)); }
  }, [cardId]);
  useEffect(() => { carregar(); }, [carregar]);

  async function fazer(f: () => Promise<unknown>, manterRascunho = true, ok = '') {
    setErro('');
    setAviso('');
    try {
      await adiados.gravarDoCartao(cardId); // a mudança de fase que esperava o "Desfazer" vem antes
      await f(); await carregar(manterRascunho); onMudou(); setAviso(ok); vigiar(); return true;
    } catch (e) { setErro(mensagem(e)); return false; }
  }

  // Esc, clique fora e "voltar" do navegador não podem jogar fora o que foi digitado e não salvo
  const c0 = dados?.card;
  const sujo = !!c0 && (Object.keys(mudancas(original, rascunho)).length > 0 || base.titulo !== c0.titulo
    || (base.responsavel_id || 0) !== (c0.responsavel_id || 0) || base.tags !== c0.tags.join(', ')
    || (base.cliente_id || 0) !== (c0.cliente_id || 0) || (base.processo_id || 0) !== (c0.processo_id || 0) || (base.caso_id || 0) !== (c0.caso_id || 0));
  // a mudança de fase nos 5 segundos do "Desfazer": o cartão aberto já mostra a fase nova
  const { fila } = useSyncExternalStore(adiados.assinar, adiados.estado);
  const pendente = fila.flatMap((a) => a.mudancas).find((m) => m.card.id === cardId && m.para !== undefined)?.para;
  if (pendente !== undefined) pedida.current = pendente;
  const agora = useRef({ sujo, fluxo: 0, fase: 0, pendente });
  agora.current = { sujo, fluxo: c0?.fluxo_id ?? 0, fase: c0?.fase_id ?? 0, pendente };

  // automações rodam logo depois de gravar e podem levar o cartão a outra fase ou quadro: sem isto ele "sumiria" daqui
  const relogios = useRef<number[]>([]);
  const vigiar = useCallback(() => {
    relogios.current.forEach((t) => window.clearTimeout(t));
    relogios.current = [2000, 6000].map((ms) => window.setTimeout(async () => {
      const d = await fluxosApi.card(cardId).catch(() => null);
      const a = agora.current;
      if (!d || !a.fluxo || a.pendente !== undefined || (d.card.fluxo_id === a.fluxo && d.card.fase_id === a.fase)) return;
      await carregar(a.sujo);
      onMudou();
    }, ms));
  }, [cardId, carregar, onMudou]);
  useEffect(() => () => relogios.current.forEach((t) => window.clearTimeout(t)), []);
  useEffect(() => adiados.aoGravar(() => { vigiar(); return carregar(agora.current.sujo); }), [carregar, vigiar]);
  useEffect(() => { if (verOutros) outrosRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [verOutros]);

  const descartar = () => confirmar({ titulo: 'Descartar as mudanças deste cartão?', texto: 'Há mudanças não salvas. Elas se perdem.', botao: 'Descartar', cancelar: 'Continuar editando' });
  const podeSair = async () => !(sujo || relatoSujo) || descartar();
  const descartado = useRef(false); // já aceitou perder: não pergunta de novo
  useTextoNaoSalvo((novo) => (sujo || relatoSujo) && !descartado.current && new URL(novo).searchParams.get('cartao') !== String(cardId), descartar);

  if (!dados || !detalhe) {
    return <Modal titulo="Cartão" onFechar={onFechar} largura={820}>{erro ? <p className="k-modal-erro">{erro}</p> : <Blocos linhas={5} />}</Modal>;
  }
  const fasePendente = detalhe.fases.find((f) => f.id === pendente);
  const card = fasePendente ? { ...dados.card, fase_id: fasePendente.id, fase_nome: fasePendente.nome } : dados.card;
  const fechar = () => { setJanela(null); carregar(); };
  const depois = () => { setJanela(null); setFoiPara(''); lugar.current = null; carregar(); onMudou(); }; // a pessoa mesma enviou
  if (janela === 'mover') return <MoverCard detalhe={detalhe} card={card} faseInicial={destino} pessoas={pessoas} onFechar={fechar} onMovido={() => setJanela(null)} />;
  if (janela === 'enviar') return <EnviarCard detalhe={detalhe} card={card} fluxos={fluxos} pessoas={pessoas} onFechar={fechar} onEnviado={depois} />;

  const juridico = sessao.permissoes.juridico;
  const temConversa = !!(card.conversa_id || card.lead_id) && cargoPode(sessao, 'whatsapp', 'ver');
  // o texto do relato por salvar vive dentro da aba: sair dela pergunta antes (o do formulário fica guardado aqui)
  const irParaAba = (v: Aba) => { if (v === aba) return; if (!relatoSujo) setAba(v); else void descartar().then((ok) => { if (ok) { setRelatoSujo(false); setAba(v); } }); };
  const verMensagem = (id: number) => { if (!relatoSujo) { setMensagemAlvo(id); setAba('conversa'); } else void descartar().then((ok) => { if (ok) { setRelatoSujo(false); setMensagemAlvo(id); setAba('conversa'); } }); };
  // o prazo fatal e o palpite da IA ficam no topo do cartão, não no formulário
  const doTopo = new Set(detalhe.campos.filter((c) => CAMPOS_DO_TOPO.includes(c.chave)).map((c) => c.id));
  const daFase = itensDeSaida(detalhe, card.fase_id).filter((i) => !doTopo.has(i.campo_id));
  const naFase = new Set(daFase.map((i) => i.campo_id));
  // campos já preenchidos (ou do formulário inicial) que não estão no formulário da fase
  const inicial = new Set(formularioDe(detalhe, null).map((i) => i.campo_id));
  const outros = detalhe.campos.filter((c) => !naFase.has(c.id) && !doTopo.has(c.id) && (inicial.has(c.id) || original[c.chave] !== undefined))
    .map((c, n) => ({ campo_id: c.id, obrigatorio: false, visivel_se: null, posicao: n }));
  const fase = detalhe.fases.find((f) => f.id === card.fase_id);
  const resumo = resumoDoCaso(card, detalhe.campos, naFase);

  const { restringir_movimento, fases_perda } = detalhe.fluxo.config;
  const permitida = (para: number) => !card.arquivado && para !== card.fase_id
    && (!restringir_movimento || detalhe.transicoes.some((t) => t.de === card.fase_id && t.para === para));
  /** clique na linha do tempo: move direto; se faltar algo (obrigatório ou motivo), abre o formulário */
  async function irPara(para: number) {
    if (!permitida(para)) return;
    if (sujo) {
      if (!(await confirmar({ titulo: 'Salvar antes de mudar de fase?', texto: 'Há mudanças não salvas neste cartão.', botao: 'Salvar e mover', cancelar: 'Continuar editando' }))) return;
      if (!(await gravarMudancas())) return;
    }
    const destinoFase = detalhe!.fases.find((f) => f.id === para)!;
    const pedir = () => { setDestino(para); setJanela('mover'); };
    if (fases_perda?.includes(para)) { pedir(); return; }
    setErro(''); setAviso(''); setFoiPara('');
    // o cartão continua aberto, já com o formulário da fase nova; o "Desfazer" aparece embaixo
    try { await moverComDesfazer(card, destinoFase); setAba('dados'); } catch (x) {
      if ((x as { dados?: { faltando?: string[] } }).dados?.faltando) pedir(); else setErro(mensagem(x));
    }
  }

  async function gravarMudancas(): Promise<boolean> {
    const c = card;
    const tags = base.tags.split(',').map((x) => x.trim()).filter(Boolean);
    const colunas = {
      ...(base.titulo !== c.titulo ? { titulo: base.titulo } : {}),
      ...((base.responsavel_id || null) !== c.responsavel_id && base.responsavel_id ? { responsavel_id: base.responsavel_id } : {}),
      ...(tags.join() !== c.tags.join() ? { tags } : {}),
      ...((base.cliente_id || null) !== c.cliente_id ? { cliente_id: base.cliente_id || null } : {}),
      ...((base.processo_id || null) !== c.processo_id ? { processo_id: base.processo_id || null } : {}),
      ...((base.caso_id || null) !== c.caso_id ? { caso_id: base.caso_id || null } : {}),
    };
    const valores = mudancas(original, rascunho);
    if (!Object.keys(colunas).length && !Object.keys(valores).length) { setAviso('Não há nada para salvar.'); return true; }
    return fazer(() => fluxosApi.editarCard(card.id, { ...colunas, valores }), false, 'Salvo.');
  }
  const salvar = (e: FormEvent) => { e.preventDefault(); void gravarMudancas(); };
  const abrirCliente = () => void podeSair().then((ok) => {
    if (!ok) return;
    descartado.current = true;
    window.dispatchEvent(new CustomEvent('rito:abrir-cliente', { detail: card.cliente_id }));
  });

  return (
    <Modal titulo={card.titulo} sub={`${card.fluxo_nome} · ${card.fase_nome}${card.motivo_perda ? ` · ${card.motivo_perda}` : ''}`} onFechar={() => void podeSair().then((ok) => { if (ok) onFechar(); })} largura={1040}>
      <ol className="fx-trilha" aria-label="Fases do quadro">
        {detalhe.fases.filter((f) => f.ativo || f.id === card.fase_id).map((f, n, todas) => {
          const atual = f.id === card.fase_id;
          return (
            <li key={f.id} data-atual={atual} data-feita={n < todas.findIndex((x) => x.id === card.fase_id)} style={{ '--fase': corDaFase(f.cor, detalhe.fluxo.setor) } as CSSProperties}>
              <button type="button" disabled={!atual && !permitida(f.id)} aria-current={atual ? 'step' : undefined}
                title={atual ? 'Fase atual' : permitida(f.id) ? `Mover para “${f.nome}”` : 'Passagem não permitida'} onClick={() => irPara(f.id)}>
                <i>{n + 1}</i><span>{f.nome}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {card.arquivado && <p style={{ marginBottom: 12 }}><Pilula tom="suave">Arquivado</Pilula></p>}
      {erro && <AvisoErro texto={erro} />}
      {foiPara && <p className="k-texto-ok" role="status" style={{ marginBottom: 12 }}>{foiPara}</p>}
      <PrazoDoCartao key={card.id} dados={dados} desfecho={{ conclusao: fase?.conclusao, perda: fases_perda?.includes(card.fase_id) }}
        podeConferir={sessao.permissoes.advogado} pessoas={pessoas} eu={sessao.usuario} fazer={fazer} onVerTarefas={() => setAba('tarefas')} />
      <ResumoDoCaso resumo={resumo} onEditar={card.arquivado || !outros.length ? undefined : () => { setAba('dados'); setVerOutros(true); }}
        onCliente={card.cliente_id && cargoPode(sessao, 'clientes') ? abrirCliente : undefined}>
        {/* o processo escolhido no formulário, mesmo antes de salvar (sair com algo por salvar pergunta antes) */}
        {juridico && !!base.processo_id && cargoPode(sessao, 'processos') && (
          <Botao icone={Briefcase} onClick={() => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: base.processo_id }))}>Abrir processo</Botao>
        )}
        {card.conversa_id && (
          <Botao icone={MessageCircle} onClick={() => void podeSair().then((ok) => {
            if (!ok) return;
            descartado.current = true;
            sessionStorage.setItem('rito-abrir-conversa', String(card.conversa_id));
            window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'whatsapp' }));
            window.dispatchEvent(new CustomEvent('rito:abrir-conversa', { detail: card.conversa_id }));
          })}>WhatsApp</Botao>
        )}
        {!card.arquivado && <Botao icone={Send} onClick={() => void podeSair().then((ok) => { if (ok) setJanela('enviar'); })}>Enviar para outro quadro</Botao>}
        <Botao icone={card.arquivado ? RotateCcw : Archive} onClick={async () => {
          if (card.arquivado) { await fazer(() => fluxosApi.arquivar(card.id, false)); return; }
          if (!(await podeSair())) return;
          if (card.prazo_a_conferir) { setErro(SEM_CONFERENCIA); return; }
          await arquivarComDesfazer(card);
          onFechar();
        }}>{card.arquivado ? 'Desarquivar' : 'Arquivar'}</Botao>
      </ResumoDoCaso>
      {fase?.descricao && (fase.descricao.length <= 140
        ? <p className="k-campo-dica fx-texto" style={{ marginBottom: 12 }}>{fase.descricao}</p>
        : <details key={`fase-${fase.id}`} className="fx-sobre"><summary>Como funciona esta fase</summary><p className="k-campo-dica fx-texto">{fase.descricao}</p></details>)}

      <Abas<Aba> valor={aba} onChange={(v) => { setMensagemAlvo(null); irParaAba(v); }} opcoes={[
        { id: 'dados', rotulo: 'Formulário' }, ...(juridico && cargoPode(sessao, 'pecas') ? [{ id: 'juridico' as const, rotulo: 'Peça e protocolo' }] : []), ...(temConversa || dados.tem_relato ? [{ id: 'relato' as const, rotulo: 'Relato do caso' }] : []), ...(temConversa ? [{ id: 'conversa' as const, rotulo: 'Conversa' }] : []), ...(detalhe.fluxo.setor === 'comercial' && cargoPode(sessao, 'fluxos', 'editar') ? [{ id: 'contrato' as const, rotulo: 'Contrato' }] : []),
        ...(dados.card.caso_id ? [{ id: 'documentos' as const, rotulo: 'Documentos pedidos' }] : []),
        { id: 'tarefas', rotulo: 'Tarefas', qtd: dados.tarefas.filter((t) => t.situacao === 'aberta').length },
        { id: 'comentarios', rotulo: 'Comentários', qtd: dados.comentarios.length }, { id: 'historico', rotulo: 'Histórico' },
        { id: 'arquivos', rotulo: 'Arquivos', qtd: dados.anexos.length },
      ]} />
      {aviso && aba !== 'dados' && <p className="k-texto-ok" role="status">{aviso}</p>}

      <TrocaSuave chave={aba}>
        {aba === 'dados' && (
          <form className="k-form fx-secao" data-livre onSubmit={salvar}>
            <fieldset disabled={card.arquivado} className="k-form" style={{ border: 0, padding: 0 }}>
              {daFase.length > 0 && (
                <CamposFormulario itens={daFase} campos={detalhe.campos} valores={rascunho} onChange={setRascunho} pessoas={pessoas}
                  cardId={card.id} nomeCliente={card.cliente_nome} anexos={dados.anexos} />
              )}
              {outros.length > 0 && (
                <details ref={outrosRef} className="fx-outros" open={verOutros} onToggle={(e) => setVerOutros(e.currentTarget.open)}>
                  <summary style={{ cursor: 'pointer', marginBottom: 10 }}>Outros campos do cartão ({outros.length})</summary>
                  <CamposFormulario itens={outros} campos={detalhe.campos} valores={rascunho} onChange={setRascunho} pessoas={pessoas}
                    cardId={card.id} nomeCliente={card.cliente_nome} anexos={dados.anexos}
                    rodapeCampo={(c) => (c.ativo ? null : <span className="k-campo-dica">{mostrarValor(c, original[c.chave])}</span>)} />
                </details>
              )}
              <div className="fx-duas">
                <Campo rotulo="Título" className="fx-campo-largo"><input className="k-input" value={base.titulo} required maxLength={200} onChange={(e) => setBase({ ...base, titulo: e.target.value })} /></Campo>
                <Campo rotulo="Responsável">
                  <select value={base.responsavel_id} onChange={(e) => setBase({ ...base, responsavel_id: Number(e.target.value) })}>
                    {!card.responsavel_id && <option value={0}>— ninguém —</option>}
                    {card.responsavel_id && !pessoas.some((p) => p.id === card.responsavel_id) && <option value={card.responsavel_id}>{card.responsavel_nome}</option>}
                    {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </select>
                </Campo>
                <Campo rotulo="Etiquetas (separe por vírgula)" className="fx-campo-largo"><input className="k-input" value={base.tags} onChange={(e) => setBase({ ...base, tags: e.target.value })} /></Campo>
                <div className="k-campo"><span>Cliente</span><Vinculo tipo="cliente" valor={base.cliente_id || null} nomeAtual={card.cliente_nome} onChange={(v) => setBase((b) => ({ ...b, cliente_id: v || 0 }))} /></div>
                {juridico && <div className="k-campo"><span>Processo</span><Vinculo tipo="processo" valor={base.processo_id || null} onChange={(v) => setBase((b) => ({ ...b, processo_id: v || 0 }))} /></div>}
                {juridico && <div className="k-campo"><span>Caso</span><Vinculo tipo="caso" valor={base.caso_id || null} onChange={(v) => setBase((b) => ({ ...b, caso_id: v || 0 }))} /></div>}
              </div>
            </fieldset>
            {!card.arquivado && (
              <div className="fx-salvar">
                <span role="status" className={erro ? 'k-texto-urgente' : sujo ? 'k-suave' : 'k-texto-ok'}>{erro || (sujo ? 'Há mudanças por salvar.' : aviso)}</span>
                <Botao escuro type="submit">Salvar</Botao>
              </div>
            )}
          </form>
        )}

        {aba === 'juridico' && (
          <CardJuridico cardId={card.id} sessao={sessao} numeroProcesso={String(card.valores.numero_processo ?? '')} onMudou={() => { void carregar(true); onMudou(); }} />
        )}

        {aba === 'relato' && <RelatoDoCaso cardId={card.id} pedir={pedirAnalise} onPediu={() => setPedirAnalise(false)} onVerMensagem={verMensagem} onSujo={setRelatoSujo} onMudou={() => { void carregar(true); onMudou(); }} />}
        {aba === 'conversa' && <CardConversa cardId={card.id} podeResponder={cargoPode(sessao, 'whatsapp', 'criar')} alvo={mensagemAlvo} onSoltarAlvo={() => setMensagemAlvo(null)} />}
        {aba === 'contrato' && <CardContrato cardId={card.id} onMudou={() => { void carregar(true); onMudou(); }} />}
        {aba === 'documentos' && <CardDocumentos cardId={card.id} onMudou={() => { void carregar(true); onMudou(); }} />}
        {aba === 'tarefas' && (
          <div className="fx-secao">
            {!dados.tarefas.length && <Vazio titulo="Nenhuma tarefa neste cartão" />}
            {dados.tarefas.map((t) => {
              const s = semaforoPorDias(t.vencimento ? diffDiasIso(t.vencimento.slice(0, 10)) : null, { cumprido: t.situacao === 'concluida' });
              return (
                <div key={t.id} className="fx-item">
                  <input type="checkbox" aria-label={`Concluir ${t.titulo}`} checked={t.situacao === 'concluida'} disabled={t.situacao === 'cancelada'}
                    onChange={() => fazer(() => fluxosApi.mudarTarefa(t.id, t.situacao === 'concluida' ? 'reabrir' : 'concluir'))} />
                  <div>{t.titulo}<small>{t.responsavel_nome || 'sem responsável'}{t.vencimento ? ` · ${dataBr(t.vencimento)}` : ''}</small></div>
                  <Pilula tom={s.tom} completo={t.situacao === 'cancelada' ? undefined : s.completo}>{t.situacao === 'cancelada' ? 'Cancelada' : s.rotulo}</Pilula>
                </div>
              );
            })}
            {!card.arquivado && (
              <div className="fx-secao">
                <FormTarefa pessoas={pessoas} eu={sessao.usuario} fatal={card.prazo_a_conferir ? null : card.prazo_fatal?.slice(0, 10) || null}
                  onCriar={(t) => fazer(() => fluxosApi.criarTarefa(card.id, t), true, 'Tarefa criada.')} />
              </div>
            )}
          </div>
        )}

        {aba === 'comentarios' && (
          <div className="fx-secao">
            {dados.comentarios.map((c) => (
              <div key={c.id} className="fx-item"><div><small>{c.usuario_nome || (c.automacao_nome ? `Automação “${c.automacao_nome}”` : 'Alguém')} · {quando(c.criado_em)}</small><span className="fx-texto">{c.texto}</span></div></div>
            ))}
            <form className="k-form fx-secao" onSubmit={(e) => {
              e.preventDefault();
              fazer(async () => { await fluxosApi.comentar(card.id, comentario); setComentario(''); });
            }}>
              <Campo rotulo="Novo comentário"><textarea className="k-textarea" value={comentario} required maxLength={5000} onChange={(e) => setComentario(e.target.value)} /></Campo>
              <div className="k-modal-rodape"><Botao escuro type="submit">Comentar</Botao></div>
            </form>
          </div>
        )}

        {aba === 'historico' && (
          <div className="fx-secao">
            {[...dados.eventos].reverse().map((e) => (
              <div key={e.id} className="fx-item"><div>{descrever(e)}<small>{e.usuario_nome || (e.automacao_nome ? `Automação “${e.automacao_nome}”` : e.automacao_id ? 'Automação' : e.dados?.vencimento ? 'Prazo da fase' : 'Sistema')} · {quando(e.criado_em)}</small></div></div>
            ))}
          </div>
        )}

        {aba === 'arquivos' && (
          <div className="fx-secao">
            <div className="flex flex-wrap items-center gap-2">
              <PastaNoDrive alvo={{ card_id: card.id }} />
              <EnviarAoDrive docs={dados.anexos} onFeito={() => void carregar(true)}
                destino={card.cliente_nome ? `Os arquivos vão para a pasta do cliente ${card.cliente_nome}.` : 'Este cartão ainda não tem cliente. Os arquivos vão para “Sem cliente cadastrado”. Se puder, ligue o cliente antes.'} />
            </div>
            {!dados.anexos.length && <Vazio icone={Paperclip} titulo="Nenhum arquivo anexado" />}
            {dados.anexos.map((a) => (
              <div key={a.id} className="fx-item">
                <Paperclip className="w-4 h-4" />
                <div><a href={`/api/documentos/${a.id}/download`} target="_blank" rel="noreferrer">{a.titulo}</a><small>{a.nome_arquivo} · {Math.ceil(a.tamanho_bytes / 1024)} KB · {quando(a.criado_em)}</small></div>
                {a.no_drive && <SeloDrive link={a.drive_link} />}
              </div>
            ))}
            {!card.arquivado && (
              <label className="k-campo fx-secao">
                <span>Anexar arquivo (PDF, imagem, Word ou texto, até 5 MB)</span>
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt" onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  e.target.value = '';
                  fazer(async () => fluxosApi.anexar(card.id, { titulo: f.name, nome_arquivo: f.name, conteudo_base64: await arquivoEmBase64(f) }));
                }} />
              </label>
            )}
          </div>
        )}
      </TrocaSuave>
    </Modal>
  );
}
