// O menu do escritório: seções, itens, telas de cada item (abas), quem vê o quê e para onde vão os endereços antigos.
// Aqui não há tela nem chamada à API: é só a regra, para poder ser testada. A API confere as permissões de novo.
import { iconesDosQuadros, type IconeQuadro, type QuadroComIcone } from './icones-quadro.ts';
import type { SessaoRito } from './api';
import { HORAS_VISIVEIS } from './horas.ts';
import { cargoPode, podeFaturar, verFaturamento } from './permissoes.ts';

/** todas as telas que têm endereço (#clientes, #prazos...). Os nomes antigos continuam valendo. */
export type SecaoDestino =
  | 'radar' | 'agenda' | 'prazos' | 'tarefas' | 'clientes' | 'contatos' | 'campanhas' | 'documentos' | 'drive'
  | 'processos' | 'bases' | 'pecas' | 'peticoes' | 'modelos' | 'chat' | 'intimacoes' | 'procedimentos' | 'quadros'
  | 'whatsapp' | 'atendimento-whatsapp' | 'mensagens-automaticas' | 'assistente' | 'jurisprudencia'
  | 'financeiro' | 'honorarios' | 'recebimentos' | 'despesas' | 'faturamento' | 'horas'
  | 'relatorios' | 'paineis' | 'jurimetria'
  | 'equipes' | 'equipe' | 'cargos' | 'auditoria'
  | 'integracoes' | 'conexoes' | 'agentes' | 'ia-assistente' | 'ia-atendimento'
  | 'configuracoes' | 'pedagio' | 'conta';

type Regra = (s: SessaoRito) => boolean;
type Modulo = Parameters<typeof cargoPode>[1];
const sempre: Regra = () => true;
const com = (m: Modulo): Regra => (s) => cargoPode(s, m);
const juridico = (m: Modulo): Regra => (s) => s.permissoes.juridico && cargoPode(s, m);
const advogadoCom = (m: Modulo): Regra => (s) => s.permissoes.advogado && cargoPode(s, m);
const adminCom = (m: Modulo): Regra => (s) => s.permissoes.admin && cargoPode(s, m);
const financeiro = (extra: Regra): Regra => (s) => extra(s) && cargoPode(s, 'financeiro');

