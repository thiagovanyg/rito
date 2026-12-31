// Motor das automações dos quadros: "Quando acontecer X, se Y, então faça Z" (regras em src/automacoes-regras.js).
//
// A fila é a própria tabela automacao_execucoes: quem percebe o acontecimento só ENFILEIRA (rápido, dentro do pedido) e
// a execução roda depois, um passo por vez, gravando o que fez. Falha numa automação não desfaz o que a pessoa fez nem
// atrapalha as outras. Travas contra repetição sem fim: a mesma automação roda no mesmo cartão no máximo 3 vezes em
// 10 minutos e 20 vezes em 24 horas (laço que passa por fora do Rito), e uma cadeia (automação que dispara automação)
// tem no máximo 5 níveis.
// O motor enxerga o escritório inteiro: por isso só configura quem vê todos os processos (src/rotas-automacoes.js), e o
// que ele cria a partir de um processo fica ligado ao processo (mesma restrição de acesso).
// Mensagem recuperada (chegou com o Rito fora do ar): evento.recuperada acompanha a cadeia inteira e o passo de WhatsApp não
// envia. O resto roda normalmente; o webhook avisa o outro sistema com mensagem_recuperada: true.
// O que sai para fora (WhatsApp, webhook) é marcado como feito ANTES de sair: se o sistema cair no meio, não repete.
import crypto from 'node:crypto';
import { naoPessoal, numeroPessoal } from './wa-pessoal.js';
import { fusoAtual, banco, comConta, ctx, foraDoContexto, linha, linhas, query, transacao } from './db.js';
import { data, falha } from './http.js';
import { somarDiasDeTrabalho, hoje, dataValida } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { decifrar, CONTEXTO } from './segredos.js';
import { assinar, postar, validarUrl } from './webhooks.js';
import { validarValor, valorEmTexto, VINCULOS } from './fluxos.js';
import { catalogo, fasesDe, gravar, inserirCard } from './rotas-fluxos.js';
import { automaticasNaHora, chaveTelefone, limiteAutomaticasHora, responder, envioIncerto, AVISO_ENVIO_INCERTO } from './atendimento.js';
import { limiteHoraPadrao } from './wa-numeros.js';
import { provedorDaConta } from './whatsapp.js';
import { cadastrarClienteDoCartao, lerConfigAtivacao, pedirDocumentosDoCartao, textoDaLista } from './ativacao.js';
import { vencimentoAntesDe } from './prazo-cartao.js';
import { levarHonorariosAoProcesso } from './honorarios-do-cartao.js';
import { condicoesAtendidas, preencher, UNIDADES, valorDoModelo } from './automacoes-regras.js';

export const NIVEL_MAX = 5;
export const REPETICAO = { vezes: 3, minutos: 10, porDia: 20 };
const LOTE = 200;
const intervaloWhatsapp = () => { const n = Number(process.env.AUTOMACAO_WA_INTERVALO_S); return Number.isFinite(n) && n >= 0 && process.env.AUTOMACAO_WA_INTERVALO_S !== undefined ? n : 30; };
const PEDIU_PARA_SAIR = '^\\s*(sair|parar|pare|stop|descadastrar|n[aã]o quero (mais )?receber)\\y';

class Adiar extends Error { constructor(segundos, motivo) { super(motivo); this.segundos = segundos; } }

// ---------- entrar na fila ----------
async function enfileirar(a, { cardId = null, alvo = null, evento, nivel = 1, chave = null }) {
  const quem = cardId ? `card:${cardId}` : alvo || 'geral';
  let situacao = 'pendente';
  let erro = null;
  if (nivel > NIVEL_MAX) {
    situacao = 'ignorada';
    erro = `Parada para não entrar em repetição: já eram ${NIVEL_MAX} automações em sequência, uma disparando a outra.`;
  } else if (quem !== 'geral') {
    const { n, dia } = await linha(`SELECT count(*) FILTER (WHERE criado_em > now() - make_interval(mins => $3))::int AS n, count(*)::int AS dia
      FROM automacao_execucoes WHERE automacao_id = $1 AND alvo = $2 AND situacao <> 'ignorada' AND criado_em > now() - interval '24 hours'`,
    [a.id, quem, REPETICAO.minutos]);
    if (n >= REPETICAO.vezes) {
      situacao = 'ignorada';
      erro = `Parada para não entrar em repetição: já rodou ${REPETICAO.vezes} vezes neste caso nos últimos ${REPETICAO.minutos} minutos.`;
    } else if (dia >= REPETICAO.porDia) {
      situacao = 'ignorada';
      erro = `Parada para não entrar em repetição: já rodou ${REPETICAO.porDia} vezes neste caso nas últimas 24 horas.`;
    }
  }
  const r = await linha(`INSERT INTO automacao_execucoes (automacao_id, card_id, evento, acoes, alvo, chave, nivel, situacao, erro, terminou_em)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $8 = 'ignorada' THEN now() END)
    ON CONFLICT (conta_id, automacao_id, chave) WHERE chave IS NOT NULL DO NOTHING RETURNING id`,
  [a.id, cardId, JSON.stringify(evento), JSON.stringify(a.acoes), quem, chave, Math.min(nivel, NIVEL_MAX + 1), situacao, erro]);
  return r && situacao === 'pendente' ? 1 : 0;
}

// de uma mudança no cartão, o que aconteceu (no vocabulário dos gatilhos)
function sinaisDe(mudancas) {
  const sinais = [];
  const campos = new Map(); // card → { fluxo_id, chaves }
  for (const m of mudancas) {
    const base = { card_id: m.card_id, fluxo_id: m.fluxo_id };
    if (m.tipo === 'criado') {
      sinais.push({ ...base, tipo: 'card_criado', fase_id: m.dados?.fase_id, origem: m.dados?.origem || (m.automacao_id ? 'automacao' : 'manual') });
      sinais.push({ ...base, tipo: 'entrou_fase', fase_id: m.dados?.fase_id });
    } else if (m.tipo === 'moveu') {
      sinais.push({ ...base, tipo: 'saiu_fase', fase_id: m.dados?.de_fase_id });
      sinais.push({ ...base, tipo: 'entrou_fase', fase_id: m.dados?.para_fase_id });
    } else if (m.tipo === 'fluxo') {
      sinais.push({ ...base, fluxo_id: m.dados?.de_fluxo_id, tipo: 'saiu_fase', fase_id: m.dados?.de_fase_id });
      sinais.push({ ...base, fluxo_id: m.dados?.para_fluxo_id, tipo: 'entrou_fase', fase_id: m.dados?.para_fase_id });
    } else if (m.tipo === 'campo' && m.dados?.chave) {
      const k = `${m.card_id}:${m.fluxo_id}`;
      if (!campos.has(k)) campos.set(k, { ...base, tipo: 'campo_atualizado', chaves: new Set() });
      campos.get(k).chaves.add(m.dados.chave);
    }
  }
  return [...sinais, ...campos.values()];
}

function casa(g, s) {
  if (g.tipo !== s.tipo) return false;
  if (g.tipo === 'card_criado') return (!g.fase_id || g.fase_id === s.fase_id) && (!g.origem || g.origem === s.origem);
  if (g.tipo === 'entrou_fase' || g.tipo === 'saiu_fase') return g.fase_id === s.fase_id;
  if (g.tipo === 'campo_atualizado') {
    return g.modo === 'todos' ? g.campos.every((c) => s.chaves.has(c)) : g.campos.some((c) => s.chaves.has(c));
  }
  return false;
}

const ativasDoTipo = (tipo) => linhas(`SELECT id, fluxo_id, gatilho, acoes FROM automacoes WHERE ativa AND gatilho->>'tipo' = $1 ORDER BY id`, [tipo]);

/** Dentro de comConta: enfileira as automações que combinam com essas mudanças. Devolve quantas entraram. */
export async function enfileirarMudancas(mudancas, { nivel = 1, recuperada = false } = {}) {
  const sinais = sinaisDe(mudancas || []);
  if (!sinais.length) return 0;
  const fluxos = [...new Set(sinais.map((s) => s.fluxo_id).filter(Boolean))];
  const autos = await linhas('SELECT id, fluxo_id, gatilho, acoes FROM automacoes WHERE ativa AND fluxo_id = ANY($1::int[]) ORDER BY id', [fluxos]);
  let n = 0;
  for (const a of autos) {
    const feitos = new Set();
    for (const s of sinais) {
      if (s.fluxo_id !== a.fluxo_id || feitos.has(s.card_id) || !casa(a.gatilho, s)) continue;
      feitos.add(s.card_id);
      n += await enfileirar(a, { cardId: s.card_id, evento: { tipo: s.tipo, ...(recuperada ? { recuperada } : {}) }, nivel });
    }
  }
  return n;
}

