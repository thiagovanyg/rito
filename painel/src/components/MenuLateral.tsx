// O menu: barra lateral estreita que abre por cima do conteúdo (computador) e menu completo + barra de baixo (celular).
// A regra do que aparece está em lib/menu.ts; aqui é só o desenho.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import {
  BookOpen, Bot, Briefcase, BriefcaseBusiness, Building2, CalendarDays, ChartNoAxesCombined, ChevronDown, FileSignature, FileText,
  Handshake, House, Landmark, ListChecks, LogOut, Menu as IconeMenu, MessageCircle, MessagesSquare, Newspaper, Plug, Receipt, Scale,
  Settings, ShieldCheck, SquareKanban, UserCog, Users, Wallet, Workflow, X,
} from 'lucide-react';
import { caixinhaDaSecao, type Caixinha, type ChaveSecao, type ItemMenu, type Menu, type SecaoMenu } from '../lib/menu';
import { Avatar } from './Avatar';
import './MenuLateral.css';

type Icone = ComponentType<{ className?: string }>;

const ICONE_ITEM: Record<string, Icone> = {
  home: House, dashboards: ChartNoAxesCombined, agenda: CalendarDays, prazos: ListChecks,
  clientes: Users, processos: Scale, documentos: FileText, chat: MessagesSquare, publicacoes: Newspaper,
  atendimento: MessageCircle, jurisprudencia: BookOpen, financeiro: Wallet, contratos: FileSignature, recebimentos: Receipt,
  usuarios: UserCog, quadros: Workflow, integracoes: Plug, ia: Bot, configuracoes: Settings,
};
export const iconeDoItem = (i: ItemMenu): Icone => (i.quadro !== undefined ? SquareKanban : ICONE_ITEM[i.chave] ?? SquareKanban);

const ICONE_SECAO: Record<ChaveSecao, Icone> = {
  escritorio: Briefcase, controladoria: ShieldCheck, comercial: Handshake, operacional: BriefcaseBusiness,
  financeiro: Landmark, administrativo: Building2,
};

export interface DadosDoMenu {
  menu: Menu;
  ativo: string | null;
  caixinhas: Record<string, Caixinha>;
  recolhidas: Set<string>;
  onRecolher: (secao: ChaveSecao) => void;
  onItem: (item: ItemMenu) => void;
  usuario: { nome: string; foto?: string | null; cargo: string };
  onConta: () => void;
  onSair: () => void;
}

export interface MarcaDoMenu {
  nome: string;
  /** logo completa; sem ela, o nome por escrito */
  logo: string | null;
  logoPrecisaDeFundo: boolean;
  monograma: ReactNode;
}

function Selo({ cx }: { cx: Caixinha }) {
  return (
    <span className="rm-cx" data-urgente={cx.urgente} title={cx.titulo}>
      <span aria-hidden="true">{cx.n > 99 ? '99+' : cx.n}</span>
      <span className="sr-only">{`: ${cx.titulo}`}</span>
    </span>
  );
}

function Item({ item, d }: { item: ItemMenu; d: DadosDoMenu }) {
  const Ic = iconeDoItem(item);
  const cx = d.caixinhas[item.chave];
  return (
    <button
      type="button"
      className="rm-item"
      aria-current={d.ativo === item.chave ? 'page' : undefined}
      onClick={() => d.onItem(item)}
    >
      <Ic className="rm-icone" />
      <span className="rm-nome" title={item.quadro !== undefined ? item.rotulo : undefined}>{item.rotulo}</span>
      {cx && <Selo cx={cx} />}
    </button>
  );
}

function Secao({ secao, d }: { secao: SecaoMenu; d: DadosDoMenu }) {
  const fechada = d.recolhidas.has(secao.chave);
  const Ic = ICONE_SECAO[secao.chave];
  const cx = fechada ? caixinhaDaSecao(secao, d.caixinhas) : null;
  const id = `rm-secao-${secao.chave}`;
  return (
    <div className="rm-secao" data-fechada={fechada}>
      <button type="button" className="rm-cab" aria-expanded={!fechada} aria-controls={id} onClick={() => d.onRecolher(secao.chave)}>
        {/* barra fechada: um traço (ou o ícone da seção recolhida); aberta: o nome */}
        <span className="rm-traco" aria-hidden="true" />
        <Ic className="rm-icone rm-cab-icone" />
        <span className="rm-nome">{secao.rotulo}</span>
        {cx && <Selo cx={cx} />}
        <ChevronDown className="rm-seta" />
      </button>
      <div className="rm-corpo" id={id} inert={fechada}>
        <div>{secao.itens.map((i) => <Item key={i.chave} item={i} d={d} />)}</div>
      </div>
    </div>
  );
}

