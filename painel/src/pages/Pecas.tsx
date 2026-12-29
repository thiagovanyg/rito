/**
 * PEÇAS — lista e editor (folha A4 no padrão ABNT) com campos a preencher, legislação (Jurídico Open), conferência das
 * citações, versões, formatação do escritório e modelos. Tudo pela API do Rito (/api/pecas e /api/legislacao).
 * O texto vai e volta como documento JSON (blocos e trechos), nunca HTML; o texto das leis entra na folha como texto.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { contem } from '../lib/busca';
import { fusoDoEscritorio, horaLocal } from '../lib/format';
import {
  AlertTriangle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  BookOpen,
  Braces,
  CalendarDays,
  CheckCircle2,
  Download,
  FilePlus2,
  LayoutTemplate,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Pilcrow,
  Printer,
  Redo2,
  RemoveFormatting,
  Scale,
  Search,
  SeparatorHorizontal,
  ShieldCheck,
  Trash2,
  Underline,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  FileText as IconeFileText,
  Send as IconeSend,
} from 'lucide-react';
import {
  ErroApi,
  legislacaoApi,
  pecasApi,
  type ModeloPeca,
  type PecaResumo,
  type SessaoRito,
  type SituacaoPeca,
  type VersaoPeca,
  api,
} from '../lib/api';
import { desenharDoc, estiloDaFolha, figuraDeImagem, lerDoc, paginaImpressa, timbradoNaTela, type ConfigPecas, type Timbrado } from '../lib/pecas/documento';
import { TimbradoDoEscritorio } from './PecasTimbrado';
import {
  CAMPOS_COMUNS,
  camposNaFolha,
  camposPreenchidos,
  padronizarCampo,
  preenchidoDoCampo,
  trocarPreenchido,
  chaveDaMarca,
  contagem,
  dataPorExtenso,
  localizar,
  marcaDoCampo,
  marcaNova,
  prepararImagem,
  rotuloCampo,
  substituirCampo,
  substituirTodos,
} from '../lib/pecas/ferramentas';
import {
  NIVEIS,
  detalhesLei,
  fonteSegura,
  inserirCitacao,
  nomeLei,
  ordenarConferencia,
  partesDoTrecho,
  rangeDoTrecho,
  textoParaConferir,
  type ArtigoLei,
  type BuscaLeis,
  type Conferencia,
  type NivelConferencia,
  type ResultadoLei,
  TRIBUNAIS,
  type EscopoBusca,
  type Tribunal,
} from '../lib/pecas/legislacao';
import { ModelosPecas } from './ModelosPecas';
import './pecas.css';

import { Botao, Busca, FalhaAoCarregar, Grupo, Pilula, Tabela, Topo, Vazio, Blocos, Osso } from '../ui/kit';
import { corDaPeca, TOM_DA_COR } from '../lib/semaforo';
import { PaginaPeticoes } from './Peticoes';
import { abrirItem, fecharItem, useItem, useAba } from '../lib/endereco';
import { confirmar, avisar as avisarNaJanela, perguntar } from '../ui/perguntas';
import { pedirNovaPeca } from '../components/NovaPeca';
import { TrocaSuave } from '../ui/troca';
const SITUACOES: Record<SituacaoPeca, string> = {
  rascunho: 'Rascunho', revisao: 'Em revisão', pronta: 'Pronta', protocolada: 'Protocolada', arquivada: 'Arquivada',
};
const TOM_NIVEL: Record<NivelConferencia, string> = {
  erro: 'bg-vermelho/10 text-vermelho',
  atencao: 'bg-recuo text-apoio',
  conferir: 'bg-recuo text-apoio',
  ok: 'bg-verde/10 text-verde',
};
const quando = (v: string) => new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() });
const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const campoCls = 'k-input k-input-mini';
const botaoPrimario = 'k-botao k-botao-escuro k-botao-mini';
const botaoSecundario = 'k-botao k-botao-mini';

/** a folha já fechou: espera o que estiver sendo salvo, salva o resto e, se não der, avisa e deixa tentar de novo */
async function salvarAoSair(id: number, dados: Pick<Parameters<typeof pecasApi.salvar>[1], 'titulo' | 'conteudo' | 'situacao'>,
  { versao, salvando, pendente }: { versao: { current: number }; salvando: { current: boolean }; pendente: { current: boolean } }) {
  const mudou = pendente.current;
  for (let i = 0; salvando.current && i < 150; i++) await new Promise((ok) => { window.setTimeout(ok, 200); });
  if (!mudou && !pendente.current) return; // o que estava a caminho chegou
  for (;;) {
    try { await pecasApi.salvar(id, { versao: versao.current, ...dados }); return; }
    catch (e) {
      if (e instanceof ErroApi && e.status === 409) {
        await avisarNaJanela({ titulo: 'As últimas mudanças da peça não foram salvas', texto: `Outra pessoa salvou “${dados.titulo}” enquanto você escrevia. Abra a peça e confira o final do texto.` });
        return;
      }
      const deNovo = await confirmar({ titulo: 'Não consegui salvar a peça', texto: `As últimas mudanças de “${dados.titulo}” ainda não foram salvas. ${mensagemDe(e, 'O servidor não respondeu.')}`, botao: 'Tentar de novo', cancelar: 'Perder as mudanças' });
      if (!deNovo) return;
    }
  }
}

// ---------------------------------------------------------------- página
export function PaginaPecas({ sessao, buscaGlobal, inicial = 'pecas' }: { sessao: SessaoRito; buscaGlobal: string; inicial?: 'pecas' | 'peticoes' | 'modelos' }) {
  const [vista, setVista] = useState<'pecas' | 'peticoes'>(inicial === 'peticoes' ? 'peticoes' : 'pecas');
  const [buscaLocal, setBuscaLocal] = useState('');
  const [pecas, setPecas] = useState<PecaResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);
  const noEndereco = useItem('peca');
  const aberta = inicial === 'modelos' ? null : noEndereco;
  const [config, setConfig] = useState<{ config: ConfigPecas; padrao: ConfigPecas } | null>(null);
  // "Modelos" é uma aba própria de Documentos e peças
  const irPara = (tela: 'pecas' | 'modelos') => window.dispatchEvent(new CustomEvent('rito:ir', { detail: tela }));
  // "Usar" um modelo entra no mesmo caminho do "Nova peça": falta só escolher o processo
  const usarModelo = async (modelo: string | number, nome: string) => { pedirNovaPeca({ modelo, nomeDoModelo: nome }); };

  const carregar = useCallback(() => {
    pecasApi
      .listar()
      .then((r) => { setPecas(r.pecas); setFalhou(false); setErro(null); })
      .catch(() => setFalhou(true)) // sem resposta, nada de "Nenhuma peça ainda"
      .finally(() => setCarregando(false));
  }, []);
  useEffect(() => {
    carregar();
    pecasApi.config().then(setConfig).catch((e) => setErro(mensagemDe(e, 'Não foi possível ler a formatação do escritório.')));
  }, [carregar]);

  const abrir = (id: number | null) => (id ? abrirItem('peca', id) : fecharItem('peca'));

  const filtradas = useMemo(() => {
    const q = buscaLocal || buscaGlobal;
    return pecas.filter((p) => contem(q, `${p.titulo} ${p.numero_cnj ?? ''} ${p.cliente_nome ?? ''}`));
  }, [pecas, buscaGlobal, buscaLocal]);

  if (inicial === 'modelos') {
    return (
      <>
        {erro && <Alerta tipo="erro">{erro}</Alerta>}
        <ModelosPecas sessao={sessao} config={config?.config ?? null} onFechar={() => irPara('pecas')} onUsar={usarModelo} />
      </>
    );
  }
  if (aberta && config) {
    return (
      <Editor
        key={aberta}
        id={aberta}
        config={config.config}
        padrao={config.padrao}
        podeFormatar={sessao.permissoes.admin}
        aprova={sessao.permissoes.aprova}
        onVoltar={() => { abrir(null); carregar(); }}
        onArquivada={() => { abrir(null); carregar(); }}
        onFormatoSalvo={(c) => setConfig((v) => (v ? { ...v, config: c } : v))}
      />
    );
  }

  return (
    <div className="space-y-5">
      <Topo
        titulo="Peças e petições"
        acoes={<>
          <Botao icone={LayoutTemplate} onClick={() => irPara('modelos')}>Modelos</Botao>
          <Botao escuro icone={FilePlus2} onClick={() => pedirNovaPeca()}>Nova peça</Botao>
        </>}
      />
      {erro && <Alerta tipo="erro">{erro}</Alerta>}

      <Grupo icone={vista === 'pecas' ? IconeFileText : IconeSend} titulo={vista === 'pecas' ? 'Peças' : 'Petições'} pasta meio={vista === 'pecas' ? <Busca valor={buscaLocal} onChange={setBuscaLocal} placeholder="Título, processo ou cliente" /> : undefined} extra={
        <nav className="k-abas" aria-label="Peças e petições">
          <button type="button" data-ativo={vista === 'pecas'} onClick={() => setVista('pecas')}>Peças<span>{falhou || carregando ? '—' : pecas.length}</span></button>
          <button type="button" data-ativo={vista === 'peticoes'} onClick={() => setVista('peticoes')}>Petições</button>
        </nav>
      }>
        {vista === 'peticoes' ? <PaginaPeticoes sessao={sessao} embutida /> : carregando ? (
          <div className="k-tabela-caixa"><Blocos tipo="tabela" linhas={8} /></div>
        ) : falhou ? (
          <FalhaAoCarregar oQue="as peças" onTentar={() => { setCarregando(true); carregar(); }} />
        ) : (
          <Tabela
            colunas={[
              { id: 'peca', titulo: 'Peça', ordem: (p: PecaResumo) => p.titulo, celula: (p: PecaResumo) => <span className="font-medium">{p.titulo}</span> },
              { id: 'proc', titulo: 'Processo / cliente', celula: (p: PecaResumo) => <span className="k-suave tabular-nums text-[13px]">{p.numero_cnj ?? p.cliente_nome ?? 'sem processo'}</span> },
              { id: 'sit', titulo: 'Situação', ordem: (p: PecaResumo) => p.situacao, celula: (p: PecaResumo) => (
                <Pilula tom={TOM_DA_COR[corDaPeca(p.situacao)]}>{SITUACOES[p.situacao]}</Pilula>
              ) },
              { id: 'quando', titulo: 'Atualizada', ordem: (p: PecaResumo) => p.atualizado_em || '', celula: (p: PecaResumo) => (
                <span className="k-suave text-[13px]">{quando(p.atualizado_em)}{p.atualizado_por_nome ? ` · ${p.atualizado_por_nome}` : ''}</span>
              ) },
            ]}
            linhas={filtradas}
            chave={(p) => p.id}
            onLinha={(p) => abrir(p.id)}
            rotulo="peças"
            vazio={<Vazio icone={IconeFileText} titulo={pecas.length ? 'Nada com essa busca' : 'Nenhuma peça ainda'}>{pecas.length ? 'Tente outro termo.' : 'Clique em “Nova peça” e escolha um modelo.'}</Vazio>}
          />
        )}
      </Grupo>

    </div>
  );
}