/** nome de cada tela e a exigência que ela já tinha antes do menu novo */
export const TELAS: Record<SecaoDestino, { rotulo: string; pode: Regra }> = {
  radar: { rotulo: 'Home', pode: com('radar') },
  relatorios: { rotulo: 'Relatórios', pode: com('relatorios') },
  paineis: { rotulo: 'Painéis', pode: advogadoCom('relatorios') },
  jurimetria: { rotulo: 'Jurimetria', pode: advogadoCom('relatorios') },
  campanhas: { rotulo: 'Campanhas', pode: com('clientes') },
  agenda: { rotulo: 'Agenda', pode: com('agenda') },
  prazos: { rotulo: 'Prazos', pode: juridico('processos') },
  tarefas: { rotulo: 'Tarefas', pode: com('agenda') },
  clientes: { rotulo: 'Clientes', pode: com('clientes') },
  processos: { rotulo: 'Processos', pode: juridico('processos') },
  bases: { rotulo: 'Buscar pela OAB', pode: advogadoCom('processos') },
  documentos: { rotulo: 'Documentos', pode: com('documentos') },
  drive: { rotulo: 'Documentos para o Drive', pode: adminCom('documentos') },
  pecas: { rotulo: 'Peças', pode: juridico('pecas') },
  peticoes: { rotulo: 'Petições', pode: juridico('pecas') },
  modelos: { rotulo: 'Modelos', pode: juridico('pecas') },
  chat: { rotulo: 'Chat interno', pode: com('chat') },
  intimacoes: { rotulo: 'Publicações', pode: juridico('intimacoes') },
  procedimentos: { rotulo: 'Quadros', pode: com('fluxos') },
  quadros: { rotulo: 'Quadros e automações', pode: advogadoCom('fluxos') },
  whatsapp: { rotulo: 'WhatsApp', pode: com('whatsapp') },
  'atendimento-whatsapp': { rotulo: 'WhatsApp', pode: com('whatsapp') },
  'mensagens-automaticas': { rotulo: 'Mensagens automáticas', pode: juridico('whatsapp') },
  assistente: { rotulo: 'Assistente', pode: com('whatsapp') },
  contatos: { rotulo: 'Contatos', pode: com('clientes') },
  jurisprudencia: { rotulo: 'Jurisprudência', pode: juridico('pecas') },
  financeiro: { rotulo: 'Visão geral', pode: com('financeiro') },
  honorarios: { rotulo: 'Contratos e honorários', pode: financeiro((s) => s.permissoes.admin || podeFaturar(s)) },
  recebimentos: { rotulo: 'Recebimentos e despesas', pode: com('financeiro') },
  despesas: { rotulo: 'Despesas', pode: com('financeiro') },
  faturamento: { rotulo: 'Faturas', pode: financeiro(verFaturamento) },
  horas: { rotulo: 'Horas', pode: financeiro(() => HORAS_VISIVEIS) },
  equipes: { rotulo: 'Equipes', pode: com('equipe') },
  equipe: { rotulo: 'Pessoas e acessos', pode: adminCom('equipe') },
  cargos: { rotulo: 'Cargos', pode: adminCom('equipe') },
  auditoria: { rotulo: 'Auditoria', pode: adminCom('equipe') },
  // Integrações reúne abas que qualquer pessoa já abria em Configurações (WhatsApp, tokens, Claude);
  // as que são só do responsável continuam escondidas lá dentro
  integracoes: { rotulo: 'Integrações', pode: sempre },
  pedagio: { rotulo: 'Configurações', pode: sempre }, // a aba saiu: o endereço antigo abre as Configurações
  conexoes: { rotulo: 'Conexões do WhatsApp', pode: sempre },
  agentes: { rotulo: 'Agentes de IA', pode: juridico('pecas') },
  'ia-assistente': { rotulo: 'Assistente: configurar e testar', pode: com('whatsapp') },
  'ia-atendimento': { rotulo: 'IA do assistente', pode: com('whatsapp') },
  configuracoes: { rotulo: 'Configurações', pode: sempre },
  conta: { rotulo: 'Minha conta', pode: sempre },
};

export const pode = (s: SessaoRito, tela: SecaoDestino) => TELAS[tela].pode(s);

export interface ItemMenu {
  chave: string;
  rotulo: string;
  /** telas do item, na ordem das abas (só as que a pessoa vê) */
  telas: SecaoDestino[];
  /** item que abre um quadro */
  quadro?: number;
  /** o ícone desse quadro (lib/icones-quadro.ts) */
  icone?: IconeQuadro;
}
export type ChaveSecao = 'escritorio' | 'controladoria' | 'comercial' | 'operacional' | 'financeiro' | 'administrativo';
export interface SecaoMenu { chave: ChaveSecao; rotulo: string; itens: ItemMenu[] }
export interface Menu { topo: ItemMenu[]; secoes: SecaoMenu[]; base: ItemMenu[] }
export type QuadroDoMenu = QuadroComIcone;

const item = (chave: string, rotulo: string, ...telas: SecaoDestino[]): ItemMenu => ({ chave, rotulo, telas });

const TOPO: ItemMenu[] = [
  item('home', 'Home', 'radar'),
  item('dashboards', 'Dashboards', 'relatorios', 'paineis', 'jurimetria', 'campanhas'),
  item('agenda', 'Agenda', 'agenda'),
  item('prazos', 'Prazos e tarefas', 'prazos', 'tarefas'),
];
const BASE: ItemMenu[] = [item('configuracoes', 'Configurações', 'configuracoes')];

