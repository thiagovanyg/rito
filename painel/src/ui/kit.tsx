// Kit do painel: componentes com a linguagem do Radar (ver ui/kit.css).
import { useCallback, useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type MouseEvent, type ReactNode, type FormEvent } from 'react';
import { AlertTriangle, ArrowLeft, ArrowUpRight, Check, ChevronLeft, ChevronRight, Inbox, Search, X } from 'lucide-react';
import { iniciais, tomAvatar } from '../lib/format';
import { useJanela } from './janela';
import { useTextoNaoSalvo } from '../lib/endereco';
import { confirmar } from './perguntas';
import './kit.css';

type Icone = ComponentType<{ className?: string; strokeWidth?: number }>;

export function Pagina({ children }: { children: ReactNode }) {
  return <div className="sl-palco k-pagina">{children}</div>;
}

export function Topo({ linha, titulo, lado, sub, acoes }: { linha?: ReactNode; titulo: ReactNode; lado?: ReactNode; sub?: ReactNode; acoes?: ReactNode }) {
  return (
    <header className="k-topo">
      <div className="min-w-0">
        {linha && <div className="k-topo-linha">{linha}</div>}
        {lado ? (
          <div className="flex items-center gap-3 flex-wrap"><h1 className="k-titulo">{titulo}</h1><div className="k-topo-lado">{lado}</div></div>
        ) : <h1 className="k-titulo">{titulo}</h1>}
        {sub && <p className="k-sub">{sub}</p>}
      </div>
      {acoes && <div className="k-acoes">{acoes}</div>}
    </header>
  );
}

/** "← Processos" no topo das telas de dentro de uma área: liga a tela à área (usa o evento rito:ir do App). */
export function Migalha({ para, rotulo, onClick }: { para?: string; rotulo: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      className="k-migalha"
      onClick={onClick ?? (() => para && window.dispatchEvent(new CustomEvent('rito:ir', { detail: para })))}
    >
      <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.8} />{rotulo}
    </button>
  );
}

/** botão do kit: escuro (principal) ou claro (secundário) */
export function Botao({ escuro, icone: I, children, className = '', ...resto }: {
  escuro?: boolean; icone?: Icone; children?: ReactNode; className?: string;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...resto} className={`k-botao ${escuro ? 'k-botao-escuro' : ''} ${className}`}>
      {I && <I className="w-4 h-4" strokeWidth={1.8} />}{children}
    </button>
  );
}

export function Grupo({ icone: I, titulo, meio, extra, onAbrir, escuro, cartao, destaque, pasta, children, className = '' }: {
  icone?: Icone; titulo?: ReactNode; extra?: ReactNode; onAbrir?: () => void; escuro?: boolean; children?: ReactNode; className?: string;
  /** vai no meio do cabeçalho (ex.: a busca), entre o título e os filtros */
  meio?: ReactNode;
  /** card branco direto no fundo (números, gráficos), em vez do bloco cinza */
  cartao?: boolean;
  /** número grande logo abaixo do título (só no cartao) */
  destaque?: ReactNode;
  /** formato de pasta (aba em cima): as listas principais */
  pasta?: boolean;
}) {
  // o cartão inteiro leva à tela da informação; o que já é clicável dentro dele (barra, nome, botão) continua valendo
  const abrirTudo = cartao && onAbrir ? (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, label, summary, table') || window.getSelection()?.toString()) return;
    onAbrir();
  } : undefined;
  return (
    <section className={`${cartao ? 'k-cartao' : 'k-grupo'} ${pasta ? 'k-pasta' : ''} ${escuro ? 'k-grupo-escuro' : ''} ${className}`} data-clicavel={!!abrirTudo || undefined} onClick={abrirTudo}>
      {(titulo || extra || onAbrir || meio) && (
        <div className={`sl-cab k-cab ${meio ? 'k-cab-com-meio' : ''}`}>
          {I && <span className="sl-cab-icone"><I className="w-[17px] h-[17px]" strokeWidth={1.7} /></span>}
          <h2 className="sl-cab-titulo">{titulo}</h2>
          {meio && <div className="k-cab-meio">{meio}</div>}
          {extra && <div className="k-cab-extra">{extra}</div>}
          {onAbrir && (
            <button type="button" className="sl-cab-abrir" onClick={onAbrir} aria-label={typeof titulo === 'string' ? `Abrir ${titulo}` : 'Abrir'}>
              <ArrowUpRight className="w-4 h-4" strokeWidth={1.8} />
            </button>
          )}
        </div>
      )}
      {destaque != null && <div className="k-cartao-valor">{destaque}</div>}
      {children}
    </section>
  );
}

