// Configuração de um quadro (dono e advogado): dados gerais, fases, passagens, formulários e campos.
// Nada é salvo sozinho: cada parte tem o seu botão "Salvar".
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus, Trash2, X } from 'lucide-react';
import { cargosApi, type Cargo } from '../lib/api';
import {
  fluxosApi, type CampoFluxo, type ConfigFluxo, type DetalheFluxo, type Fase, type ItemFormulario, type Operador, type Setor,
  type TipoCampo, type Valores,
} from '../lib/api-fluxos';
import { NOMES_TIPOS, TIPOS_COM_LISTA } from '../lib/fluxos';
import { Abas, Botao, Campo, Migalha, Modal, Pilula, Topo, Vazio } from '../ui/kit';
import { CamposFormulario, type Opcao } from '../components/fluxos/CamposFormulario';
import { mensagem } from '../components/fluxos/Modais';

type Aba = 'geral' | 'fases' | 'movimentos' | 'formularios' | 'campos';
export const SETORES: Array<[Setor, string]> = [['comercial', 'Comercial'], ['operacional', 'Operacional'], ['juridico', 'Jurídico'], ['controladoria', 'Controladoria']];
const COR_PADRAO = '#8a8d94';

interface Parte {
  detalhe: DetalheFluxo;
  recarregar: () => Promise<void>;
  /** avisa que há mudança sem salvar */
  sujar: (v: boolean) => void;
}

export function PaginaFluxoConfig({ id, pessoas, onVoltar, onMudouQuadros }: {
  id: number; pessoas: Opcao[]; onVoltar: () => void; onMudouQuadros: () => void;
}) {
  const [detalhe, setDetalhe] = useState<DetalheFluxo | null>(null);
  const [aba, setAba] = useState<Aba>('geral');
  const [sujo, sujar] = useState(false);
  const [erro, setErro] = useState('');
  const recarregar = useCallback(async () => {
    try { setDetalhe(await fluxosApi.detalhe(id)); setErro(''); onMudouQuadros(); } catch (e) { setErro(mensagem(e)); }
  }, [id, onMudouQuadros]);
  useEffect(() => { recarregar(); }, [recarregar]);

  const sair = () => !sujo || window.confirm('Há mudanças não salvas. Sair mesmo assim?');
  if (!detalhe) return erro ? <p className="k-modal-erro">{erro}</p> : <p>Carregando…</p>;
  const parte = { detalhe, recarregar, sujar };
  return (
    <>
      <Topo linha={<Migalha rotulo="Voltar ao quadro" onClick={() => sair() && onVoltar()} />} titulo={`Configurar: ${detalhe.fluxo.nome}`} />
      <div style={{ marginBottom: 16 }}>
        <Abas<Aba> valor={aba} onChange={(a) => { if (a !== aba && sair()) { sujar(false); setAba(a); } }} opcoes={[
          { id: 'geral', rotulo: 'Geral' }, { id: 'fases', rotulo: 'Fases' }, { id: 'movimentos', rotulo: 'Movimentos' },
          { id: 'formularios', rotulo: 'Formulários' }, { id: 'campos', rotulo: 'Campos' },
        ]} />
      </div>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {aba === 'geral' && <Geral {...parte} onApagado={() => { onMudouQuadros(); onVoltar(); }} />}
      {aba === 'fases' && <Fases {...parte} />}
      {aba === 'movimentos' && <Movimentos {...parte} />}
      {aba === 'formularios' && <Formularios {...parte} pessoas={pessoas} />}
      {aba === 'campos' && <Campos {...parte} />}
    </>
  );
}

/** erro e "salvo" de cada parte */
function useSalvar() {
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  async function salvar(f: () => Promise<unknown>, aviso = 'Salvo.') {
    setErro(''); setOk('');
    try { await f(); setOk(aviso); return true; } catch (e) { setErro(mensagem(e)); return false; }
  }
  const avisos = (
    <>
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {ok && <p className="k-texto-ok" role="status">{ok}</p>}
    </>
  );
  return { salvar, avisos };
}