export async function aoMudarCard(mudancas, { recuperada = false } = {}) {
  if (await enfileirarMudancas(mudancas, { recuperada })) despertar(ctx().contaId);
}

/** Mensagem nova no WhatsApp (chamado por src/atendimento.js, dentro de comConta). Só identificadores vão para a fila. */
export async function aoReceberMensagem({ conversa, mensagemId, recuperada = false }) {
  if (conversa.canal && conversa.canal !== 'whatsapp') return;
  if (await numeroPessoal(conversa.numero_id)) return; // número pessoal não aciona automação
  const autos = (await ativasDoTipo('whatsapp_recebida')).filter((a) => !a.gatilho.numero_id || a.gatilho.numero_id === conversa.numero_id);
  let n = 0;
  for (const a of autos) {
    const cards = await linhas(`SELECT id FROM cards WHERE fluxo_id = $1 AND NOT arquivado
      AND (conversa_id = $2 OR ($3::int IS NOT NULL AND cliente_id = $3) OR ($4::int IS NOT NULL AND lead_id = $4)) ORDER BY id DESC LIMIT 5`,
    [a.fluxo_id, conversa.id, conversa.cliente_id, conversa.lead_id ?? null]);
    for (const c of cards.length ? cards : [{ id: null }]) {
      n += await enfileirar(a, { cardId: c.id, alvo: `conversa:${conversa.id}`, evento: { tipo: 'whatsapp_recebida', conversa_id: conversa.id, mensagem_id: mensagemId, ...(recuperada ? { recuperada } : {}) } });
    }
  }
  if (n) despertar(ctx().contaId);
}

/** Contrato assinado no ZapSign (chamado por src/zapsign.js, dentro de comConta): dispara "Um contrato é assinado". */
export async function aoAssinarContrato({ cardId }) {
  const card = await linha('SELECT id, fluxo_id, fase_id FROM cards WHERE id = $1', [cardId]);
  if (!card) return 0;
  let n = 0;
  for (const a of await ativasDoTipo('documento_assinado')) {
    if (a.fluxo_id !== card.fluxo_id || (a.gatilho.fase_id && a.gatilho.fase_id !== card.fase_id)) continue;
    n += await enfileirar(a, { cardId: card.id, evento: { tipo: 'documento_assinado' } });
  }
  if (n) despertar(ctx().contaId);
  return n;
}

/** Preenche campos do cartão pelo sistema (ZapSign, CRM), com histórico e aviso às automações. Chaves que não existem são ignoradas. */
export async function gravarCamposDoSistema(cardId, valores) {
  const cat = await catalogo();
  const mudancas = [];
  await transacao(async () => {
    const card = await lerCard(cardId, { travar: true });
    for (const [chave, bruto] of Object.entries(valores)) {
      const campo = cat.porChave.get(chave);
      if (!campo?.ativo || bruto === undefined) continue;
      let valor;
      try { valor = bruto === null ? null : valorParaCampo(campo, bruto); } catch (e) { if (e.status) continue; throw e; }
      const antes = card.valores[chave] ?? null;
      if (JSON.stringify(antes) === JSON.stringify(valor)) continue;
      const novos = { ...card.valores };
      if (valor === null) delete novos[chave]; else novos[chave] = valor;
      card.valores = novos;
      await gravar(card.id, { valores: novos });
      await registrar(mudancas, card, 'campo', null, { de: valorEmTexto(antes), para: valorEmTexto(valor), dados: { chave, rotulo: campo.rotulo } });
    }
  });
  await aoMudarCard(mudancas);
}

/** Intimações novas (chamado por src/intimacoes.js, dentro de comConta). */
export async function aoChegarIntimacao(intimacoes, { oabId = null } = {}) {
  const autos = (await ativasDoTipo('intimacao_nova')).filter((a) => !a.gatilho.oab_id || a.gatilho.oab_id === oabId);
  let n = 0;
  for (const a of autos) {
    for (const i of intimacoes) {
      const cards = i.processo_id ? await linhas('SELECT id FROM cards WHERE fluxo_id = $1 AND processo_id = $2 AND NOT arquivado ORDER BY id DESC LIMIT 5',
        [a.fluxo_id, i.processo_id]) : [];
      for (const c of cards.length ? cards : [{ id: null }]) {
        n += await enfileirar(a, { cardId: c.id, alvo: `intimacao:${i.id}`, chave: `intimacao:${i.id}:${c.id || 0}`, evento: { tipo: 'intimacao_nova', intimacao_id: i.id } });
      }
    }
  }
  if (n) despertar(ctx().contaId);
}

// ---------- o que a execução enxerga ----------
export async function lerCard(id, { travar = false } = {}) {
  return linha(`SELECT c.*, c.prazo::text AS prazo, f.nome AS fluxo_nome, f.ativo AS fluxo_ativo, fa.nome AS fase_nome,
      ((c.entrou_na_fase_em AT TIME ZONE '${fusoAtual().replace(/'/g, '')}')::date + fa.prazo_dias)::text AS vence_na_fase_em,
      r.nome AS responsavel_nome, cl.nome AS cliente_nome, cv.nome AS contato_nome, cv.numero AS contato_numero
    FROM cards c JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
    LEFT JOIN usuarios r ON r.id = c.responsavel_id LEFT JOIN clientes cl ON cl.id = c.cliente_id
    -- conversa de número pessoal: a automação sabe só o que está no próprio cartão
    LEFT JOIN wa_conversas cv ON cv.id = c.conversa_id AND cv.excluida_em IS NULL AND ${naoPessoal('cv')}
    WHERE c.id = $1${travar ? ' FOR UPDATE OF c' : ''}`, [id]);
}

export async function ambiente(evento, card) {
  const cat = await catalogo();
  const membros = new Map((await linhas('SELECT id, nome FROM usuarios WHERE conta_id = conta_atual() AND ativo ORDER BY id')).map((x) => [x.id, x.nome]));
  const extra = {};
  if (evento?.mensagem_id) {
    Object.assign(extra, await linha(`SELECT m.texto, cv.nome AS contato_nome, cv.numero AS contato_telefone, cv.cliente_id, cv.lead_id, cl.nome AS cliente_nome
      FROM wa_mensagens m JOIN wa_conversas cv ON cv.id = m.conversa_id LEFT JOIN clientes cl ON cl.id = cv.cliente_id WHERE m.id = $1 AND cv.excluida_em IS NULL`, [evento.mensagem_id]));
    extra.conversa_id = evento.conversa_id;
  }
  if (evento?.intimacao_id) {
    Object.assign(extra, await linha(`SELECT coalesce(p.numero_cnj, i.numero_cnj) AS processo, i.processo_id, i.sigla_tribunal AS tribunal,
        i.tipo_documento AS tipo_intimacao, i.data_publicacao::text AS data_publicacao
      FROM intimacoes i LEFT JOIN processos p ON p.id = i.processo_id WHERE i.id = $1`, [evento.intimacao_id]));
  }

  const resolver = (nome) => {
    const t = (valor, tipo = 'texto_curto') => ({ valor: valor ?? '', tipo });
    switch (nome) {
      case 'hoje': return t(hoje(), 'data');
      case 'card.titulo': return t(card?.titulo);
      case 'card.fase': return t(card?.fase_nome);
      case 'card.responsavel': return t(card?.responsavel_nome);
      case 'card.prazo': return t(card ? card.prazo || card.vence_na_fase_em : '', 'data');
      case 'card.id': return t(card?.id);
      case 'cliente.nome': return t(card?.cliente_nome || extra.cliente_nome);
      case 'contato.nome': return t(extra.contato_nome || card?.contato_nome);
      case 'contato.telefone': return t(extra.contato_telefone || card?.contato_numero, 'telefone');
      case 'mensagem.texto': return t(extra.texto);
      case 'intimacao.processo': return t(extra.processo);
      case 'intimacao.tribunal': return t(extra.tribunal);
      case 'intimacao.tipo': return t(extra.tipo_intimacao);
      case 'intimacao.data': return t(extra.data_publicacao, 'data');
      default: {
        const campo = nome.startsWith('campo.') ? cat.porChave.get(nome.slice(6)) : null;
        if (!campo) return t('');
        const v = card?.valores?.[campo.chave];
        if (campo.tipo === 'responsavel') return t(membros.get(v));
        if (campo.tipo === 'vinculo_cliente') return t(v ? card.cliente_nome : '');
        if (VINCULOS[campo.tipo] || campo.tipo === 'arquivo') return t('');
        return t(v, campo.tipo);
      }
    }
  };
  const obter = (campo) => {
    if (campo === 'titulo') return { valor: card?.titulo, tipo: 'texto_curto' };
    if (campo === 'fase_id') return { valor: card?.fase_id, tipo: 'numero' };
    if (campo === 'responsavel_id') return { valor: card?.responsavel_id, tipo: 'responsavel' };
    if (campo === 'tags') return { valor: card?.tags || [], tipo: 'tag' };
    if (campo === 'prazo') return { valor: card ? card.prazo || card.vence_na_fase_em : null, tipo: 'data' };
    const def = cat.porChave.get(campo);
    return { valor: card?.valores?.[campo], tipo: def?.tipo || 'texto_curto' };
  };
  return { cat, membros, extra, card, resolver, obter };
}

