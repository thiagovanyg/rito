// Formulário de um quadro: desenha cada tipo de campo e respeita a condição "só aparece se".
import { useEffect, useState, type ReactNode } from 'react';
import { Paperclip, X } from 'lucide-react';
import { api, clientesApi, ErroApi, processosApi } from '../../lib/api';
import { fluxosApi, type CampoFluxo, type ItemFormulario, type Valor, type Valores } from '../../lib/api-fluxos';
import { moedaDigitada, visivel } from '../../lib/fluxos';

export interface Opcao { id: number; nome: string }

/** O que se digita: moeda e número viram texto (a API entende "1.234,56"). */
export function paraRascunho(valores: Valores, campos: CampoFluxo[]): Valores {
  const out: Valores = { ...valores };
  for (const c of campos) {
    const v = out[c.chave];
    if (typeof v !== 'number') continue;
    if (c.tipo === 'moeda') out[c.chave] = moedaDigitada(v);
    if (c.tipo === 'numero') out[c.chave] = String(v).replace('.', ',');
  }
  return out;
}

export async function arquivoEmBase64(f: File): Promise<string> {
  if (f.size > 5 * 1024 * 1024) throw new ErroApi('Arquivo acima do limite de 5 MB.', 413);
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => erro(new ErroApi('Não foi possível ler o arquivo.', 0));
    r.readAsDataURL(f);
  });
}

/** Escolha de cliente, processo ou caso: busca no cadastro; cliente novo pode ser criado aqui. */
export function Vinculo({ tipo, valor, onChange, nomeAtual }: {
  tipo: 'cliente' | 'processo' | 'caso'; valor: number | null; onChange: (v: number | null) => void; nomeAtual?: string | null;
}) {
  const [busca, setBusca] = useState('');
  const [lista, setLista] = useState<Opcao[]>([]);
  const [erro, setErro] = useState('');
  const [criado, setCriado] = useState<Opcao | null>(null);
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    let vivo = true;
    const t = window.setTimeout(async () => {
      try {
        let itens: Opcao[];
        if (tipo === 'cliente') {
          itens = (await clientesApi.listar(busca, 'todos', 30)).clientes.map((c) => ({ id: c.id, nome: c.nome }));
        } else if (tipo === 'processo') {
          itens = (await processosApi.listar(busca)).processos.slice(0, 50)
            .map((p) => ({ id: p.id, nome: p.numero_cnj || `Processo ${p.id}` }));
        } else {
          const r = await api<{ casos: Array<{ id: number; titulo: string }> }>('/api/casos?situacao=todos');
          itens = r.casos.filter((c) => c.titulo.toLowerCase().includes(busca.trim().toLowerCase())).slice(0, 50)
            .map((c) => ({ id: c.id, nome: c.titulo }));
        }
        if (vivo) { setLista(itens); setErro(''); }
      } catch (e) {
        if (vivo) setErro(e instanceof ErroApi ? e.message : 'Não foi possível buscar.');
      }
    }, 300);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [tipo, busca]);

  async function criarCliente() {
    try {
      const { cliente } = await clientesApi.criar({ nome: busca.trim(), tipo_pessoa: 'PF' });
      setCriado({ id: cliente.id, nome: cliente.nome });
      onChange(cliente.id);
    } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível criar o cliente.'); }
  }

  const opcoes = [...(criado ? [criado] : []), ...lista.filter((o) => o.id !== criado?.id)];
  if (valor && !opcoes.some((o) => o.id === valor)) opcoes.unshift({ id: valor, nome: nomeAtual || `Cadastro nº ${valor}` });
  const escolhido = valor ? opcoes.find((o) => o.id === valor) : undefined;
  const escolher = (id: number | null) => { onChange(id); setAberto(false); setBusca(''); };
  return (
    <div className="k-vinculo" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAberto(false); }}>
      <input type="search" className="k-input" value={aberto ? busca : escolhido?.nome || ''} placeholder={escolhido?.nome || `Buscar ${tipo}…`}
        aria-label={`Buscar ${tipo}`} aria-expanded={aberto}
        onFocus={() => setAberto(true)} onClick={() => setAberto(true)} onChange={(e) => { setBusca(e.target.value); setAberto(true); }}
        onKeyDown={(e) => {
          if (!aberto) return;
          if (e.key === 'Escape') { e.preventDefault(); setAberto(false); }
          if (e.key === 'Enter') { e.preventDefault(); const primeiro = lista[0]; if (primeiro) escolher(primeiro.id); }
        }} />
      {aberto && (
        <div className="k-vinculo-lista" onMouseDown={(e) => e.preventDefault()}>
          {!!valor && <button type="button" onClick={() => escolher(null)}>Deixar sem {tipo}</button>}
          {lista.map((o) => <button key={o.id} type="button" aria-pressed={o.id === valor} onClick={() => escolher(o.id)}>{o.nome}</button>)}
          {!lista.length && !erro && <span className="k-suave">Nada encontrado.</span>}
          {tipo === 'cliente' && busca.trim().length > 2 && <button type="button" onClick={() => { void criarCliente(); setAberto(false); }}>Criar cliente “{busca.trim()}”</button>}
        </div>
      )}
      {erro && <span className="k-texto-urgente">{erro}</span>}
    </div>
  );
}

function Etiquetas({ valor, onChange }: { valor: string[]; onChange: (v: string[]) => void }) {
  const [texto, setTexto] = useState(valor.join(', '));
  return (
    <input className="k-input" value={texto} placeholder="Separe por vírgula"
      onChange={(e) => { setTexto(e.target.value); onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean)); }} />
  );
}

