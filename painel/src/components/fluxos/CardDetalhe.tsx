// O cartão aberto: formulário da fase, demais campos, ligações, tarefas, comentários, histórico e arquivos.
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Archive, MessageCircle, Paperclip, RotateCcw, Send } from 'lucide-react';
import { cargoPode, type SessaoRito } from '../../lib/api';
import { fluxosApi, type DetalheCard, type DetalheFluxo, type EventoCard, type FluxoComFases, type Valores } from '../../lib/api-fluxos';
import { mostrarValor, mudancas, prazoQueVale } from '../../lib/fluxos';
import { arquivarComDesfazer, moverComDesfazer, SEM_CONFERENCIA } from '../../lib/mover-cartao';
import { corDaFase, prazoNoCartao } from '../../lib/quadros-cartao';
import { ConferirPrazo } from './ConferirPrazo';
import { diffDiasIso } from '../../lib/format';
import { semaforoPorDias, TOM_DA_COR } from '../../lib/semaforo';
import { Abas, AvisoErro, Botao, Campo, dataBr, Modal, Pilula, Vazio } from '../../ui/kit';
import { arquivoEmBase64, CamposFormulario, paraRascunho, Vinculo, type Opcao } from './CamposFormulario';
import { CardJuridico } from './CardJuridico';
import { CardConversa } from './CardConversa';
import { CardContrato } from './CardContrato';
import { CardDocumentos } from './CardDocumentos';
import { EnviarCard, formularioDe, itensDeSaida, mensagem, MoverCard } from './Modais';

type Aba = 'dados' | 'juridico' | 'conversa' | 'contrato' | 'documentos' | 'tarefas' | 'comentarios' | 'historico' | 'arquivos';

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const NOMES_COLUNA: Record<string, string> = {
  titulo: 'o título', responsavel_id: 'o responsável', tags: 'as etiquetas', prazo: 'o prazo',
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
      return e.dados?.rotulo ? `${rotulo}: ${e.de || 'vazio'} → ${e.para || 'vazio'}` : `Alterou ${rotulo}`;
    case 'comentario': return 'Comentou';
    case 'tarefa': return `Tarefa “${e.dados?.titulo ?? ''}”: ${e.para}`;
    case 'arquivo': return `Anexou “${e.para}”`;
    case 'peca': case 'protocolo': return e.para || '';
    case 'arquivado': return 'Arquivou o cartão';
    case 'desarquivado': return 'Desarquivou o cartão';
    default: return e.tipo;
  }
}