// ---------------------------------------------------------------- peças pequenas
function Alerta({ tipo, children, onFechar }: { tipo: 'erro' | 'ok'; children: ReactNode; onFechar?: () => void }) {
  return (
    <div className="k-aviso" data-tom={tipo === 'erro' ? 'urgente' : 'ok'} role={tipo === 'erro' ? 'alert' : 'status'}>
      {tipo === 'erro' && <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}
      <span className="flex-1">{children}</span>
      {onFechar && <button type="button" onClick={onFechar} aria-label="Fechar" className="cursor-pointer"><X className="w-3.5 h-3.5 mt-1" /></button>}
    </div>
  );
}
function BotaoBarra({ titulo, onAcao, children }: { titulo: string; onAcao: () => void; children: ReactNode }) {
  return (
    <button type="button" title={titulo} aria-label={titulo} onMouseDown={(e) => { e.preventDefault(); onAcao(); }}
      className="grid h-8 min-w-8 place-items-center rounded-[var(--rito-canto-etiqueta)] px-2 text-sm text-apoio hover:bg-recuo-forte hover:text-tinta cursor-pointer">
      {children}
    </button>
  );
}
const Sep = () => <span className="mx-1 h-5 w-px bg-recuo-forte" />;

// ---------------------------------------------------------------- editor (ocupa a janela inteira, sem tela cheia do navegador)
type Aba = 'campos' | 'leis' | 'versoes' | 'formato' | 'modelo';
const ZOOMS = [0.75, 0.9, 1, 1.1, 1.25, 1.5];