/** cor do número: verde e vermelho dizem se é bom ou ruim, amarelo pede atenção, azul é só quantidade */
export type CorNumero = 'verde' | 'vermelho' | 'amarelo' | 'azul' | 'forte';

/** um dado que ainda não chegou: bloco cinza no lugar e na altura do texto */
export function Osso({ largura = '3ch' }: { largura?: string }) {
  return <i className="k-osso" style={{ width: largura }} aria-hidden="true" />;
}

/** Carregando: blocos cinza, que só aparecem depois de 0,2 s (resposta rápida não pisca). Nunca "0" nem "vazio". */
export function Blocos({ linhas = 3, tipo = 'cartoes' }: { linhas?: number; tipo?: 'cartoes' | 'tabela' | 'texto' }) {
  return (
    <div className="k-blocos" data-tipo={tipo} role="status">
      <span className="sr-only">Carregando…</span>
      {Array.from({ length: tipo === 'tabela' ? linhas + 1 : linhas }, (_, i) => <i key={i} />)}
    </div>
  );
}

/** tela que só se monta com a resposta: a fileira de números e os painéis, em blocos do tamanho dos de verdade */
export function EsqueletoPainel({ numeros = 4, paineis = 2 }: { numeros?: 0 | 2 | 3 | 4; paineis?: number }) {
  return (
    <>
      <span className="sr-only" role="status">Carregando…</span>
      {numeros > 0 && (
        <div className={`k-grade k-g${numeros}`} aria-hidden="true">
          {Array.from({ length: numeros }, (_, i) => <Kpi key={i} rotulo={<Osso largura="14ch" />} carregando valor="" />)}
        </div>
      )}
      {paineis > 0 && (
        <div className="k-grade k-g2" aria-hidden="true">
          {Array.from({ length: paineis }, (_, i) => <div key={i} className="k-grupo"><Blocos linhas={3} /></div>)}
        </div>
      )}
    </>
  );
}

/** o ajuste que acabou de ser gravado (some sozinho): marcar(chave, ligou) ao gravar e <Salvo estado={salvo(chave)} /> ao lado dele */
export function useSalvo() {
  const [ultimo, setUltimo] = useState<{ chave: string; ligou: boolean } | null>(null);
  const relogio = useRef(0);
  useEffect(() => () => window.clearTimeout(relogio.current), []);
  const marcar = useCallback((chave: string, ligou = true) => {
    window.clearTimeout(relogio.current);
    setUltimo({ chave, ligou });
    relogio.current = window.setTimeout(() => setUltimo(null), 2500);
  }, []);
  const salvo = (chave: string) => (ultimo?.chave === chave ? (ultimo.ligou ? 'sim' as const : 'nao' as const) : null);
  return [salvo, marcar] as const;
}

/** ao lado do ajuste que grava na hora: "certo" verde quando ligou, "Retirado" em cinza quando desligou; o lugar fica reservado, nada pula */
export function Salvo({ estado }: { estado: 'sim' | 'nao' | null }) {
  return (
    <span className="k-salvo" role="status">
      {estado === 'nao' && 'Retirado'}
      {estado === 'sim' && <><span className="k-certo" data-novo="true" aria-hidden="true"><Check className="w-3.5 h-3.5" strokeWidth={3} /></span><span className="sr-only">Salvo</span></>}
    </span>
  );
}