// `quadros` marca onde entram os quadros daquele(s) setor(es)
const SECOES: Array<{ chave: ChaveSecao; rotulo: string; itens: Array<ItemMenu | { quadros: string[] }> }> = [
  { chave: 'escritorio', rotulo: 'Escritório', itens: [
    item('clientes', 'Clientes', 'clientes'),
    item('processos', 'Processos', 'processos', 'bases'),
    item('documentos', 'Documentos e peças', 'documentos', 'pecas', 'modelos'),
    item('chat', 'Chat interno', 'chat'),
  ] },
  { chave: 'controladoria', rotulo: 'Controladoria', itens: [
    item('publicacoes', 'Publicações', 'intimacoes'),
    { quadros: ['controladoria'] },
  ] },
  { chave: 'comercial', rotulo: 'Comercial', itens: [
    item('atendimento', 'Atendimento', 'whatsapp', 'mensagens-automaticas', 'assistente', 'contatos'),
    { quadros: ['comercial'] },
  ] },
  { chave: 'operacional', rotulo: 'Operacional', itens: [
    { quadros: ['operacional', 'juridico'] },
    item('jurisprudencia', 'Jurisprudência', 'jurisprudencia'),
  ] },
  { chave: 'financeiro', rotulo: 'Financeiro', itens: [
    item('financeiro', 'Visão geral', 'financeiro'),
    item('contratos', 'Contratos e honorários', 'honorarios'),
  ] },
  { chave: 'administrativo', rotulo: 'Administrativo', itens: [
    item('usuarios', 'Gerenciar usuários', 'equipes', 'equipe', 'cargos', 'auditoria'),
    item('quadros', 'Quadros e automações', 'quadros'),
    item('integracoes', 'Integrações', 'integracoes'),
    item('ia', 'Inteligência artificial', 'agentes', 'ia-assistente', 'ia-atendimento'),
  ] },
];

const soPermitidas = (s: SessaoRito) => (i: ItemMenu): ItemMenu[] => {
  const telas = i.telas.filter((t) => pode(s, t));
  return telas.length ? [{ ...i, telas }] : [];
};

/** O menu desta pessoa. `quadros` já vem da API só com os que ela pode ver. */
export function montarMenu(s: SessaoRito, quadros: QuadroDoMenu[]): Menu {
  const permitir = soPermitidas(s);
  const meus = pode(s, 'procedimentos') ? quadros : [];
  const icones = iconesDosQuadros(meus);
  const secoes = SECOES.map((sec) => ({
    chave: sec.chave,
    rotulo: sec.rotulo,
    itens: sec.itens.flatMap((i) => ('quadros' in i
      ? meus.filter((q) => i.quadros.includes(q.setor))
        .map((q): ItemMenu => ({ chave: `quadro-${q.id}`, rotulo: q.nome, telas: ['procedimentos'], quadro: q.id, icone: icones.get(q.id) }))
      : permitir(i))),
  })).filter((sec) => sec.itens.length > 0);
  return { topo: TOPO.flatMap(permitir), secoes, base: BASE.flatMap(permitir) };
}

export const itensDoMenu = (m: Menu) => [...m.topo, ...m.secoes.flatMap((s) => s.itens), ...m.base];

/** telas que não são item nem aba: a qual item elas pertencem */
const PERTENCE: Partial<Record<SecaoDestino, SecaoDestino>> = {
  peticoes: 'pecas', drive: 'documentos', horas: 'financeiro',
  // repetiam a Visão geral: abrem nela, já filtrada
  recebimentos: 'financeiro', despesas: 'financeiro', faturamento: 'financeiro',
  conexoes: 'integracoes', pedagio: 'configuracoes', 'atendimento-whatsapp': 'whatsapp',
};
/** a aba que fica marcada quando a tela aberta é esta */
export const abaDaTela = (tela: SecaoDestino): SecaoDestino => PERTENCE[tela] ?? tela;

/** o item do menu que fica marcado; para quadros, o do quadro aberto (sem escolha, o primeiro) */
export function itemDaTela(menu: Menu, tela: SecaoDestino, quadroAtual = 0): ItemMenu | null {
  const itens = itensDoMenu(menu);
  if (tela === 'procedimentos') {
    return itens.find((i) => i.quadro === quadroAtual) ?? itens.find((i) => i.quadro !== undefined) ?? null;
  }
  const aba = abaDaTela(tela);
  return itens.find((i) => i.telas.includes(aba)) ?? null;
}

const ORDEM_DE_QUEDA: SecaoDestino[] = [
  ...TOPO, ...SECOES.flatMap((s) => s.itens.filter((i): i is ItemMenu => !('quadros' in i))), ...BASE,
].flatMap((i) => i.telas);