function Editor(props: {
  id: number; config: ConfigPecas; padrao: ConfigPecas; podeFormatar: boolean; aprova: boolean;
  onVoltar: () => void; onArquivada: () => void; onFormatoSalvo: (c: ConfigPecas) => void;
}) {
  const { id, onVoltar, onArquivada } = props;
  const folha = useRef<HTMLDivElement>(null);
  const arquivoImg = useRef<HTMLInputElement>(null);
  const versao = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendente = useRef(false);
  const salvando = useRef(false);
  const ultimoBloco = useRef<HTMLElement | null>(null);
  const [carregada, setCarregada] = useState<{ tipo: string; processo_id: number | null; cliente_id: number | null; numero_cnj: string | null; cliente_nome: string | null } | null>(null);
  const [titulo, setTitulo] = useState('');
  const [situacao, setSituacao] = useState<SituacaoPeca>('rascunho');
  const [estado, setEstado] = useState('Carregando…');
  const [conflito, setConflito] = useState<string | null>(null);
  const [campos, setCampos] = useState<Array<{ chave: string; vezes: number }>>([]);
  const [preenchidos, setPreenchidos] = useState<Array<{ chave: string; valor: string; vezes: number }>>([]);
  const [numeros, setNumeros] = useState({ palavras: 0, caracteres: 0 });
  const [config, setConfig] = useState(props.config);
  const [timbrado, setTimbrado] = useState<Timbrado | null>(null);
  const [podeTimbrado, setPodeTimbrado] = useState(false);
  const [pdfServidor, setPdfServidor] = useState(false);
  useEffect(() => { pecasApi.timbrado().then((r) => { setTimbrado(r.timbrado); setPodeTimbrado(r.pode_mudar); setPdfServidor(r.pdf_servidor); }).catch(() => {}); }, []);
  const [estilo, setEstilo] = useState('p');
  const [aba, setAba] = useAba<Aba>(['campos', 'leis', 'versoes', 'formato', 'modelo'], 'campos', 'parte');
  useEffect(() => {
    if (aba === 'versoes') pecasApi.versoes(id).then((r) => setVersoes(r.versoes)).catch((e) => setErro(mensagemDe(e, 'Não foi possível ler as versões.')));
  }, [aba, id]);
  const [lateral, setLateral] = useState(() => window.innerWidth >= 1100);
  const [zoom, setZoom] = useState(1);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [imagemSel, setImagemSel] = useState<HTMLElement | null>(null);
  const [, refazer] = useState(0); // redesenha a barra da imagem quando ela muda
  const [campoAberto, setCampoAberto] = useState<{ chave: string; x: number; y: number; valor?: string } | null>(null);
  const [menuCampos, setMenuCampos] = useState(false);
  const [localizarAberto, setLocalizarAberto] = useState(false);
  const tituloRef = useRef(titulo);
  const situacaoRef = useRef(situacao);
  tituloRef.current = titulo;
  situacaoRef.current = situacao;

  const avisar = (m: string) => { setAviso(m); window.setTimeout(() => setAviso((a) => (a === m ? null : a)), 4000); };
  const atualizarPainel = useCallback(() => {
    if (!folha.current) return;
    setCampos(camposNaFolha(folha.current));
    setPreenchidos(camposPreenchidos(folha.current));
    setNumeros(contagem(folha.current));
  }, []);

  // a página por trás não rola enquanto o editor ocupa a janela
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = antes; };
  }, []);

  const carregar = useCallback(async () => {
    try {
      const d = await pecasApi.obter(id);
      if (!folha.current) return;
      desenharDoc(folha.current, d.peca.conteudo);
      versao.current = d.peca.versao;
      pendente.current = false;
      setCarregada({ tipo: d.peca.tipo, processo_id: d.peca.processo_id, cliente_id: d.peca.cliente_id, numero_cnj: d.peca.numero_cnj, cliente_nome: d.peca.cliente_nome });
      setTitulo(d.peca.titulo);
      setSituacao(d.peca.situacao === 'arquivada' ? 'rascunho' : d.peca.situacao);
      setConflito(null);
      setImagemSel(null);
      setEstado(`Salvo · versão ${d.peca.versao}`);
      atualizarPainel();
    } catch (e) {
      setEstado('Não carregou');
      setErro(mensagemDe(e, 'Não foi possível abrir a peça.'));
    }
  }, [id, atualizarPainel]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { document.execCommand('defaultParagraphSeparator', false, 'p'); }, []);

  const salvar = useCallback(async (nova?: SituacaoPeca): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    if (!folha.current || conflito || (!pendente.current && !nova)) return;
    if (salvando.current) { timer.current = setTimeout(() => void salvar(nova), 500); return; }
    salvando.current = true; pendente.current = false; setEstado('Salvando…');
    try {
      const r = await pecasApi.salvar(id, { versao: versao.current, titulo: tituloRef.current.trim() || 'Sem título', conteudo: lerDoc(folha.current), situacao: nova ?? situacaoRef.current });
      versao.current = r.versao;
      // texto mudado derruba a aprovação: a tela mostra a situação que o servidor guardou
      const gravada = (r as { peca?: { situacao?: SituacaoPeca } }).peca?.situacao;
      if (gravada && gravada !== 'arquivada') { setSituacao(gravada); situacaoRef.current = gravada; }
      setEstado(`Salvo às ${horaLocal(new Date().toISOString())} · versão ${r.versao}`);
    } catch (e) {
      if (e instanceof ErroApi && e.status === 409) {
        const quem = (e.dados as { atualizado_por?: string } | null)?.atualizado_por;
        setConflito(`Outra pessoa${quem ? ` (${quem})` : ''} salvou esta peça enquanto você editava. Suas últimas mudanças não foram salvas.`);
        setEstado('Não salvo');
      } else {
        pendente.current = true; setEstado('Erro ao salvar'); setErro(mensagemDe(e, 'Não foi possível salvar.'));
      }
    } finally {
      salvando.current = false;
    }
  }, [conflito, id]);

  const agendar = useCallback(() => {
    atualizarPainel();
    if (conflito) return;
    pendente.current = true; setEstado('Alterações não salvas…');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void salvar(), 1500);
  }, [conflito, salvar, atualizarPainel]);
  // saiu sem passar pelo "voltar" da folha (o do navegador, o menu, outro item): o que faltava salvar vai agora.
  // useLayoutEffect: a limpeza roda com a folha ainda na página
  const conflitoRef = useRef(conflito);
  conflitoRef.current = conflito;
  useLayoutEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (!folha.current || conflitoRef.current || !(pendente.current || salvando.current)) return;
    const dados = { titulo: tituloRef.current.trim() || 'Sem título', conteudo: lerDoc(folha.current), situacao: situacaoRef.current };
    void salvarAoSair(id, dados, { versao, salvando, pendente });
  }, [id]);
  useEffect(() => {
    const sair = (e: BeforeUnloadEvent) => { if (pendente.current) { void salvar(); e.preventDefault(); } };
    window.addEventListener('beforeunload', sair);
    return () => window.removeEventListener('beforeunload', sair);
  }, [salvar]);

  // atalhos: Ctrl+S salva agora, Ctrl+F localiza, Esc fecha o que estiver aberto
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); pendente.current = true; void salvar(); }
      else if ((e.ctrlKey || e.metaKey) && k === 'f') { e.preventDefault(); setLocalizarAberto(true); }
      else if (e.key === 'Escape') { setCampoAberto(null); setMenuCampos(false); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [salvar]);

  // ---- barra de formatação
  const blocoAtual = (): HTMLElement | null => {
    const s = window.getSelection(); const f = folha.current;
    if (!s?.rangeCount || !f || !f.contains(s.anchorNode)) return ultimoBloco.current && f?.contains(ultimoBloco.current) ? ultimoBloco.current : null;
    let n: Node | null = s.anchorNode;
    while (n && n.parentNode !== f) n = n.parentNode;
    return n instanceof HTMLElement ? n : null;
  };
  useEffect(() => {
    const ouvir = () => {
      const s = window.getSelection(); const f = folha.current;
      if (!s?.rangeCount || !f || !f.contains(s.anchorNode)) return;
      let n: Node | null = s.anchorNode;
      while (n && n.parentNode !== f) n = n.parentNode;
      if (!(n instanceof HTMLElement)) return;
      ultimoBloco.current = n; // citação, imagem e campo entram depois deste bloco
      setEstilo(({ H1: 'h1', H2: 'h2', H3: 'h3', BLOCKQUOTE: 'blockquote' } as Record<string, string>)[n.tagName] ?? 'p');
    };
    document.addEventListener('selectionchange', ouvir);
    return () => document.removeEventListener('selectionchange', ouvir);
  }, []);
  const comando = (cmd: string, valor?: string) => { document.execCommand(cmd, false, valor); agendar(); };
  const trocarEstilo = (tag: string) => {
    const b = blocoAtual();
    if (!b || b.classList.contains('quebra') || b.tagName === 'FIGURE') return;
    const novo = document.createElement(tag);
    if (b.tagName === 'OL' || b.tagName === 'UL') Array.from(b.children).forEach((li, k) => { if (k) novo.appendChild(document.createElement('br')); novo.append(...Array.from(li.childNodes)); });
    else novo.append(...Array.from(b.childNodes));
    b.replaceWith(novo);
    setEstilo(tag); agendar();
  };
  const alinhar = (a: 'esquerda' | 'centro' | 'direita' | 'justificado') => {
    const b = blocoAtual();
    if (!b || b.tagName !== 'P') return;
    if (a === 'justificado') delete b.dataset.alinhar; else b.dataset.alinhar = a;
    agendar();
  };
  const semRecuo = () => { const b = blocoAtual(); if (b?.tagName === 'P') { b.classList.toggle('sem-recuo'); agendar(); } };
  const inserirBlocos = (...novos: HTMLElement[]) => {
    const f = folha.current; if (!f) return;
    const b = blocoAtual();
    if (b) b.after(...novos); else f.append(...novos);
    // depois de imagem/quebra no fim, um parágrafo para continuar escrevendo
    const ultimo = novos[novos.length - 1];
    if (!ultimo.nextElementSibling) { const p = document.createElement('p'); p.appendChild(document.createElement('br')); ultimo.after(p); }
    ultimoBloco.current = ultimo;
  };
  const quebra = () => {
    const q = document.createElement('div'); q.className = 'quebra'; q.contentEditable = 'false';
    inserirBlocos(q); agendar();
  };

  // ---- imagens
  const inserirImagem = async (arquivo: Blob) => {
    try {
      const src = await prepararImagem(arquivo);
      const fig = figuraDeImagem(src, 60);
      inserirBlocos(fig);
      selecionarImagem(fig);
      fig.scrollIntoView({ block: 'center', behavior: 'smooth' });
      agendar();
      avisar('Imagem inserida. Ajuste a largura e o alinhamento na barra da imagem.');
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível inserir a imagem.'));
    }
  };
  const selecionarImagem = (fig: HTMLElement | null) => {
    folha.current?.querySelectorAll('figure.imagem.selecionada').forEach((x) => x.classList.remove('selecionada'));
    if (fig) fig.classList.add('selecionada');
    setImagemSel(fig);
  };
  const mudarImagem = (m: { largura?: number; alinhar?: 'esquerda' | 'centro' | 'direita' }) => {
    if (!imagemSel) return;
    if (m.largura) { imagemSel.dataset.largura = String(m.largura); imagemSel.style.width = `${m.largura}%`; }
    if (m.alinhar) { if (m.alinhar === 'centro') delete imagemSel.dataset.alinhar; else imagemSel.dataset.alinhar = m.alinhar; }
    refazer((n) => n + 1);
    agendar();
  };
  const removerImagem = () => {
    if (!imagemSel) return;
    imagemSel.remove(); setImagemSel(null); agendar();
  };

  const colar = (e: React.ClipboardEvent) => {
    const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
    if (img) { e.preventDefault(); void inserirImagem(img); return; }
    if ((e.target as HTMLElement).closest('figcaption')) { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s+/g, ' ')); return; }
    e.preventDefault();
    const linhas = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').split(/\n+/);
    if (linhas.length === 1) document.execCommand('insertText', false, linhas[0]);
    else document.execCommand('insertHTML', false, linhas.map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join(''));
  };
  const soltar = (e: React.DragEvent) => {
    const img = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
    if (!img) return;
    e.preventDefault();
    void inserirImagem(img);
  };

  // clique na folha: imagem seleciona; campo amarelo abre o preenchimento ali mesmo
  const cliqueNaFolha = (e: React.MouseEvent) => {
    const alvo = e.target as HTMLElement;
    const fig = alvo.closest('figure.imagem') as HTMLElement | null;
    if (fig && !alvo.closest('figcaption')) { selecionarImagem(fig); return; }
    if (!fig) selecionarImagem(null);
    const marca = alvo.closest('mark.preencher');
    const chave = marca ? chaveDaMarca(marca) : null;
    const feito = alvo.closest('span.preenchido') as HTMLElement | null;
    if (marca && chave) {
      const r = marca.getBoundingClientRect();
      setCampoAberto({ chave, x: Math.min(r.left, window.innerWidth - 340), y: r.bottom + 6 });
    } else if (feito?.dataset.campo) {
      const r = feito.getBoundingClientRect();
      setCampoAberto({ chave: feito.dataset.campo, valor: feito.textContent ?? '', x: Math.min(r.left, window.innerWidth - 340), y: r.bottom + 6 });
    } else setCampoAberto(null);
  };

  // ---- campos
  // preenche o que ainda está {{assim}} e troca o que já foi preenchido antes, sempre no padrão do campo
  const aplicarCampo = (chave: string, bruto: string) => {
    const valor = padronizarCampo(chave, bruto);
    if (!valor || !folha.current) return { n: 0, valor };
    // primeiro troca os já preenchidos, depois preenche os {{...}} (senão os recém-preenchidos contariam duas vezes)
    const trocados = trocarPreenchido(folha.current, chave, valor);
    return { n: trocados + substituirCampo(folha.current, chave, valor), valor };
  };
  const preencherCampo = (chave: string, bruto: string) => {
    if (!bruto.trim() || !folha.current) return;
    const { n, valor } = aplicarCampo(chave, bruto);
    avisar(n ? `${rotuloCampo(chave)}: “${valor}” em ${n} lugar(es).` : 'Campo não encontrado no texto.');
    setCampoAberto(null);
    atualizarPainel();
    agendar();
  };
  const preencherVarios = (valores: Record<string, string>) => {
    if (!folha.current) return;
    let n = 0;
    for (const [k, v] of Object.entries(valores)) if (v.trim()) n += aplicarCampo(k, v).n;
    avisar(n ? `${n} lugar(es) preenchido(s).` : 'Preencha pelo menos um campo.');
    atualizarPainel();
    agendar();
  };
  const irAoCampo = (chave: string) => {
    const m = folha.current ? marcaDoCampo(folha.current, chave) ?? preenchidoDoCampo(folha.current, chave) : null;
    if (!m) return;
    m.scrollIntoView({ block: 'center', behavior: 'smooth' });
    m.classList.add('piscar');
    window.setTimeout(() => m.classList.remove('piscar'), 1400);
  };
  const inserirCampo = (chave: string) => {
    setMenuCampos(false);
    const f = folha.current; if (!f) return;
    const marca = marcaNova(chave);
    const s = window.getSelection();
    if (s?.rangeCount && f.contains(s.anchorNode) && !(s.anchorNode as HTMLElement | null)?.parentElement?.closest('figure')) {
      const r = s.getRangeAt(0);
      r.deleteContents(); r.insertNode(marca);
      r.setStartAfter(marca); r.collapse(true); s.removeAllRanges(); s.addRange(r);
    } else {
      const b = blocoAtual();
      if (b && b.tagName !== 'FIGURE') b.append(' ', marca); else { const p = document.createElement('p'); p.append(marca); inserirBlocos(p); }
    }
    agendar();
  };
  const outroCampo = async () => {
    const onde = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).cloneRange() : null;
    const nome = (await perguntar({ titulo: 'Criar um campo novo', texto: 'Use letras minúsculas sem acento, como testemunha_1 ou cliente.profissao.', botao: 'Inserir campo', campo: { rotulo: 'Nome do campo' } }))?.trim().toLowerCase();
    if (!nome) return;
    if (!/^[a-z_]+(?:\.[a-z_]+)?$/.test(nome)) { setErro('Use só letras minúsculas sem acento, "_" e no máximo um ponto (ex.: cliente.profissao).'); return; }
    // a janela levou o cursor: devolve para onde estava antes de inserir
    if (onde) { folha.current?.focus(); window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(onde); }
    inserirCampo(nome);
  };
  const preencherDeNovo = async () => {
    await salvar();
    try {
      const d = await pecasApi.preencher(id, versao.current);
      if (folha.current) desenharDoc(folha.current, d.peca.conteudo);
      versao.current = d.versao;
      atualizarPainel();
      avisar('Campos preenchidos com os dados atuais do processo.');
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível preencher.')); }
  };

  // ---- leis
  const citar = (texto: string, referencia: string) => {
    const f = folha.current;
    if (!f || conflito) return;
    const p = inserirCitacao(f, ultimoBloco.current, texto, referencia);
    ultimoBloco.current = p;
    p.previousElementSibling?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    agendar();
    avisar('Citação inserida (recuo de 4 cm, fonte menor).');
  };
  const irPara = (bloco: number, trecho: string) => {
    const f = folha.current;
    if (!f) return;
    const r = rangeDoTrecho(f, bloco, trecho);
    if (!r) { avisar('O texto mudou: confira de novo.'); return; }
    (r.startContainer.parentElement ?? f).scrollIntoView({ block: 'center', behavior: 'smooth' });
    const s = window.getSelection();
    s?.removeAllRanges(); s?.addRange(r);
  };

  // ---- versões
  const [versoes, setVersoes] = useState<VersaoPeca[] | null>(null);
  const verVersoes = () => { pecasApi.versoes(id).then((r) => setVersoes(r.versoes)).catch((e) => setErro(mensagemDe(e, 'Não foi possível ler as versões.'))); };
  const restaurar = async (v: number) => {
    if (!await confirmar({ titulo: `Restaurar a versão ${v}?`, texto: 'O texto atual fica guardado no histórico.', botao: 'Restaurar' })) return;
    await salvar();
    try { await pecasApi.restaurar(id, v, versao.current); await carregar(); verVersoes(); avisar(`Versão ${v} restaurada.`); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível restaurar.')); }
  };

  // ---- formatação, modelo, arquivar
  // aprovar a versão final (só advogado): salva, confere as citações, mostra o que não foi verificado e confirma
  const aprovar = async () => {
    setErro(null);
    try {
      await salvar();
      const c = await api<{ total: number; nao_verificadas: Array<{ trecho: string; motivo: string }> }>(`/api/pecas/${id}/citacoes`);
      const lista = c.nao_verificadas.slice(0, 15).map((x) => `• ${x.trecho}: ${x.motivo}`).join('\n');
      const aviso = c.nao_verificadas.length
        ? `${c.nao_verificadas.length} citação(ões) NÃO VERIFICADA(S) — confira na fonte antes:\n${lista}${c.nao_verificadas.length > 15 ? '\n…' : ''}\n\nAprovar assim mesmo?`
        : `${c.total} citação(ões) conferida(s). Aprovar esta versão como final?`;
      if (!await confirmar({ titulo: 'Aprovar esta versão como final?', texto: aviso, botao: c.nao_verificadas.length ? 'Aprovar assim mesmo' : 'Aprovar' })) return;
      await api(`/api/pecas/${id}/aprovar`, { method: 'POST', body: { versao: versao.current, ciente_citacoes: c.nao_verificadas.length > 0 } });
      await carregar();
      avisar('Versão final aprovada.');
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível aprovar.')); }
  };

  const salvarFormato = async (c: Partial<ConfigPecas>) => {
    try { const r = await pecasApi.salvarConfig(c); setConfig(r.config); props.onFormatoSalvo(r.config); avisar('Formatação do escritório salva.'); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível salvar a formatação.')); }
  };
  const [nomeModelo, setNomeModelo] = useState('');
  const [meusModelos, setMeusModelos] = useState<ModeloPeca[]>([]);
  const [modeloAlvo, setModeloAlvo] = useState('');
  useEffect(() => { if (aba === 'modelo') pecasApi.modelos().then((r) => setMeusModelos(r.modelos.filter((m) => !m.padrao))).catch(() => {}); }, [aba]);
  const atualizarModelo = async () => {
    const alvo = meusModelos.find((m) => String(m.id) === modeloAlvo);
    if (!alvo || !await confirmar({ titulo: `Trocar o conteúdo do modelo “${alvo.nome}”?`, texto: 'O modelo passa a ter o texto desta peça.', botao: 'Trocar' })) return;
    await salvar();
    try { await pecasApi.atualizarModelo(alvo.id, { de_peca: id }); avisar(`Modelo “${alvo.nome}” atualizado com esta peça.`); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível atualizar o modelo.')); }
  };
  const salvarModelo = async () => {
    await salvar();
    try { await pecasApi.salvarModelo({ nome: nomeModelo.trim() || titulo, tipo: carregada?.tipo, de_peca: id }); avisar('Modelo salvo: aparece em “Nova peça”.'); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível salvar o modelo.')); }
  };
  const arquivar = async () => {
    if (!await confirmar({ titulo: 'Arquivar esta peça?', texto: 'Ela sai da lista, mas continua guardada.', botao: 'Arquivar' })) return;
    await salvar();
    try { await pecasApi.arquivar(id); onArquivada(); } catch (e) { setErro(mensagemDe(e, 'Não foi possível arquivar.')); }
  };

  // PDF: pelo servidor (timbrado em todas as páginas, sem marcar nada) quando ele estiver ligado; senão, a impressão do navegador
  const imprimirNoNavegador = () => {
    if (timbrado) { avisar('Para o timbrado sair no PDF, marque "Gráficos de segundo plano" na janela de impressão.'); window.setTimeout(() => window.print(), 150); } else window.print();
  };
  const baixarPdf = async () => {
    if (!pdfServidor) { imprimirNoNavegador(); return; }
    try {
      await salvar();
      avisar('Gerando o PDF…');
      const r = await fetch(pecasApi.urlPdf(id), { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url; a.download = `${(titulo || 'peca').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'peca'}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      avisar('PDF pronto.');
    } catch { avisar('O servidor não conseguiu gerar o PDF agora. Usando a impressão do navegador.'); window.setTimeout(imprimirNoNavegador, 1200); }
  };

  const ABAS: Array<[Aba, string, number]> = [['campos', 'Campos', campos.length], ['leis', 'Leis', 0], ['versoes', 'Versões', 0], ['formato', 'Formato', 0], ['modelo', 'Modelo', 0]];
  const alinhamentoImagem = (imagemSel?.dataset.alinhar as 'esquerda' | 'direita' | undefined) ?? 'centro';

  return (
    <div className="rito-pecas fixed inset-0 z-40 flex flex-col bg-[var(--rito-fundo)]">
      <style>{paginaImpressa(config, timbrado)}{timbradoNaTela(timbrado, config.margens.sup)}</style>

      {/* topo: voltar, título, estado e ações da peça */}
      <header className="flex flex-wrap items-center gap-2 border-b border-linha bg-solido px-4 py-2">
        <button type="button" onClick={async () => { await salvar(); onVoltar(); }} className={botaoSecundario} title="Voltar para a lista (salva antes)">
          <ArrowLeft className="w-3.5 h-3.5" /> Peças
        </button>
        <input value={titulo} onChange={(e) => { setTitulo(e.target.value); agendar(); }} maxLength={200} aria-label="Título da peça"
          className="min-w-48 flex-1 rounded-[var(--rito-canto-etiqueta)] border border-transparent bg-transparent px-3 py-1.5 text-base font-semibold tracking-tight text-tinta hover:border-apoio focus:border-apoio focus:outline-none" />
        <span className="text-[13px] text-apoio whitespace-nowrap">{estado === 'Carregando…' ? <><span className="sr-only">{estado}</span><Osso largura="14ch" /></> : estado}</span>
        <select value={situacao} onChange={(e) => { const s = e.target.value as SituacaoPeca; setSituacao(s); situacaoRef.current = s; void salvar(s); }}
          aria-label="Situação" className="k-select">
          {(['rascunho', 'revisao', 'pronta', 'protocolada'] as const).filter((s) => s === 'rascunho' || s === 'revisao' || s === situacao)
            .map((s) => <option key={s} value={s}>{SITUACOES[s]}</option>)}
        </select>
        {props.aprova && situacao !== 'pronta' && situacao !== 'protocolada' && <button type="button" onClick={() => void aprovar()} className={botaoSecundario}><ShieldCheck className="w-3.5 h-3.5" /> Aprovar versão final</button>}
        <a href={pecasApi.urlDocx(id)} download onClick={() => void salvar()} className={botaoSecundario}><Download className="w-3.5 h-3.5" /> .docx</a>
        <button type="button" onClick={() => void baixarPdf()} className={botaoSecundario}><Printer className="w-3.5 h-3.5" /> PDF</button>
        <button type="button" onClick={() => setLateral((v) => !v)} className={botaoSecundario} title={lateral ? 'Esconder o painel lateral' : 'Mostrar o painel lateral'}>
          {lateral ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
        </button>
      </header>

      {/* barra de formatação */}
      <div className="flex flex-wrap items-center gap-0.5 border-b border-linha bg-solido px-3 py-1.5">
        <select value={estilo} onChange={(e) => trocarEstilo(e.target.value)} aria-label="Estilo do parágrafo" className="k-select mr-1">
          <option value="p">Parágrafo</option><option value="h1">Título 1</option><option value="h2">Título 2</option>
          <option value="h3">Título 3</option><option value="blockquote">Citação longa (ABNT)</option>
        </select>
        <BotaoBarra titulo="Negrito (Ctrl+B)" onAcao={() => comando('bold')}><Bold className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Itálico (Ctrl+I)" onAcao={() => comando('italic')}><Italic className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Sublinhado (Ctrl+U)" onAcao={() => comando('underline')}><Underline className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Limpar formatação" onAcao={() => comando('removeFormat')}><RemoveFormatting className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Alinhar à esquerda" onAcao={() => alinhar('esquerda')}><AlignLeft className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Centralizar" onAcao={() => alinhar('centro')}><AlignCenter className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Alinhar à direita" onAcao={() => alinhar('direita')}><AlignRight className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Justificar" onAcao={() => alinhar('justificado')}><AlignJustify className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Parágrafo sem recuo" onAcao={semRecuo}><Pilcrow className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Lista a), b), c)" onAcao={() => comando('insertOrderedList')}><ListOrdered className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Lista com marcadores" onAcao={() => comando('insertUnorderedList')}><List className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Inserir imagem (PNG, JPEG, WEBP; também dá para colar ou arrastar)" onAcao={() => arquivoImg.current?.click()}><ImagePlus className="w-3.5 h-3.5" /></BotaoBarra>
        <input ref={arquivoImg} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void inserirImagem(f); }} />
        <div className="relative">
          <BotaoBarra titulo="Inserir campo a preencher" onAcao={() => setMenuCampos((v) => !v)}><Braces className="w-3.5 h-3.5" /></BotaoBarra>
          {menuCampos && (
            <div className="absolute left-0 top-9 z-50 w-64 rounded-[var(--rito-canto)] border border-contorno bg-solido p-1.5 shadow-xl">
              <div className="px-2.5 py-1 text-[13px] font-medium text-apoio">Inserir campo no cursor</div>
              {CAMPOS_COMUNS.map((c) => (
                <button key={c} type="button" onMouseDown={(e) => { e.preventDefault(); inserirCampo(c); }}
                  className="flex w-full items-center justify-between gap-2 rounded-[var(--rito-canto)] px-2.5 py-1.5 text-left text-[13px] hover:bg-recuo-forte cursor-pointer">
                  <span>{rotuloCampo(c)}</span><span className="font-mono text-[13px] text-apoio">{c}</span>
                </button>
              ))}
              <button type="button" onMouseDown={(e) => { e.preventDefault(); outroCampo(); }} className="w-full rounded-[var(--rito-canto)] px-2.5 py-1.5 text-left text-[13px] text-tinta hover:bg-recuo-forte cursor-pointer">Outro campo…</button>
            </div>
          )}
        </div>
        <BotaoBarra titulo="Inserir a data de hoje por extenso" onAcao={() => comando('insertText', dataPorExtenso())}><CalendarDays className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Quebra de página" onAcao={quebra}><SeparatorHorizontal className="w-3.5 h-3.5" /></BotaoBarra>
        <Sep />
        <BotaoBarra titulo="Localizar e substituir (Ctrl+F)" onAcao={() => setLocalizarAberto((v) => !v)}><Search className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Desfazer (Ctrl+Z)" onAcao={() => comando('undo')}><Undo2 className="w-3.5 h-3.5" /></BotaoBarra>
        <BotaoBarra titulo="Refazer (Ctrl+Y)" onAcao={() => comando('redo')}><Redo2 className="w-3.5 h-3.5" /></BotaoBarra>
        <div className="ml-auto flex items-center gap-0.5">
          <BotaoBarra titulo="Diminuir zoom" onAcao={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])}><ZoomOut className="w-3.5 h-3.5" /></BotaoBarra>
          <button type="button" onClick={() => setZoom(1)} className="min-w-12 rounded-[var(--rito-canto-etiqueta)] px-2 py-1 text-[13px] tabular-nums text-apoio hover:bg-recuo-forte cursor-pointer" title="Voltar a 100%">{Math.round(zoom * 100)}%</button>
          <BotaoBarra titulo="Aumentar zoom" onAcao={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])}><ZoomIn className="w-3.5 h-3.5" /></BotaoBarra>
        </div>
      </div>

      {localizarAberto && folha.current && <Localizar folha={folha.current} onMudou={agendar} onFechar={() => setLocalizarAberto(false)} />}

      {imagemSel && (
        <div className="flex flex-wrap items-center gap-3 border-b border-linha bg-recuo px-4 py-1.5 text-[13px] text-tinta">
          <span className="flex items-center gap-1.5 font-medium"><ImageIcon className="w-3.5 h-3.5 text-apoio" /> Imagem</span>
          <label className="flex items-center gap-2">Largura
            <input type="range" min={10} max={100} step={5} value={Number(imagemSel.dataset.largura) || 60} onChange={(e) => mudarImagem({ largura: Number(e.target.value) })} className="accent-tinta" />
            <span className="w-9 tabular-nums">{imagemSel.dataset.largura}%</span>
          </label>
          <div className="flex items-center gap-0.5">
            {([['esquerda', AlignLeft], ['centro', AlignCenter], ['direita', AlignRight]] as const).map(([a, Ic]) => (
              <button key={a} type="button" onClick={() => mudarImagem({ alinhar: a })} title={`Alinhar ${a === 'centro' ? 'ao centro' : `à ${a}`}`}
                className={`grid h-7 w-7 place-items-center rounded-[var(--rito-canto-etiqueta)] cursor-pointer ${alinhamentoImagem === a ? 'bg-botao text-botao-letra' : 'hover:bg-recuo-forte'}`}>
                <Ic className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>
          <span className="text-apoio">Clique abaixo da imagem para escrever a legenda.</span>
          <button type="button" onClick={removerImagem} className="ml-auto inline-flex items-center gap-1 rounded-[var(--rito-canto-etiqueta)] px-3 py-1 text-tinta hover:bg-recuo-forte cursor-pointer"><Trash2 className="w-3.5 h-3.5" /> Remover</button>
          <button type="button" onClick={() => selecionarImagem(null)} aria-label="Fechar" className="rounded-[var(--rito-canto-etiqueta)] p-1 hover:bg-recuo-forte cursor-pointer"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {(aviso || erro || conflito) && (
        <div className="space-y-2 px-4 pt-2">
          {aviso && <Alerta tipo="ok" onFechar={() => setAviso(null)}>{aviso}</Alerta>}
          {erro && <Alerta tipo="erro" onFechar={() => setErro(null)}>{erro}</Alerta>}
          {conflito && (
            <div className="k-aviso flex-wrap !items-center" data-tom="urgente" role="alert">
              <span className="flex-1">{conflito}</span>
              <button type="button" className={botaoSecundario} onClick={() => { void navigator.clipboard.writeText(folha.current?.innerText ?? ''); avisar('Texto copiado.'); }}>Copiar meu texto</button>
              <button type="button" className={botaoPrimario} onClick={() => void carregar()}>Abrir a versão atual</button>
            </div>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* mesa com a folha */}
        <div className={`mesa min-w-0 flex-1 overflow-auto px-6 py-8 max-md:px-2 ${lateral ? 'max-md:hidden' : ''}`} onDragOver={(e) => { if (Array.from(e.dataTransfer.items).some((i) => i.type.startsWith('image/'))) e.preventDefault(); }} onDrop={soltar}>
          <div style={{ zoom }}>
            <div
              ref={folha}
              className={`folha num-${config.numeracao_titulos}`}
              style={estiloDaFolha(config) as React.CSSProperties}
              contentEditable={!conflito}
              suppressContentEditableWarning
              spellCheck
              lang="pt-BR"
              onInput={agendar}
              onPaste={colar}
              onClick={cliqueNaFolha}
            />
          </div>
        </div>

        {/* lateral */}
        {lateral && (
          <aside className="flex w-[360px] shrink-0 flex-col border-l border-linha bg-solido max-md:w-full max-md:shrink max-md:border-l-0">
            <div className="m-3 grid grid-cols-5 gap-0.5 rounded-[var(--rito-canto-etiqueta)] bg-recuo p-1">
              {ABAS.map(([v, r, n]) => (
                <button key={v} type="button" onClick={() => setAba(v)}
                  className={`relative rounded-[var(--rito-canto-etiqueta)] px-1 py-1.5 text-[13px] font-medium cursor-pointer transition ${aba === v ? 'bg-solido text-tinta ' : 'text-apoio hover:text-tinta'}`}>
                  {r}
                  {n > 0 && <span className="absolute -top-2 -right-1 min-w-4 rounded-full bg-botao px-1 text-[11px] font-semibold leading-4 text-botao-letra">{n}</span>}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
              <TrocaSuave chave={aba}>
                {aba === 'campos' && !carregada && estado === 'Carregando…' && <Blocos tipo="texto" linhas={4} />}
                {aba === 'campos' && carregada && (
                  <PainelCampos
                    campos={campos}
                    preenchidos={preenchidos}
                    processo={carregada?.numero_cnj ?? null}
                    cliente={carregada?.cliente_nome ?? null}
                    podePreencherDoProcesso={!!(carregada?.processo_id || carregada?.cliente_id)}
                    onAplicar={preencherCampo}
                    onAplicarTodos={preencherVarios}
                    onIr={irAoCampo}
                    onPreencherDoProcesso={() => void preencherDeNovo()}
                  />
                )}
                {aba === 'leis' && (
                  <div className="space-y-4">
                    <ConferirCitacoes folha={folha} onIr={irPara} />
                    <BuscarLeis onCitar={citar} />
                  </div>
                )}
                {aba === 'versoes' && (
                  <div>
                    <p className="mb-2 text-[13px] text-apoio">O Rito guarda uma versão a cada 5 minutos de edição e sempre que outra pessoa edita.</p>
                    {!versoes?.length ? <p className="text-[13px] text-apoio">Ainda não há versões anteriores.</p> : versoes.map((v) => (
                      <div key={v.versao} className="flex items-center justify-between gap-2 border-t border-linha py-2">
                        <span className="text-[13px]"><b>v{v.versao}</b> <span className="text-apoio">{quando(v.criado_em)}{v.autor ? ` · ${v.autor}` : ''}</span></span>
                        <button type="button" className={botaoSecundario} onClick={() => void restaurar(v.versao)}>Restaurar</button>
                      </div>
                    ))}
                  </div>
                )}
                {aba === 'formato' && <TimbradoDoEscritorio timbrado={timbrado} pode={podeTimbrado} onMudou={setTimbrado} avisar={avisar} />}
                {aba === 'formato' && <Formato key={JSON.stringify(config)} config={config} padrao={props.padrao} podeFormatar={props.podeFormatar} onSalvar={salvarFormato} />}
                {aba === 'modelo' && (
                  <div className="space-y-2">
                    <label className="block text-[13px] font-medium text-apoio">Salvar como modelo do escritório
                      <input value={nomeModelo} onChange={(e) => setNomeModelo(e.target.value)} placeholder={titulo} maxLength={120} className={`${campoCls} mt-1`} />
                    </label>
                    <button type="button" className={botaoPrimario} onClick={() => void salvarModelo()}>Salvar como modelo novo</button>
                    {meusModelos.length > 0 && (
                      <div className="space-y-1.5 border-t border-linha pt-3">
                        <label className="block text-[13px] font-medium text-apoio">Ou atualizar um modelo que já existe
                          <select value={modeloAlvo} onChange={(e) => setModeloAlvo(e.target.value)} className={`${campoCls} mt-1`}>
                            <option value="">Escolha o modelo</option>
                            {meusModelos.map((m) => <option key={String(m.id)} value={String(m.id)}>{m.nome}</option>)}
                          </select>
                        </label>
                        <button type="button" className={botaoSecundario} disabled={!modeloAlvo} onClick={() => void atualizarModelo()}>Atualizar modelo com esta peça</button>
                      </div>
                    )}
                    <p className="text-[13px] text-apoio">Dica: antes de salvar, troque os dados do caso por campos (botão <Braces className="inline w-3 h-3" /> na barra), como “Nome do cliente” ou “Número do processo”.</p>
                    <button type="button" className={`${botaoSecundario} mt-4`} onClick={() => void arquivar()}>Arquivar esta peça</button>
                  </div>
                )}
              </TrocaSuave>
            </div>
          </aside>
        )}
      </div>

      {/* rodapé com os números da peça */}
      <footer className="flex flex-wrap items-center gap-4 border-t border-linha bg-solido px-4 py-1.5 text-[13px] text-apoio max-lg:pb-24">
        <span className="tabular-nums">{carregada ? numeros.palavras.toLocaleString('pt-BR') : '—'} palavras</span>
        <span className="tabular-nums">{carregada ? numeros.caracteres.toLocaleString('pt-BR') : '—'} caracteres</span>
        {campos.length > 0
          ? <button type="button" onClick={() => { setLateral(true); setAba('campos'); }} className="text-tinta hover:underline cursor-pointer">{campos.length} campo(s) a preencher</button>
          : <span className="text-verde">Todos os campos preenchidos</span>}
        <span className="ml-auto max-lg:hidden">Ctrl+S salva · Ctrl+F localiza · clique num campo (amarelo ou já preenchido) para preencher ou trocar</span>
      </footer>

      {campoAberto && (
        <PopoverCampo
          chave={campoAberto.chave}
          vezes={(campos.find((c) => c.chave === campoAberto.chave)?.vezes ?? 0) + (preenchidos.find((c) => c.chave === campoAberto.chave)?.vezes ?? 0) || 1}
          inicial={campoAberto.valor}
          x={campoAberto.x}
          y={campoAberto.y}
          onAplicar={(v) => preencherCampo(campoAberto.chave, v)}
          onFechar={() => setCampoAberto(null)}
        />
      )}
    </div>
  );
}

// preencher o campo ali mesmo, logo abaixo do destaque amarelo
function PopoverCampo({ chave, vezes, inicial, x, y, onAplicar, onFechar }: { chave: string; vezes: number; inicial?: string; x: number; y: number; onAplicar: (v: string) => void; onFechar: () => void }) {
  const [valor, setValor] = useState(inicial ?? '');
  return (
    <div className="fixed z-50 w-80 rounded-[var(--rito-canto)] border border-contorno bg-solido p-3 shadow-xl" style={{ left: Math.max(8, x), top: Math.min(y, window.innerHeight - 140) }}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-tinta">{rotuloCampo(chave)}</span>
        <button type="button" onClick={onFechar} aria-label="Fechar" className="rounded-[var(--rito-canto-etiqueta)] p-1 hover:bg-recuo-forte cursor-pointer"><X className="w-3.5 h-3.5" /></button>
      </div>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); onAplicar(valor); }}>
        <input autoFocus onFocus={(e) => e.currentTarget.select()} value={valor} onChange={(e) => setValor(e.target.value)} placeholder="Digite e tecle Enter" className={campoCls} />
        <button type="submit" className={botaoPrimario} disabled={!valor.trim()}>OK</button>
      </form>
      <p className="mt-1.5 text-[13px] text-apoio">Troca {vezes > 1 ? `os ${vezes} lugares` : 'o lugar'} deste campo.{padronizarCampo(chave, valor) !== valor.replace(/\s+/g, ' ').trim() && valor.trim() ? <> Vai como <b className="text-tinta">{padronizarCampo(chave, valor)}</b>.</> : null}</p>
    </div>
  );
}

// campo já preenchido: mostra o valor atual e deixa trocar em todos os lugares (sempre no padrão do campo)
function LinhaPreenchido({ chave, valor, vezes, onAplicar, onIr }: { chave: string; valor: string; vezes: number; onAplicar: (chave: string, v: string) => void; onIr: (chave: string) => void }) {
  const [novo, setNovo] = useState(valor);
  useEffect(() => { setNovo(valor); }, [valor]);
  const final = padronizarCampo(chave, novo);
  const mudou = !!novo.trim() && final !== valor;
  const aplicar = () => { if (mudou) onAplicar(chave, novo); };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[13px] font-medium text-tinta"><CheckCircle2 className="h-3 w-3 text-verde" /> {rotuloCampo(chave)}</span>
        <button type="button" onClick={() => onIr(chave)} className="text-[13px] text-tinta hover:underline cursor-pointer">{vezes > 1 ? `${vezes} lugares` : '1 lugar'} · ver</button>
      </div>
      <div className="flex gap-1.5">
        <input value={novo} onChange={(e) => setNovo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } }} className={campoCls} aria-label={rotuloCampo(chave)} />
        <button type="button" className={botaoSecundario} disabled={!mudou} onClick={aplicar}>Trocar</button>
      </div>
      {mudou && final !== novo.replace(/\s+/g, ' ').trim() && <p className="text-[13px] text-apoio">Vai como <b className="text-tinta">{final}</b></p>}
    </div>
  );
}

function PainelCampos({ campos, preenchidos, processo, cliente, podePreencherDoProcesso, onAplicar, onAplicarTodos, onIr, onPreencherDoProcesso }: {
  campos: Array<{ chave: string; vezes: number }>; preenchidos: Array<{ chave: string; valor: string; vezes: number }>;
  processo: string | null; cliente: string | null; podePreencherDoProcesso: boolean;
  onAplicar: (chave: string, v: string) => void; onAplicarTodos: (valores: Record<string, string>) => void; onIr: (chave: string) => void; onPreencherDoProcesso: () => void;
}) {
  const [valores, setValores] = useState<Record<string, string>>({});
  const algum = campos.some((c) => valores[c.chave]?.trim());
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-apoio">
        {processo ? <>Processo <b className="text-tinta">{processo}</b><br /></> : 'Sem processo ligado'}
        {cliente && <>Cliente <b className="text-tinta">{cliente}</b></>}
      </p>
      {campos.length === 0 ? (
        <div className="k-aviso !items-center" data-tom="ok"><CheckCircle2 className="w-3.5 h-3.5" /> Todos os campos preenchidos.</div>
      ) : (
        <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); onAplicarTodos(valores); setValores({}); }}>
          {campos.map(({ chave, vezes }) => (
            <div key={chave} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-tinta">{rotuloCampo(chave)}</span>
                <button type="button" onClick={() => onIr(chave)} className="text-[13px] text-tinta hover:underline cursor-pointer">{vezes > 1 ? `${vezes} lugares` : '1 lugar'} · ver</button>
              </div>
              <div className="flex gap-1.5">
                <input value={valores[chave] ?? ''} onChange={(e) => setValores((v) => ({ ...v, [chave]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && (valores[chave] ?? '').trim()) { e.preventDefault(); onAplicar(chave, valores[chave]); setValores((v) => ({ ...v, [chave]: '' })); } }}
                  placeholder={`{{${chave}}}`} className={campoCls} />
                <button type="button" className={botaoSecundario} disabled={!(valores[chave] ?? '').trim()}
                  onClick={() => { onAplicar(chave, valores[chave]); setValores((v) => ({ ...v, [chave]: '' })); }}>Trocar</button>
              </div>
            </div>
          ))}
          <button type="submit" className={botaoPrimario} disabled={!algum}>Trocar todos os preenchidos</button>
        </form>
      )}
      {preenchidos.length > 0 && (
        <div className="space-y-2.5 border-t border-linha pt-3">
          <p className="text-[13px] font-semibold uppercase tracking-wide text-apoio">Já preenchidos · dá para trocar</p>
          {preenchidos.map((p) => <LinhaPreenchido key={p.chave} {...p} onAplicar={onAplicar} onIr={onIr} />)}
        </div>
      )}
      <button type="button" className={botaoSecundario} disabled={!podePreencherDoProcesso} onClick={onPreencherDoProcesso}>Preencher de novo com os dados do processo</button>
      <p className="text-[13px] text-apoio">Dica: clique num campo no texto (amarelo ou já preenchido, com sublinhado pontilhado) para preencher ou trocar ali mesmo. Os valores seguem o padrão: nome das partes e vara em CAIXA ALTA, cidade e advogado com iniciais maiúsculas, número CNJ, CPF/CNPJ, OAB e valor com máscara.</p>
    </div>
  );
}

function Localizar({ folha, onMudou, onFechar }: { folha: HTMLElement; onMudou: () => void; onFechar: () => void }) {
  const [termo, setTermo] = useState('');
  const [por, setPor] = useState('');
  const [diferenciar, setDiferenciar] = useState(false);
  const [atual, setAtual] = useState(0);
  const [, refazer] = useState(0);
  const achados = useMemo(() => localizar(folha, termo, diferenciar), [folha, termo, diferenciar, atual]); // eslint-disable-line react-hooks/exhaustive-deps
  const mostrar = (i: number) => {
    if (!achados.length) return;
    const k = ((i % achados.length) + achados.length) % achados.length;
    setAtual(k);
    const r = achados[k];
    (r.startContainer.parentElement ?? folha).scrollIntoView({ block: 'center', behavior: 'smooth' });
    const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r);
  };
  const trocarAtual = () => {
    const r = achados[atual];
    if (!r) return;
    r.deleteContents(); r.insertNode(document.createTextNode(por));
    folha.normalize();
    onMudou(); refazer((n) => n + 1);
  };
  const trocarTodos = () => {
    const n = substituirTodos(folha, termo, por, diferenciar);
    onMudou(); refazer((x) => x + 1); setAtual(0);
    void avisarNaJanela({ titulo: n ? `${n} ocorrência(s) substituída(s).` : 'Nada encontrado.' });
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-linha bg-recuo px-4 py-1.5 text-[13px]">
      <Search className="w-3.5 h-3.5 text-apoio" />
      <input autoFocus value={termo} onChange={(e) => { setTermo(e.target.value); setAtual(0); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); mostrar(atual + (e.shiftKey ? -1 : 1)); } }}
        placeholder="Localizar" className="k-input k-input-mini !w-48" />
      <span className="w-16 tabular-nums text-apoio">{termo ? (achados.length ? `${atual + 1} de ${achados.length}` : 'nada') : ''}</span>
      <button type="button" onClick={() => mostrar(atual - 1)} disabled={!achados.length} className="rounded-[var(--rito-canto-etiqueta)] px-2 py-1 hover:bg-recuo-forte disabled:opacity-40 cursor-pointer" title="Anterior (Shift+Enter)">↑</button>
      <button type="button" onClick={() => mostrar(atual + 1)} disabled={!achados.length} className="rounded-[var(--rito-canto-etiqueta)] px-2 py-1 hover:bg-recuo-forte disabled:opacity-40 cursor-pointer" title="Próximo (Enter)">↓</button>
      <label className="flex items-center gap-1 text-apoio"><input type="checkbox" checked={diferenciar} onChange={(e) => setDiferenciar(e.target.checked)} /> Aa</label>
      <input value={por} onChange={(e) => setPor(e.target.value)} placeholder="Substituir por" className="k-input k-input-mini !w-48" />
      <button type="button" onClick={trocarAtual} disabled={!achados.length} className={botaoSecundario}>Substituir</button>
      <button type="button" onClick={trocarTodos} disabled={!achados.length} className={botaoSecundario}>Substituir todos</button>
      <button type="button" onClick={onFechar} aria-label="Fechar" className="ml-auto rounded-[var(--rito-canto-etiqueta)] p-1 hover:bg-recuo-forte cursor-pointer"><X className="w-3.5 h-3.5" /></button>
    </div>
  );
}

// ---------------------------------------------------------------- conferência das citações
function ConferirCitacoes({ folha, onIr }: { folha: React.RefObject<HTMLDivElement | null>; onIr: (bloco: number, trecho: string) => void }) {
  const [res, setRes] = useState<Conferencia | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const conferir = async () => {
    if (!folha.current) return;
    setCarregando(true); setErro(null);
    try { setRes(await legislacaoApi.conferir(textoParaConferir(folha.current))); }
    catch (e) { setErro(mensagemDe(e, 'A conferência falhou.')); }
    finally { setCarregando(false); }
  };
  return (
    <div className="space-y-2 border-b border-linha pb-4">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-tinta"><ShieldCheck className="w-4 h-4 text-apoio" /> Conferir citações da peça</div>
      <p className="text-[13px] text-apoio">Confere cada artigo, lei, súmula e tema citado com o acervo: se existe, se foi revogado e se o trecho citado bate com a fonte. Não altera a peça.</p>
      <button type="button" className={botaoPrimario} disabled={carregando} onClick={() => void conferir()}>{carregando ? 'Conferindo…' : 'Conferir citações'}</button>
      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      {res && (res.citacoes.length === 0 ? (
        <p className="text-[13px] text-apoio">Nenhuma citação de lei, súmula, tema ou julgado encontrada no texto.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(NIVEIS) as NivelConferencia[]).filter((n) => res.resumo[n]).map((n) => (
              <span key={n} className={`rounded-[var(--rito-canto-etiqueta)] px-2.5 py-0.5 text-[13px] font-medium ${TOM_NIVEL[n]}`}>{res.resumo[n]} {NIVEIS[n].toLowerCase()}</span>
            ))}
          </div>
          {ordenarConferencia(res.citacoes).map((c, i) => {
            const fonte = fonteSegura(c.norma?.fonte ?? null);
            return (
              <div key={`${c.codigo}#${c.bloco}#${c.trecho}#${i}`} className="space-y-1 border-t border-linha py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 text-[13px] font-semibold ${TOM_NIVEL[c.nivel]}`}>{NIVEIS[c.nivel]}</span>
                  <button type="button" title="Mostrar na peça" onClick={() => onIr(c.bloco, c.trecho)} className="text-left text-[13px] font-semibold text-tinta underline decoration-dotted cursor-pointer">{c.trecho}</button>
                  {c.vezes > 1 && <span className="text-[13px] text-apoio">citado {c.vezes} vezes</span>}
                </div>
                <p className="text-[13px] text-tinta">{c.mensagem}</p>
                {!!c.opcoes?.length && <p className="text-[13px] text-apoio">Opções: {c.opcoes.join('; ')}</p>}
                {c.texto && (
                  <details className="text-[13px]">
                    <summary className="cursor-pointer text-[13px] text-apoio">{c.tipo === 'artigo' ? 'Texto do artigo no acervo' : 'Enunciado no acervo'}</summary>
                    <p className="mt-1 whitespace-pre-line text-tinta">{c.texto}{c.truncado ? ' […]' : ''}</p>
                  </details>
                )}
                {fonte && <a href={fonte} target="_blank" rel="noopener noreferrer" className="text-[13px] text-tinta underline">Fonte oficial ↗</a>}
              </div>
            );
          })}
          <p className="text-[13px] text-apoio">{res.aviso}</p>
        </>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- busca de leis e de jurisprudência (Jurídico Open)
const ROTULO_TRIBUNAL: Record<Tribunal, string> = { stf: 'STF', stj: 'STJ', tst: 'TST', tnu: 'TNU', trf4: 'TRF4' };

function BuscarLeis({ onCitar }: { onCitar: (texto: string, referencia: string) => void }) {
  const [escopo, setEscopo] = useState<EscopoBusca>('leis');
  const [tribunal, setTribunal] = useState<Tribunal | null>(null);
  const [q, setQ] = useState('');
  const [vigentes, setVigentes] = useState(true);
  const [res, setRes] = useState<BuscaLeis | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const buscar = async (e: EscopoBusca = escopo, t: Tribunal | null = tribunal) => {
    if (!q.trim()) return;
    setCarregando(true); setErro(null);
    try { setRes(await legislacaoApi.buscar(q, vigentes, { escopo: e, tribunal: t })); }
    catch (er) { setErro(mensagemDe(er, 'A busca falhou.')); }
    finally { setCarregando(false); }
  };
  const trocarEscopo = (e: EscopoBusca) => { setEscopo(e); setRes(null); if (e === 'leis') setTribunal(null); if (q.trim()) void buscar(e, e === 'leis' ? null : tribunal); };
  const trocarTribunal = (t: Tribunal | null) => { setTribunal(t); if (q.trim()) void buscar(escopo, t); };
  const juris = escopo === 'jurisprudencia';
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-tinta">
        {juris ? <Scale className="w-4 h-4 text-apoio" /> : <BookOpen className="w-4 h-4 text-apoio" />}
        {juris ? 'Buscar jurisprudência' : 'Buscar na legislação'}
      </div>
      <div className="grid grid-cols-2 gap-0.5 rounded-[var(--rito-canto-etiqueta)] bg-recuo p-1" role="tablist" aria-label="O que buscar">
        {([['leis', 'Leis'], ['jurisprudencia', 'Jurisprudência']] as const).map(([v, r]) => (
          <button key={v} type="button" role="tab" aria-selected={escopo === v} onClick={() => trocarEscopo(v)}
            className={`rounded-[var(--rito-canto-etiqueta)] py-1.5 text-[13px] font-medium cursor-pointer transition ${escopo === v ? 'bg-solido text-tinta ' : 'text-apoio hover:text-tinta'}`}>{r}</button>
        ))}
      </div>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void buscar(); }}>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-apoio absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={300} aria-label={juris ? 'Buscar jurisprudência' : 'Buscar lei'}
            placeholder={juris ? 'ex.: súmula 385 STJ, dano moral negativação' : 'ex.: art. 186 CC, dano moral'} className={`${campoCls} !pl-8`} />
        </div>
        {juris && (
          <div className="flex flex-wrap gap-1">
            {([null, ...TRIBUNAIS] as Array<Tribunal | null>).map((t) => (
              <button key={t ?? 'todos'} type="button" onClick={() => trocarTribunal(t)}
                className={`rounded-[var(--rito-canto-etiqueta)] border px-2.5 py-0.5 text-[13px] cursor-pointer transition ${tribunal === t ? 'border-botao bg-botao text-botao-letra' : 'border-contorno bg-solido text-apoio hover:border-apoio'}`}>
                {t ? ROTULO_TRIBUNAL[t] : 'Todos'}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[13px] text-apoio"><input type="checkbox" checked={vigentes} onChange={(e) => setVigentes(e.target.checked)} /> {juris ? 'Esconder canceladas' : 'Esconder normas revogadas'}</label>
          <button type="submit" className={botaoSecundario} disabled={carregando}>{carregando ? 'Buscando…' : 'Buscar'}</button>
        </div>
      </form>
      {erro ? <p className="text-[13px] text-vermelho">{erro}</p>
        : !res ? <p className="text-[13px] text-apoio">{juris
          ? 'Súmulas, temas repetitivos e de repercussão geral, OJs do TST, PUIL da TNU e ações de controle do STF. Digite o número (“súmula 37 STJ”, “tema 1078”) ou o assunto. “Adicionar” põe o enunciado na peça com a referência.'
          : 'Busque por palavras ou pelo artigo (ex.: “art. 5º CF”, “art. 300 CPC”). “Adicionar” põe o artigo na peça como citação longa, com a referência.'}</p>
        : !res.resultados.length ? <p className="text-[13px] text-apoio">Nada encontrado. Tente menos palavras{juris ? ', outro tribunal' : ' ou o número do artigo'}.</p>
        : res.resultados.map((r, i) => <ResultadoDeLei key={`${r.caminho}#${r.artigo ?? ''}#${i}`} r={r} onCitar={onCitar} />)}
      {res?.aviso && <p className="text-[13px] text-apoio">{res.aviso} Fonte: Jurídico Open (acervo ctresb/leis).</p>}
    </div>
  );
}

function ResultadoDeLei({ r, onCitar }: { r: ResultadoLei; onCitar: (texto: string, referencia: string) => void }) {
  const [artigo, setArtigo] = useState<ArtigoLei | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [adicionado, setAdicionado] = useState(false);
  const fonte = fonteSegura(r.fonte);
  const juris = r.enunciado !== undefined;
  const alerta = r.sem_tese || r.revogada === true || /cancelad|revogad|superad|sem efic/i.test(r.situacao ?? '');

  const pegarArtigo = async (): Promise<ArtigoLei | null> => {
    if (artigo) return artigo;
    if (!r.artigo) return null;
    const a = await legislacaoApi.artigo(r.caminho, r.artigo);
    setArtigo(a);
    return a;
  };
  const marcar = () => { setAdicionado(true); window.setTimeout(() => setAdicionado(false), 2500); };
  // "Adicionar": põe direto na peça. Artigo com numeração repetida (ADCT, anexo) abre as ocorrências para escolher.
  const adicionar = async () => {
    setErro(null);
    if (juris) {
      if (!r.enunciado?.trim()) { setErro('Este precedente não tem enunciado no acervo: confira na fonte.'); return; }
      onCitar(r.enunciado + (r.enunciado_truncado ? ' […]' : ''), r.referencia);
      marcar();
      return;
    }
    setOcupado(true);
    try {
      const a = await pegarArtigo();
      if (!a) { onCitar(r.trecho.replace(/[\u0002\u0003]/g, ''), r.referencia); marcar(); return; }
      if (a.ocorrencias.length > 1) { setAberto(true); setErro('Este número de artigo aparece mais de uma vez nesta norma: escolha a ocorrência abaixo.'); return; }
      const o = a.ocorrencias[0];
      onCitar(o.texto + (o.truncado ? ' […]' : ''), a.referencia);
      marcar();
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível adicionar.')); }
    finally { setOcupado(false); }
  };
  const verArtigo = async () => {
    setOcupado(true);
    try { await pegarArtigo(); setAberto(true); } catch (e) { setErro(mensagemDe(e, 'Não abriu o artigo.')); } finally { setOcupado(false); }
  };

  return (
    <div className="space-y-1 border-t border-linha py-2">
      <div className="flex items-start justify-between gap-2">
        <b className="block text-[13px] text-tinta">{juris ? (r.titulo ?? r.referencia) : <>{nomeLei(r)}{r.artigo ? `, art. ${r.artigo}` : ' (ementa)'}</>}</b>
        {r.tribunal && <span className="shrink-0 rounded-[var(--rito-canto-etiqueta)] bg-botao px-2 py-0.5 text-[13px] font-semibold text-botao-letra">{r.tribunal}</span>}
      </div>
      <span className={`block text-[13px] ${alerta ? 'text-amarelo' : 'text-apoio'}`}>{detalhesLei(r)}</span>
      {juris ? (
        <p className="whitespace-pre-line text-[13px] leading-relaxed text-tinta">{r.enunciado ? (r.enunciado.length > 600 && !aberto ? `${r.enunciado.slice(0, 600)}…` : r.enunciado) : <span className="text-apoio">Sem enunciado no acervo: confira na fonte.</span>}</p>
      ) : (
        <p className="text-[13px] leading-relaxed text-tinta">
          {partesDoTrecho(r.trecho).map((p, i) => (p.destaque ? <mark key={i} className="rounded-sm bg-recuo px-0.5 text-tinta">{p.texto}</mark> : <span key={i}>{p.texto}</span>))}
        </p>
      )}
      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      {aberto && artigo?.ocorrencias.map((o, i) => (
        <div key={i} className="space-y-1 rounded-[var(--rito-canto)] bg-recuo p-2.5">
          {artigo.ocorrencias.length > 1 && <span className="block text-[13px] text-apoio">Ocorrência {i + 1}{o.secao ? ` · ${o.secao}` : ''}</span>}
          <p className="whitespace-pre-line text-[13px] text-tinta">{o.texto}{o.truncado ? ' […]' : ''}</p>
          <button type="button" className={botaoSecundario} onClick={() => { onCitar(o.texto + (o.truncado ? ' […]' : ''), artigo.referencia); marcar(); }}><Plus className="w-3 h-3" /> Adicionar esta</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <button type="button" className={botaoPrimario} disabled={ocupado} onClick={() => void adicionar()} title="Inserir na peça como citação longa, com a referência, depois do parágrafo do cursor">
          {adicionado ? <><CheckCircle2 className="w-3.5 h-3.5" /> Adicionado</> : <><Plus className="w-3.5 h-3.5" /> Adicionar</>}
        </button>
        {!juris && r.artigo && !aberto && <button type="button" className={botaoSecundario} disabled={ocupado} onClick={() => void verArtigo()}>Ver artigo</button>}
        {juris && (r.enunciado?.length ?? 0) > 600 && <button type="button" className={botaoSecundario} onClick={() => setAberto((v) => !v)}>{aberto ? 'Ver menos' : 'Ver tudo'}</button>}
        {fonte && <a href={fonte} target="_blank" rel="noopener noreferrer" className="text-[13px] text-tinta underline">Fonte oficial ↗</a>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- formatação do escritório
// fora do Formato de propósito: definido dentro, ele vira um componente novo a cada letra e as caixas perdem o foco
function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) { return <label className="grid gap-1 text-[13px] font-medium text-apoio">{rotulo}{children}</label>; }

// número com vírgula: guarda o que a pessoa digita e só aplica quando é um número válido (o campo type=number apagava e zerava)
function Num({ valor, min, max, onNum, className }: { valor: number; min: number; max: number; onNum: (n: number) => void; className: string }) {
  const fmt = (n: number) => String(n).replace('.', ',');
  const [txt, setTxt] = useState(fmt(valor));
  useEffect(() => { if (Number(txt.replace(',', '.')) !== valor) setTxt(fmt(valor)); }, [valor]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input className={className} type="text" inputMode="decimal" value={txt}
      onChange={(e) => { const t = e.target.value; setTxt(t); const n = Number(t.replace(',', '.')); if (t.trim() !== '' && Number.isFinite(n)) onNum(n); }}
      onBlur={() => { const n = Number(txt.replace(',', '.')); const ok = txt.trim() !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : valor; setTxt(fmt(ok)); if (ok !== valor) onNum(ok); }} />
  );
}

function Formato({ config, padrao, podeFormatar, onSalvar }: { config: ConfigPecas; padrao: ConfigPecas; podeFormatar: boolean; onSalvar: (c: Partial<ConfigPecas>) => Promise<void> }) {
  const [c, setC] = useState(config);
  const num = (v: string) => Number(v.replace(',', '.'));
  if (!podeFormatar) return <p className="text-[13px] text-apoio">A formatação vale para todas as peças do escritório e só o responsável muda. Padrão: ABNT NBR 14724 e 10520.</p>;
  const entrada = 'k-input k-input-mini';
  return (
    <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void onSalvar(c); }}>
      <p className="text-[13px] text-apoio">Vale para todas as peças do escritório. Padrão: ABNT NBR 14724 e 10520.</p>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Fonte"><select className={entrada} value={c.fonte} onChange={(e) => setC({ ...c, fonte: e.target.value })}><option>Times New Roman</option><option>Arial</option><option>Source Serif Pro</option></select></Campo>
        <Campo rotulo="Tamanho (pt)"><Num className={entrada} min={10} max={14} valor={c.tamanho} onNum={(n) => setC({ ...c, tamanho: n })} /></Campo>
        <Campo rotulo="Entrelinha"><select className={entrada} value={String(c.entrelinha)} onChange={(e) => setC({ ...c, entrelinha: num(e.target.value) })}>{['1', '1.15', '1.5', '2'].map((v) => <option key={v} value={v}>{v.replace('.', ',')}</option>)}</select></Campo>
        <Campo rotulo="Recuo (cm)"><Num className={entrada} min={0} max={3} valor={c.recuo_cm} onNum={(n) => setC({ ...c, recuo_cm: n })} /></Campo>
        {(['sup', 'inf', 'esq', 'dir'] as const).map((k) => (
          <Campo key={k} rotulo={`Margem ${{ sup: 'superior', inf: 'inferior', esq: 'esquerda', dir: 'direita' }[k]} (cm)`}>
            <Num className={entrada} min={1} max={5} valor={c.margens[k]} onNum={(n) => setC({ ...c, margens: { ...c.margens, [k]: n } })} />
          </Campo>
        ))}
        <Campo rotulo="Citação: recuo (cm)"><Num className={entrada} min={1} max={6} valor={c.citacao.recuo_cm} onNum={(n) => setC({ ...c, citacao: { ...c.citacao, recuo_cm: n } })} /></Campo>
        <Campo rotulo="Citação: fonte (pt)"><Num className={entrada} min={8} max={12} valor={c.citacao.tamanho} onNum={(n) => setC({ ...c, citacao: { ...c.citacao, tamanho: n } })} /></Campo>
      </div>
      <Campo rotulo="Numeração dos títulos"><select className={entrada} value={c.numeracao_titulos} onChange={(e) => setC({ ...c, numeracao_titulos: e.target.value as ConfigPecas['numeracao_titulos'] })}>
        <option value="romanos">I, II · 1, 2</option><option value="arabicos">1, 1.1, 1.1.1 (NBR 6024)</option><option value="nenhuma">Sem numeração</option></select></Campo>
      <label className="flex items-center gap-2 text-[13px] text-apoio"><input type="checkbox" checked={c.numerar_paginas} onChange={(e) => setC({ ...c, numerar_paginas: e.target.checked })} /> Número da página no canto superior direito</label>
      <Campo rotulo="Cidade (para o fecho)"><input className={entrada} value={c.cidade} maxLength={80} onChange={(e) => setC({ ...c, cidade: e.target.value })} /></Campo>
      <Campo rotulo="Cabeçalho (timbrado)"><input className={entrada} value={c.cabecalho} maxLength={300} onChange={(e) => setC({ ...c, cabecalho: e.target.value })} /></Campo>
      <Campo rotulo="Rodapé"><input className={entrada} value={c.rodape} maxLength={300} onChange={(e) => setC({ ...c, rodape: e.target.value })} /></Campo>
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="submit" className={botaoPrimario}>Salvar formatação</button>
        <button type="button" className={botaoSecundario} onClick={() => void onSalvar({ ...padrao, cidade: c.cidade, cabecalho: c.cabecalho, rodape: c.rodape })}>Voltar ao padrão ABNT</button>
      </div>
    </form>
  );
}