export function CardDetalhe({ cardId, fluxos, pessoas, sessao, onFechar, onMudou }: {
  cardId: number; fluxos: FluxoComFases[]; pessoas: Opcao[]; sessao: SessaoRito; onFechar: () => void; onMudou: () => void;
}) {
  const [dados, setDados] = useState<DetalheCard | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheFluxo | null>(null);
  const [rascunho, setRascunho] = useState<Valores>({});
  const [original, setOriginal] = useState<Valores>({});
  const [base, setBase] = useState({ titulo: '', responsavel_id: 0, prazo: '', tags: '', cliente_id: 0, processo_id: 0, caso_id: 0 });
  const [aba, setAba] = useState<Aba>('dados');
  const [janela, setJanela] = useState<'mover' | 'enviar' | null>(null);
  const [destino, setDestino] = useState<number | undefined>(undefined);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [comentario, setComentario] = useState('');
  const [tarefa, setTarefa] = useState({ titulo: '', vencimento: '', responsavel_id: sessao.usuario.id });

  /** manterRascunho: depois de comentar ou anexar, o que está sendo digitado não se perde */
  const carregar = useCallback(async (manterRascunho = false) => {
    try {
      const d = await fluxosApi.card(cardId);
      const f = await fluxosApi.detalhe(d.card.fluxo_id);
      setDados(d);
      setDetalhe(f);
      if (manterRascunho) return;
      const r = paraRascunho(d.card.valores, f.campos);
      setRascunho(r);
      setOriginal(r);
      const c = d.card;
      setBase({ titulo: c.titulo, responsavel_id: c.responsavel_id || 0, prazo: c.prazo?.slice(0, 10) || '', tags: c.tags.join(', '),
        cliente_id: c.cliente_id || 0, processo_id: c.processo_id || 0, caso_id: c.caso_id || 0 });
    } catch (e) { setErro(mensagem(e)); }
  }, [cardId]);
  useEffect(() => { carregar(); }, [carregar]);

  async function fazer(f: () => Promise<unknown>, manterRascunho = true, ok = '') {
    setErro('');
    setAviso('');
    try { await f(); await carregar(manterRascunho); onMudou(); setAviso(ok); } catch (e) { setErro(mensagem(e)); }
  }

  if (!dados || !detalhe) {
    return <Modal titulo="Cartão" onFechar={onFechar} largura={820}>{erro ? <p className="k-modal-erro">{erro}</p> : <p>Carregando…</p>}</Modal>;
  }
  const { card } = dados;
  const fechar = () => { setJanela(null); carregar(); };
  const depois = () => { setJanela(null); carregar(); onMudou(); };
  if (janela === 'mover') return <MoverCard detalhe={detalhe} card={card} faseInicial={destino} pessoas={pessoas} onFechar={fechar} onMovido={onFechar} />;
  if (janela === 'enviar') return <EnviarCard detalhe={detalhe} card={card} fluxos={fluxos} pessoas={pessoas} onFechar={fechar} onEnviado={depois} />;

  const juridico = sessao.permissoes.juridico;
  const temConversa = !!(card.conversa_id || card.lead_id) && cargoPode(sessao, 'whatsapp', 'ver');
  // Esc ou clique fora não podem jogar fora o que foi digitado e não salvo
  const c0 = card;
  const sujo = Object.keys(mudancas(original, rascunho)).length > 0 || base.titulo !== c0.titulo
    || (base.responsavel_id || 0) !== (c0.responsavel_id || 0) || base.prazo !== (c0.prazo?.slice(0, 10) || '') || base.tags !== c0.tags.join(', ')
    || (base.cliente_id || 0) !== (c0.cliente_id || 0) || (base.processo_id || 0) !== (c0.processo_id || 0) || (base.caso_id || 0) !== (c0.caso_id || 0);
  const podeSair = () => !sujo || window.confirm('Há mudanças não salvas neste cartão. Descartar?');
  const daFase = itensDeSaida(detalhe, card.fase_id);
  const naFase = new Set(daFase.map((i) => i.campo_id));
  // campos já preenchidos (ou do formulário inicial) que não estão no formulário da fase
  const inicial = new Set(formularioDe(detalhe, null).map((i) => i.campo_id));
  const outros = detalhe.campos.filter((c) => !naFase.has(c.id) && (inicial.has(c.id) || original[c.chave] !== undefined))
    .map((c, n) => ({ campo_id: c.id, obrigatorio: false, visivel_se: null, posicao: n }));
  const prazo = prazoQueVale(card);
  const fase = detalhe.fases.find((f) => f.id === card.fase_id);

  const { restringir_movimento, fases_perda } = detalhe.fluxo.config;
  const sit = prazoNoCartao(prazo ? diffDiasIso(prazo) : null, card, { conclusao: fase?.conclusao, perda: fases_perda?.includes(card.fase_id) });
  const permitida = (para: number) => !card.arquivado && para !== card.fase_id
    && (!restringir_movimento || detalhe.transicoes.some((t) => t.de === card.fase_id && t.para === para));
  /** clique na linha do tempo: move direto; se faltar algo (obrigatório ou motivo), abre o formulário */
  async function irPara(para: number) {
    if (!permitida(para) || !podeSair()) return;
    const destinoFase = detalhe!.fases.find((f) => f.id === para)!;
    const pedir = () => { setDestino(para); setJanela('mover'); };
    if (fases_perda?.includes(para)) { pedir(); return; }
    setErro(''); setAviso('');
    // a janela fecha para o quadro mostrar o cartão no lugar novo, com o "Desfazer"
    try { await moverComDesfazer(card, destinoFase); onFechar(); } catch (x) {
      if ((x as { dados?: { faltando?: string[] } }).dados?.faltando) pedir(); else setErro(mensagem(x));
    }
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const c = card;
    const tags = base.tags.split(',').map((x) => x.trim()).filter(Boolean);
    const colunas = {
      ...(base.titulo !== c.titulo ? { titulo: base.titulo } : {}),
      ...((base.responsavel_id || null) !== c.responsavel_id && base.responsavel_id ? { responsavel_id: base.responsavel_id } : {}),
      ...((base.prazo || null) !== (c.prazo?.slice(0, 10) || null) ? { prazo: base.prazo || null } : {}),
      ...(tags.join() !== c.tags.join() ? { tags } : {}),
      ...((base.cliente_id || null) !== c.cliente_id ? { cliente_id: base.cliente_id || null } : {}),
      ...((base.processo_id || null) !== c.processo_id ? { processo_id: base.processo_id || null } : {}),
      ...((base.caso_id || null) !== c.caso_id ? { caso_id: base.caso_id || null } : {}),
    };
    const valores = mudancas(original, rascunho);
    if (!Object.keys(colunas).length && !Object.keys(valores).length) { setAviso('Não há nada para salvar.'); return; }
    await fazer(() => fluxosApi.editarCard(card.id, { ...colunas, valores }), false, 'Salvo.');
  }

  return (
    <Modal titulo={card.titulo} sub={`${card.fluxo_nome} · ${card.fase_nome}${card.motivo_perda ? ` · ${card.motivo_perda}` : ''}`} onFechar={() => { if (podeSair()) onFechar(); }} largura={1040}>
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
      <div className="fx-linha" style={{ marginBottom: 14 }}>
        {sit && <Pilula tom={TOM_DA_COR[sit.cor]} completo={prazo ? `${sit.completo} · ${dataBr(prazo)}` : sit.completo}>{prazo ? `${sit.texto} · ${dataBr(prazo)}` : sit.texto}</Pilula>}
        {card.arquivado && <Pilula tom="suave">Arquivado</Pilula>}
        <span className="fx-fim" />
        {card.conversa_id && (
          <Botao icone={MessageCircle} onClick={() => {
            sessionStorage.setItem('rito-abrir-conversa', String(card.conversa_id));
            window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'whatsapp' }));
            window.dispatchEvent(new CustomEvent('rito:abrir-conversa', { detail: card.conversa_id }));
          }}>WhatsApp</Botao>
        )}
        {!card.arquivado && <Botao icone={Send} onClick={() => { if (podeSair()) setJanela('enviar'); }}>Enviar para outro quadro</Botao>}
        <Botao icone={card.arquivado ? RotateCcw : Archive} onClick={async () => {
          if (card.arquivado) { await fazer(() => fluxosApi.arquivar(card.id, false)); return; }
          if (!podeSair()) return;
          if (card.prazo_a_conferir) { setErro(SEM_CONFERENCIA); return; }
          await arquivarComDesfazer(card);
          onFechar();
        }}>{card.arquivado ? 'Desarquivar' : 'Arquivar'}</Botao>
      </div>
      {erro && <AvisoErro texto={erro} />}
      {card.prazo_a_conferir && !card.arquivado && (
        <ConferirPrazo key={`${card.id}-${card.prazo_sugerido}`} card={card} podeConferir={sessao.permissoes.advogado}
          onConferir={(dados) => fazer(() => fluxosApi.conferirPrazo(card.id, dados), false, 'Prazo conferido.')} />
      )}
      {fase?.descricao && <p className="k-campo-dica fx-texto" style={{ marginBottom: 12 }}>{fase.descricao}</p>}

      <Abas<Aba> valor={aba} onChange={setAba} opcoes={[
        { id: 'dados', rotulo: 'Formulário' }, ...(juridico && cargoPode(sessao, 'pecas') ? [{ id: 'juridico' as const, rotulo: 'Peça e protocolo' }] : []), ...(temConversa ? [{ id: 'conversa' as const, rotulo: 'Conversa' }] : []), ...(detalhe.fluxo.setor === 'comercial' && cargoPode(sessao, 'fluxos', 'editar') ? [{ id: 'contrato' as const, rotulo: 'Contrato' }] : []),
        ...(dados.card.caso_id ? [{ id: 'documentos' as const, rotulo: 'Documentos pedidos' }] : []),
        { id: 'tarefas', rotulo: 'Tarefas', qtd: dados.tarefas.filter((t) => t.situacao === 'aberta').length },
        { id: 'comentarios', rotulo: 'Comentários', qtd: dados.comentarios.length }, { id: 'historico', rotulo: 'Histórico' },
        { id: 'arquivos', rotulo: 'Arquivos', qtd: dados.anexos.length },
      ]} />
      {aviso && <p className="k-texto-ok" role="status">{aviso}</p>}

      {aba === 'dados' && (
        <form className="k-form fx-secao" onSubmit={salvar}>
          <fieldset disabled={card.arquivado} className="k-form" style={{ border: 0, padding: 0 }}>
            {daFase.length > 0 && (
              <CamposFormulario itens={daFase} campos={detalhe.campos} valores={rascunho} onChange={setRascunho} pessoas={pessoas}
                cardId={card.id} nomeCliente={card.cliente_nome} />
            )}
            {outros.length > 0 && (
              <details>
                <summary style={{ cursor: 'pointer', marginBottom: 10 }}>Outros campos do cartão ({outros.length})</summary>
                <CamposFormulario itens={outros} campos={detalhe.campos} valores={rascunho} onChange={setRascunho} pessoas={pessoas}
                  cardId={card.id} nomeCliente={card.cliente_nome}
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
              <Campo rotulo="Prazo do cartão"><input className="k-input" type="date" value={base.prazo} onChange={(e) => setBase({ ...base, prazo: e.target.value })} /></Campo>
              <Campo rotulo="Etiquetas (separe por vírgula)" className="fx-campo-largo"><input className="k-input" value={base.tags} onChange={(e) => setBase({ ...base, tags: e.target.value })} /></Campo>
              <div className="k-campo"><span>Cliente</span><Vinculo tipo="cliente" valor={base.cliente_id || null} nomeAtual={card.cliente_nome} onChange={(v) => setBase((b) => ({ ...b, cliente_id: v || 0 }))} /></div>
              {juridico && <div className="k-campo"><span>Processo</span><Vinculo tipo="processo" valor={base.processo_id || null} onChange={(v) => setBase((b) => ({ ...b, processo_id: v || 0 }))} /></div>}
              {juridico && <div className="k-campo"><span>Caso</span><Vinculo tipo="caso" valor={base.caso_id || null} onChange={(v) => setBase((b) => ({ ...b, caso_id: v || 0 }))} /></div>}
            </div>
          </fieldset>
          {!card.arquivado && <div className="k-modal-rodape"><Botao escuro type="submit">Salvar</Botao></div>}
        </form>
      )}

      {aba === 'juridico' && (
        <CardJuridico cardId={card.id} sessao={sessao} numeroProcesso={String(card.valores.numero_processo ?? '')} onMudou={() => { void carregar(true); onMudou(); }} />
      )}

      {aba === 'conversa' && <CardConversa cardId={card.id} podeResponder={cargoPode(sessao, 'whatsapp', 'criar')} ehDono={sessao.usuario.papel === 'dono'} />}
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
            <form className="fx-duas fx-secao" onSubmit={(e) => {
              e.preventDefault();
              fazer(async () => {
                await fluxosApi.criarTarefa(card.id, { titulo: tarefa.titulo, vencimento: tarefa.vencimento || null, responsavel_id: tarefa.responsavel_id });
                setTarefa({ titulo: '', vencimento: '', responsavel_id: sessao.usuario.id });
              });
            }}>
              <Campo rotulo="Nova tarefa" className="fx-campo-largo"><input className="k-input" value={tarefa.titulo} required maxLength={200} onChange={(e) => setTarefa({ ...tarefa, titulo: e.target.value })} /></Campo>
              <Campo rotulo="Vencimento"><input className="k-input" type="date" value={tarefa.vencimento} onChange={(e) => setTarefa({ ...tarefa, vencimento: e.target.value })} /></Campo>
              <Campo rotulo="Responsável">
                <select value={tarefa.responsavel_id} onChange={(e) => setTarefa({ ...tarefa, responsavel_id: Number(e.target.value) })}>
                  {!pessoas.some((p) => p.id === sessao.usuario.id) && <option value={sessao.usuario.id}>{sessao.usuario.nome}</option>}
                  {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </Campo>
              <div className="k-modal-rodape fx-campo-largo"><Botao escuro type="submit">Criar tarefa</Botao></div>
            </form>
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
          {!dados.anexos.length && <Vazio icone={Paperclip} titulo="Nenhum arquivo anexado" />}
          {dados.anexos.map((a) => (
            <div key={a.id} className="fx-item">
              <Paperclip className="w-4 h-4" />
              <div><a href={`/api/documentos/${a.id}/download`} target="_blank" rel="noreferrer">{a.titulo}</a><small>{a.nome_arquivo} · {Math.ceil(a.tamanho_bytes / 1024)} KB · {quando(a.criado_em)}</small></div>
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
    </Modal>
  );
}