/** A tela que abre de fato: a pedida; sem acesso, outra aba do mesmo item; senão a primeira que a pessoa vê. */
export function telaPermitida(s: SessaoRito, pedida: SecaoDestino): SecaoDestino {
  // Horas escondidas: o endereço antigo cai no Financeiro, sem mudar de endereço
  if (pode(s, pedida) || (pedida === 'horas' && pode(s, 'financeiro'))) return pedida;
  const aba = abaDaTela(pedida);
  const todos = [...TOPO, ...SECOES.flatMap((x) => x.itens.filter((i): i is ItemMenu => !('quadros' in i))), ...BASE];
  const irma = todos.find((i) => i.telas.includes(aba))?.telas.find((t) => pode(s, t));
  return irma ?? ORDEM_DE_QUEDA.find((t) => pode(s, t)) ?? 'configuracoes';
}

/** "#prazos", "#/processos", "#integracoes?google=ok" → a tela; endereço que não é tela → null */
export function telaDoEndereco(hash: string): SecaoDestino | null {
  const nome = hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  return Object.hasOwn(TELAS, nome) ? (nome as SecaoDestino) : null;
}

// ---------------------------------------------------------------- caixinhas de pendência
export interface Caixinha { n: number; urgente: boolean; titulo: string }
/** null = ainda carregando ou a busca falhou: nesse caso não aparece número nenhum (nunca "0") */
export interface Pendencias {
  prazos: { urgentes: number; proximos: number } | null;
  publicacoes: number | null;
  atendimento: number | null;
  chat: number | null;
}
export const SEM_PENDENCIAS: Pendencias = { prazos: null, publicacoes: null, atendimento: null, chat: null };

/** vencimentos em "AAAA-MM-DD": atrasados ou de hoje, e os dos próximos 7 dias */
export function contarPrazos(prazos: Array<{ vencimento: string }>, hoje: string): { urgentes: number; proximos: number } {
  const limite = new Date(Date.parse(`${hoje}T12:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
  const venc = prazos.map((p) => p.vencimento.slice(0, 10));
  return { urgentes: venc.filter((v) => v <= hoje).length, proximos: venc.filter((v) => v > hoje && v <= limite).length };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** caixinhas por item do menu. Vermelha só para prazo atrasado ou que vence hoje. */
export function caixinhas(s: SessaoRito, p: Pendencias): Record<string, Caixinha> {
  const out: Record<string, Caixinha> = {};
  const por = (chave: string, n: number | null, titulo: (n: number) => string, urgente = false) => {
    if (n) out[chave] = { n, urgente, titulo: titulo(n) };
  };
  if (p.prazos && pode(s, 'prazos')) {
    if (p.prazos.urgentes) por('prazos', p.prazos.urgentes, (n) => plural(n, 'prazo atrasado ou vencendo hoje', 'prazos atrasados ou vencendo hoje'), true);
    else por('prazos', p.prazos.proximos, (n) => plural(n, 'prazo nos próximos 7 dias', 'prazos nos próximos 7 dias'));
  }
  if (pode(s, 'intimacoes')) por('publicacoes', p.publicacoes, (n) => plural(n, 'publicação não lida', 'publicações não lidas'));
  if (pode(s, 'whatsapp')) por('atendimento', p.atendimento, (n) => plural(n, 'conversa esperando resposta', 'conversas esperando resposta'));
  if (pode(s, 'chat')) por('chat', p.chat, (n) => plural(n, 'mensagem não lida', 'mensagens não lidas'));
  return out;
}

/** seção recolhida com a tela aberta dentro: o cabeçalho dela é que fica marcado */
export const secaoTemItem = (secao: SecaoMenu, chave: string | null) => secao.itens.some((i) => i.chave === chave);

/** caixinha de uma seção recolhida: o que está escondido nela não some */
export function caixinhaDaSecao(secao: SecaoMenu, cx: Record<string, Caixinha>): Caixinha | null {
  const dentro = secao.itens.map((i) => cx[i.chave]).filter(Boolean);
  if (!dentro.length) return null;
  const n = dentro.reduce((t, c) => t + c.n, 0);
  return { n, urgente: dentro.some((c) => c.urgente), titulo: dentro.map((c) => c.titulo).join(' · ') };
}