function Lista({ d }: { d: DadosDoMenu }) {
  return (
    <>
      {d.menu.topo.map((i) => <Item key={i.chave} item={i} d={d} />)}
      {d.menu.secoes.map((s) => <Secao key={s.chave} secao={s} d={d} />)}
      {d.menu.base.length > 0 && <div className="rm-base">{d.menu.base.map((i) => <Item key={i.chave} item={i} d={d} />)}</div>}
    </>
  );
}

function Rodape({ d }: { d: DadosDoMenu }) {
  return (
    <div className="rm-rodape">
      <button type="button" className="rm-conta" onClick={d.onConta} aria-label={`Minha conta: ${d.usuario.nome}`}>
        <Avatar nome={d.usuario.nome} foto={d.usuario.foto} tamanho={32} />
        <span className="rm-nome rm-pessoa">
          <b>{d.usuario.nome}</b>
          <small>{d.usuario.cargo}</small>
        </span>
      </button>
      <button type="button" className="rm-item rm-sair" onClick={d.onSair}>
        <LogOut className="rm-icone" />
        <span className="rm-nome">Sair da conta</span>
      </button>
    </div>
  );
}

/** computador: fechada com 62 px; com o mouse ou o teclado, abre com 248 px por cima do conteúdo */
export function MenuLateral({ d, marca, onInicio }: { d: DadosDoMenu; marca: MarcaDoMenu; onInicio: () => void }) {
  const [aberta, setAberta] = useState(false);
  const espera = useRef(0);
  const marcar = (valor: boolean, ms: number) => {
    window.clearTimeout(espera.current);
    if (!ms) setAberta(valor);
    else espera.current = window.setTimeout(() => setAberta(valor), ms);
  };
  useEffect(() => () => window.clearTimeout(espera.current), []);
  return (
    <div className="rm-lugar">
      <aside
        className="rm"
        data-aberta={aberta}
        onMouseEnter={() => marcar(true, 70)}
        onMouseLeave={() => marcar(false, 140)}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) marcar(true, 0); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) marcar(false, 0); }}
        onKeyDown={(e) => { if (e.key === 'Escape') marcar(false, 0); else if (e.key === 'Tab') marcar(true, 0); }}
      >
        <button type="button" className="rm-marca" onClick={onInicio} aria-label={`Início — ${marca.nome}`}>
          <span className="rm-monograma">{marca.monograma}</span>
          <span className="rm-logo">
            {marca.logo
              ? <img src={marca.logo} alt="" data-fundo={marca.logoPrecisaDeFundo} />
              : <span className="rm-logo-nome">{marca.nome}</span>}
          </span>
        </button>
        <nav className="rm-nav scroll-suave" aria-label="Navegação principal"><Lista d={d} /></nav>
        <Rodape d={d} />
      </aside>
    </div>
  );
}

/** celular: o menu completo, por cima da tela */
export function MenuCelular({ d, onFechar }: { d: DadosDoMenu; onFechar: () => void }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [onFechar]);
  return (
    <div className="rm rm-folha" data-aberta="true" role="dialog" aria-modal="true" aria-label="Menu completo">
      <div className="rm-folha-topo">
        <b>Menu</b>
        <button type="button" className="rm-fechar" onClick={onFechar} aria-label="Fechar o menu" autoFocus><X /></button>
      </div>
      <nav className="rm-nav" aria-label="Navegação principal"><Lista d={d} /></nav>
      <Rodape d={d} />
    </div>
  );
}

export interface BotaoDaBarra { chave: string; rotulo: string; icone: Icone; cx?: Caixinha; ativo: boolean; ir: () => void }

/** celular: Home, Agenda, Prazos, Conversas e Menu (só o que a pessoa vê) */
export function BarraCelular({ botoes, menuAberto, onMenu }: { botoes: BotaoDaBarra[]; menuAberto: boolean; onMenu: () => void }) {
  return (
    <nav className="rm-barra" aria-label="Atalhos">
      {botoes.map((b) => (
        <button key={b.chave} type="button" aria-current={!menuAberto && b.ativo ? 'page' : undefined} onClick={b.ir}>
          <b.icone />
          <span>{b.rotulo}</span>
          {b.cx && <Selo cx={b.cx} />}
        </button>
      ))}
      <button type="button" aria-expanded={menuAberto} onClick={onMenu}>
        <IconeMenu />
        <span>Menu</span>
      </button>
    </nav>
  );
}
