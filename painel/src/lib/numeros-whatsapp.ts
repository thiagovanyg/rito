// Regras das telas de números do WhatsApp (etapa 6), separadas da tela para poderem ser testadas.
import { semAcento } from './busca.ts';

export type SituacaoQr = 'desconectado' | 'aguardando_qr' | 'conectando' | 'conectado';
/** o que a consulta do QR Code devolve (só para a própria pessoa) */
export interface RespostaQr { situacao: SituacaoQr; conectado: boolean; erro: string | null; qr_png: string | null; qr_expira_em: string | null; aviso?: string | null; numero?: string | null; preso?: string | null }

/** O número que entrou, legível: "+55 92 98100-0011". Outros países e formatos saem só com o +. */
export function telefoneNaTela(numero: string | null | undefined): string {
  const d = String(numero || '').replace(/\D/g, '');
  if (!d) return 'não informado';
  const br = d.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return br ? `+55 ${br[1]} ${br[2]}-${br[3]}` : `+${d}`;
}

/** nome sugerido para o próximo número da própria pessoa, sem repetir um que já existe */
export function nomeSugeridoDoMeu(primeiroNome: string, existentes: string[]): string {
  const usado = new Set(existentes.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i++) {
    const nome = i === 1 ? `WhatsApp de ${primeiroNome}` : `WhatsApp ${i} de ${primeiroNome}`;
    if (!usado.has(nome.toLowerCase())) return nome;
  }
}

// ---------- cartão de um número: texto, cor e botão conforme a situação ----------
export interface NumeroNaTela { ativo: boolean; conectado: boolean | null; provedor: string; principal?: boolean; situacao?: SituacaoQr; motivo?: string | null }
export type AcaoNumero = 'desconectar' | 'mostrar-qr' | 'conectar' | 'reativar' | null;
export interface Cartao { texto: string | null; tom: 'ok' | 'alerta' | 'urgente' | 'suave'; acao: AcaoNumero; motivo: string | null; nota: string | null }

export const AVISO_NAO_LIBERADO = 'A conexão por QR Code ainda não está liberada';

export function situacaoDoCartao(n: NumeroNaTela, liberado: boolean): Cartao {
  const c = (texto: string | null, tom: Cartao['tom'], acao: AcaoNumero, motivo: string | null = null, nota: string | null = null): Cartao => ({ texto, tom, acao, motivo, nota });
  const qr = n.provedor === 'baileys';
  // conectado null: número pessoal de outra pessoa, do qual só se sabe que existe
  if (!n.ativo) return c('Desativado', 'suave', n.conectado === null || (qr && !liberado) ? null : 'reativar');
  if (n.conectado === null) return c(null, 'suave', null);
  if (n.principal) return c(n.conectado ? 'Conectado' : 'Desconectado', n.conectado ? 'ok' : 'urgente', null, null, 'conecta em Integrações › WhatsApp');
  if (!qr) return n.conectado ? c('Conectado', 'ok', null) : c('Desconectado', 'urgente', 'conectar');
  if (!liberado) return c('Desconectado', 'urgente', 'desconectar', null, AVISO_NAO_LIBERADO);
  switch (n.situacao) {
    case 'conectado': return c('Conectado', 'ok', 'desconectar');
    case 'conectando': return c('Conectando…', 'alerta', null);
    case 'aguardando_qr': return c('Aguardando a leitura do QR Code', 'alerta', 'mostrar-qr');
    default: return c('Desconectado', 'urgente', 'conectar', n.motivo ?? null);
  }
}

// ---------- QR Code: contagem e consulta ----------
export function segundosRestantes(expiraEm: string | null | undefined, agora: number): number | null {
  const fim = expiraEm ? Date.parse(expiraEm) : NaN;
  return Number.isNaN(fim) ? null : Math.max(0, Math.ceil((fim - agora) / 1000));
}

export interface PassoQr { falhas: number; parar: boolean; fim: 'conectado' | 'erro' | null; erro: string | null; aviso: string | null }
export const FALHAS_PARA_AVISAR = 3;

/** O que fazer depois de cada consulta: a resposta, ou a falha (status 0 = sem rede). Recusa do servidor para; rede insiste. */
export function passoDaConsulta(falhas: number, r: RespostaQr | null, falha?: { status: number; mensagem: string }): PassoQr {
  const passo = (x: Partial<PassoQr>): PassoQr => ({ falhas: 0, parar: false, fim: null, erro: null, aviso: null, ...x });
  if (r) {
    if (r.conectado || r.situacao === 'conectado') return passo({ parar: true, fim: 'conectado' });
    if (r.situacao === 'desconectado') return passo({ parar: true, fim: 'erro', erro: r.erro || 'A ligação parou antes de terminar. Gere outro QR Code.' });
    return passo({}); // aguardando o QR, ou "conectando": não é erro
  }
  if (falha && falha.status >= 400 && falha.status < 500) return passo({ parar: true, fim: 'erro', erro: falha.mensagem });
  const n = falhas + 1;
  return passo({ falhas: n, aviso: n >= FALHAS_PARA_AVISAR ? 'Sem resposta do Rito. Continuo tentando: confira a internet.' : null });
}