const alternar = <T,>(lista: T[], item: T, marcado: boolean) => (marcado ? [...lista, item] : lista.filter((x) => x !== item));

// ---------- geral ----------
function Geral({ detalhe, recarregar, sujar, onApagado }: Parte & { onApagado: () => void }) {
  const { fluxo, fases, campos } = detalhe;
  const [d, setD] = useState({ nome: fluxo.nome, descricao: fluxo.descricao || '', cor: fluxo.cor || '', setor: fluxo.setor, ativo: fluxo.ativo });
  const [c, setC] = useState<ConfigFluxo>(fluxo.config);
  const [cargos, setCargos] = useState<Cargo[] | null>(null);
  const { salvar, avisos } = useSalvar();
  useEffect(() => { cargosApi.listar().then((r) => setCargos(r.cargos)).catch(() => setCargos(null)); }, []);
  const mudar = (x: Partial<typeof d>) => { setD({ ...d, ...x }); sujar(true); };
  const config = (x: ConfigFluxo) => { setC({ ...c, ...x }); sujar(true); };
  const layout = c.layout_card?.campos || [];
  const marcas = (chave: 'fases_ganho' | 'fases_perda', rotulo: string) => (
    <div className="k-campo"><span>{rotulo}</span>
      <div className="fx-opcoes">{fases.map((f) => (
        <label key={f.id}><input type="checkbox" checked={!!c[chave]?.includes(f.id)} onChange={(e) => config({ [chave]: alternar(c[chave] || [], f.id, e.target.checked) })} />{f.nome}</label>
      ))}</div>
    </div>
  );
  async function enviar(e: FormEvent) {
    e.preventDefault();
    const ok = await salvar(() => fluxosApi.atualizar(fluxo.id, {
      ...d, cor: d.cor || null,
      config: {
        motivos_de_perda: (c.motivos_de_perda || []).map((x) => x.trim()).filter(Boolean), fases_ganho: c.fases_ganho || [],
        fases_perda: c.fases_perda || [], campo_valor: c.campo_valor || null, layout_card: { campos: layout },
        ...(cargos ? { cargos: c.cargos || [] } : {}),
      },
    }));
    if (ok) { sujar(false); await recarregar(); }
  }
  return (
    <form className="k-form" onSubmit={enviar} style={{ maxWidth: 820 }}>
      <div className="fx-duas">
        <Campo rotulo="Nome"><input className="k-input" value={d.nome} required maxLength={80} onChange={(e) => mudar({ nome: e.target.value })} /></Campo>
        <Campo rotulo="Setor"><select value={d.setor} onChange={(e) => mudar({ setor: e.target.value as Setor })}>{SETORES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></Campo>
        <Campo rotulo="Descrição" className="fx-campo-largo"><textarea className="k-textarea" value={d.descricao} maxLength={1000} onChange={(e) => mudar({ descricao: e.target.value })} /></Campo>
        <Campo rotulo="Cor"><input type="color" value={d.cor || COR_PADRAO} onChange={(e) => mudar({ cor: e.target.value })} /></Campo>
        <div className="k-campo"><span>Situação</span><div className="fx-opcoes"><label><input type="checkbox" checked={d.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} />Quadro ativo</label></div></div>
      </div>

      <div className="k-campo"><span>Campos que aparecem no cartão (até 3)</span>
        <div className="fx-opcoes">{campos.filter((x) => x.ativo && x.tipo !== 'arquivo').map((x) => (
          <label key={x.id}>
            <input type="checkbox" checked={layout.includes(x.chave)} disabled={!layout.includes(x.chave) && layout.length >= 3}
              onChange={(e) => config({ layout_card: { campos: alternar(layout, x.chave, e.target.checked) } })} />{x.rotulo}
          </label>
        ))}{!campos.length && <span className="k-campo-dica">Crie os campos na aba “Campos”.</span>}</div>
      </div>

      <Campo rotulo="Campo de valor (soma no topo de cada fase)">
        <select value={c.campo_valor || ''} onChange={(e) => config({ campo_valor: e.target.value || null })}>
          <option value="">— sem soma —</option>
          {campos.filter((x) => x.ativo && ['moeda', 'numero'].includes(x.tipo)).map((x) => <option key={x.id} value={x.chave}>{x.rotulo}</option>)}
        </select>
      </Campo>
      {marcas('fases_ganho', 'Fases que contam como “ganho”')}
      {marcas('fases_perda', 'Fases que contam como “perda” (pedem o motivo)')}
      <Campo rotulo="Motivos de perda (um por linha)">
        <textarea className="k-textarea" value={(c.motivos_de_perda || []).join('\n')} onChange={(e) => config({ motivos_de_perda: e.target.value.split('\n') })} />
      </Campo>

      {cargos && (
        <div className="k-campo"><span>Quem vê este quadro (nenhum marcado = todos com acesso a quadros; o responsável vê sempre)</span>
          <div className="fx-opcoes">{cargos.map((x) => (
            <label key={x.id}><input type="checkbox" checked={!!c.cargos?.includes(x.id)} onChange={(e) => config({ cargos: alternar(c.cargos || [], x.id, e.target.checked) })} />{x.nome}</label>
          ))}{!cargos.length && <span className="k-campo-dica">Nenhum cargo criado ainda.</span>}</div>
        </div>
      )}
      {avisos}
      <div className="k-modal-rodape" style={{ justifyContent: 'space-between' }}>
        <Botao icone={Trash2} onClick={async () => {
          if (!window.confirm(`Apagar o quadro “${fluxo.nome}”? Só é possível se ele não tiver cartões.`)) return;
          if (await salvar(() => fluxosApi.apagar(fluxo.id))) { sujar(false); onApagado(); }
        }}>Apagar quadro</Botao>
        <Botao escuro type="submit">Salvar</Botao>
      </div>
    </form>
  );
}

// ---------- fases ----------
function Fases({ detalhe, recarregar, sujar }: Parte) {
  const id = detalhe.fluxo.id;
  const [ordem, setOrdem] = useState(detalhe.fases.map((f) => f.id));
  const [editando, setEditando] = useState<Fase | 'nova' | null>(null);
  const [arrastada, setArrastada] = useState<number | null>(null);
  const { salvar, avisos } = useSalvar();
  useEffect(() => { setOrdem(detalhe.fases.map((f) => f.id)); }, [detalhe]);
  const fases = ordem.map((x) => detalhe.fases.find((f) => f.id === x)).filter((f): f is Fase => !!f);
  const mudou = ordem.join() !== detalhe.fases.map((f) => f.id).join();
  function colocar(faseId: number, posicao: number) {
    if (posicao < 0 || posicao >= ordem.length) return;
    const nova = ordem.filter((x) => x !== faseId);
    nova.splice(posicao, 0, faseId);
    setOrdem(nova);
    sujar(true);
  }
  return (
    <div style={{ maxWidth: 820 }}>
      {!fases.length && <Vazio titulo="Nenhuma fase ainda" />}
      {fases.map((f, n) => (
        <div key={f.id} className="fx-item" draggable onDragStart={() => setArrastada(f.id)} onDragOver={(e) => e.preventDefault()}
          onDrop={() => { if (arrastada) colocar(arrastada, n); setArrastada(null); }}>
          <GripVertical className="w-4 h-4" aria-hidden />
          <span style={{ width: 12, height: 12, borderRadius: 99, background: f.cor || COR_PADRAO, marginTop: 4, flex: 'none' }} />
          <div>
            {f.nome} {!f.ativo && <Pilula tom="suave">desativada</Pilula>} {f.conclusao && <Pilula tom="ok">conclusão</Pilula>}
            <small>
              {f.prazo_dias ? `Prazo de ${f.prazo_dias} dia(s)` : 'Sem prazo'}
              {f.mover_ao_vencer_para ? ` · ao vencer, vai para “${detalhe.fases.find((x) => x.id === f.mover_ao_vencer_para)?.nome}” (quando as automações forem ligadas)` : ''}
            </small>
          </div>
          <Botao icone={ArrowUp} aria-label={`Subir ${f.nome}`} disabled={n === 0} onClick={() => colocar(f.id, n - 1)} />
          <Botao icone={ArrowDown} aria-label={`Descer ${f.nome}`} disabled={n === fases.length - 1} onClick={() => colocar(f.id, n + 1)} />
          <Botao icone={Pencil} aria-label={`Editar ${f.nome}`} onClick={() => setEditando(f)} />
        </div>
      ))}
      {avisos}
      <div className="k-modal-rodape">
        <Botao icone={Plus} disabled={mudou} onClick={() => setEditando('nova')}>Nova fase</Botao>
        <Botao escuro disabled={!mudou} onClick={async () => {
          if (await salvar(() => fluxosApi.ordenarFases(id, ordem), 'Ordem salva.')) { sujar(false); await recarregar(); }
        }}>Salvar ordem</Botao>
      </div>
      {editando && <FaseModal detalhe={detalhe} fase={editando === 'nova' ? null : editando} onFechar={() => setEditando(null)}
        onSalva={async () => { setEditando(null); await recarregar(); }} />}
    </div>
  );
}

function FaseModal({ detalhe, fase, onFechar, onSalva }: { detalhe: DetalheFluxo; fase: Fase | null; onFechar: () => void; onSalva: () => void }) {
  const [d, setD] = useState({
    nome: fase?.nome || '', descricao: fase?.descricao || '', cor: fase?.cor || '', conclusao: !!fase?.conclusao,
    prazo_dias: fase?.prazo_dias ? String(fase.prazo_dias) : '', mover_ao_vencer_para: fase?.mover_ao_vencer_para || 0, ativo: fase?.ativo ?? true,
  });
  const { salvar, avisos } = useSalvar();
  const id = detalhe.fluxo.id;
  async function enviar(e: FormEvent) {
    e.preventDefault();
    const { ativo, ...resto } = d;
    const dados = { ...resto, cor: d.cor || null, prazo_dias: d.prazo_dias ? Number(d.prazo_dias) : null, mover_ao_vencer_para: d.mover_ao_vencer_para || null };
    if (await salvar(() => (fase ? fluxosApi.atualizarFase(id, fase.id, { ...dados, ativo }) : fluxosApi.criarFase(id, dados)))) onSalva();
  }
  return (
    <Modal titulo={fase ? 'Editar fase' : 'Nova fase'} onFechar={onFechar}>
      <form className="k-form" onSubmit={enviar}>
        <Campo rotulo="Nome"><input className="k-input" value={d.nome} required maxLength={80} autoFocus onChange={(e) => setD({ ...d, nome: e.target.value })} /></Campo>
        <Campo rotulo="Texto de ajuda (aparece no cartão aberto)"><textarea className="k-textarea" value={d.descricao} maxLength={2000} onChange={(e) => setD({ ...d, descricao: e.target.value })} /></Campo>
        <div className="fx-duas">
          <Campo rotulo="Cor"><input type="color" value={d.cor || COR_PADRAO} onChange={(e) => setD({ ...d, cor: e.target.value })} /></Campo>
          <Campo rotulo="Prazo na fase (dias)"><input className="k-input" type="number" min={1} max={3650} value={d.prazo_dias} onChange={(e) => setD({ ...d, prazo_dias: e.target.value })} /></Campo>
        </div>
        <Campo rotulo="Quando o prazo vencer, mover para">
          <select value={d.mover_ao_vencer_para} onChange={(e) => setD({ ...d, mover_ao_vencer_para: Number(e.target.value) })}>
            <option value={0}>— não mover —</option>
            {detalhe.fases.filter((f) => f.id !== fase?.id).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
          <span className="k-campo-dica">A mudança automática passa a valer quando as automações forem ligadas (próxima etapa).</span>
        </Campo>
        <div className="fx-opcoes">
          <label><input type="checkbox" checked={d.conclusao} onChange={(e) => setD({ ...d, conclusao: e.target.checked })} />Fase de conclusão</label>
          {fase && <label><input type="checkbox" checked={d.ativo} onChange={(e) => setD({ ...d, ativo: e.target.checked })} />Fase ativa</label>}
        </div>
        {avisos}
        <div className="k-modal-rodape" style={{ justifyContent: 'space-between' }}>
          {fase ? <Botao icone={Trash2} onClick={async () => {
            if (window.confirm(`Apagar a fase “${fase.nome}”?`) && await salvar(() => fluxosApi.apagarFase(id, fase.id))) onSalva();
          }}>Apagar</Botao> : <span />}
          <Botao escuro type="submit">Salvar</Botao>
        </div>
      </form>
    </Modal>
  );
}

// ---------- movimentos ----------
function Movimentos({ detalhe, recarregar, sujar }: Parte) {
  const [restringir, setRestringir] = useState(!!detalhe.fluxo.config.restringir_movimento);
  const [marcadas, setMarcadas] = useState(() => new Set(detalhe.transicoes.map((t) => `${t.de}>${t.para}`)));
  const { salvar, avisos } = useSalvar();
  const fases = detalhe.fases.filter((f) => f.ativo);
  async function enviar() {
    const ok = await salvar(async () => {
      await fluxosApi.salvarTransicoes(detalhe.fluxo.id, [...marcadas].map((x) => { const [de, para] = x.split('>').map(Number); return { de, para }; }));
      await fluxosApi.atualizar(detalhe.fluxo.id, { config: { restringir_movimento: restringir } });
    });
    if (ok) { sujar(false); await recarregar(); }
  }
  return (
    <div>
      <div className="fx-opcoes" style={{ marginBottom: 14 }}>
        <label><input type="checkbox" checked={restringir} onChange={(e) => { setRestringir(e.target.checked); sujar(true); }} />Só permitir as passagens marcadas abaixo</label>
      </div>
      {restringir && (
        <div className="overflow-x-auto">
          <table className="fx-grade-mov">
            <thead><tr><th>De ↓ para →</th>{fases.map((f) => <th key={f.id}>{f.nome}</th>)}</tr></thead>
            <tbody>{fases.map((de) => (
              <tr key={de.id}><th>{de.nome}</th>{fases.map((para) => (
                <td key={para.id}>{de.id === para.id ? '·' : (
                  <input type="checkbox" aria-label={`De ${de.nome} para ${para.nome}`} checked={marcadas.has(`${de.id}>${para.id}`)}
                    onChange={(e) => {
                      const n = new Set(marcadas);
                      if (e.target.checked) n.add(`${de.id}>${para.id}`); else n.delete(`${de.id}>${para.id}`);
                      setMarcadas(n); sujar(true);
                    }} />
                )}</td>
              ))}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {avisos}
      <div className="k-modal-rodape"><Botao escuro onClick={enviar}>Salvar</Botao></div>
    </div>
  );
}

// ---------- construtor de formulário ----------
const NOMES_OPERADOR: Array<[Operador, string]> = [['igual', 'é igual a'], ['diferente', 'é diferente de'], ['contem', 'contém'], ['preenchido', 'está preenchido'], ['vazio', 'está vazio']];

function Formularios({ detalhe, recarregar, sujar, pessoas }: Parte & { pessoas: Opcao[] }) {
  const [fase, setFase] = useState<number | null>(null);
  const salvos = useCallback((f: number | null) => detalhe.formularios.find((x) => x.fase_id === f)?.itens || [], [detalhe]);
  const [itens, setItens] = useState<ItemFormulario[]>(() => salvos(null));
  const [mudou, setMudou] = useState(false);
  const [previa, setPrevia] = useState<Valores>({});
  const [novoTipo, setNovoTipo] = useState<TipoCampo | null>(null);
  const [arrastado, setArrastado] = useState<number | null>(null);
  const [tipoArrastado, setTipoArrastado] = useState<TipoCampo | null>(null);
  /** onde o campo novo entra (quando o tipo foi arrastado até um ponto do formulário) */
  const [posicaoNova, setPosicaoNova] = useState<number | null>(null);
  const { salvar, avisos } = useSalvar();
  const porId = new Map(detalhe.campos.map((c) => [c.id, c]));

  const alterar = (n: ItemFormulario[]) => { setItens(n); setMudou(true); sujar(true); };
  function incluir(campo_id: number, onde: number | null = null) {
    const n = [...itens];
    n.splice(onde ?? n.length, 0, { campo_id, obrigatorio: false, visivel_se: null, posicao: 0 });
    alterar(n);
  }
  const criar = (t: TipoCampo, onde: number | null = null) => { setPosicaoNova(onde); setNovoTipo(t); };
  function soltarNoFormulario(onde: number) {
    if (tipoArrastado) criar(tipoArrastado, onde);
    else if (arrastado !== null) colocar(arrastado, Math.min(onde, itens.length - 1));
    setArrastado(null); setTipoArrastado(null);
  }
  const mudarItem = (n: number, x: Partial<ItemFormulario>) => alterar(itens.map((i, k) => (k === n ? { ...i, ...x } : i)));
  function colocar(de: number, para: number) {
    if (para < 0 || para >= itens.length) return;
    const n = [...itens];
    n.splice(para, 0, ...n.splice(de, 1));
    alterar(n);
  }
  function trocar(f: number | null) {
    if (mudou && !window.confirm('Há mudanças não salvas neste formulário. Trocar mesmo assim?')) return;
    setFase(f); setItens(salvos(f)); setMudou(false); sujar(false); setPrevia({});
  }
  const fora = detalhe.campos.filter((c) => c.ativo && !itens.some((i) => i.campo_id === c.id));

  return (
    <>
      <div style={{ marginBottom: 14, maxWidth: 420 }}>
        <Campo rotulo="Qual formulário">
          <select value={fase ?? ''} onChange={(e) => trocar(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Inicial (ao criar o cartão)</option>
            {detalhe.fases.map((f) => <option key={f.id} value={f.id}>Fase: {f.nome}</option>)}
          </select>
        </Campo>
        {fase && <p className="k-campo-dica">Os obrigatórios são cobrados quando o cartão sai desta fase.</p>}
      </div>
      <div className="fx-construtor">
        <div className="fx-bloco">
          <h3>Acrescentar</h3>
          {fora.length > 0 && (
            <select className="k-select" value="" aria-label="Campo que já existe" onChange={(e) => e.target.value && incluir(Number(e.target.value))}>
              <option value="">Campo que já existe…</option>
              {fora.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
            </select>
          )}
          <span className="k-campo-dica">Ou crie um campo novo: clique no tipo, ou arraste-o para o formulário.</span>
          <div className="fx-tipos">
            {(Object.keys(NOMES_TIPOS) as TipoCampo[]).map((t) => (
              <button key={t} type="button" draggable onClick={() => criar(t)}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', t); setTipoArrastado(t); }} onDragEnd={() => setTipoArrastado(null)}>
                {NOMES_TIPOS[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="fx-bloco" data-alvo={!!tipoArrastado} onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); soltarNoFormulario(itens.length); }}>
          <h3>Formulário {mudou && <Pilula tom="alerta">não salvo</Pilula>}</h3>
          {!itens.length && <p className="k-campo-dica">Nenhum campo ainda. Clique num tipo de campo, ou arraste-o para cá.</p>}
          {itens.map((item, n) => {
            const campo = porId.get(item.campo_id);
            if (!campo) return null;
            const c = item.visivel_se;
            const outro = c ? porId.get(c.campo_id) : undefined;
            const outros = itens.map((i) => porId.get(i.campo_id)).filter((x): x is CampoFluxo => !!x && x.id !== campo.id);
            return (
              <div key={item.campo_id} className="fx-card" draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', 'item'); setArrastado(n); }}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); soltarNoFormulario(n); }}>
                <div className="fx-linha">
                  <GripVertical className="w-4 h-4" aria-hidden />
                  <b>{campo.rotulo}</b>
                  <span className="k-campo-dica fx-fim">{NOMES_TIPOS[campo.tipo]}</span>
                </div>
                <div className="fx-linha">
                  <label className="fx-opcoes"><span><input type="checkbox" checked={item.obrigatorio} onChange={(e) => mudarItem(n, { obrigatorio: e.target.checked })} /> Obrigatório</span></label>
                  <span className="fx-fim" />
                  <Botao icone={ArrowUp} aria-label="Subir" disabled={n === 0} onClick={() => colocar(n, n - 1)} />
                  <Botao icone={ArrowDown} aria-label="Descer" disabled={n === itens.length - 1} onClick={() => colocar(n, n + 1)} />
                  <Botao icone={X} aria-label="Tirar do formulário" onClick={() => alterar(itens.filter((_, k) => k !== n))} />
                </div>
                <select className="k-select" aria-label="Condição para aparecer" value={c?.campo_id ?? ''}
                  onChange={(e) => mudarItem(n, { visivel_se: e.target.value ? { campo_id: Number(e.target.value), operador: 'igual', valor: '' } : null })}>
                  <option value="">Aparece sempre</option>
                  {outro && !outros.some((o) => o.id === outro.id) && <option value={outro.id}>Só se “{outro.rotulo}”…</option>}
                  {outros.map((o) => <option key={o.id} value={o.id}>Só se “{o.rotulo}”…</option>)}
                </select>
                {c && (
                  <div className="fx-linha">
                    <select className="k-select" aria-label="Comparação" value={c.operador} onChange={(e) => mudarItem(n, { visivel_se: { ...c, operador: e.target.value as Operador } })}>
                      {NOMES_OPERADOR.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                    </select>
                    {!['preenchido', 'vazio'].includes(c.operador) && (outro?.opcoes.lista
                      ? <select className="k-select" aria-label="Valor" value={c.valor || ''} onChange={(e) => mudarItem(n, { visivel_se: { ...c, valor: e.target.value } })}>
                          <option value="">— escolha —</option>{outro.opcoes.lista.map((o) => <option key={o}>{o}</option>)}
                        </select>
                      : <input className="k-input" aria-label="Valor" value={c.valor || ''} onChange={(e) => mudarItem(n, { visivel_se: { ...c, valor: e.target.value } })} />)}
                  </div>
                )}
              </div>
            );
          })}
          {avisos}
          <Botao escuro disabled={!mudou} onClick={async () => {
            const ok = await salvar(() => fluxosApi.salvarFormulario(detalhe.fluxo.id, fase, itens.map((i, n) => ({ ...i, posicao: n }))), 'Formulário salvo.');
            if (ok) { setMudou(false); sujar(false); await recarregar(); }
          }}>Salvar formulário</Botao>
        </div>

        <div className="fx-bloco">
          <h3>Como vai aparecer</h3>
          <div className="fx-card k-form"><CamposFormulario itens={itens} campos={detalhe.campos} valores={previa} onChange={setPrevia} pessoas={pessoas} /></div>
        </div>
      </div>
      {novoTipo && <CampoModal tipo={novoTipo} onFechar={() => setNovoTipo(null)}
        onSalvo={async (c) => { setNovoTipo(null); await recarregar(); incluir(c.id, posicaoNova); }} />}
    </>
  );
}

// ---------- catálogo de campos ----------
function CampoModal({ tipo, campo, onFechar, onSalvo }: { tipo: TipoCampo; campo?: CampoFluxo; onFechar: () => void; onSalvo: (c: CampoFluxo) => void }) {
  const [rotulo, setRotulo] = useState(campo?.rotulo || '');
  const [ajuda, setAjuda] = useState(campo?.ajuda || '');
  const [lista, setLista] = useState((campo?.opcoes.lista || []).join('\n'));
  const [ativo, setAtivo] = useState(campo?.ativo ?? true);
  const { salvar, avisos } = useSalvar();
  const comLista = TIPOS_COM_LISTA.includes(tipo);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const opcoes = comLista ? { lista: lista.split('\n').map((x) => x.trim()).filter(Boolean) } : undefined;
    let salvo: CampoFluxo | null = null;
    await salvar(async () => {
      salvo = (campo ? await fluxosApi.atualizarCampo(campo.id, { rotulo, ajuda, opcoes, ativo })
        : await fluxosApi.criarCampo({ rotulo, tipo, ajuda, opcoes })).campo;
    });
    if (salvo) onSalvo(salvo);
  }
  return (
    <Modal titulo={campo ? 'Editar campo' : 'Novo campo'} sub={NOMES_TIPOS[tipo]} onFechar={onFechar}>
      <form className="k-form" onSubmit={enviar}>
        <Campo rotulo="Nome do campo"><input className="k-input" value={rotulo} required maxLength={120} autoFocus onChange={(e) => setRotulo(e.target.value)} /></Campo>
        <Campo rotulo="Texto de ajuda"><input className="k-input" value={ajuda} maxLength={500} onChange={(e) => setAjuda(e.target.value)} /></Campo>
        {comLista && <Campo rotulo="Opções (uma por linha)"><textarea className="k-textarea" value={lista} required onChange={(e) => setLista(e.target.value)} /></Campo>}
        {campo && <div className="fx-opcoes"><label><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />Campo ativo</label></div>}
        {avisos}
        <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit">Salvar</Botao></div>
      </form>
    </Modal>
  );
}

function Campos({ detalhe, recarregar }: Parte) {
  const [editando, setEditando] = useState<CampoFluxo | null>(null);
  const [tipo, setTipo] = useState<TipoCampo | null>(null);
  const { salvar, avisos } = useSalvar();
  return (
    <div style={{ maxWidth: 820 }}>
      <p className="k-campo-dica">Os campos valem para todos os quadros. O tipo não muda depois de criado. Para o campo aparecer num cartão, inclua-o num formulário.</p>
      <select className="k-select" value="" aria-label="Novo campo" style={{ margin: '10px 0' }} onChange={(e) => setTipo((e.target.value || null) as TipoCampo | null)}>
        <option value="">+ Novo campo…</option>
        {(Object.keys(NOMES_TIPOS) as TipoCampo[]).map((t) => <option key={t} value={t}>{NOMES_TIPOS[t]}</option>)}
      </select>
      {tipo && <CampoModal tipo={tipo} onFechar={() => setTipo(null)} onSalvo={async () => { setTipo(null); await recarregar(); }} />}
      {!detalhe.campos.length && <Vazio titulo="Nenhum campo ainda" />}
      {detalhe.campos.map((c) => (
        <div key={c.id} className="fx-item">
          <div>{c.rotulo} {!c.ativo && <Pilula tom="suave">desativado</Pilula>}<small>{NOMES_TIPOS[c.tipo]}{c.opcoes.lista ? ` · ${c.opcoes.lista.join(', ')}` : ''}</small></div>
          <Botao icone={Pencil} aria-label={`Editar ${c.rotulo}`} onClick={() => setEditando(c)} />
          <Botao icone={Trash2} aria-label={`Apagar ${c.rotulo}`} onClick={async () => {
            if (window.confirm(`Apagar o campo “${c.rotulo}”?`) && await salvar(() => fluxosApi.apagarCampo(c.id), 'Campo apagado.')) await recarregar();
          }} />
        </div>
      ))}
      {avisos}
      {editando && <CampoModal tipo={editando.tipo} campo={editando} onFechar={() => setEditando(null)}
        onSalvo={async () => { setEditando(null); await recarregar(); }} />}
    </div>
  );
}