// ---------- passos ----------
async function registrar(mudancas, card, tipo, automacaoId, { de = null, para = null, dados = null, fluxoId = card.fluxo_id } = {}) {
  await query('INSERT INTO card_eventos (card_id, tipo, de, para, dados, automacao_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [card.id, tipo, de, para, dados ? JSON.stringify(dados) : null, automacaoId]);
  mudancas.push({ tipo, card_id: card.id, fluxo_id: fluxoId, de, para, dados, automacao_id: automacaoId });
}

const precisaCartao = (amb) => { if (!amb.card) falha(409, 'Não há cartão para este passo (use antes "Criar um cartão").'); return amb.card; };

async function faseAtiva(fluxoId, faseId) {
  const fases = (await fasesDe(fluxoId)).filter((f) => f.ativo);
  const fase = faseId ? fases.find((f) => f.id === faseId) : fases[0];
  if (!fase) falha(409, 'A fase de destino não existe mais (ou está desativada).');
  return fase;
}

async function fluxoAtivo(id) {
  const f = await linha('SELECT id, nome, ativo FROM fluxos WHERE id = $1', [id]);
  if (!f?.ativo) falha(409, 'O quadro de destino não existe mais (ou está desativado).');
  return f;
}

function valorParaCampo(campo, bruto) {
  if (['lista_verificacao', 'checklist_horizontal', 'tag'].includes(campo.tipo) && typeof bruto === 'string') {
    return validarValor(campo, bruto.split('|').map((x) => x.trim()).filter(Boolean));
  }
  if (campo.tipo === 'declaracao' && typeof bruto === 'string') return validarValor(campo, bruto === '' ? null : /^(sim|s|1|true|x)$/i.test(bruto));
  if (campo.tipo === 'moeda') return validarValor(campo, bruto);
  return validarValor(campo, typeof bruto === 'number' && campo.tipo !== 'numero' ? String(bruto) : bruto);
}

async function gravarCampo(amb, campo, valor, automacaoId, mudancas) {
  const card = await lerCard(amb.card.id, { travar: true });
  if (!campo.ativo && valor !== null) falha(409, `O campo "${campo.rotulo}" está desativado.`);
  const antes = card.valores[campo.chave] ?? null;
  if (JSON.stringify(antes) === JSON.stringify(valor)) return false;
  const valores = { ...card.valores };
  if (valor === null) delete valores[campo.chave]; else valores[campo.chave] = valor;
  await gravar(card.id, { valores });
  await registrar(mudancas, card, 'campo', automacaoId, { de: valorEmTexto(antes), para: valorEmTexto(valor), dados: { chave: campo.chave, rotulo: campo.rotulo } });
  return true;
}

async function colunaDoCard(amb, coluna, valor, automacaoId, mudancas) {
  const card = await lerCard(amb.card.id, { travar: true });
  if (JSON.stringify(card[coluna] ?? null) === JSON.stringify(valor ?? null)) return false;
  await gravar(card.id, { [coluna]: valor }, [], { automacao: true });
  await registrar(mudancas, card, 'campo', automacaoId, { de: valorEmTexto(card[coluna]), para: valorEmTexto(valor), dados: { campo: coluna } });
  return true;
}

/**
 * Liga o cliente ou o caso ao cartão e preenche junto os campos desse tipo que estão vazios: um campo "Cliente"
 * obrigatório no formulário não pode prender o cartão que já tem o cliente. O que alguém já escolheu fica como está.
 */
async function ligarAoCartao(card, tipo, rotulo, id, [de, para], amb, au, mudancas) {
  const coluna = VINCULOS[tipo];
  const campos = amb.cat.campos.filter((c) => c.ativo && c.tipo === tipo && !card.valores[c.chave]);
  if (card[coluna] === id && !campos.length) return;
  card.valores = { ...card.valores, ...Object.fromEntries(campos.map((c) => [c.chave, id])) };
  await gravar(card.id, { [coluna]: id, valores: card.valores });
  const linhas = campos.length ? campos.map((c) => ({ chave: c.chave, rotulo: c.rotulo })) : [{ campo: coluna, rotulo }];
  for (const dados of linhas) await registrar(mudancas, card, 'campo', au.id, { de, para, dados });
}

// tarefa e compromisso internos: o recesso forense não conta (ver somarDiasDeTrabalho)
const diaUtilDaqui = async (dias) => somarDiasDeTrabalho(hoje(), dias, (await lerAjustes()).feriados);

const PASSOS = {
  async mover(a, amb, au) {
    precisaCartao(amb);
    const card = await lerCard(amb.card.id, { travar: true });
    const destino = (await fasesDe(card.fluxo_id)).find((f) => f.id === a.fase_id && f.ativo);
    if (!destino) falha(409, 'A fase de destino não é do quadro onde o cartão está (ou foi desativada).');
    if (destino.id === card.fase_id) return { texto: `O cartão já estava em "${destino.nome}".` };
    const mudancas = [];
    await gravar(card.id, { fase_id: destino.id, motivo_perda: null }, ['entrou_na_fase_em = now()']);
    await registrar(mudancas, card, 'moveu', au.id, { de: card.fase_nome, para: destino.nome, dados: { de_fase_id: card.fase_id, para_fase_id: destino.id } });
    return { texto: `Moveu o cartão para "${destino.nome}".`, mudancas };
  },

  async enviar(a, amb, au) {
    precisaCartao(amb);
    const card = await lerCard(amb.card.id, { travar: true });
    const destino = await fluxoAtivo(a.fluxo_id);
    if (destino.id === card.fluxo_id) return { texto: `O cartão já estava no quadro "${destino.nome}".` };
    const fase = await faseAtiva(destino.id, a.fase_id);
    const mudancas = [];
    await gravar(card.id, { fluxo_id: destino.id, fase_id: fase.id, motivo_perda: null }, ['entrou_na_fase_em = now()']);
    await registrar(mudancas, card, 'fluxo', au.id, { de: card.fluxo_nome, para: destino.nome, fluxoId: destino.id,
      dados: { de_fluxo_id: card.fluxo_id, de_fase_id: card.fase_id, para_fluxo_id: destino.id, para_fase_id: fase.id } });
    return { texto: `Enviou o cartão para o quadro "${destino.nome}", fase "${fase.nome}".`, mudancas };
  },

  async atualizar_campo(a, amb, au) {
    precisaCartao(amb);
    const bruto = valorDoModelo(a.valor, amb.resolver);
    const mudancas = [];
    if (a.campo === 'titulo') {
      const titulo = String(bruto).trim().slice(0, 200);
      if (!titulo) falha(400, 'O título não pode ficar vazio.');
      await colunaDoCard(amb, 'titulo', titulo, au.id, mudancas);
      return { texto: 'Alterou o título do cartão.', mudancas };
    }
    if (a.campo === 'tags') {
      const novas = (Array.isArray(bruto) ? bruto : String(bruto).split(/[|,]/)).map((x) => String(x).trim().slice(0, 40)).filter(Boolean);
      const card = await lerCard(amb.card.id, { travar: true });
      await colunaDoCard(amb, 'tags', [...new Set([...card.tags, ...novas])].slice(0, 20), au.id, mudancas);
      return { texto: 'Acrescentou etiquetas ao cartão.', mudancas };
    }
    if (a.campo === 'prazo') {
      await colunaDoCard(amb, 'prazo', bruto ? data(String(bruto), { campo: 'o prazo' }) : null, au.id, mudancas);
      return { texto: bruto ? 'Definiu o prazo fatal do cartão.' : 'Limpou o prazo fatal do cartão.', mudancas };
    }
    const campo = amb.cat.porChave.get(a.campo);
    if (!campo) falha(409, 'O campo desta ação não existe mais.');
    const mudou = await gravarCampo(amb, campo, valorParaCampo(campo, bruto), au.id, mudancas);
    return { texto: mudou ? `Preencheu o campo "${campo.rotulo}".` : `O campo "${campo.rotulo}" já estava assim.`, mudancas };
  },

  // rodízio: quem recebeu menos cartões desta automação (empate: a ordem da lista)
  async atribuir(a, amb, au) {
    precisaCartao(amb);
    const ativos = a.usuarios.filter((id) => amb.membros.has(id));
    if (!ativos.length) falha(409, 'Ninguém da lista de responsáveis está ativo na equipe.');
    const vezes = new Map((await linhas(`SELECT para, count(*)::int AS n FROM card_eventos WHERE automacao_id = $1 AND tipo = 'campo'
      AND dados->>'campo' = 'responsavel_id' GROUP BY para`, [au.id])).map((x) => [Number(x.para), x.n]));
    const escolhido = ativos.reduce((melhor, id) => ((vezes.get(id) || 0) < (vezes.get(melhor) || 0) ? id : melhor), ativos[0]);
    const card = await lerCard(amb.card.id, { travar: true });
    await gravar(card.id, { responsavel_id: escolhido });
    const mudancas = [];
    // registra mesmo se já era a pessoa: é o que conta o rodízio
    await registrar(mudancas, card, 'campo', au.id, { de: valorEmTexto(card.responsavel_id), para: valorEmTexto(escolhido), dados: { campo: 'responsavel_id' } });
    return { texto: `Responsável: ${amb.membros.get(escolhido)}.`, mudancas };
  },

  async criar_card(a, amb, au) {
    const x = amb.extra;
    const vinculo = (k) => amb.card?.[k] || x[k] || null;
    const fluxo = await fluxoAtivo(a.fluxo_id);
    if (a.so_sem_cartao) {
      if (amb.card?.fluxo_id === fluxo.id) return { texto: 'Já havia um cartão: não criou outro.' };
      const [processo, conversa, cliente, lead] = ['processo_id', 'conversa_id', 'cliente_id', 'lead_id'].map(vinculo);
      // do mesmo processo (ou, sem processo, do mesmo contato); ou um que esta automação já criou a partir deste cartão
      const achado = await linha(`SELECT id FROM cards WHERE fluxo_id = $1 AND NOT arquivado AND (
          CASE WHEN $2::int IS NOT NULL THEN processo_id = $2 ELSE conversa_id = $3::int OR cliente_id = $4::int OR lead_id = $7::int END
          OR id IN (SELECT card_id FROM card_eventos WHERE automacao_id = $5 AND tipo = 'criado' AND dados->>'origem_card_id' = $6))
        ORDER BY id DESC LIMIT 1`, [fluxo.id, processo, conversa, cliente, au.id, amb.card ? String(amb.card.id) : null, lead]);
      if (achado) return { texto: 'O quadro de destino já tinha um cartão deste caso ou contato: não criou outro.', cardId: achado.id };
    }
    const fase = await faseAtiva(fluxo.id, a.fase_id);
    const titulo = preencher(a.titulo, amb.resolver).trim().slice(0, 200) || 'Novo cartão';
    const valores = {};
    const colunas = {};
    for (const item of a.valores) {
      const campo = amb.cat.porChave.get(item.campo);
      if (!campo?.ativo) continue;
      const v = valorParaCampo(campo, valorDoModelo(item.valor, amb.resolver));
      if (v !== null) valores[campo.chave] = v;
    }
    for (const k of ['processo_id', 'conversa_id', 'cliente_id', 'lead_id']) if (vinculo(k)) colunas[k] = vinculo(k);
    const novo = await inserirCard({ ...colunas, fluxo_id: fluxo.id, fase_id: fase.id, titulo, valores });
    const mudancas = [];
    await registrar(mudancas, { id: novo.id, fluxo_id: fluxo.id }, 'criado', au.id, { para: fase.nome, dados: { fluxo_id: fluxo.id, fase_id: fase.id, origem: 'automacao', origem_card_id: amb.card?.id || null } });
    if (colunas.processo_id && amb.card) await levarHonorariosAoProcesso(novo.id); // agora com a origem registrada
    return { texto: `Criou um cartão no quadro "${fluxo.nome}", fase "${fase.nome}".`, mudancas, cardId: novo.id };
  },

  // contrato no ZapSign a partir do modelo cadastrado (src/zapsign.js); o link e a situação voltam para os campos do cartão
  async zapsign_contrato(a, amb) {
    const card = precisaCartao(amb);
    const r = await (await import('./zapsign.js')).gerarContrato(card.id, { usuario: null });
    return { texto: `Gerou o contrato no ZapSign${r.simulado ? ' (simulado)' : ''} e guardou o link no cartão.` };
  },

  // Ativação: cliente e caso saem dos dados do cartão (sem duplicar CPF) e ficam ligados a ele
  async ativar_cliente(a, amb, au) {
    precisaCartao(amb);
    const card = await lerCard(amb.card.id, { travar: true });
    const r = await cadastrarClienteDoCartao(card, await lerConfigAtivacao());
    const mudancas = [];
    await ligarAoCartao(card, 'vinculo_cliente', 'Cliente', r.cliente.id, [card.cliente_nome || null, r.cliente.nome], amb, au, mudancas);
    await ligarAoCartao(card, 'vinculo_caso', 'Caso', r.caso.id, [null, r.caso.titulo], amb, au, mudancas);
    return { texto: `${r.criadoCliente ? 'Cadastrou' : 'Reaproveitou'} o cliente "${r.cliente.nome}"${r.criadoCaso ? ' e abriu o caso' : ' (o caso já existia)'}.`, mudancas };
  },

  // Ativação: lista de documentos do tipo de ação, anotada no cartão (e no campo de texto escolhido, para a mensagem ao cliente)
  async pedir_documentos(a, amb, au) {
    precisaCartao(amb);
    const card = await lerCard(amb.card.id, { travar: true });
    const cfg = await lerConfigAtivacao();
    const r = await pedirDocumentosDoCartao(card, cfg);
    if (!r.nomes.length) return { texto: `Nenhuma lista de documentos cadastrada${r.tipo ? ` para "${r.tipo}"` : ''}: nada a pedir.` };
    const mudancas = [];
    if (r.novos.length) {
      await registrar(mudancas, card, 'campo', au.id, { de: null, para: `${r.novos.length} documento(s) pedido(s)`, dados: { campo: 'documentos_pedidos', rotulo: 'Documentos pedidos' } });
    }
    if (cfg.campo_documentos) await gravarCamposDoSistema(card.id, { [cfg.campo_documentos]: await textoDaLista(card.id) });
    return { texto: `Pediu ${r.novos.length} documento(s) novo(s) (${r.nomes.length} na lista).`, mudancas };
  },

  async criar_tarefa(a, amb, au) {
    const card = amb.card;
    if (a.so_sem_tarefa && card && await linha(`SELECT 1 FROM tarefas WHERE card_id = $1 AND situacao = 'aberta' LIMIT 1`, [card.id])) {
      return { texto: 'O cartão já tem tarefa aberta: não criou outra.' };
    }
    let vencimento = a.prazo_dias_uteis === null ? null : await diaUtilDaqui(a.prazo_dias_uteis);
    let semData = false;
    if (a.data_do_campo) {
      const atual = card && await lerCard(card.id);
      const base = a.data_do_campo === 'prazo' ? atual?.prazo : atual?.valores?.[a.data_do_campo] || atual?.prazo;
      semData = !dataValida(String(base || ''));
      if (semData) vencimento = hoje();
      else {
        vencimento = await vencimentoAntesDe(base, a.dias_antes);
      }
    }
    let responsavel = a.responsavel_id || card?.responsavel_id || null;
    if (responsavel && !amb.membros.has(responsavel)) responsavel = null;
    if (!responsavel && a.sempre_com_responsavel) {
      responsavel = (await linha(`SELECT id FROM usuarios WHERE conta_id = conta_atual() AND papel = 'dono' AND ativo ORDER BY id LIMIT 1`))?.id ?? null;
    }
    const titulo = `${preencher(a.titulo, amb.resolver).trim() || 'Tarefa'}${semData ? ' (SEM DATA DO PRAZO: conferir)' : ''}`.slice(0, 200);
    const descricao = a.descricao ? preencher(a.descricao, amb.resolver).slice(0, 5000) : null;
    const t = await linha(`INSERT INTO tarefas (titulo, descricao, vencimento, responsavel_id, cliente_id, processo_id, card_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [titulo, descricao, vencimento, responsavel, card?.cliente_id || null, card?.processo_id || amb.extra.processo_id || null, card?.id || null]);
    const mudancas = [];
    if (card) await registrar(mudancas, card, 'tarefa', au.id, { para: 'aberta', dados: { tarefa_id: t.id, titulo } });
    return { texto: `Criou uma tarefa${responsavel ? ` para ${amb.membros.get(responsavel)}` : ' sem responsável'}${vencimento ? `, vencendo em ${vencimento.split('-').reverse().join('/')}` : ''}.`, mudancas };
  },

  async comentar(a, amb, au) {
    const card = precisaCartao(amb);
    const c = await linha('INSERT INTO card_comentarios (card_id, texto) VALUES ($1, $2) RETURNING id',
      [card.id, preencher(a.texto, amb.resolver).slice(0, 5000) || '(vazio)']);
    const mudancas = [];
    await registrar(mudancas, card, 'comentario', au.id, { dados: { comentario_id: c.id } });
    return { texto: 'Escreveu um comentário no cartão.', mudancas };
  },

  // sem ligar ao cliente de propósito: compromisso de cliente autorizado dispara lembretes automáticos por WhatsApp
  async criar_compromisso(a, amb) {
    const dia = await diaUtilDaqui(a.em_dias_uteis);
    let responsavel = a.responsavel_id || amb.card?.responsavel_id || null;
    if (responsavel && !amb.membros.has(responsavel)) responsavel = null;
    await query(`INSERT INTO compromissos (tipo, titulo, inicio, responsavel_id, processo_id) VALUES ($1, $2, $3::timestamp, $4, $5)`,
      [a.tipo_compromisso, preencher(a.titulo, amb.resolver).trim().slice(0, 200) || 'Compromisso', `${dia} ${a.hora}`, responsavel, amb.card?.processo_id || amb.extra.processo_id || null]);
    return { texto: `Marcou na agenda para ${dia.split('-').reverse().join('/')} às ${a.hora}.` };
  },

  // Google Drive (E13): pasta do cliente/caso do cartão, arquivos do cartão e evento na agenda. Sem Google conectado, o passo falha com a dica de como resolver.
  async drive_pasta(a, amb) {
    const card = precisaCartao(amb);
    const { garantirPasta } = await import('./google.js');
    const p = await garantirPasta({ cardId: card.id });
    if (a.campo_link) await gravarCamposDoSistema(card.id, { [a.campo_link]: p.link });
    return { texto: `${p.nova ? 'Criou' : 'Reaproveitou'} a pasta no Drive${a.campo_link ? ' e guardou o link no cartão' : ''}: ${p.link}` };
  },
  async drive_enviar(a, amb) {
    const card = precisaCartao(amb);
    const { enviarArquivosDoCartao } = await import('./google.js');
    const r = await enviarArquivosDoCartao(card.id, { usuario: null });
    if (r.erros.length && !r.enviados) falha(502, `Nenhum arquivo foi ao Drive: ${r.erros[0]}`);
    return { texto: `Enviou ${r.enviados} arquivo(s) ao Drive${r.ja_enviados ? ` (${r.ja_enviados} já estavam lá)` : ''}${r.erros.length ? `; ${r.erros.length} com erro (veja Integrações)` : ''}.` };
  },
  async google_evento(a, amb) {
    const dia = await diaUtilDaqui(a.em_dias_uteis);
    const titulo = preencher(a.titulo, amb.resolver).trim().slice(0, 200) || 'Compromisso';
    const quando = (await linha('SELECT ($1::timestamp)::timestamptz AS t', [`${dia} ${a.hora}`])).t;
    const { criarEventoAvulso } = await import('./google.js');
    await criarEventoAvulso({ titulo, inicio: quando, duracaoMin: a.duracao_min });
    return { texto: `Criou o evento no Google Agenda para ${dia.split('-').reverse().join('/')} às ${a.hora}.` };
  },

  // Agente de IA (src/agentes.js): o texto sai pelo sigilo; peça vira RASCUNHO (aprovação é de advogado); tudo no histórico do cartão
  async agente_ia(a, amb, au, contaId) {
    const card = precisaCartao(amb);
    const { executarAgente, nomesDoContexto } = await import('./agentes.js');
    const nomes = [...(await nomesDoContexto({ cliente_id: card.cliente_id, processo_id: card.processo_id })), card.cliente_nome, card.contato_nome].filter(Boolean);
    const r = await executarAgente(a.agente_id, { texto: preencher(a.entrada, amb.resolver), tese: a.tese ? preencher(a.tese, amb.resolver) : '',
      processo_id: card.processo_id || null, cliente_id: card.cliente_id || null, nomes }, { origem: 'automacao', contaId, cardId: card.id, meta: { automacao_id: au.id } });
    const mudancas = [];
    const quem = `Agente "${r.agente.nome}" (versão ${r.agente.versao})`;
    const comentar = async (texto) => {
      const c = await linha('INSERT INTO card_comentarios (card_id, texto) VALUES ($1, $2) RETURNING id', [card.id, texto.slice(0, 5000)]);
      await registrar(mudancas, card, 'comentario', au.id, { dados: { comentario_id: c.id, agente_id: r.agente.id, execucao_id: r.execucao_id } });
    };
    if (r.saidaTipo === 'peca') {
      const n = r.resultado.nao_verificadas.length;
      await comentar(`${quem} gerou o RASCUNHO da peça nº ${r.pecaId}. Falta a revisão e a aprovação de um advogado.${n ? ` Atenção: ${n} citação(ões) não verificada(s).` : ''}`);
      return { texto: `Gerou o rascunho da peça nº ${r.pecaId} com o agente "${r.agente.nome}".`, mudancas };
    }
    if (a.saida === 'campo') {
      const campo = amb.cat.porChave.get(a.campo);
      if (!campo) falha(409, 'O campo desta ação não existe mais.');
      await gravarCampo(amb, campo, valorParaCampo(campo, r.texto), au.id, mudancas);
      return { texto: `O agente "${r.agente.nome}" preencheu o campo "${campo.rotulo}".`, mudancas };
    }
    if (a.saida === 'campos' && r.campos) {
      let n = 0;
      for (const [chave, valor] of Object.entries(r.campos)) {
        const campo = amb.cat.porChave.get(chave);
        if (!campo?.ativo) continue;
        try { if (await gravarCampo(amb, campo, valorParaCampo(campo, valor), au.id, mudancas)) n++; } catch (e) { if (!e.status) throw e; }
      }
      return { texto: `O agente "${r.agente.nome}" preencheu ${n} campo(s).`, mudancas };
    }
    await comentar(`${quem}:\n${r.texto}`);
    return { texto: `O agente "${r.agente.nome}" escreveu um comentário no cartão.`, mudancas };
  },

  async esperar(a) {
    const rotulo = a.quantidade === 1 ? a.unidade.replace(/s$/, '') : a.unidade;
    return { texto: `Esperando ${a.quantidade} ${rotulo}.`, esperarSegundos: (a.quantidade * UNIDADES[a.unidade]) / 1000 };
  },

  // só pelos números liberados e só para quem já escreveu para aquele número (conversa na lixeira não conta)
  async whatsapp(a, amb, au, contaId, { e, i }) {
    if (e.evento.recuperada) return { texto: 'Não enviou: a mensagem do contato chegou com o Rito fora do ar, e uma resposta automática sairia atrasada. A conversa está na fila da equipe.' };
    const numero = await linha('SELECT id, nome, principal, provedor, ativo, envia_automacao, funcao, limite_hora, max_textos_iguais FROM wa_numeros WHERE id = $1', [a.numero_id]);
    if (numero?.funcao === 'pessoal') falha(409, 'O número pessoal nunca envia por automação nem por IA.');
    if (numero?.provedor === 'baileys' && !numero.principal) falha(409, 'Por este número (QR Code) nada é enviado automaticamente.');
    if (!numero?.ativo || !numero.envia_automacao) falha(409, 'O número escolhido está desligado ou não está liberado para envio automático.');
    // a Organização usa o provedor de Conexões
    if (numero.principal) numero.provedor = (await provedorDaConta(contaId)).modo;
    let conversa = null;
    if (a.telefone_campo) {
      const tel = amb.card?.valores?.[a.telefone_campo];
      if (!tel) falha(409, 'O cartão não tem telefone no campo escolhido.');
      const chave = chaveTelefone(tel);
      conversa = (await linhas(`SELECT * FROM wa_conversas WHERE numero_id = $1 AND canal = 'whatsapp' AND excluida_em IS NULL AND numero IS NOT NULL
        AND right(numero, 8) = right($2, 8) ORDER BY ultima_entrada_em DESC NULLS LAST`, [numero.id, String(tel)]))
        .find((c) => chaveTelefone(c.numero) === chave);
    } else {
      const id = amb.card?.conversa_id || amb.extra.conversa_id;
      conversa = id ? await linha(`SELECT * FROM wa_conversas WHERE id = $1 AND numero_id = $2 AND canal = 'whatsapp' AND excluida_em IS NULL`, [id, numero.id]) : null;
      // a conversa do cartão é de outro número: a do mesmo cliente (ou lead) neste
      if (!conversa && (amb.card?.cliente_id || amb.card?.lead_id)) {
        conversa = await linha(`SELECT * FROM wa_conversas WHERE (cliente_id = $1 OR lead_id = $3) AND numero_id = $2 AND canal = 'whatsapp' AND excluida_em IS NULL ORDER BY ultima_entrada_em DESC NULLS LAST LIMIT 1`,
          [amb.card.cliente_id, numero.id, amb.card.lead_id]);
      }
    }
    if (!conversa || !(await linha(`SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'entrada' LIMIT 1`, [conversa.id]))) {
      falha(409, `Nada foi enviado: este contato nunca escreveu para o número "${numero.nome}".`);
    }
    if (conversa.cliente_id) {
      const cl = await linha('SELECT whatsapp_autorizado FROM clientes WHERE id = $1', [conversa.cliente_id]);
      if (!cl?.whatsapp_autorizado) falha(409, 'Nada foi enviado: o cliente não autorizou receber mensagens pelo WhatsApp (ficha do cliente).');
    } else if (await linha(`SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'entrada' AND texto ~* $2 LIMIT 1`, [conversa.id, PEDIU_PARA_SAIR])) {
      falha(409, 'Nada foi enviado: o contato pediu para não receber mensagens.');
    }
    // API oficial da Meta: depois de 24 h da última mensagem do contato só vai modelo aprovado (escolhido na ação)
    let modeloMeta = null;
    if (numero.provedor === 'meta' && !(await linha(`SELECT 1 FROM wa_conversas WHERE id = $1 AND ultima_entrada_em > now() - interval '24 hours'`, [conversa.id]))) {
      if (!a.modelo_meta) falha(409, 'Nada foi enviado: passaram mais de 24 horas da última mensagem do contato e a API da Meta só permite modelos aprovados. Escolha um modelo na automação.');
      modeloMeta = { nome: a.modelo_meta.nome, idioma: a.modelo_meta.idioma, variaveis: a.modelo_meta.variaveis.map((v) => preencher(v, amb.resolver).trim().slice(0, 300) || '-') };
    }
    const texto = preencher(a.texto, amb.resolver).trim();
    if (!texto) falha(400, 'A mensagem ficou vazia.');
    // o mesmo contato não recebe duas vezes: pelo mesmo acontecimento (cliente com vários cartões) nem o mesmo texto em 1 h
    const marca = crypto.createHash('sha256').update(texto).digest('hex').slice(0, 16);
    const origem = e.evento.mensagem_id ? `mensagem:${e.evento.mensagem_id}` : e.evento.intimacao_id ? `intimacao:${e.evento.intimacao_id}` : null;
    const enviada = (extra) => JSON.stringify([{ passo: i, ok: true, conversa_id: conversa.id, ...extra }]);
    if (await linha(`SELECT 1 FROM automacao_execucoes WHERE automacao_id = $1 AND id <> $2 AND criado_em > now() - interval '1 day'
        AND (($3::jsonb IS NOT NULL AND passos @> $3::jsonb) OR (passos @> $4::jsonb AND criado_em > now() - interval '1 hour')) LIMIT 1`,
    [au.id, e.id, origem ? enviada({ origem }) : null, enviada({ marca })])) {
      return { texto: 'Não enviou de novo: este contato já recebeu esta mensagem desta automação.' };
    }
    if ((await automaticasNaHora(conversa.id)).todas >= limiteAutomaticasHora()) {
      falha(409, 'Nada foi enviado: este contato já recebeu o máximo de mensagens automáticas por hora.');
    }
    // ritmo do número (E10): teto por hora e nada de o mesmo texto para muita gente (parece disparo em massa)
    const limite = numero.limite_hora ?? limiteHoraPadrao(numero.funcao);
    const naHora = (await linha(`SELECT count(*)::int AS n FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id
      WHERE c.numero_id = $1 AND m.direcao = 'saida' AND m.autor = 'sistema' AND m.criado_em > now() - interval '1 hour'`, [numero.id])).n;
    if (naHora >= limite) throw new Adiar(600, `O número "${numero.nome}" já enviou ${limite} mensagens automáticas na última hora. Vai tentar de novo daqui a pouco.`);
    const maxIguais = numero.max_textos_iguais ?? 3;
    const iguais = (await linha(`SELECT count(DISTINCT m.conversa_id)::int AS n FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id
      WHERE c.numero_id = $1 AND m.direcao = 'saida' AND m.autor = 'sistema' AND m.texto = $2 AND m.conversa_id <> $3
        AND m.criado_em > now() - interval '24 hours'`, [numero.id, texto.slice(0, 2000), conversa.id])).n;
    if (iguais >= maxIguais) falha(409, `Nada foi enviado: este mesmo texto já foi para ${iguais} contatos hoje pelo número "${numero.nome}". Use o nome ou outro dado da pessoa na mensagem, para não parecer disparo em massa.`);
    // intervalo entre envios do mesmo número (nada de rajada)
    const intervalo = intervaloWhatsapp();
    if (!(await linha(`UPDATE wa_numeros SET ultimo_envio_auto = now() WHERE id = $1
        AND (ultimo_envio_auto IS NULL OR ultimo_envio_auto <= now() - make_interval(secs => $2)) RETURNING id`, [numero.id, intervalo]))) {
      throw new Adiar(Math.max(1, intervalo), `Aguardando o intervalo entre mensagens do número "${numero.nome}".`);
    }
    const m = await responder(contaId, conversa, texto.slice(0, 2000), { autor: 'sistema', resumoProcesso: !!amb.card?.processo_id, modelo: modeloMeta });
    if (m.erro) falha(409, envioIncerto(m.erro) ? AVISO_ENVIO_INCERTO : `A mensagem não saiu: ${m.erro}`);
    return { texto: `Mensagem enviada pelo número "${numero.nome}" para o contato de final ${String(conversa.numero || '').slice(-4)}.`,
      extra: { conversa_id: conversa.id, marca, ...(origem ? { origem } : {}) } };
  },
};

const doCaminho = (obj, caminho) => caminho.split('.').reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);

// o envio acontece fora do banco (não segura conexão enquanto o outro sistema responde)
async function chamarWebhook(contaId, au, e, a) {
  const pedido = await comConta(contaId, async () => {
    const card = e.card_id ? await lerCard(e.card_id) : null;
    const amb = await ambiente(e.evento, card);
    const campos = Object.fromEntries(a.campos.map((c) => [c, card?.valores?.[c] ?? null]));
    const segredo = au.segredo_cifrado ? decifrar(au.segredo_cifrado, CONTEXTO.webhook(contaId)) : null;
    if (!segredo) falha(409, 'A chave de assinatura desta automação não abre. Salve a automação de novo para criar outra.');
    return {
      segredo,
      corpo: JSON.stringify({ automacao: { id: au.id, nome: au.nome }, execucao: e.id, evento: e.evento.tipo, criado_em: new Date().toISOString(),
        cartao: card ? { id: card.id, titulo: card.titulo, quadro_id: card.fluxo_id, fase_id: card.fase_id, fase: card.fase_nome, responsavel_id: card.responsavel_id } : null,
        campos, intimacao_id: e.evento.intimacao_id || null, ...(e.evento.recuperada ? { mensagem_recuperada: true } : {}) }),
      temCartao: !!amb.card,
    };
  });
  const url = validarUrl(a.url);
  const r = await postar(url, pedido.corpo, {
    'X-Rito-Evento': 'automacao', 'X-Rito-Entrega': String(e.id),
    'X-Rito-Assinatura': assinar(pedido.segredo, Math.floor(Date.now() / 1000), pedido.corpo),
  }, { lerResposta: !!a.gravar });
  if (!(r.status >= 200 && r.status < 300)) falha(502, `O outro sistema não recebeu o aviso (${r.erro || `resposta ${r.status}`}).`);
  let texto = `Avisou o outro sistema (resposta ${r.status}).`;
  const mudancas = [];
  if (a.gravar && pedido.temCartao) {
    // o aviso já saiu: uma falha ao guardar a resposta não pode virar erro, senão "rodar de novo" mandaria outra vez
    await comConta(contaId, () => transacao(async () => {
      let valor;
      try { valor = doCaminho(JSON.parse(r.corpo), a.gravar.caminho); } catch { valor = undefined; }
      const amb = await ambiente(e.evento, await lerCard(e.card_id));
      const campo = amb.cat.porChave.get(a.gravar.campo);
      if (valor === undefined || valor === null || typeof valor === 'object' || !campo) { texto += ` A resposta não trouxe "${a.gravar.caminho}".`; return; }
      try {
        await gravarCampo(amb, campo, valorParaCampo(campo, typeof valor === 'boolean' ? valor : String(valor)), au.id, mudancas);
        texto += ` Guardou a resposta no campo "${campo.rotulo}".`;
      } catch (err) {
        if (!err.status) throw err;
        texto += ` A resposta não serve para o campo "${campo.rotulo}".`;
      }
    })).catch((err) => {
      console.error(`Automação ${au.id}, execução ${e.id} (guardar a resposta):`, err);
      mudancas.length = 0;
      texto = `Avisou o outro sistema (resposta ${r.status}), mas não conseguiu guardar a resposta no cartão.`;
    });
  }
  return { texto, mudancas };
}

// ---------- execução ----------
const salvar = (e) => query(`UPDATE automacao_execucoes SET situacao = $2, erro = $3, passos = $4, proximo_passo = $5, card_id = $6,
    rodar_em = now() + make_interval(secs => $7), terminou_em = CASE WHEN $2 IN ('ok', 'erro', 'ignorada') THEN now() END WHERE id = $1`,
[e.id, e.situacao, e.erro, JSON.stringify(e.passos), e.proximo_passo, e.card_id, e.adiarSegundos || 0]);

const anotar = (e, i, ok, texto, extra = {}) => { e.passos = [...e.passos, { passo: i, tipo: e.acoes[i]?.tipo || null, ok, texto, em: new Date().toISOString(), ...extra }].slice(-60); };

async function executar(contaId, e) {
  e.adiarSegundos = 0;
  const au = await comConta(contaId, async () => {
    const a = await linha('SELECT id, nome, ativa, condicoes, segredo_cifrado FROM automacoes WHERE id = $1', [e.automacao_id]);
    let motivo = null;
    if (!a?.ativa) motivo = 'A automação está desligada.';
    const card = !motivo && e.card_id ? await lerCard(e.card_id) : null;
    if (card?.arquivado) motivo = 'O cartão está arquivado.';
    if (!motivo && !e.proximo_passo && !e.passos.length) {
      const amb = await ambiente(e.evento, card);
      if (!condicoesAtendidas(a.condicoes, amb.obter, amb.resolver)) motivo = 'As condições ("Se") não foram atendidas.';
    }
    if (!motivo) return a;
    Object.assign(e, { situacao: 'ignorada', erro: motivo });
    await salvar(e);
    return null;
  });
  if (!au) return;

  for (let i = e.proximo_passo; i < e.acoes.length; i++) {
    const acao = e.acoes[i];
    const antes = { card_id: e.card_id, passos: e.passos };
    const concluir = async (r) => {
      if (r.cardId && !e.card_id) e.card_id = r.cardId;
      e.proximo_passo = i + 1;
      anotar(e, i, true, r.texto, r.extra);
      e.adiarSegundos = r.esperarSegundos || 0;
      e.situacao = r.esperarSegundos ? 'aguardando' : i + 1 >= e.acoes.length ? 'ok' : 'rodando';
      e.erro = null;
      await salvar(e);
      if (r.mudancas?.length) await enfileirarMudancas(r.mudancas, { nivel: e.nivel + 1, recuperada: !!e.evento.recuperada });
    };
    const passo = async () => {
      const amb = await ambiente(e.evento, e.card_id ? await lerCard(e.card_id) : null);
      if (!PASSOS[acao.tipo]) falha(409, 'Esta ação ainda não está disponível.');
      return PASSOS[acao.tipo](acao, amb, au, contaId, { e, i });
    };
    let enviado = false;
    try {
      if (acao.tipo === 'webhook' || acao.tipo === 'whatsapp' || acao.tipo === 'agente_ia') {
        // marca antes de enviar: se cair no meio, "rodar de novo" não manda duas vezes
        e.proximo_passo = i + 1;
        e.situacao = 'rodando';
        await comConta(contaId, () => salvar(e));
        const r = acao.tipo === 'webhook' ? await chamarWebhook(contaId, au, e, acao) : await comConta(contaId, passo);
        enviado = true;
        await comConta(contaId, () => transacao(() => concluir(r)));
      } else {
        await comConta(contaId, () => transacao(async () => concluir(await passo())));
      }
      if (e.situacao === 'aguardando') return;
    } catch (err) {
      Object.assign(e, antes, { proximo_passo: enviado ? i + 1 : i });
      if (err instanceof Adiar) {
        Object.assign(e, { situacao: 'aguardando', erro: null, adiarSegundos: err.segundos });
      } else {
        if (!err.status) console.error(`Automação ${au.id}, execução ${e.id}:`, err);
        const mensagem = err.status ? err.message : 'Erro interno ao executar este passo.';
        anotar(e, i, false, mensagem);
        Object.assign(e, { situacao: 'erro', erro: mensagem, adiarSegundos: 0 });
      }
      await comConta(contaId, () => salvar(e));
      return;
    }
  }
  if (e.situacao !== 'ok') { e.situacao = 'ok'; await comConta(contaId, () => salvar(e)); }
}

async function rodarPendentes(contaId) {
  let feitas = 0;
  while (feitas < LOTE) {
    const e = await comConta(contaId, () => linha(`UPDATE automacao_execucoes SET situacao = 'rodando', reservado_em = now() WHERE id = (
        SELECT id FROM automacao_execucoes WHERE situacao IN ('pendente', 'aguardando') AND rodar_em <= now()
        ORDER BY rodar_em, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`));
    if (!e) break;
    feitas++;
    try { await executar(contaId, e); } catch (err) {
      console.error(`Automação, execução ${e.id} (conta ${contaId}):`, err);
      await comConta(contaId, () => query(`UPDATE automacao_execucoes SET situacao = 'erro', erro = 'Erro interno ao executar.', terminou_em = now() WHERE id = $1`, [e.id])).catch(() => {});
    }
  }
  return feitas;
}

// uma fila por escritório: as execuções não se atropelam (o rodízio e as travas dependem disso)
const filas = new Map();
export function processar(contaId) {
  const p = (filas.get(contaId) || Promise.resolve()).then(() => rodarPendentes(contaId))
    .catch((e) => { console.error(`Automações (conta ${contaId}):`, e.message); return 0; });
  filas.set(contaId, p);
  return p;
}
export function despertar(contaId) {
  foraDoContexto(() => setImmediate(() => processar(contaId)));
}

// ---------- o que depende do relógio ----------
const horaLocal = (agora) => new Intl.DateTimeFormat('en-GB', { timeZone: fusoAtual(), hour: '2-digit', minute: '2-digit', hour12: false }).format(agora);
const minutos = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const HORA_DOS_PRAZOS = '08:00'; // avisos de prazo não saem de madrugada
const DIAS_DE_ATRASO = 3; // automação recém-ligada não dispara para prazos vencidos há muito tempo

/** Dentro de comConta: mover ao vencer (fases), prazo para vencer/vencido e horários marcados. */
export async function rotinaTemporal(agora = new Date()) {
  const dia = hoje(agora);
  const hora = horaLocal(agora);
  const vence = `coalesce(c.prazo, (c.entrou_na_fase_em AT TIME ZONE $1)::date + fa.prazo_dias)`;
  let n = 0;

  const emHorario = minutos(hora) >= minutos(HORA_DOS_PRAZOS);
  const vencidos = !emHorario ? [] : await linhas(`SELECT c.id, c.fase_id FROM cards c JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
    JOIN fluxo_fases d ON d.id = fa.mover_ao_vencer_para AND d.ativo
    WHERE NOT c.arquivado AND f.ativo AND fa.prazo_dias IS NOT NULL AND (c.entrou_na_fase_em AT TIME ZONE $1)::date + fa.prazo_dias < $2::date
      AND (c.entrou_na_fase_em AT TIME ZONE $1)::date + fa.prazo_dias >= $2::date - $3::int
    ORDER BY c.id LIMIT 200`, [fusoAtual(), dia, DIAS_DE_ATRASO]);
  for (const v of vencidos) {
    // fase de destino com trava (peça, aprovação, protocolo): o cartão fica onde está
    await transacao(async () => {
      const card = await lerCard(v.id, { travar: true });
      if (!card || card.fase_id !== v.fase_id) return;
      const fase = (await fasesDe(card.fluxo_id)).find((f) => f.id === card.fase_id);
      const destino = (await fasesDe(card.fluxo_id)).find((f) => f.id === fase.mover_ao_vencer_para && f.ativo);
      if (!destino) return;
      const mudancas = [];
      await gravar(card.id, { fase_id: destino.id, motivo_perda: null }, ['entrou_na_fase_em = now()']);
      await registrar(mudancas, card, 'moveu', null, { de: card.fase_nome, para: destino.nome, dados: { de_fase_id: card.fase_id, para_fase_id: destino.id, vencimento: true } });
      n += await enfileirarMudancas(mudancas);
    }).catch((e) => { if (e.status !== 409) throw e; });
  }

  const autos = await linhas(`SELECT id, fluxo_id, gatilho, acoes FROM automacoes WHERE ativa
    AND gatilho->>'tipo' IN ('prazo_vence', 'prazo_venceu', 'agendado') ORDER BY id`);
  for (const a of autos) {
    const g = a.gatilho;
    const base = `SELECT c.id, ${vence}::text AS vence FROM cards c JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
      WHERE c.fluxo_id = $2 AND NOT c.arquivado AND f.ativo AND ($3::int IS NULL AND NOT fa.conclusao OR c.fase_id = $3)`;
    const params = [fusoAtual(), a.fluxo_id, g.fase_id ?? null];
    let cards = [];
    if (g.tipo === 'agendado') {
      const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
      const desde = minutos(hora) - minutos(g.hora);
      if (!g.dias_semana.includes(semana) || desde < 0 || desde >= 60) continue;
      cards = await linhas(`${base} AND NOT EXISTS (SELECT 1 FROM automacao_execucoes x WHERE x.automacao_id = $4 AND x.chave = $5::text || c.id)
        ORDER BY c.id LIMIT 500`, [...params, a.id, `agenda:${dia}:${g.hora}:`]);
    } else {
      if (!emHorario) continue;
      const novos = `AND NOT EXISTS (SELECT 1 FROM automacao_execucoes x WHERE x.automacao_id = $4
        AND x.chave = $5::text || c.id || ':' || (${vence})::text || $6::text)`;
      const chaves = [...params, a.id, `${g.tipo}:`, `:${g.dias ?? ''}`];
      cards = g.tipo === 'prazo_vence'
        ? await linhas(`${base} ${novos} AND ${vence} = $7::date + $8::int ORDER BY c.id LIMIT 500`, [...chaves, dia, g.dias])
        : await linhas(`${base} ${novos} AND ${vence} < $7::date AND ${vence} >= $7::date - $8::int ORDER BY c.id LIMIT 500`, [...chaves, dia, DIAS_DE_ATRASO]);
    }
    for (const c of cards) {
      const chave = g.tipo === 'agendado' ? `agenda:${dia}:${g.hora}:${c.id}` : `${g.tipo}:${c.id}:${c.vence}:${g.dias ?? ''}`;
      n += await enfileirar(a, { cardId: c.id, chave, evento: { tipo: g.tipo } });
    }
  }
  return n;
}

export async function rodadaAutomacoes({ agora } = {}) {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
  for (const c of contas) {
    try {
      await comConta(c.id, async () => {
        await query(`UPDATE automacao_execucoes SET situacao = 'erro', terminou_em = now(),
            erro = 'Interrompida no meio (o sistema reiniciou). Confira o que já foi feito antes de rodar de novo.'
          WHERE situacao = 'rodando' AND reservado_em < now() - interval '10 minutes'`);
        await query(`DELETE FROM automacao_execucoes WHERE situacao IN ('ok', 'erro', 'ignorada') AND criado_em < now() - interval '90 days'`);
        await rotinaTemporal(agora || new Date());
      });
      await processar(c.id);
    } catch (e) { console.error(`Automações (conta ${c.id}):`, e.message); }
  }
}

let timer = null, rodando = false;
export function iniciarAutomacoes() {
  if (timer || process.env.MONITOR === '0') return;
  timer = setInterval(() => {
    if (rodando) return;
    rodando = true;
    rodadaAutomacoes().catch((e) => console.error('Automações:', e.message)).finally(() => { rodando = false; });
  }, 30000);
  timer.unref();
}

// ---------- webhook de entrada ----------
export const hashDaEntrada = (token) => crypto.createHash('sha256').update(token).digest('hex');
export const novoTokenDeEntrada = () => `ent_${crypto.randomBytes(32).toString('base64url')}`;

const usos = new Map(); // por endereço: no máximo 60 chamadas por minuto e 2.000 por dia
function contar(chave, janela, teto) {
  const agora = Date.now();
  const u = usos.get(chave);
  if (!u || agora - u.inicio >= janela) {
    if (usos.size > 5000) usos.clear();
    usos.set(chave, { inicio: agora, n: 1 });
  } else if (++u.n > teto) falha(429, 'Muitos envios para este endereço. Aguarde antes de mandar de novo.');
}

/** Confere o token do endereço (só o hash fica no banco) ANTES de ler o que foi enviado. */
export async function acharEntrada(token) {
  if (!/^ent_[A-Za-z0-9_-]{30,80}$/.test(token)) falha(404, 'Endereço não encontrado.');
  const hash = hashDaEntrada(token);
  const rota = (await banco().query(`SELECT e.conta_id, e.automacao_id FROM automacao_entradas e JOIN contas c ON c.id = e.conta_id
    WHERE e.token_hash = $1 AND c.ativo`, [hash])).rows[0];
  if (!rota) falha(404, 'Endereço não encontrado.');
  contar(`m:${hash}`, 60000, 60);
  contar(`d:${hash}`, 86400000, 2000);
  return rota;
}

/** POST /api/entrada/<token>: sem login; a rota (de acharEntrada) diz o escritório e a automação. */
export async function receberEntrada(rota, corpo) {
  const resposta = await comConta(rota.conta_id, async () => {
    const a = await linha('SELECT id, fluxo_id, ativa, gatilho, acoes FROM automacoes WHERE id = $1', [rota.automacao_id]);
    if (!a?.ativa || a.gatilho.tipo !== 'webhook') falha(404, 'Endereço desativado.');
    const fluxo = await fluxoAtivo(a.fluxo_id);
    const g = a.gatilho;
    const cat = await catalogo();
    const valores = {};
    const avisos = [];
    let titulo = null;
    let externo = null;
    for (const item of g.mapa) {
      let v = doCaminho(corpo, item.de);
      if (v === undefined || v === null || v === '' || typeof v === 'object') continue;
      if (item.para === 'titulo') { titulo = String(v).trim().slice(0, 200) || null; continue; }
      if (item.para === 'id_externo') { externo = String(v).trim().slice(0, 100) || null; continue; }
      const campo = cat.porChave.get(item.para.slice(6));
      if (!campo?.ativo) continue;
      try {
        if (typeof v === 'number' && campo.tipo !== 'numero' && campo.tipo !== 'moeda') v = String(v);
        // em moeda, número recebido é em reais (1500.5 = R$ 1.500,50)
        if (campo.tipo === 'moeda' && typeof v === 'number') v = Math.round(v * 100);
        const ok = valorParaCampo(campo, v);
        if (ok !== null) valores[campo.chave] = ok;
      } catch (e) {
        if (!e.status) throw e;
        avisos.push(`"${item.de}" não serve para o campo "${campo.rotulo}".`);
      }
    }
    if (!titulo && !externo && !Object.keys(valores).length) falha(400, 'Nenhum dado reconhecido. Confira os nomes enviados.');

    const chaveBusca = g.buscar_por === 'id_externo' ? null
      : [...Object.keys(valores)].find((k) => cat.porChave.get(k)?.tipo === g.buscar_por);
    return transacao(async () => {
      // duas chegadas iguais ao mesmo tempo não criam dois cartões
      await query('SELECT pg_advisory_xact_lock($1, $2)', [803, a.id]);
      let existente = null;
      if (g.buscar_por === 'id_externo' && externo) {
        existente = await linha('SELECT id FROM cards WHERE fluxo_id = $1 AND id_externo = $2 AND NOT arquivado ORDER BY id DESC LIMIT 1', [fluxo.id, externo]);
      } else if (chaveBusca) {
        existente = await linha('SELECT id FROM cards WHERE fluxo_id = $1 AND valores->>$2 = $3 AND NOT arquivado ORDER BY id DESC LIMIT 1',
          [fluxo.id, chaveBusca, String(valores[chaveBusca])]);
      }
      const mudancas = [];
      let cardId;
      if (existente) {
        cardId = existente.id;
        const card = await lerCard(cardId, { travar: true });
        const mudados = Object.entries(valores).filter(([k, v]) => JSON.stringify(card.valores[k] ?? null) !== JSON.stringify(v));
        if (mudados.length) {
          await gravar(cardId, { valores: { ...card.valores, ...Object.fromEntries(mudados) } });
          for (const [k, v] of mudados) {
            await registrar(mudancas, card, 'campo', a.id, { de: valorEmTexto(card.valores[k]), para: valorEmTexto(v), dados: { chave: k, rotulo: cat.porChave.get(k).rotulo } });
          }
        }
      } else {
        const fase = await faseAtiva(fluxo.id, g.fase_id);
        const novo = await inserirCard({ fluxo_id: fluxo.id, fase_id: fase.id, titulo: titulo || 'Novo contato (webhook)', valores, id_externo: externo });
        cardId = novo.id;
        await registrar(mudancas, { id: cardId, fluxo_id: fluxo.id }, 'criado', a.id, { para: fase.nome, dados: { fluxo_id: fluxo.id, fase_id: fase.id, origem: 'webhook' } });
      }
      await enfileirar(a, { cardId, evento: { tipo: 'webhook' } });
      await enfileirarMudancas(mudancas);
      return { ok: true, criado: !existente, cartao_id: cardId, ...(avisos.length ? { avisos } : {}) };
    });
  });
  despertar(rota.conta_id);
  return [200, resposta];
}