// ---------- seletor de número ----------
export interface NumeroDoSeletor { id: number; nome: string; ativo: boolean; conectado: boolean | null; situacao?: SituacaoQr; funcao?: string; meu?: boolean; principal?: boolean }
export type EscolhaNumero = 'todos' | 'meu' | number;
export interface ItemSeletor { id: EscolhaNumero; rotulo: string; pessoal: boolean; situacao: string | null; ligado: boolean | null; aguardando: number }

export const meuPessoal = (n: { funcao?: string; meu?: boolean }) => n.funcao === 'pessoal' && !!n.meu;

/** Todos, o próprio pessoal, a Organização e os demais, cada um com a situação e quantas esperam resposta. */
export function itensDoSeletor(numeros: NumeroDoSeletor[], porNumero: Array<{ numero_id: number | null; aguardando: number }>, convite: boolean): ItemSeletor[] {
  const espera = new Map(porNumero.map((x) => [x.numero_id, x.aguardando]));
  const meus = numeros.filter(meuPessoal);
  const item = (n: NumeroDoSeletor, rotulo = n.nome): ItemSeletor => {
    const ligado = !n.ativo ? false : n.conectado;
    return { id: n.id, rotulo, pessoal: meuPessoal(n), ligado, situacao: !n.ativo ? 'desativado' : n.conectado === null ? null : n.conectado ? 'conectado' : 'desconectado', aguardando: espera.get(n.id) ?? 0 };
  };
  const todos: ItemSeletor = { id: 'todos', rotulo: 'Todos', pessoal: false, ligado: null, situacao: null, aguardando: porNumero.reduce((s, x) => s + x.aguardando, 0) };
  const minha = meus.length === 0 && convite ? [{ id: 'meu' as const, rotulo: 'Meu WhatsApp', pessoal: true, ligado: null, situacao: null, aguardando: 0 }] : [];
  return [todos, ...meus.map((n) => item(n, meus.length === 1 ? 'Meu WhatsApp' : n.nome)), ...minha,
    ...numeros.filter((n) => !meuPessoal(n) && n.principal).map((n) => item(n)), ...numeros.filter((n) => !meuPessoal(n) && !n.principal).map((n) => item(n))];
}

/** com um número só e sem convite, o seletor não aparece */
export const mostrarSeletor = (numeros: unknown[], convite: boolean) => numeros.length > 1 || convite;

/** a última escolha guardada no navegador; se o número não existe mais, volta para "Todos" */
export function escolhaValida(guardada: string | null, itens: ItemSeletor[]): EscolhaNumero {
  const achado = itens.find((i) => String(i.id) === guardada);
  return achado ? achado.id : 'todos';
}
export const chaveDaEscolha = (usuarioId: number) => `rito-wa-numero-${usuarioId}`;

// ---------- lista, fixadas e busca ----------
/** fixadas primeiro; dentro de cada grupo vale a ordem que veio do servidor */
export const ordenarComFixadas = <T extends { fixada?: boolean }>(conversas: T[]): T[] => [...conversas].sort((a, b) => Number(!!b.fixada) - Number(!!a.fixada));

/** resposta de uma busca antiga, que chegou atrasada, não vale */
export function criarSequencia() {
  let n = 0;
  return { proxima: () => ++n, atual: (x: number) => x === n };
}

export const BUSCA_NO_SERVIDOR_A_PARTIR_DE = 3;
export const buscaNoServidor = (texto: string) => [...texto.trim()].length >= BUSCA_NO_SERVIDOR_A_PARTIR_DE;

/** o trecho partido em pedaços, para destacar o que foi procurado (como texto, nunca como HTML) */
export function destacar(texto: string, busca: string): Array<{ t: string; achado: boolean }> {
  const q = semAcento(busca).trim();
  if (!q) return [{ t: texto, achado: false }];
  let plano = ''; const origem: number[] = []; let pos = 0;
  for (const letra of texto) {
    const x = semAcento(letra);
    for (let i = 0; i < x.length; i++) origem.push(pos);
    plano += x;
    pos += letra.length;
  }
  origem.push(pos);
  const partes: Array<{ t: string; achado: boolean }> = [];
  let feito = 0;
  for (let i = plano.indexOf(q); i >= 0; i = plano.indexOf(q, i + q.length)) {
    const ini = origem[i]; const fim = origem[i + q.length];
    if (ini < feito) continue;
    if (ini > feito) partes.push({ t: texto.slice(feito, ini), achado: false });
    partes.push({ t: texto.slice(ini, fim), achado: true });
    feito = fim;
  }
  if (feito < texto.length) partes.push({ t: texto.slice(feito), achado: false });
  return partes;
}