/** liga/desliga que grava na hora: a situação fica escrita ao lado, e o nome do que liga vai no `rotulo` (leitor de tela) */
export function Chave({ ligada, onMudar, rotulo, textoLigada = 'Ligada', textoDesligada = 'Desligada', disabled }: {
  ligada: boolean; onMudar: (ligar: boolean) => void; rotulo: string; textoLigada?: string; textoDesligada?: string; disabled?: boolean;
}) {
  return (
    <button type="button" role="switch" aria-checked={ligada} aria-label={rotulo} disabled={disabled} onClick={() => onMudar(!ligada)}
      className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-[13px] font-semibold text-tinta disabled:cursor-default disabled:opacity-60">
      <span aria-hidden="true" className={`relative inline-block h-[22px] w-10 shrink-0 rounded-full transition-colors ${ligada ? 'bg-verde' : 'bg-contorno'}`}>
        <span className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow transition-all ${ligada ? 'left-5' : 'left-[2px]'}`} />
      </span>
      {ligada ? textoLigada : textoDesligada}
    </button>
  );
}

export function Kpi({ icone: I, rotulo, valor, unidade, nota, tom, cor, escuro, onClick, carregando }: {
  icone?: Icone; rotulo: ReactNode; valor: ReactNode; unidade?: ReactNode; nota?: ReactNode;
  tom?: 'urgente' | 'laranja' | 'alerta' | 'azul' | 'ok'; escuro?: boolean; onClick?: () => void;
  /** pinta o número (o `tom` pinta só a nota) */
  cor?: CorNumero;
  /** o dado não chegou: título no lugar, número e nota em blocos (nunca "0") */
  carregando?: boolean;
}) {
  if (carregando) {
    valor = <><span className="sr-only">Carregando…</span><Osso /></>;
    nota = <Osso largura="14ch" />;
    unidade = tom = cor = onClick = undefined;
  }
  const conteudo = (
    <>
      <div className="k-kpi-cab">
        {I && <span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>}
        <span className="truncate">{rotulo}</span>
      </div>
      <div className="k-kpi-valor">{valor}{unidade && <small>{unidade}</small>}</div>
      {nota && <div className="k-kpi-nota">{nota}</div>}
    </>
  );
  const cls = `k-kpi ${escuro ? 'k-kpi-escuro' : ''}`;
  return onClick
    ? <button type="button" className={cls} data-tom={tom} data-numero={cor} onClick={onClick}>{conteudo}</button>
    : <div className={cls} data-tom={tom} data-numero={cor}>{conteudo}</div>;
}

export function Busca({ valor, onChange, placeholder = 'Buscar…', autoFocus }: { valor: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <label className="k-busca" data-livre>
      <Search className="w-4 h-4 shrink-0" strokeWidth={1.8} />
      <input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} />
      {valor && (
        <button type="button" onClick={() => onChange('')} aria-label="Limpar busca"><X className="w-3.5 h-3.5" /></button>
      )}
    </label>
  );
}

export function Chips<T extends string>({ opcoes, valor, onChange }: {
  opcoes: Array<{ id: T; rotulo: ReactNode; qtd?: number }>; valor: T; onChange: (v: T) => void;
}) {
  return (
    <div className="k-chips" role="tablist">
      {opcoes.map((o) => (
        <button key={o.id} type="button" role="tab" className="k-chip" data-ativo={o.id === valor} aria-selected={o.id === valor} onClick={() => onChange(o.id)}>
          {o.rotulo}{o.qtd !== undefined && <span>{o.qtd}</span>}
        </button>
      ))}
    </div>
  );
}

export function Abas<T extends string>({ opcoes, valor, onChange }: {
  opcoes: Array<{ id: T; rotulo: ReactNode; qtd?: number; icone?: Icone }>; valor: T; onChange: (v: T) => void;
}) {
  return (
    <nav className="k-abas" aria-label="Telas desta área">
      {opcoes.map((o) => {
        const I = o.icone;
        return (
          <button key={o.id} type="button" data-ativo={o.id === valor} aria-current={o.id === valor ? 'page' : undefined} onClick={() => onChange(o.id)}>
            {I && <I className="w-4 h-4" strokeWidth={1.7} />}{o.rotulo}{!!o.qtd && <span>{o.qtd}</span>}
          </button>
        );
      })}
    </nav>
  );
}

export function Pilula({ tom, children, semPonto, completo, prazo }: {
  tom?: 'ok' | 'urgente' | 'urgente-cheio' | 'laranja' | 'alerta' | 'azul' | 'suave'; children: ReactNode; semPonto?: boolean;
  /** frase inteira quando o texto da etiqueta é curto: aparece ao parar o mouse e é o que o leitor de tela lê */
  completo?: string;
  /** tarja de prazo numa lista: letra de 11 px (decisão do usuário) */
  prazo?: boolean;
}) {
  const curto = !!completo && completo !== children;
  return (
    <span className="k-pilula" data-tom={tom} data-sem-ponto={semPonto} data-prazo={prazo || undefined} title={curto ? completo : undefined}>
      {curto ? <><span aria-hidden="true">{children}</span><span className="sr-only">{completo}</span></> : children}
    </span>
  );
}

export function Avatar({ nome, tamanho = 36 }: { nome?: string | null; tamanho?: number }) {
  return (
    <span className={`sl-avatar ${tomAvatar(nome || '?')}`} style={{ width: tamanho, height: tamanho, fontSize: Math.max(12, tamanho * 0.3) }}>
      {iniciais(nome)}
    </span>
  );
}

/** Falha ao carregar: aparece no lugar da lista. Nunca mostrar "vazio" ou "em dia" quando não veio resposta.
 *  `motivo` é o texto da recusa da API (sem acesso): aí não há o que tentar de novo. */
export function FalhaAoCarregar({ oQue, onTentar, motivo }: { oQue: string; onTentar?: () => void; motivo?: string | null }) {
  return (
    <div className="k-aviso k-falha" data-tom="urgente" role="alert">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span>{motivo || `Não consegui carregar ${oQue}.`}</span>
      {!motivo && onTentar && <button type="button" className="k-falha-botao" onClick={onTentar}>Tentar de novo</button>}
    </div>
  );
}

export function Vazio({ icone: I = Inbox, titulo, children }: { icone?: Icone; titulo: ReactNode; children?: ReactNode }) {
  return (
    <div className="k-vazio">
      <I className="w-8 h-8" strokeWidth={1.5} />
      <b>{titulo}</b>
      {children}
    </div>
  );
}

// ---------- tabela com paginação ----------
/**
 * No celular a tabela vira uma pilha de cartões (kit.css). Este `ref` anota em cada dado o nome da coluna e repete os
 * papéis de tabela, que alguns leitores de tela perdem quando o desenho muda. No computador não aparece nada.
 */
export function emCartoes(tabela: HTMLTableElement | null) {
  if (!tabela) return;
  const marcar = () => {
    const papel = (seletor: string, nome: string) => tabela.querySelectorAll(seletor).forEach((e) => e.setAttribute('role', nome));
    tabela.setAttribute('role', 'table');
    papel(':scope > thead, :scope > tbody', 'rowgroup');
    papel(':scope > * > tr', 'row');
    papel(':scope > thead > tr > th', 'columnheader');
    const titulos = [...tabela.querySelectorAll(':scope > thead > tr > th')].map((th) => (th.textContent || '').replace(/[↕↑↓]/g, '').trim());
    tabela.querySelectorAll(':scope > tbody > tr').forEach((tr) => [...tr.children].forEach((c, i) => {
      const celula = c as HTMLTableCellElement;
      celula.setAttribute('role', 'cell');
      if (titulos[i] && celula.colSpan === 1) celula.setAttribute('data-rotulo', titulos[i]);
      else celula.removeAttribute('data-rotulo');
    }));
  };
  marcar();
  const olho = new MutationObserver(marcar);
  olho.observe(tabela, { childList: true, subtree: true, characterData: true });
  return () => olho.disconnect();
}

export interface Coluna<T> {
  id: string;
  titulo: ReactNode;
  celula: (l: T) => ReactNode;
  classe?: string;
  largura?: string | number;
  /** valor para ordenar ao clicar no título da coluna */
  ordem?: (l: T) => string | number;
}

export function usePaginacao<T>(itens: T[], porPaginaInicial = 10, reiniciarCom: unknown = null) {
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(porPaginaInicial);
  useEffect(() => { setPagina(1); }, [reiniciarCom, porPagina]);
  const total = itens.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const atual = Math.min(pagina, paginas);
  const visiveis = useMemo(() => itens.slice((atual - 1) * porPagina, atual * porPagina), [itens, atual, porPagina]);
  return { visiveis, pagina: atual, paginas, total, porPagina, setPagina, setPorPagina, porPaginaBase: porPaginaInicial };
}

function numerosPagina(atual: number, total: number): Array<number | '…'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const s = new Set([1, 2, total - 1, total, atual - 1, atual, atual + 1].filter((n) => n >= 1 && n <= total));
  const ord = [...s].sort((a, b) => a - b);
  const out: Array<number | '…'> = [];
  ord.forEach((n, i) => { if (i && n - ord[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}

export function Paginacao({ pagina, paginas, total, porPagina, setPagina, setPorPagina, rotulo = 'itens', porPaginaBase }: {
  porPaginaBase?: number; pagina: number; paginas: number; total: number; porPagina: number; setPagina: (n: number) => void; setPorPagina: (n: number) => void; rotulo?: string;
}) {
  if (!total) return null;
  const de = (pagina - 1) * porPagina + 1;
  const ate = Math.min(total, pagina * porPagina);
  return (
    <div className="k-paginacao">
      <span className="tabular-nums">{de}–{ate} de {total} {rotulo}</span>
      <select className="k-select k-pag-tam" value={porPagina} onChange={(e) => setPorPagina(Number(e.target.value))} aria-label="Itens por página">
        {[...new Set([porPaginaBase ?? porPagina, 10, 20, 50, 100])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} por página</option>)}
      </select>
      <div className="k-paginas">
        <button type="button" className="k-pag" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)} aria-label="Página anterior"><ChevronLeft className="w-4 h-4" /></button>
        {numerosPagina(pagina, paginas).map((n, i) => n === '…'
          ? <span key={`r${i}`} className="px-1">…</span>
          : <button key={n} type="button" className="k-pag" data-ativo={n === pagina} onClick={() => setPagina(n)}>{n}</button>)}
        <button type="button" className="k-pag" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)} aria-label="Próxima página"><ChevronRight className="w-4 h-4" /></button>
      </div>
    </div>
  );
}

export function Tabela<T>({ colunas, linhas, chave, onLinha, ativo, vazio, porPagina = 10, reiniciarCom, rotulo }: {
  colunas: Coluna<T>[]; linhas: T[]; chave: (l: T) => string | number; onLinha?: (l: T) => void; ativo?: string | number | null;
  vazio?: ReactNode; porPagina?: number; reiniciarCom?: unknown; rotulo?: string;
}) {
  const [ord, setOrd] = useState<{ id: string; desc: boolean } | null>(null);
  const ordenadas = useMemo(() => {
    const col = ord && colunas.find((c) => c.id === ord.id);
    if (!col?.ordem) return linhas;
    const f = col.ordem;
    return [...linhas].sort((a, b) => {
      const x = f(a), y = f(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { sensitivity: 'base' });
      return ord!.desc ? -r : r;
    });
  }, [linhas, colunas, ord]);
  const pag = usePaginacao(ordenadas, porPagina, `${String(reiniciarCom)}|${ord?.id}|${ord?.desc}`);
  return (
    <div className="k-tabela-caixa">
      {linhas.length === 0 ? (vazio || <Vazio titulo="Nada por aqui" />) : (
        <>
          <div className="overflow-x-auto">
            <table className="k-tabela" ref={emCartoes}>
              <thead><tr>{colunas.map((c) => (
                <th key={c.id} className={c.classe} style={{ width: c.largura }} aria-sort={ord?.id === c.id ? (ord.desc ? 'descending' : 'ascending') : undefined}>
                  {c.ordem ? (
                    <button type="button" className="k-th-ordem" data-ativo={ord?.id === c.id}
                      onClick={() => setOrd((o) => (o?.id === c.id ? (o.desc ? null : { id: c.id, desc: true }) : { id: c.id, desc: false }))}>
                      {c.titulo}<span aria-hidden="true">{ord?.id === c.id ? (ord.desc ? '↓' : '↑') : '↕'}</span>
                    </button>
                  ) : c.titulo}
                </th>
              ))}</tr></thead>
              <tbody>
                {pag.visiveis.map((l) => (
                  <tr key={chave(l)} data-clicavel={!!onLinha} data-ativo={ativo != null && chave(l) === ativo} onClick={onLinha ? () => onLinha(l) : undefined}>
                    {colunas.map((c) => <td key={c.id} className={c.classe}>{c.celula(l)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paginacao {...pag} rotulo={rotulo} />
        </>
      )}
    </div>
  );
}

// ---------- modal ----------
export function Modal({ titulo, sub, onFechar, children, rodape, largura, semAviso, lateral }: {
  titulo: ReactNode; sub?: ReactNode; onFechar: () => void; children: ReactNode; rodape?: ReactNode; largura?: number;
  /** painel encostado na direita, com a tela à vista (no celular, tela cheia) */
  lateral?: boolean;
  /** a janela já cuida sozinha do que foi digitado (ou não há o que perder) */
  semAviso?: boolean;
}) {
  const { janela, idTitulo } = useJanela();
  // campos em que a pessoa escreveu: fechar por Esc, pelo X ou clicando fora pergunta antes
  const escritos = useRef(new Set<HTMLInputElement>());
  const anotar = (e: FormEvent) => {
    const el = e.target as HTMLInputElement;
    if (el.tagName === 'SELECT' || ['search', 'checkbox', 'radio'].includes(el.type) || el.closest('[data-livre]')) return;
    escritos.current.add(el);
  };
  const perde = () => !semAviso && [...escritos.current].some((el) => el.isConnected && String(el.value || el.textContent || '').trim());
  const perguntar = () => confirmar({ titulo: 'Fechar sem salvar?', texto: 'O que você escreveu nesta janela será perdido.', botao: 'Fechar sem salvar', cancelar: 'Continuar escrevendo' });
  const fechar = async () => { if (!perde() || await perguntar()) onFechar(); };
  // o "voltar" do navegador também pergunta; ir para outra tela por um botão da própria janela, não
  useTextoNaoSalvo((_novo, voltando) => voltando && perde(), perguntar);
  const ultimoFechar = useRef(fechar);
  ultimoFechar.current = fechar;
  useEffect(() => {
    // só a janela que está por cima responde ao Esc
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const abertas = document.querySelectorAll('[aria-modal="true"]');
      if (abertas[abertas.length - 1] !== janela.ref.current) return;
      e.preventDefault();
      void ultimoFechar.current();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <div className="k-modal-fundo" data-lateral={lateral || undefined} onMouseDown={(e) => { if (e.target === e.currentTarget) void fechar(); }}>
      <div {...janela} className="k-modal" onInput={anotar} style={largura ? { width: `min(${largura}px, 100%)` } : undefined}>
        <div className="k-modal-cab">
          <div className="flex-1 min-w-0"><h2 id={idTitulo}>{titulo}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="sl-icone-btn" onClick={() => void fechar()} aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {children}
        {rodape && <div className="k-modal-rodape">{rodape}</div>}
      </div>
    </div>
  );
}

/** Aviso de erro ou recusa. Se nascer fora da parte visível (janela comprida, celular), a tela rola até ele. */
export function AvisoErro({ texto, children }: { texto: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, [texto]);
  return <div ref={ref} className="k-modal-erro" role="alert">{texto} {children}</div>;
}

export function Campo({ rotulo, children, className = '' }: { rotulo: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`k-campo ${className}`}><span>{rotulo}</span>{children}</label>;
}

// ---------- gráfico de hastes (traço do Radar) ----------
/** diz que a lista está recortada (a pessoa veio de um número dos Dashboards) e como voltar a ver tudo */
export function Recorte({ titulo, onTirar }: { titulo: ReactNode; onTirar: () => void }) {
  return (
    <div className="k-recorte" role="status">
      <span>{titulo}</span>
      <button type="button" className="k-botao k-botao-mini" onClick={onTirar}><X className="w-3.5 h-3.5" />Tirar o filtro</button>
    </div>
  );
}

export type TomSerie = '2' | 'urgente' | 'ok';
/**
 * Barras por mês (ou por quadro). Passar o mouse, tocar ou chegar pelo teclado mostra a caixinha com os números; com uma
 * série só, o número fica também em cima da barra. `onAbrir` leva à tela daquele mês.
 */
export function GraficoHastes({ dados, series, formatar = String, atual, onAbrir }: {
  dados: Array<{ rotulo: string; valores: number[] }>;
  series: Array<{ nome: string; tom?: TomSerie }>;
  formatar?: (n: number) => string;
  atual?: string;
  onAbrir?: (indice: number) => void;
}) {
  const [em, setEm] = useState<number | null>(null);
  // no celular não há mouse: o primeiro toque mostra os números, o segundo abre
  const soMostrar = useRef(false);
  const max = Math.max(1, ...dados.flatMap((d) => d.valores));
  // com muitos meses, um número comprido encostaria no do lado
  const umaSo = series.length === 1 && (dados.length <= 8 || dados.every((d) => formatar(d.valores[0]).length <= 4));
  return (
    <div className="k-grafico">
      <div className="k-grafico-area" data-numeros={umaSo} onMouseLeave={() => setEm(null)}>
        {dados.map((d, n) => (
          <button key={d.rotulo} type="button" className="k-grafico-col" data-atual={d.rotulo === atual} data-abre={!!onAbrir}
            aria-label={`${d.rotulo}: ${d.valores.map((v, i) => `${series[i]?.nome} ${formatar(v)}`).join(', ')}`}
            onMouseEnter={() => setEm(n)} onFocus={() => setEm(n)} onBlur={() => setEm(null)}
            onPointerDown={(e) => { soMostrar.current = e.pointerType !== 'mouse' && em !== n; }}
            onClick={() => { if (onAbrir && !soMostrar.current) onAbrir(n); else setEm(n); soMostrar.current = false; }}>
            <span className="k-grafico-hastes">
              {d.valores.map((v, i) => (
                <span key={i} className="k-haste" data-serie={series[i]?.tom} data-zero={v === 0}
                  style={{ height: v ? `${Math.max(6, (v / max) * 100)}%` : '2px' }}>
                  {umaSo && <em className="k-haste-numero">{formatar(v)}</em>}
                </span>
              ))}
            </span>
            <span className="k-grafico-rotulo">{d.rotulo}</span>
            {em === n && (
              <span className="k-graf-caixa k-grafico-caixa" data-ponta={n === 0 ? 'inicio' : n === dados.length - 1 ? 'fim' : undefined} aria-hidden="true">
                <b>{d.rotulo}</b>
                {d.valores.map((v, i) => <span key={i}><i data-serie={series[i]?.tom} />{series[i]?.nome} <strong>{formatar(v)}</strong></span>)}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Legenda({ series }: { series: Array<{ nome: string; tom?: TomSerie }> }) {
  return <div className="k-legenda">{series.map((s) => <span key={s.nome}><i data-serie={s.tom} />{s.nome}</span>)}</div>;
}

export function Ranking({ itens, formatar = String, tom }: { itens: Array<{ chave?: string; nome: string; valor: number; nota?: ReactNode; tom?: 'urgente' | 'azul'; aviso?: string; abrir?: () => void }>; formatar?: (n: number) => string; tom?: 'urgente' | 'azul' }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  if (!itens.length) return <div className="k-vazio">Sem dados no período.</div>;
  return (
    <div className="k-rank">
      {itens.map((i) => (
        <div key={i.chave ?? i.nome} className="k-rank-linha">
          <span className="truncate">
            {i.abrir ? <button type="button" className="k-rank-nome" onClick={i.abrir}>{i.nome}</button> : i.nome}
            {i.nota && <span className="k-suave"> · {i.nota}</span>}
          </span>
          <span className="tabular-nums">{i.aviso && <span className="k-texto-urgente">{i.aviso} · </span>}{formatar(i.valor)}</span>
          <div className="k-rank-trilho"><i data-tom={i.tom ?? tom} style={{ width: `${(i.valor / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

// ---------- formatação ----------
export const reais = (centavos: number, compacto = false) => {
  const v = (centavos || 0) / 100;
  if (compacto && Math.abs(v) >= 1000) return `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};
export const horasMin = (min: number) => {
  const h = Math.floor((min || 0) / 60); const m = (min || 0) % 60;
  return h ? `${h}h${m ? String(m).padStart(2, '0') : ''}` : `${m}min`;
};
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const rotuloMes = (aaaamm: string) => MESES_CURTOS[Number(aaaamm.slice(5, 7)) - 1] || aaaamm;
export const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

/** baixa linhas como CSV (abre no Excel em pt-BR: separador ; e BOM) */
export function baixarCsv(nome: string, cabecalho: string[], linhas: Array<Array<string | number | null | undefined>>) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [cabecalho, ...linhas].map((l) => l.map(esc).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** pagina qualquer lista já existente: <Paginado itens={lista}>{(vis) => vis.map(...)}</Paginado> */
export function Paginado<T>({ itens, children, porPagina = 10, reiniciarCom, rotulo = 'itens', tabela }: {
  itens: T[]; children: (visiveis: T[]) => ReactNode; porPagina?: number; reiniciarCom?: unknown; rotulo?: string; tabela?: boolean;
}) {
  const pag = usePaginacao(itens, porPagina, reiniciarCom ?? itens.length);
  const rodape = pag.total > 0
    ? <div className="sl-palco k-pagina k-pag-solta"><Paginacao {...pag} rotulo={rotulo} /></div>
    : null;
  return (
    <>
      {children(pag.visiveis)}
      {rodape && (tabela ? <tr><td colSpan={99} style={{ padding: 0 }}>{rodape}</td></tr> : rodape)}
    </>
  );
}

/** Submódulos de uma área: menu lateral com "Visão geral" primeiro e o resto embaixo. */
export function Submodulos({ titulo, icone: I, itens, atual, onTrocar, children }: {
  titulo: string;
  icone: Icone;
  itens: Array<{ id: string; rotulo: string; icone: Icone; qtd?: number; urgente?: boolean; separar?: boolean }>;
  atual: string;
  onTrocar: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="k-submod">
      <nav className="sl-palco k-lateral k-sub-nav" aria-label={`Submódulos de ${titulo}`}>
        <div className="k-sub-titulo"><span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>{titulo}</div>
        {itens.map((i) => (
          <div key={i.id}>
            {i.separar && <div className="k-sub-linha" />}
            <button type="button" data-ativo={atual === i.id} aria-current={atual === i.id ? 'page' : undefined} onClick={() => onTrocar(i.id)}>
              <i.icone className="w-4 h-4 shrink-0" strokeWidth={1.7} />
              {i.rotulo}
              {!!i.qtd && <span data-urgente={i.urgente || undefined}>{i.qtd}</span>}
            </button>
          </div>
        ))}
      </nav>
      <div className="k-sub-corpo">{children}</div>
    </div>
  );
}
