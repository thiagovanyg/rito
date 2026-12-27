// Formulário de um quadro: desenha cada tipo de campo e respeita a condição "só aparece se".
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { contem, semAcento } from '../../lib/busca';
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
  /** o resultado e a busca a que ele responde: enquanto a nova não chega, a lista velha não serve para escolher */
  const [achados, setAchados] = useState<{ busca: string; itens: Opcao[] } | null>(null);
  const [erro, setErro] = useState('');
  const [ultimo, setUltimo] = useState<Opcao | null>(null); // o que foi escolhido (ou criado) aqui
  const [variosPara, setVariosPara] = useState<string | null>(null); // Enter com mais de um achado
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
          itens = r.casos.filter((c) => contem(busca, c.titulo)).slice(0, 50)
            .map((c) => ({ id: c.id, nome: c.titulo }));
        }
        if (vivo) { setAchados({ busca, itens }); setErro(''); }
      } catch (e) {
        if (vivo) setErro(e instanceof ErroApi ? e.message : 'Não foi possível buscar.');
      }
    }, 300);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [tipo, busca]);

  async function criarCliente() {
    try {
      const { cliente } = await clientesApi.criar({ nome: busca.trim(), tipo_pessoa: 'PF' });
      setUltimo({ id: cliente.id, nome: cliente.nome });
      onChange(cliente.id);
    } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível criar o cliente.'); }
  }

  const lista = achados?.busca === busca ? achados.itens : null;
  const escolhido = !valor ? undefined
    : [ultimo, ...(achados?.itens || [])].find((o) => o?.id === valor) || { id: valor, nome: nomeAtual || `Cadastro nº ${valor}` };
  const escolher = (o: Opcao | null) => { setUltimo(o); onChange(o?.id ?? null); setAberto(false); setBusca(''); setVariosPara(null); };
  /** Enter só escolhe quando não há dúvida: um achado, ou um só com o nome igual ao digitado */
  function escolherPeloTeclado() {
    const t = semAcento(busca).trim();
    if (!t || !lista) return;
    const iguais = lista.filter((o) => semAcento(o.nome).trim() === t);
    const certo = iguais.length === 1 ? iguais[0] : lista.length === 1 ? lista[0] : null;
    if (certo) escolher(certo); else setVariosPara(busca);
  }
  return (
    <div className="k-vinculo" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAberto(false); }}>
      <input type="search" className="k-input" value={aberto ? busca : escolhido?.nome || ''} placeholder={escolhido?.nome || `Buscar ${tipo}…`}
        aria-label={`Buscar ${tipo}`} aria-expanded={aberto}
        onFocus={() => setAberto(true)} onClick={() => setAberto(true)} onChange={(e) => { setBusca(e.target.value); setAberto(true); }}
        onKeyDown={(e) => {
          if (!aberto) return;
          if (e.key === 'Escape') { e.preventDefault(); setAberto(false); }
          if (e.key === 'Enter') { e.preventDefault(); escolherPeloTeclado(); }
        }} />
      {aberto && (
        <div className="k-vinculo-lista" onMouseDown={(e) => e.preventDefault()}>
          {!!valor && <button type="button" onClick={() => escolher(null)}>Deixar sem {tipo}</button>}
          {!lista && !erro && <span className="k-suave" role="status">Buscando…</span>}
          {!!lista?.length && variosPara === busca && <span className="k-texto-alerta" role="status">Há mais de um: escolha na lista.</span>}
          {lista?.map((o) => <button key={o.id} type="button" aria-pressed={o.id === valor} onClick={() => escolher(o)}>{o.nome}</button>)}
          {lista && !lista.length && !erro && <span className="k-suave">Nada encontrado.</span>}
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

/** Arquivos do cartão, para o campo mostrar o nome em vez do número. */
export type AnexoCampo = { id: number; nome_arquivo: string };

export function EntradaCampo({ campo, valor, onChange, pessoas, cardId, nomeCliente, anexos }: {
  campo: CampoFluxo; valor: Valor | undefined; onChange: (v: Valor) => void; pessoas: Opcao[]; cardId?: number; nomeCliente?: string | null; anexos?: AnexoCampo[];
}) {
  const [erro, setErro] = useState('');
  const [enviados, setEnviados] = useState<AnexoCampo[]>([]); // anexados agora, antes de o cartão reler
  const texto = typeof valor === 'string' || typeof valor === 'number' ? String(valor) : '';
  const lista = campo.opcoes.lista || [];
  const marcados = Array.isArray(valor) ? (valor as string[]) : [];
  const simples = (type: string, extra: Record<string, unknown> = {}) => (
    <input className="k-input" aria-label={campo.rotulo} type={type} value={texto} onChange={(e) => onChange(e.target.value)} {...extra} />
  );
  switch (campo.tipo) {
    case 'texto_longo': return <textarea className="k-textarea" aria-label={campo.rotulo} value={texto} onChange={(e) => onChange(e.target.value)} />;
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
      <select className="k-input" aria-label={campo.rotulo} value={texto} onChange={(e) => onChange(e.target.value)}>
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
      <select className="k-input" aria-label={campo.rotulo} value={texto} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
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
              <a href={`/api/documentos/${id}/download`} target="_blank" rel="noreferrer"><Paperclip className="w-3.5 h-3.5 inline" /> {[...enviados, ...(anexos || [])].find((a) => a.id === id)?.nome_arquivo || `Arquivo nº ${id}`}</a>
              <button type="button" aria-label="Tirar arquivo" onClick={() => onChange(ids.filter((x) => x !== id))}><X className="w-3.5 h-3.5" /></button>
            </span>
          ))}
          <input type="file" aria-label={campo.rotulo} accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            e.target.value = '';
            try {
              const r = await fluxosApi.anexar(cardId, { titulo: campo.rotulo, nome_arquivo: f.name, conteudo_base64: await arquivoEmBase64(f) });
              setEnviados((e0) => [...e0, { id: r.documento.id, nome_arquivo: f.name }]);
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

export function CamposFormulario({ itens, campos, valores, onChange, pessoas, cardId, nomeCliente, rodapeCampo, anexos }: {
  itens: ItemFormulario[]; campos: CampoFluxo[]; valores: Valores; onChange: (v: Valores) => void; pessoas: Opcao[];
  cardId?: number; nomeCliente?: string | null; rodapeCampo?: (c: CampoFluxo) => ReactNode; anexos?: AnexoCampo[];
}) {
  const porId = new Map(campos.map((c) => [c.id, c]));
  let grupo = ''; // o título sai uma vez, antes do primeiro campo visível do grupo
  return (
    <div className="fx-duas">
      {itens.map((item) => {
        const campo = porId.get(item.campo_id);
        if (!campo || !campo.ativo || !visivel(item, valores, porId)) return null;
        const titulo = (item.grupo || '') !== grupo ? item.grupo : '';
        grupo = item.grupo || '';
        // <div> e não <label>: um rótulo em volta de várias caixas marcaria a primeira ao clicar no título
        return (
          <Fragment key={campo.id}>
          {titulo && <h3 className="fx-grupo">{titulo}</h3>}
          <div className={`k-campo ${LARGOS.includes(campo.tipo) ? 'fx-campo-largo' : ''}`}>
            <span>{campo.rotulo}{item.obrigatorio && ' *'}</span>
            <EntradaCampo campo={campo} valor={valores[campo.chave]} pessoas={pessoas} cardId={cardId} nomeCliente={nomeCliente} anexos={anexos}
              onChange={(v) => onChange({ ...valores, [campo.chave]: v })} />
            {campo.ajuda && <span className="k-campo-dica">{campo.ajuda}</span>}
            {rodapeCampo?.(campo)}
          </div>
          </Fragment>
        );
      })}
    </div>
  );
}