export function EntradaCampo({ campo, valor, onChange, pessoas, cardId, nomeCliente }: {
  campo: CampoFluxo; valor: Valor | undefined; onChange: (v: Valor) => void; pessoas: Opcao[]; cardId?: number; nomeCliente?: string | null;
}) {
  const [erro, setErro] = useState('');
  const texto = typeof valor === 'string' || typeof valor === 'number' ? String(valor) : '';
  const lista = campo.opcoes.lista || [];
  const marcados = Array.isArray(valor) ? (valor as string[]) : [];
  const simples = (type: string, extra: Record<string, unknown> = {}) => (
    <input className="k-input" type={type} value={texto} onChange={(e) => onChange(e.target.value)} {...extra} />
  );
  switch (campo.tipo) {
    case 'texto_longo': return <textarea className="k-textarea" value={texto} onChange={(e) => onChange(e.target.value)} />;
    case 'email': return simples('email');
    case 'telefone': return simples('tel', { placeholder: '(00) 00000-0000' });
    case 'data': case 'vencimento': return simples('date');
    case 'data_hora': return simples('datetime-local');
    case 'mes_ano': return simples('month');
    case 'numero': return simples('text', { inputMode: 'decimal' });
    case 'moeda': return simples('text', { inputMode: 'decimal', placeholder: '1.234,56' });
    case 'link': return simples('url', { placeholder: 'https://' });
    case 'tag': return <Etiquetas valor={marcados} onChange={onChange} />;
    case 'selecao': return (
      <select className="k-input" value={texto} onChange={(e) => onChange(e.target.value)}>
        <option value="">— escolha —</option>
        {lista.map((o) => <option key={o}>{o}</option>)}
      </select>
    );
    case 'opcoes': return (
      <div className="fx-opcoes">{lista.map((o) => (
        <label key={o}><input type="radio" checked={texto === o} onChange={() => onChange(o)} />{o}</label>
      ))}</div>
    );
    case 'lista_verificacao': case 'checklist_horizontal': return (
      <div className="fx-opcoes" data-vertical={campo.tipo === 'lista_verificacao'}>{lista.map((o) => (
        <label key={o}>
          <input type="checkbox" checked={marcados.includes(o)}
            onChange={(e) => onChange(e.target.checked ? [...marcados, o] : marcados.filter((x) => x !== o))} />{o}
        </label>
      ))}</div>
    );
    case 'declaracao': return (
      <div className="fx-opcoes"><label><input type="checkbox" checked={valor === true} onChange={(e) => onChange(e.target.checked)} />Confirmo</label></div>
    );
    case 'responsavel': return (
      <select className="k-input" value={texto} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— escolha —</option>
        {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
      </select>
    );
    case 'vinculo_cliente': case 'vinculo_processo': case 'vinculo_caso': return (
      <Vinculo tipo={campo.tipo.slice(8) as 'cliente' | 'processo' | 'caso'} valor={typeof valor === 'number' ? valor : null}
        onChange={onChange} nomeAtual={campo.tipo === 'vinculo_cliente' ? nomeCliente : null} />
    );
    case 'arquivo': {
      if (!cardId) return <span className="k-campo-dica">Anexe depois de criar o cartão.</span>;
      const ids = Array.isArray(valor) ? (valor as number[]) : [];
      return (
        <div className="k-form" style={{ gap: 6 }}>
          {ids.map((id) => (
            <span key={id} className="fx-linha">
              <a href={`/api/documentos/${id}/download`} target="_blank" rel="noreferrer"><Paperclip className="w-3.5 h-3.5 inline" /> Arquivo nº {id}</a>
              <button type="button" aria-label="Tirar arquivo" onClick={() => onChange(ids.filter((x) => x !== id))}><X className="w-3.5 h-3.5" /></button>
            </span>
          ))}
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            e.target.value = '';
            try {
              const r = await fluxosApi.anexar(cardId, { titulo: campo.rotulo, nome_arquivo: f.name, conteudo_base64: await arquivoEmBase64(f) });
              onChange([...ids, r.documento.id]);
              setErro('');
            } catch (x) { setErro(x instanceof ErroApi ? x.message : 'Não foi possível enviar o arquivo.'); }
          }} />
          {erro && <span className="k-texto-urgente">{erro}</span>}
        </div>
      );
    }
    default: return simples('text');
  }
}

const LARGOS = ['texto_longo', 'lista_verificacao', 'checklist_horizontal', 'opcoes', 'arquivo'];

export function CamposFormulario({ itens, campos, valores, onChange, pessoas, cardId, nomeCliente, rodapeCampo }: {
  itens: ItemFormulario[]; campos: CampoFluxo[]; valores: Valores; onChange: (v: Valores) => void; pessoas: Opcao[];
  cardId?: number; nomeCliente?: string | null; rodapeCampo?: (c: CampoFluxo) => ReactNode;
}) {
  const porId = new Map(campos.map((c) => [c.id, c]));
  return (
    <div className="fx-duas">
      {itens.map((item) => {
        const campo = porId.get(item.campo_id);
        if (!campo || !campo.ativo || !visivel(item, valores, porId)) return null;
        // <div> e não <label>: um rótulo em volta de várias caixas marcaria a primeira ao clicar no título
        return (
          <div key={campo.id} className={`k-campo ${LARGOS.includes(campo.tipo) ? 'fx-campo-largo' : ''}`}>
            <span>{campo.rotulo}{item.obrigatorio && ' *'}</span>
            <EntradaCampo campo={campo} valor={valores[campo.chave]} pessoas={pessoas} cardId={cardId} nomeCliente={nomeCliente}
              onChange={(v) => onChange({ ...valores, [campo.chave]: v })} />
            {campo.ajuda && <span className="k-campo-dica">{campo.ajuda}</span>}
            {rodapeCampo?.(campo)}
          </div>
        );
      })}
    </div>
  );
}
