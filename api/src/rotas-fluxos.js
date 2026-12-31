// Rotas dos fluxos de trabalho (quadros): configuração (fluxos, fases, passagens, campos, formulários) e cartões.
// Configurar: responsável e advogado. Ver e mexer em cartões: quem tem acesso ao fluxo (podeVerFluxo) e, para quem tem
// cargo, a ação do módulo "fluxos" (conferida antes, em src/cargos.js). Importar planilha: só o responsável.
// Cartão ligado a processo segue a visibilidade do processo (RLS). Toda mudança num cartão vai para card_eventos;
// mudança de configuração vai para a auditoria. As regras puras (tipos, obrigatórios) estão em src/fluxos.js.
import { linha, linhas, query, transacao } from './db.js';
import { contendo, semAcentoSql } from './busca.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { ehAdvogado, ehJuridico, exigirAdvogado, exigirDono, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { exigirTrava, exigirQuemPodeFinalizar } from './travas.js';
import { conversaNoAlcance } from './cargos.js';
import { permissoesDe } from './rotas-cobranca.js';
import { CAMPOS_DE_HONORARIOS, levarHonorariosAoProcesso } from './honorarios-do-cartao.js';
import { hoje } from './datas.js';
import {
  CAMPO_FATAL, CAMPOS_DE_PRAZO, espelharPrazoFatal, exigirPrazoConferido, ORDENS, ordenarCards, podeConferirPrazo, prazoResolvido,
  selecionarCards, vencimentoAntesDe,
  exigirQuemEncerra, exigirQuemMudaPrazo, fimDoCaminho, sqlFimDoCaminho,
} from './prazo-cartao.js';
import { cumprirPrazoDoCartao, levarDataAoPrazo, marcarPublicacoesLidas, reabrirPrazosDoCartao } from './prazo-ligado.js';
import {
  areaDoTipo, OPERADORES, SETORES, TIPOS_CAMPO, TIPOS_COM_LISTA, VINCULOS, aoMudarCard, calcularSemValores, chaveDe, chaveValida, escondeValores, faltando,
  lerCsv, normalizarOpcoes, podeVerFluxo, validarValor, valorEmTexto, vazio,
} from './fluxos.js';

const COLUNAS_VINCULO = [
  ['cliente_id', 'o cliente', 'clientes', 'Cliente não encontrado.'],
  ['caso_id', 'o caso', 'casos', 'Caso não encontrado.'],
  ['processo_id', 'o processo', 'processos', 'Processo não encontrado.'],
  ['lead_id', 'o lead', 'leads', 'Lead não encontrado.'],
];
const DOCUMENTOS = ['cpf', 'cnpj', 'cpf_cnpj'];
const LIMITE_IMPORTACAO = 5000;
export const ALVOS_CAMPO = ['cartao', 'cliente', 'processo'];

// ---------- leitura ----------
// só os campos dos cartões: os de cliente e de processo (E09) têm tela e rota próprias (src/rotas-bases.js)
export async function catalogo() {
  const campos = await linhas(`SELECT id, chave, rotulo, tipo, opcoes, ajuda, ativo, alvo FROM fluxo_campos WHERE alvo = 'cartao' ORDER BY rotulo, id`);
  return { campos, porId: new Map(campos.map((c) => [c.id, c])), porChave: new Map(campos.map((c) => [c.chave, c])) };
}

export const fasesDe = (fluxoId) => linhas('SELECT * FROM fluxo_fases WHERE fluxo_id = $1 ORDER BY posicao, id', [fluxoId]);

export async function buscarFluxo(id, u) {
  const f = await linha('SELECT * FROM fluxos WHERE id = $1', [id]);
  if (!f || !podeVerFluxo(u, f.config)) falha(404, 'Quadro não encontrado.');
  return f;
}

async function itensDoFormulario(fluxoId, faseId) {
  const r = await linha(`SELECT itens FROM fluxo_formularios WHERE fluxo_id = $1 AND ${faseId ? 'fase_id = $2' : 'fase_id IS NULL'}`,
    faseId ? [fluxoId, faseId] : [fluxoId]);
  return r?.itens || [];
}

export async function buscarCard(id, u, { travar = false } = {}) {
  const c = await linha(`${selecionarCards(u)} WHERE c.id = $1${travar ? ' FOR UPDATE OF c' : ''}`, [id]);
  if (!c || !podeVerFluxo(u, c.fluxo_config)) falha(404, 'Cartão não encontrado.');
  return c;
}

const chavesDeMoeda = (cat) => cat.campos.filter((c) => c.tipo === 'moeda').map((c) => c.chave);

function formatarCard({ fluxo_config: _config, conta_id: _conta, ...c }, cat, u) {
  if (!escondeValores(u)) return c;
  const valores = { ...c.valores };
  for (const chave of chavesDeMoeda(cat)) delete valores[chave];
  return { ...c, valores };
}

// ---------- histórico ----------
async function evento(mudancas, cardId, tipo, u, { de = null, para = null, dados = null, fluxoId } = {}) {
  await query('INSERT INTO card_eventos (card_id, tipo, de, para, dados, usuario_id) VALUES ($1, $2, $3, $4, $5, $6)',
    [cardId, tipo, de, para, dados ? JSON.stringify(dados) : null, u.id]);
  mudancas.push({ tipo, card_id: cardId, fluxo_id: fluxoId, de, para, dados, usuario_id: u.id });
}

// avisa as automações só depois de gravado; uma falha nelas não desfaz o que a pessoa fez
async function avisar(mudancas) {
  try { await aoMudarCard(mudancas); } catch (e) { console.error('[fluxos] automação:', e.message); }
}

// ---------- valores dos campos ----------
/** Confere os valores enviados. Devolve { chave: valor | null (apagar) }. */
async function prepararValores(entrada, cat, u, cardId, atual = {}) {
  if (entrada === undefined || entrada === null) return {};
  if (typeof entrada !== 'object' || Array.isArray(entrada)) falha(400, 'Valores precisam ser um objeto (campo → valor).');
  const out = {};
  for (const [chave, bruto] of Object.entries(entrada)) {
    const campo = cat.porChave.get(chave);
    if (!campo) falha(400, `Campo desconhecido: ${chave.slice(0, 60)}.`);
    // quem não vê valores recebe o cartão sem eles: um formulário salvo de volta não pode apagá-los
    if (campo.tipo === 'moeda' && escondeValores(u)) {
      if (bruto === null || bruto === '') continue;
      // preencher na criação pode; sobrescrever às cegas o que já existe (e a pessoa não vê), não
      if (Object.hasOwn(atual, chave)) falha(403, `${campo.rotulo}: seu acesso não permite alterar valores em R$.`);
    }
    const v = validarValor(campo, bruto);
    if (v !== null) {
      if (!campo.ativo) falha(400, `${campo.rotulo}: este campo está desativado.`);
      await conferirReferencia(campo, v, u, cardId);
    }
    out[chave] = v;
  }
  // tipo de ação escolhido agora ("Família - Divórcio"): a área ("Família e Sucessões") vem junto
  if (out.tipo_acao && out.tipo_acao !== atual.tipo_acao && (!Object.hasOwn(out, 'area_direito') || out.area_direito === atual.area_direito)) {
    const area = areaDoTipo(out.tipo_acao, cat.porChave.get('area_direito'));
    if (area) out.area_direito = area;
  }
  return out;
}

async function conferirReferencia(campo, v, u, cardId) {
  if (campo.tipo === 'responsavel') await exigirMembro(v, u.conta_id);
  if (campo.tipo === 'vinculo_processo' && !ehJuridico(u)) falha(403, `${campo.rotulo}: seu acesso não permite ligar a um processo.`);
  const coluna = COLUNAS_VINCULO.find(([c]) => c === VINCULOS[campo.tipo]);
  if (coluna && !(await linha(`SELECT 1 FROM ${coluna[2]} WHERE id = $1`, [v]))) falha(400, `${campo.rotulo}: ${coluna[3]}`);
  if (campo.tipo === 'arquivo') {
    if (!cardId) falha(400, `${campo.rotulo}: anexe o arquivo depois de criar o cartão.`);
    const n = await linha('SELECT count(*)::int AS n FROM documentos_arquivos WHERE id = ANY($1::int[]) AND card_id = $2', [v, cardId]);
    if (n.n !== v.length) falha(400, `${campo.rotulo}: o arquivo precisa estar anexado a este cartão.`);
  }
}

function juntar(atual, novos) {
  const out = { ...atual };
  for (const [k, v] of Object.entries(novos)) { if (v === null) delete out[k]; else out[k] = v; }
  return out;
}

// campo de vínculo também preenche a coluna do cartão
function colunasDosVinculos(novos, cat) {
  const out = {};
  for (const [chave, v] of Object.entries(novos)) {
    const coluna = VINCULOS[cat.porChave.get(chave)?.tipo];
    if (coluna) out[coluna] = v;
  }
  return out;
}

/** Quem pode conferir está digitando agora a data do prazo no formulário? (`registrarValores` guarda a conferência) */
const digitouPrazo = (card, novos, u) => podeConferirPrazo(u)
  && CAMPOS_DE_PRAZO.some((k) => novos[k] && JSON.stringify(novos[k]) !== JSON.stringify(card.valores[k]));

/** Marca no evento (e na auditoria) que a pessoa conferiu o prazo de um cartão de publicação ao digitar a data. */
async function conferencia(card, data, u, req, antes = null) {
  if (!card.publicacao || !data || !podeConferirPrazo(u)) return {};
  await marcarPublicacoesLidas(card, u);
  await registrarAuditoria({ usuario: u, acao: 'card.prazo_conferido', entidade: 'card', entidadeId: card.id,
    antes: { prazo: antes }, depois: { prazo: data }, req, obrigatoria: true });
  return { conferido: true, data };
}

async function registrarValores(mudancas, card, novos, cat, u, fluxoId, req) {
  for (const [chave, v] of Object.entries(novos)) {
    const antes = Object.hasOwn(card.valores, chave) ? card.valores[chave] : null;
    if (JSON.stringify(antes) === JSON.stringify(v)) continue;
    const campo = cat.porChave.get(chave);
    const marca = CAMPOS_DE_PRAZO.includes(chave) ? await conferencia(card, v, u, req, antes) : {};
    await evento(mudancas, card.id, 'campo', u, { de: valorEmTexto(antes), para: valorEmTexto(v), dados: { chave, rotulo: campo.rotulo, ...marca }, fluxoId });
  }
}

function exigirPreenchidos(nomes, quando) {
  if (nomes.length) falha(400, `Preencha antes de ${quando}: ${nomes.join(', ')}.`, { faltando: nomes });
}

// prazo fatal já definido ou conferido no topo do cartão não é cobrado de novo pelo formulário da fase
const cobrar = (card) => (campo) => campo.chave !== CAMPO_FATAL || !prazoResolvido(card);

/** Obrigatórios para sair da fase atual (na primeira fase, também os anexos do formulário inicial). */
async function exigirSaida(card, fases, cat, valores, quando) {
  const faltam = faltando(await itensDoFormulario(card.fluxo_id, card.fase_id), cat.porId, valores, cobrar(card));
  if (fases.find((f) => f.ativo)?.id === card.fase_id) {
    faltam.push(...faltando(await itensDoFormulario(card.fluxo_id, null), cat.porId, valores, (c) => c.tipo === 'arquivo'));
  }
  exigirPreenchidos([...new Set(faltam)], quando);
}

// fase de entrada: a primeira; escolher outra é de advogado ou do responsável
function faseDeEntrada(fases, pedida, u) {
  const primeira = fases.find((f) => f.ativo);
  if (!primeira) falha(409, 'Este quadro ainda não tem fases.');
  const id = inteiro(pedida, { campo: 'a fase' });
  if (!id || id === primeira.id) return primeira;
  const fase = fases.find((f) => f.id === id && f.ativo);
  if (!fase) falha(400, 'Fase não encontrada neste quadro.');
  if (!ehAdvogado(u)) falha(403, 'Seu acesso cria cartões só na primeira fase.');
  return fase;
}

// ---------- duplicados (mesmo título, telefone ou CPF/CNPJ no mesmo fluxo) ----------
function marcas(titulo, valores, cat) {
  const out = [];
  const t = String(titulo || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (t) out.push(`titulo:${t}`);
  for (const [chave, v] of Object.entries(valores || {})) {
    const tipo = cat.porChave.get(chave)?.tipo;
    if (tipo === 'telefone') out.push(`telefone:${String(v).replace(/^55(?=\d{10,11}$)/, '')}`);
    if (DOCUMENTOS.includes(tipo)) out.push(`documento:${v}`);
  }
  return out;
}

async function marcasDoFluxo(fluxoId, cat) {
  const cards = await linhas('SELECT id, titulo, valores FROM cards WHERE fluxo_id = $1 AND NOT arquivado ORDER BY id', [fluxoId]);
  const grupos = new Map();
  for (const c of cards) {
    for (const marca of new Set(marcas(c.titulo, c.valores, cat))) {
      if (!grupos.has(marca)) grupos.set(marca, []);
      grupos.get(marca).push({ id: c.id, titulo: c.titulo });
    }
  }
  return grupos;
}

async function possiveisDuplicados(card, cat) {
  const grupos = await marcasDoFluxo(card.fluxo_id, cat);
  const ids = new Set(marcas(card.titulo, card.valores, cat).flatMap((m) => (grupos.get(m) || []).map((c) => c.id)));
  ids.delete(card.id);
  return [...ids];
}

// ---------- colunas do cartão ----------
function lerTags(v) {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) falha(400, 'Etiquetas precisam ser uma lista.');
  const tags = [...new Set(v.map((x) => x.trim()).filter(Boolean))];
  if (tags.length > 20 || tags.some((x) => x.length > 40)) falha(400, 'Até 20 etiquetas de 40 caracteres.');
  return tags;
}

async function colunasDoCard(corpo, u) {
  const out = {};
  if (corpo.responsavel_id !== undefined) out.responsavel_id = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id);
  if (corpo.tags !== undefined) out.tags = lerTags(corpo.tags ?? []);
  if (corpo.prazo !== undefined) out.prazo = data(corpo.prazo, { campo: 'o prazo' });
  for (const [coluna, campo, tabela, erro] of COLUNAS_VINCULO) {
    if (corpo[coluna] === undefined) continue;
    out[coluna] = inteiro(corpo[coluna], { campo });
    if (out[coluna] && coluna === 'processo_id' && !ehJuridico(u)) falha(403, 'Seu acesso não permite ligar o cartão a um processo.');
    if (out[coluna] && !(await linha(`SELECT 1 FROM ${tabela} WHERE id = $1`, [out[coluna]]))) falha(400, erro);
  }
  if (corpo.conversa_id !== undefined) {
    out.conversa_id = inteiro(corpo.conversa_id, { campo: 'a conversa' });
    if (out.conversa_id) {
      const conv = await linha('SELECT id, responsavel_id, setor_id, numero_id FROM wa_conversas WHERE id = $1', [out.conversa_id]);
      if (!conv || !(await conversaNoAlcance(u, conv))) falha(400, 'Conversa não encontrada.');
    }
  }
  return out;
}

export async function gravar(cardId, colunas, extra = [], { conferindo = false, automacao = false } = {}) {
  // travas de fase (src/travas.js) e de prazo sem conferência (src/prazo-cartao.js): no ponto único por onde todo cartão
  // muda de fase, seja pessoa ou automação. "conferindo" = quem move está digitando o prazo e pode conferi-lo.
  const antes = await linha('SELECT fase_id, prazo, valores, processo_id FROM cards WHERE id = $1', [cardId]);
  if (antes) colunas = await espelharPrazoFatal(antes, { ...colunas }, { automacao });
  if (colunas.fase_id !== undefined && antes?.fase_id !== colunas.fase_id) {
    await exigirTrava(cardId, colunas.fase_id);
    if (!conferindo) await exigirPrazoConferido(cardId, colunas.fase_id);
  }
  if (colunas.arquivado === true) await exigirPrazoConferido(cardId);
  const chaves = Object.keys(colunas);
  const sets = chaves.map((k, i) => `${k} = $${i + 2}`);
  const vals = chaves.map((k) => (k === 'valores' ? JSON.stringify(colunas[k]) : colunas[k]));
  await query(`UPDATE cards SET ${[...sets, ...extra, 'atualizado_em = now()'].join(', ')} WHERE id = $1`, [cardId, ...vals]);
  // ligou o cartão a um processo, ou preencheu os honorários com ele já ligado
  const processo = colunas.processo_id !== undefined ? colunas.processo_id : antes?.processo_id;
  if (processo && (processo !== antes?.processo_id
    || (colunas.valores && CAMPOS_DE_HONORARIOS.some((k) => (colunas.valores[k] ?? null) !== (antes.valores?.[k] ?? null))))) await levarHonorariosAoProcesso(cardId);
  if (colunas.fase_id !== undefined && antes && antes.fase_id !== colunas.fase_id && !(await fimDoCaminho(colunas.fase_id))) {
    await reabrirPrazosDoCartao(cardId);
  }
}

export async function inserirCard(c) {
  await exigirTrava(null, c.fase_id); // cartão novo ainda não tem peça: não nasce numa fase travada
  c = await espelharPrazoFatal({ prazo: null, valores: {} }, { ...c });
  const chaves = Object.keys(c);
  const novo = await linha(`INSERT INTO cards (${chaves.join(', ')}) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    chaves.map((k) => (k === 'valores' ? JSON.stringify(c[k]) : c[k])));
  if (c.processo_id) await levarHonorariosAoProcesso(novo.id);
  return novo;
}

const exigirAtivo = (card) => { if (card.arquivado) falha(409, 'Este cartão está arquivado. Desarquive antes de mexer.'); };

// ---------- cartões ----------
// "formulário pendente": falta obrigatório para o cartão sair da fase onde está (na primeira, também os anexos iniciais)
async function marcadorDePendencia(fluxoId, cat) {
  const formularios = new Map((await linhas('SELECT fase_id, itens FROM fluxo_formularios WHERE fluxo_id = $1', [fluxoId]))
    .map((f) => [f.fase_id, f.itens]));
  const primeira = (await fasesDe(fluxoId)).find((f) => f.ativo)?.id;
  return (card) => faltando(formularios.get(card.fase_id), cat.porId, card.valores, cobrar(card)).length > 0
    || (card.fase_id === primeira && faltando(formularios.get(null), cat.porId, card.valores, (c) => c.tipo === 'arquivo').length > 0);
}

async function listarCards(fluxoId, u, params) {
  const fluxo = await buscarFluxo(fluxoId, u);
  const cat = await catalogo();
  const vals = [fluxoId];
  const where = ['c.fluxo_id = $1'];
  const p = (v) => { vals.push(v); return `$${vals.length}`; };

  const arquivados = opcao(params.get('arquivados'), ['0', '1', 'todos'], { campo: 'arquivados', padrao: '0' });
  if (arquivados !== 'todos') where.push(arquivados === '1' ? 'c.arquivado' : 'NOT c.arquivado');
  const fase = inteiro(params.get('fase'), { campo: 'a fase' });
  if (fase) where.push(`c.fase_id = ${p(fase)}`);
  const resp = inteiro(params.get('responsavel'), { campo: 'o responsável' });
  if (resp) where.push(`c.responsavel_id = ${p(resp)}`);
  const tags = (params.get('tags') || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (tags.length) where.push(`c.tags && ${p(tags)}::text[]`);
  for (const [nome, expr] of [['criado_de', 'c.criado_em::date >='], ['criado_ate', 'c.criado_em::date <='],
    ['atualizado_de', 'c.atualizado_em::date >='], ['atualizado_ate', 'c.atualizado_em::date <=']]) {
    const d = data(params.get(nome), { campo: nome });
    if (d) where.push(`${expr} ${p(d)}::date`);
  }
  // período do prazo: a mesma data que o cartão mostra (inclusive a sugerida, que ninguém conferiu, e a do prazo criado)
  const periodo = [];
  for (const [nome, sinal] of [['prazo_de', '>='], ['prazo_ate', '<=']]) {
    const d = data(params.get(nome), { campo: nome });
    if (d) periodo.push(`y.prazo_efetivo::date ${sinal} ${p(d)}::date`);
  }
  const busca = texto(params.get('texto'), { campo: 'busca', max: 100 });
  if (busca) {
    const termo = p(contendo(busca));
    const valores = escondeValores(u) ? `(c.valores - ${p(chavesDeMoeda(cat))}::text[])` : 'c.valores';
    where.push(`(${semAcentoSql('c.titulo')} LIKE ${termo} OR ${semAcentoSql(`${valores}::text`)} LIKE ${termo})`);
  }
  for (const [nome, bruto] of params) {
    if (!nome.startsWith('campo.')) continue;
    const campo = cat.porChave.get(nome.slice(6));
    if (!campo) falha(400, `Campo desconhecido no filtro: ${nome.slice(6, 66)}.`);
    if (campo.tipo === 'moeda' && escondeValores(u)) falha(403, 'Seu cargo não permite filtrar por valores.');
    // normaliza como foi gravado (CPF sem pontos, moeda em centavos...); em listas, procura o item
    const multi = ['lista_verificacao', 'checklist_horizontal', 'tag', 'arquivo'].includes(campo.tipo);
    const norm = campo.tipo === 'declaracao' ? booleano(bruto, false)
      : validarValor(campo, multi ? [bruto] : bruto);
    if (norm === null) continue;
    const alvo = String(Array.isArray(norm) ? norm[0] : norm);
    const k = p(campo.chave);
    const v = p(alvo);
    where.push(`CASE WHEN jsonb_typeof(c.valores->${k}) = 'array'
      THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.valores->${k}) x WHERE x = ${v})
      ELSE c.valores->>${k} = ${v} END`);
  }

  const limite = inteiro(params.get('limite'), { campo: 'limite', min: 1, max: 1000 }) || 500;
  const pagina = inteiro(params.get('pagina'), { campo: 'página' }) || 1;
  const filtro = where.join(' AND ');
  // a ordem e a contagem de urgentes valem para todos os cartões do filtro, não só para a página entregue
  const ordem = opcao(params.get('ordem'), ORDENS, { campo: 'ordem' });
  const base = `(${selecionarCards(u)} WHERE ${filtro})`;
  const todos = periodo.length ? `(SELECT y.* FROM ${base} y WHERE ${periodo.join(' AND ')}) x` : `${base} x`;
  const quais = periodo.length ? `c.id IN (SELECT x.id FROM ${todos})` : filtro;
  const { total } = await linha(`SELECT count(*)::int AS total FROM cards c WHERE ${quais}`, vals);
  const comHoje = [...vals, hoje()];
  const dia = `$${comHoje.length}`;
  const rows = await linhas(`SELECT x.* FROM ${todos}
    ORDER BY ${ordem ? ordenarCards(ordem, dia) : 'x.entrou_na_fase_em DESC, x.id DESC'}
    LIMIT ${limite} OFFSET ${(pagina - 1) * limite}`, ordem ? comHoje : vals);
  const { urgentes } = await linha(`SELECT count(*)::int AS urgentes FROM ${todos}
    WHERE NOT x.fase_fechada AND x.prazo_efetivo::date <= ${dia}::date`, comHoje);
  // soma do campo de valor do quadro (funil), sobre todos os cartões do filtro; só para quem vê valores
  const campoValor = cat.porChave.get(fluxo.config.campo_valor);
  let soma;
  if (campoValor && !(campoValor.tipo === 'moeda' && escondeValores(u))) {
    const k = `$${vals.length + 1}`;
    soma = Number((await linha(`SELECT coalesce(sum(CASE WHEN jsonb_typeof(c.valores->${k}) = 'number'
      THEN (c.valores->>${k})::numeric END), 0)::float8 AS n FROM cards c WHERE ${quais}`, [...vals, campoValor.chave])).n);
  }
  const pendente = await marcadorDePendencia(fluxoId, cat);
  // "quantidade" e não "total": o filtro de cargo sem valores apaga campos total*
  return [200, { cards: rows.map((c) => ({ ...formatarCard(c, cat, u), formulario_pendente: pendente(c) })),
    quantidade: total, urgentes, pagina, limite, ...(soma === undefined ? {} : { soma }) }];
}

async function criarCard(fluxoId, corpo, u) {
  const fluxo = await buscarFluxo(fluxoId, u);
  if (!fluxo.ativo) falha(409, 'Este quadro está desativado.');
  const cat = await catalogo();
  const fase = faseDeEntrada(await fasesDe(fluxoId), corpo.fase_id, u);
  const titulo = texto(corpo.titulo, { campo: 'o título', max: 200, obrigatorio: true });
  const novos = await prepararValores(corpo.valores, cat, u, null);
  const valores = juntar({}, novos);
  exigirPreenchidos(faltando(await itensDoFormulario(fluxoId, null), cat.porId, valores, (c) => c.tipo !== 'arquivo'), 'criar o cartão');
  const colunas = { ...colunasDosVinculos(novos, cat), ...(await colunasDoCard(corpo, u)) };
  const mudancas = [];
  const id = await transacao(async () => {
    const novo = await inserirCard({ responsavel_id: u.id, ...colunas, fluxo_id: fluxoId, fase_id: fase.id, titulo, valores, criado_por: u.id });
    await evento(mudancas, novo.id, 'criado', u, { para: fase.nome, dados: { fluxo_id: fluxoId, fase_id: fase.id }, fluxoId });
    return novo.id;
  });
  await avisar(mudancas);
  const card = await buscarCard(id, u);
  return [201, { card: formatarCard(card, cat, u), possiveis_duplicados: await possiveisDuplicados(card, cat) }];
}

async function verCard(id, u) {
  const card = await buscarCard(id, u);
  const cat = await catalogo();
  let eventos = await linhas(`SELECT e.id, e.tipo, e.de, e.para, e.dados, e.usuario_id, e.automacao_id, e.criado_em, us.nome AS usuario_nome,
      au.nome AS automacao_nome
    FROM card_eventos e LEFT JOIN usuarios us ON us.id = e.usuario_id LEFT JOIN automacoes au ON au.id = e.automacao_id
    WHERE e.card_id = $1 ORDER BY e.id`, [id]);
  if (escondeValores(u)) {
    const moeda = new Set(chavesDeMoeda(cat));
    eventos = eventos.map((e) => (e.tipo === 'campo' && moeda.has(e.dados?.chave) ? { ...e, de: null, para: null } : e));
  }
  const comentarios = await linhas(`SELECT m.id, m.texto, m.usuario_id, m.criado_em, us.nome AS usuario_nome,
      (SELECT au.nome FROM card_eventos e JOIN automacoes au ON au.id = e.automacao_id WHERE m.usuario_id IS NULL
        AND e.card_id = m.card_id AND e.tipo = 'comentario' AND e.dados->>'comentario_id' = m.id::text LIMIT 1) AS automacao_nome
    FROM card_comentarios m LEFT JOIN usuarios us ON us.id = m.usuario_id WHERE m.card_id = $1 ORDER BY m.id`, [id]);
  const tarefas = await linhas(`SELECT t.id, t.titulo, t.descricao, t.vencimento, t.situacao, t.responsavel_id, us.nome AS responsavel_nome,
      -- o prazo fatal mudou (ou a data da publicação foi corrigida) depois de o vencimento da tarefa ter sido definido
      (t.situacao = 'aberta' AND t.vencimento IS NOT NULL AND EXISTS (SELECT 1 FROM card_eventos e WHERE e.card_id = t.card_id AND e.tipo = 'campo'
        AND e.criado_em > t.vencimento_em AND (e.dados->>'conferido' = 'false'
          OR ((e.dados->>'campo' = 'prazo' OR e.dados->>'chave' = $2) AND e.de IS NOT NULL AND e.de IS DISTINCT FROM e.para)))) AS conferir_vencimento
    FROM tarefas t LEFT JOIN usuarios us ON us.id = t.responsavel_id WHERE t.card_id = $1 ORDER BY t.vencimento NULLS LAST, t.id`, [id, CAMPO_FATAL]);
  const anexos = await linhas(`SELECT d.id, d.titulo, d.nome_arquivo, d.mime, d.tamanho_bytes, d.assinado, d.criado_em, fd.drive_link AS drive_link, (fd.id IS NOT NULL) AS no_drive
    FROM documentos_arquivos d LEFT JOIN drive_fila fd ON fd.fonte = 'arquivo' AND fd.fonte_id = d.id AND fd.situacao = 'enviado'
    WHERE d.card_id = $1${ehJuridico(u) ? '' : ' AND d.processo_id IS NULL'} ORDER BY d.id`, [id]);
  // o que propor ao criar a tarefa deste prazo
  const fatal = card.prazo_a_conferir ? null : card.prazo_fatal;
  return [200, { card: formatarCard(card, cat, u), eventos, comentarios, tarefas, anexos,
    vencimento_sugerido: fatal && !card.fase_fechada ? await vencimentoAntesDe(fatal) : null,
    tem_relato: !!(await linha(`SELECT 1 FROM relatos WHERE card_id = $1 AND situacao = 'aprovado' LIMIT 1`, [id])) }];
}

async function editarCard(id, corpo, u, req) {
  const cat = await catalogo();
  const mudancas = [];
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    exigirAtivo(card);
    const novos = await prepararValores(corpo.valores, cat, u, id, card.valores);
    const colunas = { ...colunasDosVinculos(novos, cat), ...(await colunasDoCard(corpo, u)) };
    if (corpo.titulo !== undefined) colunas.titulo = texto(corpo.titulo, { campo: 'o título', max: 200, obrigatorio: true });
    if (!Object.keys(colunas).length && !Object.keys(novos).length) falha(400, 'Nada para alterar.');
    exigirQuemMudaPrazo(card, colunas, novos, u);
    await gravar(id, { ...colunas, valores: juntar(card.valores, novos) });
    await levarDataAoPrazo(id, card.prazo, u);
    await registrarValores(mudancas, card, novos, cat, u, card.fluxo_id, req);
    for (const [coluna, v] of Object.entries(colunas)) {
      if (JSON.stringify(card[coluna] ?? null) === JSON.stringify(v ?? null)) continue;
      const marca = coluna === 'prazo' ? await conferencia(card, v, u, req, card.prazo) : {};
      await evento(mudancas, id, 'campo', u, { de: valorEmTexto(card[coluna]), para: valorEmTexto(v), dados: { campo: coluna, ...(coluna === 'prazo' ? { chave: CAMPO_FATAL } : {}), ...marca }, fluxoId: card.fluxo_id });
    }
  });
  await avisar(mudancas);
  return [200, { card: formatarCard(await buscarCard(id, u), cat, u) }];
}

async function moverCard(id, corpo, u, req) {
  const cat = await catalogo();
  const mudancas = [];
  // "simular" faz todas as conferências sem gravar: a tela usa para avisar na hora e só mover depois do "Desfazer"
  const simular = booleano(corpo.simular, false);
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    exigirAtivo(card);
    const fases = await fasesDe(card.fluxo_id);
    const paraId = inteiro(corpo.fase_id, { campo: 'a fase', obrigatorio: true });
    const destino = fases.find((f) => f.id === paraId && f.ativo);
    if (!destino) falha(400, 'Fase não encontrada neste quadro.');
    if (destino.id === card.fase_id) falha(400, 'O cartão já está nesta fase.');
    const config = card.fluxo_config;
    if (config.restringir_movimento
      && !(await linha('SELECT 1 FROM fluxo_transicoes WHERE fase_de = $1 AND fase_para = $2', [card.fase_id, destino.id]))) {
      falha(409, `Este quadro não permite passar de "${card.fase_nome}" para "${destino.nome}".`);
    }
    exigirQuemPodeFinalizar(destino, u);
    const novos = await prepararValores(corpo.valores, cat, u, id, card.valores);
    exigirQuemMudaPrazo(card, {}, novos, u);
    const valores = juntar(card.valores, novos);
    await exigirSaida(card, fases, cat, valores, 'mudar de fase');
    let motivo = null;
    if (config.fases_perda?.includes(destino.id)) {
      motivo = texto(corpo.motivo_perda, { campo: 'o motivo da perda', max: 100, obrigatorio: !!config.motivos_de_perda?.length });
      if (config.motivos_de_perda?.length && !config.motivos_de_perda.includes(motivo)) falha(400, 'Escolha um dos motivos de perda do quadro.');
    }
    const conferindo = digitouPrazo(card, novos, u);
    await exigirQuemEncerra(id, u, destino.id);
    if (simular) {
      await exigirTrava(id, destino.id);
      if (!conferindo) await exigirPrazoConferido(id, destino.id);
      return;
    }
    await gravar(id, { ...colunasDosVinculos(novos, cat), valores, fase_id: destino.id, motivo_perda: motivo }, ['entrou_na_fase_em = now()'], { conferindo });
    await levarDataAoPrazo(id, card.prazo, u);
    await cumprirPrazoDoCartao(id, destino.id, u);
    await registrarValores(mudancas, card, novos, cat, u, card.fluxo_id, req);
    await evento(mudancas, id, 'moveu', u, { de: card.fase_nome, para: destino.nome,
      dados: { de_fase_id: card.fase_id, para_fase_id: destino.id, ...(motivo ? { motivo_perda: motivo } : {}) }, fluxoId: card.fluxo_id });
  });
  await avisar(mudancas);
  return [200, { card: formatarCard(await buscarCard(id, u), cat, u), ...(simular ? { simulado: true } : {}) }];
}

async function enviarCard(id, corpo, u, req) {
  const cat = await catalogo();
  const mudancas = [];
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    exigirAtivo(card);
    const destino = await buscarFluxo(inteiro(corpo.fluxo_id, { campo: 'o quadro de destino', obrigatorio: true }), u);
    if (!destino.ativo) falha(409, 'O quadro de destino está desativado.');
    if (destino.id === card.fluxo_id) falha(400, 'O cartão já está neste quadro. Para trocar de fase, mova o cartão.');
    const fase = faseDeEntrada(await fasesDe(destino.id), corpo.fase_id, u);
    exigirQuemPodeFinalizar(fase, u);
    await exigirQuemEncerra(id, u, fase.id);
    const novos = await prepararValores(corpo.valores, cat, u, id, card.valores);
    exigirQuemMudaPrazo(card, {}, novos, u);
    const valores = juntar(card.valores, novos);
    await exigirSaida(card, await fasesDe(card.fluxo_id), cat, valores, 'enviar para outro quadro');
    exigirPreenchidos(faltando(await itensDoFormulario(destino.id, null), cat.porId, valores, cobrar(card)), `entrar em "${destino.nome}"`);
    await gravar(id, { ...colunasDosVinculos(novos, cat), valores, fluxo_id: destino.id, fase_id: fase.id, motivo_perda: null },
      ['entrou_na_fase_em = now()'], { conferindo: digitouPrazo(card, novos, u) });
    await levarDataAoPrazo(id, card.prazo, u);
    await cumprirPrazoDoCartao(id, fase.id, u);
    await registrarValores(mudancas, card, novos, cat, u, destino.id, req);
    await evento(mudancas, id, 'fluxo', u, { de: card.fluxo_nome, para: destino.nome,
      dados: { de_fluxo_id: card.fluxo_id, de_fase_id: card.fase_id, para_fluxo_id: destino.id, para_fase_id: fase.id }, fluxoId: destino.id });
  });
  await avisar(mudancas);
  return [200, { card: formatarCard(await buscarCard(id, u), cat, u) }];
}

/** "Cumprir": leva o cartão à fase do fim do caminho do quadro dele, com as mesmas exigências de mover. */
async function cumprirCard(id, corpo, u, req) {
  if (!podeConferirPrazo(u)) falha(403, 'Só advogado ou assistente jurídico cumpre prazo, entrando com o próprio login.');
  const card = await buscarCard(id, u);
  const fim = await linha(`SELECT fa.id, fa.nome FROM fluxo_fases fa WHERE fa.fluxo_id = $1 AND fa.ativo AND ${sqlFimDoCaminho('fa')}
    ORDER BY fa.posicao, fa.id LIMIT 1`, [card.fluxo_id]);
  if (!fim) falha(409, 'Neste quadro o prazo não é cumprido: abra o cartão e siga o fluxo até o fim.');
  try {
    const [status, resposta] = await moverCard(id, { ...corpo, fase_id: fim.id }, u, req);
    return [status, { ...resposta, fase: fim }];
  } catch (e) {
    if (e.extra?.faltando) e.extra.fase_id = fim.id; // a tela abre o formulário já na fase certa
    throw e;
  }
}

/** "Desfazer" do cumprir: volta o cartão para a fase de onde saiu, mesmo que o quadro restrinja a volta. */
async function desfazerCumprir(id, u, req) {
  if (!podeConferirPrazo(u)) falha(403, 'Só advogado ou assistente jurídico desfaz o cumprimento de um prazo.');
  const mudancas = [];
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    exigirAtivo(card);
    const ultimo = await linha(`SELECT de, dados FROM card_eventos WHERE card_id = $1 AND tipo = 'moveu' ORDER BY id DESC LIMIT 1`, [id]);
    const antes = Number(ultimo?.dados?.de_fase_id);
    const fase = (await fasesDe(card.fluxo_id)).find((f) => f.id === antes && f.ativo);
    if (!fase || Number(ultimo.dados.para_fase_id) !== card.fase_id || !(await fimDoCaminho(card.fase_id))) {
      falha(409, 'Não dá mais para desfazer: o cartão mudou depois.');
    }
    await gravar(id, { fase_id: fase.id, motivo_perda: null }, ['entrou_na_fase_em = now()']);
    await evento(mudancas, id, 'moveu', u, { de: card.fase_nome, para: fase.nome,
      dados: { de_fase_id: card.fase_id, para_fase_id: fase.id, desfeito: true }, fluxoId: card.fluxo_id });
    await registrarAuditoria({ usuario: u, acao: 'card.cumprimento_desfeito', entidade: 'card', entidadeId: id, req, obrigatoria: true });
  });
  return [200, { ok: true }];
}

/** "Confirmar prazo" e "Não há prazo": só em cartão de publicação, só advogado ou assistente jurídico. */
async function conferirPrazo(id, corpo, u, req) {
  const mudancas = [];
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    if (!podeConferirPrazo(u)) falha(403, 'Só advogado ou assistente jurídico confere o prazo, entrando com o próprio login.');
    exigirAtivo(card);
    if (!card.publicacao) falha(400, 'Este cartão não veio de uma publicação.');
    const semPrazo = booleano(corpo.sem_prazo, false);
    const novo = semPrazo ? null : data(corpo.prazo, { campo: 'o prazo' });
    if (!semPrazo && !novo) falha(400, 'Informe a data do prazo, ou marque que não há prazo.');
    await gravar(id, { prazo: novo });
    if (novo) {
      await levarDataAoPrazo(id, card.prazo, u);
      await marcarPublicacoesLidas(card, u);
    }
    const eventos = [];
    await evento(eventos, id, 'campo', u, { de: valorEmTexto(card.prazo), para: valorEmTexto(novo),
      dados: { campo: 'prazo', chave: CAMPO_FATAL, conferido: true, data: novo }, fluxoId: card.fluxo_id });
    // automações só são avisadas se a data do cartão mudou de fato
    if ((card.prazo ?? null) !== novo) mudancas.push(...eventos);
    await registrarAuditoria({ usuario: u, acao: semPrazo ? 'card.sem_prazo' : 'card.prazo_conferido', entidade: 'card',
      entidadeId: id, antes: { prazo: card.prazo }, depois: { prazo: novo }, req, obrigatoria: true });
  });
  await avisar(mudancas);
  return [200, { card: formatarCard(await buscarCard(id, u), await catalogo(), u) }];
}

async function acaoNoCard(id, acao, corpo, u, req) {
  const mudancas = [];
  if (acao === 'mover') return moverCard(id, corpo, u, req);
  if (acao === 'enviar') return enviarCard(id, corpo, u, req);
  if (acao === 'conferir-prazo') return conferirPrazo(id, corpo, u, req);
  if (acao === 'cumprir') return cumprirCard(id, corpo, u, req);
  if (acao === 'desfazer-cumprir') return desfazerCumprir(id, u, req);
  let resposta;
  await transacao(async () => {
    const card = await buscarCard(id, u, { travar: true });
    const fluxoId = card.fluxo_id;
    if (acao === 'arquivar' || acao === 'desarquivar') {
      const arquivar = acao === 'arquivar';
      if (card.arquivado !== arquivar) {
        if (arquivar) await exigirQuemEncerra(id, u);
        await gravar(id, { arquivado: arquivar });
        await evento(mudancas, id, arquivar ? 'arquivado' : 'desarquivado', u, { fluxoId });
      }
      resposta = [200, { ok: true, arquivado: arquivar }];
    } else if (acao === 'comentarios') {
      const t = texto(corpo.texto, { campo: 'o comentário', max: 5000, obrigatorio: true });
      const c = await linha('INSERT INTO card_comentarios (card_id, usuario_id, texto) VALUES ($1, $2, $3) RETURNING id, texto, usuario_id, criado_em', [id, u.id, t]);
      await evento(mudancas, id, 'comentario', u, { dados: { comentario_id: c.id }, fluxoId });
      resposta = [201, { comentario: { ...c, usuario_nome: u.nome } }];
    } else {
      exigirAtivo(card);
      const titulo = texto(corpo.titulo, { campo: 'o título', max: 200, obrigatorio: true });
      const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 5000 });
      const vencimento = data(corpo.vencimento, { campo: 'o vencimento' });
      const responsavel = corpo.responsavel_id === undefined ? u.id
        : await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id);
      const tarefa = await linha(`INSERT INTO tarefas (titulo, descricao, vencimento, responsavel_id, cliente_id, processo_id, card_id, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, titulo, descricao, vencimento, responsavel_id, situacao, card_id`,
      [titulo, descricao, vencimento, responsavel, card.cliente_id, card.processo_id, id, u.id]);
      await evento(mudancas, id, 'tarefa', u, { para: 'aberta', dados: { tarefa_id: tarefa.id, titulo }, fluxoId });
      resposta = [201, { tarefa }];
    }
  });
  await avisar(mudancas);
  return resposta;
}

// ---------- importar planilha ----------
const COLUNAS_FIXAS = ['titulo', 'fase', 'responsavel', 'tags', 'prazo'];
const dataBr = (t) => t.replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1');

function valorDaPlanilha(campo, t, emails) {
  if (['lista_verificacao', 'checklist_horizontal', 'tag'].includes(campo.tipo)) return t.split('|').map((x) => x.trim()).filter(Boolean);
  if (campo.tipo === 'declaracao') return /^(sim|s|1|true|x)$/i.test(t);
  if (['data', 'vencimento'].includes(campo.tipo)) return dataBr(t);
  if (campo.tipo === 'data_hora') return dataBr(t).replace(' ', 'T');
  if (campo.tipo === 'responsavel') return emails.get(t.toLowerCase()) ?? t;
  return t;
}

async function importarCsv(fluxoId, corpo, u, req) {
  exigirDono(u);
  const fluxo = await buscarFluxo(fluxoId, u);
  if (typeof corpo.csv !== 'string' || !corpo.csv.trim()) falha(400, 'Envie o conteúdo da planilha em "csv".');
  const { cabecalho, linhas: dados } = lerCsv(corpo.csv);
  if (dados.length > LIMITE_IMPORTACAO) falha(400, `Importe no máximo ${LIMITE_IMPORTACAO} linhas por vez.`);
  const cat = await catalogo();
  const porRotulo = new Map(cat.campos.map((c) => [chaveDe(c.rotulo), c]));
  const colunas = cabecalho.map((nome) => {
    const chave = chaveDe(nome);
    if (COLUNAS_FIXAS.includes(chave)) return { fixa: chave };
    const campo = cat.porChave.get(chave) || porRotulo.get(chave);
    if (!campo) falha(400, `Coluna sem campo correspondente: "${nome.slice(0, 60)}".`);
    if (campo.tipo === 'arquivo') falha(400, `"${campo.rotulo}" é um anexo e não pode vir na planilha.`);
    return { campo };
  });
  if (!colunas.some((c) => c.fixa === 'titulo')) falha(400, 'A planilha precisa de uma coluna "titulo".');
  const fases = (await fasesDe(fluxoId)).filter((f) => f.ativo);
  const padrao = faseDeEntrada(fases, corpo.fase_id, u);
  const emails = new Map((await linhas('SELECT id, email FROM usuarios WHERE conta_id = $1 AND ativo', [u.conta_id]))
    .map((x) => [String(x.email).toLowerCase(), x.id]));

  const prontos = [];
  const erros = [];
  for (const [i, celulas] of dados.entries()) {
    try {
      const card = { fluxo_id: fluxoId, fase_id: padrao.id, criado_por: u.id };
      const entrada = {};
      for (const [j, col] of colunas.entries()) {
        const t = String(celulas[j] ?? '').trim();
        if (!t) continue;
        if (col.campo) entrada[col.campo.chave] = valorDaPlanilha(col.campo, t, emails);
        else if (col.fixa === 'titulo') card.titulo = texto(t, { campo: 'o título', max: 200 });
        else if (col.fixa === 'tags') card.tags = lerTags(t.split('|'));
        else if (col.fixa === 'prazo') card.prazo = data(dataBr(t), { campo: 'o prazo' });
        else if (col.fixa === 'fase') {
          const fase = fases.find((f) => f.nome.toLowerCase() === t.toLowerCase());
          if (!fase) falha(400, `Fase "${t.slice(0, 60)}" não existe neste quadro.`);
          card.fase_id = fase.id;
        } else {
          card.responsavel_id = emails.get(t.toLowerCase());
          if (!card.responsavel_id) falha(400, 'Responsável não encontrado (use o e-mail de alguém da equipe).');
        }
      }
      if (!card.titulo) falha(400, 'Preencha o título.');
      // importação é migração de dados: os obrigatórios dos formulários não são cobrados aqui
      const novos = await prepararValores(entrada, cat, u, null);
      prontos.push({ ...card, ...colunasDosVinculos(novos, cat), valores: juntar({}, novos) });
    } catch (e) {
      if (!e.status) throw e;
      erros.push({ linha: i + 2, erro: e.message });
      if (erros.length >= 50) break;
    }
  }
  if (erros.length) falha(400, `Nada foi importado: há ${erros.length} linha(s) com problema.`, { erros });

  const grupos = await marcasDoFluxo(fluxoId, cat);
  const repetidos = prontos.filter((c) => marcas(c.titulo, c.valores, cat).some((m) => grupos.has(m))).length;
  const resumo = { linhas: prontos.length, possiveis_duplicados: repetidos };
  if (booleano(corpo.simular, false)) return [200, { ...resumo, importados: 0, simulado: true }];
  // sem aoMudarCard: trazer dados antigos não pode disparar automações (mensagens a clientes, tarefas...)
  await transacao(async () => {
    for (const card of prontos) {
      const novo = await inserirCard(card);
      await evento([], novo.id, 'criado', u, { dados: { fluxo_id: fluxoId, fase_id: card.fase_id, importado: true }, fluxoId });
    }
  });
  await registrarAuditoria({ usuario: u, acao: 'fluxo.importar', entidade: 'fluxo', entidadeId: fluxo.id, depois: { cartoes: prontos.length }, req });
  return [201, { ...resumo, importados: prontos.length }];
}

// ---------- configuração: fluxos ----------
function lerCor(v) {
  if (v === undefined || v === null || v === '') return null;
  const cor = String(v).toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(cor)) falha(400, 'Cor inválida (use #RRGGBB).');
  return cor;
}

function listaDeIds(v, campo) {
  if (!Array.isArray(v)) falha(400, `${campo} precisa ser uma lista.`);
  return [...new Set(v.map((x) => inteiro(x, { campo, obrigatorio: true })))];
}

/** Só as chaves conhecidas; cada uma conferida. Devolve apenas o que veio (o resto da configuração continua). */
async function lerConfig(c, fluxoId) {
  if (c === undefined || c === null) return {};
  if (typeof c !== 'object' || Array.isArray(c)) falha(400, 'Configuração inválida.');
  const out = {};
  if (c.cargos !== undefined) {
    out.cargos = listaDeIds(c.cargos ?? [], 'cargos');
    const n = await linha('SELECT count(*)::int AS n FROM cargos WHERE id = ANY($1::int[])', [out.cargos]);
    if (n.n !== out.cargos.length) falha(400, 'Cargo não encontrado.');
  }
  if (c.motivos_de_perda !== undefined) {
    if (!Array.isArray(c.motivos_de_perda)) falha(400, 'Motivos de perda precisam ser uma lista.');
    out.motivos_de_perda = [...new Set(c.motivos_de_perda.map((x) => texto(x, { campo: 'o motivo', max: 100 })).filter(Boolean))].slice(0, 50);
  }
  for (const k of ['fases_ganho', 'fases_perda']) {
    if (c[k] === undefined) continue;
    out[k] = listaDeIds(c[k] ?? [], 'fases');
    const ids = new Set(fluxoId ? (await fasesDe(fluxoId)).map((f) => f.id) : []);
    if (out[k].some((id) => !ids.has(id))) falha(400, 'Fase não encontrada neste quadro.');
  }
  if (c.campo_valor !== undefined) {
    if (c.campo_valor !== null && c.campo_valor !== '' && typeof c.campo_valor !== 'string') falha(400, 'O campo de valor precisa ser a chave de um campo.');
    out.campo_valor = c.campo_valor || null;
    if (out.campo_valor && !(await linha(`SELECT 1 FROM fluxo_campos WHERE chave = $1 AND tipo IN ('moeda', 'numero')`, [out.campo_valor]))) {
      falha(400, 'O campo de valor precisa ser um campo de moeda ou número.');
    }
  }
  if (c.restringir_movimento !== undefined) out.restringir_movimento = booleano(c.restringir_movimento, false);
  // ícone do quadro no menu: só o apelido (o desenho é do painel); vazio = o painel sugere um
  if (c.icone !== undefined) {
    if (c.icone !== null && c.icone !== '' && !(typeof c.icone === 'string' && /^[a-z]{1,30}$/.test(c.icone))) falha(400, 'Ícone inválido.');
    out.icone = c.icone || null;
  }
  if (c.layout_card !== undefined) {
    const l = c.layout_card ?? {};
    if (typeof l !== 'object' || Array.isArray(l) || JSON.stringify(l).length > 10000) falha(400, 'Desenho do cartão inválido.');
    out.layout_card = l;
  }
  return out;
}

async function lerFluxo(corpo, parcial, fluxoId) {
  const out = {};
  if (!parcial || corpo.nome !== undefined) out.nome = texto(corpo.nome, { campo: 'o nome do quadro', max: 80, obrigatorio: true });
  if (!parcial || corpo.descricao !== undefined) out.descricao = texto(corpo.descricao, { campo: 'a descrição', max: 1000 });
  if (!parcial || corpo.cor !== undefined) out.cor = lerCor(corpo.cor);
  if (!parcial || corpo.setor !== undefined) out.setor = opcao(corpo.setor, SETORES, { campo: 'setor', padrao: 'operacional' });
  if (parcial && corpo.ativo !== undefined) out.ativo = booleano(corpo.ativo, true);
  const config = await lerConfig(corpo.config, fluxoId);
  return { colunas: out, config };
}

const nomeRepetido = (mensagem) => (e) => { if (e.code === '23505') falha(409, mensagem); throw e; };

const auditar = (u, req, acao, entidade, entidadeId, depois = null) => registrarAuditoria({ usuario: u, acao, entidade, entidadeId, depois, req });

async function reordenar(tabela, ids, atuais) {
  const lista = listaDeIds(ids, 'a ordem');
  if (lista.length !== atuais.length || !atuais.every((a) => lista.includes(a.id))) falha(400, 'Envie todos os itens, cada um uma vez.');
  await transacao(async () => {
    for (const [i, id] of lista.entries()) await query(`UPDATE ${tabela} SET posicao = $2 WHERE id = $1`, [id, i]);
  });
}

async function listarFluxos(u) {
  const fluxos = (await linhas('SELECT * FROM fluxos ORDER BY posicao, id'))
    .filter((f) => podeVerFluxo(u, f.config) && (f.ativo || ehAdvogado(u)));
  const fases = await linhas('SELECT * FROM fluxo_fases ORDER BY posicao, id');
  const contagem = new Map((await linhas('SELECT fase_id, count(*)::int AS n FROM cards WHERE NOT arquivado GROUP BY fase_id'))
    .map((x) => [x.fase_id, x.n]));
  return [200, { fluxos: fluxos.map((f) => ({ ...f, conta_id: undefined,
    fases: fases.filter((x) => x.fluxo_id === f.id).map((x) => ({ ...x, conta_id: undefined, cartoes: contagem.get(x.id) || 0 })) })) }];
}

async function detalharFluxo(id, u) {
  const fluxo = await buscarFluxo(id, u);
  const fases = await fasesDe(id);
  const transicoes = await linhas('SELECT fase_de AS de, fase_para AS para FROM fluxo_transicoes WHERE fluxo_id = $1 ORDER BY 1, 2', [id]);
  const formularios = await linhas('SELECT fase_id, itens FROM fluxo_formularios WHERE fluxo_id = $1 ORDER BY coalesce(fase_id, 0)', [id]);
  const { campos } = await catalogo();
  return [200, { fluxo: { ...fluxo, conta_id: undefined }, fases: fases.map((f) => ({ ...f, conta_id: undefined })), transicoes, formularios, campos }];
}

// ---------- configuração: fases, passagens e formulários ----------
async function lerFase(corpo, parcial, fluxoId, faseId) {
  const out = {};
  if (!parcial || corpo.nome !== undefined) out.nome = texto(corpo.nome, { campo: 'o nome da fase', max: 80, obrigatorio: true });
  if (!parcial || corpo.descricao !== undefined) out.descricao = texto(corpo.descricao, { campo: 'o texto de ajuda', max: 2000 });
  if (!parcial || corpo.cor !== undefined) out.cor = lerCor(corpo.cor);
  if (!parcial || corpo.conclusao !== undefined) out.conclusao = booleano(corpo.conclusao, false);
  if (!parcial || corpo.prazo_dias !== undefined) out.prazo_dias = inteiro(corpo.prazo_dias, { campo: 'o prazo em dias', max: 3650 });
  if (!parcial || corpo.mover_ao_vencer_para !== undefined) {
    out.mover_ao_vencer_para = inteiro(corpo.mover_ao_vencer_para, { campo: 'a fase de destino ao vencer' });
    if (out.mover_ao_vencer_para && (out.mover_ao_vencer_para === faseId
      || !(await linha('SELECT 1 FROM fluxo_fases WHERE id = $1 AND fluxo_id = $2', [out.mover_ao_vencer_para, fluxoId])))) {
      falha(400, 'A fase de destino ao vencer precisa ser outra fase do mesmo quadro.');
    }
  }
  if (!parcial || corpo.exige !== undefined) out.exige = corpo.exige ? opcao(corpo.exige, ['peca', 'peca_aprovada', 'protocolo'], { campo: 'o que a fase exige' }) : null;
  if (parcial && corpo.ativo !== undefined) out.ativo = booleano(corpo.ativo, true);
  return out;
}

// Conferir se algo está em uso precisa enxergar TODOS os cartões do escritório, inclusive os de processos que a pessoa
// não vê (sem isso, quem tem acesso só a alguns processos apagaria o que ainda está em uso). Só conta; nunca devolve dados.
async function emUsoDeTodos(sql, vals) {
  return transacao(async () => {
    await query(`SELECT set_config('app.ve_todos', 'on', true), set_config('app.so_lista', 'off', true)`);
    return linha(sql, vals);
  });
}
async function cartoesNaFase(faseId) {
  return (await emUsoDeTodos('SELECT count(*)::int AS n FROM cards WHERE fase_id = $1', [faseId])).n;
}
const emUso = (mensagem) => (e) => { if (e.code === '23503') falha(409, mensagem); throw e; };

// a trava é o que segura o cartão até o advogado aprovar: quem não aprova também não a tira
function exigirInscritoNaTrava(u) {
  if (u.papel !== 'dono' && u.papel !== 'advogado') falha(403, 'Só advogado muda o que uma fase exige.');
}

async function rotasFases(m, fluxoId, faseId, corpo, u, req) {
  const fases = await fasesDe(fluxoId);
  if (!faseId) {
    if (m !== 'POST') return null;
    const f = await lerFase(corpo, false, fluxoId, null);
    if (f.exige) exigirInscritoNaTrava(u);
    const posicao = fases.length ? Math.max(...fases.map((x) => x.posicao)) + 1 : 0;
    const chaves = Object.keys(f);
    const fase = await linha(`INSERT INTO fluxo_fases (fluxo_id, posicao, ${chaves.join(', ')})
      VALUES ($1, $2, ${chaves.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`, [fluxoId, posicao, ...chaves.map((k) => f[k])]);
    await auditar(u, req, 'fase.criar', 'fluxo', fluxoId, { fase_id: fase.id, nome: fase.nome });
    return [201, { fase: { ...fase, conta_id: undefined } }];
  }
  const atual = fases.find((f) => f.id === faseId);
  if (!atual) falha(404, 'Fase não encontrada.');
  if (m === 'PATCH') {
    const f = await lerFase(corpo, true, fluxoId, faseId);
    if (f.exige !== undefined && f.exige !== atual.exige) exigirInscritoNaTrava(u);
    const chaves = Object.keys(f);
    if (!chaves.length) falha(400, 'Nada para alterar.');
    if (f.ativo === false && await cartoesNaFase(faseId)) falha(409, 'Há cartões nesta fase. Mova-os antes de desativar.');
    const fase = await linha(`UPDATE fluxo_fases SET ${chaves.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [faseId, ...chaves.map((k) => f[k])]);
    await auditar(u, req, 'fase.editar', 'fluxo', fluxoId, { fase_id: faseId, ...f });
    return [200, { fase: { ...fase, conta_id: undefined } }];
  }
  if (m === 'DELETE') {
    const mensagem = 'Há cartões nesta fase (inclusive arquivados). Mova-os ou desative a fase.';
    if (await cartoesNaFase(faseId)) falha(409, mensagem);
    await transacao(async () => {
      await query('DELETE FROM fluxo_fases WHERE id = $1', [faseId]).catch(emUso(mensagem));
      // tira a fase apagada das listas de ganho e perda
      const { config } = await linha('SELECT config FROM fluxos WHERE id = $1', [fluxoId]);
      for (const k of ['fases_ganho', 'fases_perda']) if (config[k]) config[k] = config[k].filter((x) => x !== faseId);
      await query('UPDATE fluxos SET config = $2 WHERE id = $1', [fluxoId, JSON.stringify(config)]);
    });
    await auditar(u, req, 'fase.apagar', 'fluxo', fluxoId, { fase_id: faseId, nome: atual.nome });
    return [200, { ok: true }];
  }
  return null;
}

async function salvarTransicoes(fluxoId, corpo, u, req) {
  if (!Array.isArray(corpo.transicoes) || corpo.transicoes.length > 2000) falha(400, 'Envie a lista de passagens (de → para).');
  const ids = new Set((await fasesDe(fluxoId)).map((f) => f.id));
  const pares = new Map();
  for (const t of corpo.transicoes) {
    const de = inteiro(t?.de, { campo: 'a fase de origem', obrigatorio: true });
    const para = inteiro(t?.para, { campo: 'a fase de destino', obrigatorio: true });
    if (!ids.has(de) || !ids.has(para) || de === para) falha(400, 'Passagem inválida: use duas fases diferentes deste quadro.');
    pares.set(`${de}>${para}`, [de, para]);
  }
  await transacao(async () => {
    await query('DELETE FROM fluxo_transicoes WHERE fluxo_id = $1', [fluxoId]);
    for (const [de, para] of pares.values()) {
      await query('INSERT INTO fluxo_transicoes (fluxo_id, fase_de, fase_para) VALUES ($1, $2, $3)', [fluxoId, de, para]);
    }
  });
  await auditar(u, req, 'fluxo.passagens', 'fluxo', fluxoId, { passagens: pares.size });
  return [200, { transicoes: [...pares.values()].map(([de, para]) => ({ de, para })) }];
}

async function salvarFormulario(fluxoId, corpo, u, req) {
  const faseId = inteiro(corpo.fase_id, { campo: 'a fase' });
  if (faseId && !(await linha('SELECT 1 FROM fluxo_fases WHERE id = $1 AND fluxo_id = $2', [faseId, fluxoId]))) falha(400, 'Fase não encontrada neste quadro.');
  if (!Array.isArray(corpo.itens) || corpo.itens.length > 200) falha(400, 'Envie os itens do formulário.');
  const cat = await catalogo();
  const usados = new Set();
  const itens = corpo.itens.map((item, i) => {
    const campoId = inteiro(item?.campo_id, { campo: 'o campo', obrigatorio: true });
    if (!cat.porId.has(campoId)) falha(400, 'Campo não encontrado.');
    if (usados.has(campoId)) falha(400, `O campo "${cat.porId.get(campoId).rotulo}" está repetido.`);
    usados.add(campoId);
    let visivelSe = null;
    if (item.visivel_se) {
      const c = item.visivel_se;
      const outro = inteiro(c.campo_id, { campo: 'o campo da condição', obrigatorio: true });
      if (!cat.porId.has(outro) || outro === campoId) falha(400, 'A condição precisa olhar outro campo existente.');
      visivelSe = { campo_id: outro, operador: opcao(c.operador, OPERADORES, { campo: 'operador', padrao: 'igual' }),
        valor: c.valor === undefined || c.valor === null ? null : String(c.valor).slice(0, 200) };
    }
    const grupo = texto(item.grupo, { campo: 'o nome do grupo', max: 60 });
    return { campo_id: campoId, obrigatorio: booleano(item.obrigatorio, false), visivel_se: visivelSe, ...(grupo ? { grupo } : {}),
      posicao: inteiro(item.posicao, { campo: 'a posição', min: 0 }) ?? i };
  }).sort((a, b) => a.posicao - b.posicao);
  await transacao(async () => {
    await query(`DELETE FROM fluxo_formularios WHERE fluxo_id = $1 AND ${faseId ? 'fase_id = $2' : 'fase_id IS NULL'}`, faseId ? [fluxoId, faseId] : [fluxoId]);
    await query('INSERT INTO fluxo_formularios (fluxo_id, fase_id, itens) VALUES ($1, $2, $3)', [fluxoId, faseId, JSON.stringify(itens)]);
  });
  await auditar(u, req, 'formulario.salvar', 'fluxo', fluxoId, { fase_id: faseId, campos: itens.length });
  return [200, { fase_id: faseId, itens }];
}

// ---------- configuração: catálogo de campos ----------
async function rotasCampos(m, caminho, corpo, u, req, params) {
  const r = caminho.match(/^\/api\/fluxo-campos(?:\/(\d+))?$/);
  if (!r) return null;
  const id = r[1] ? Number(r[1]) : null;
  if (!id && m === 'GET') {
    // sem ?alvo= vêm só os campos dos cartões (como antes da E09); os de cliente e de processo pedem o alvo
    const alvo = opcao(params.get('alvo'), ALVOS_CAMPO, { campo: 'alvo', padrao: 'cartao' });
    const campos = await linhas('SELECT id, chave, rotulo, tipo, opcoes, ajuda, ativo, alvo FROM fluxo_campos WHERE alvo = $1 ORDER BY rotulo, id', [alvo]);
    return [200, { campos, tipos: TIPOS_CAMPO }];
  }
  exigirAdvogado(u);
  if (!id && m === 'POST') {
    const rotulo = texto(corpo.rotulo, { campo: 'o nome do campo', max: 120, obrigatorio: true });
    const tipo = opcao(corpo.tipo, TIPOS_CAMPO, { campo: 'tipo' });
    if (!tipo) falha(400, 'Informe o tipo do campo.');
    const opcoes = normalizarOpcoes(tipo, corpo.opcoes);
    const ajuda = texto(corpo.ajuda, { campo: 'o texto de ajuda', max: 500 });
    const alvo = opcao(corpo.alvo, ALVOS_CAMPO, { campo: 'alvo', padrao: 'cartao' });
    const usadas = new Set((await linhas('SELECT chave FROM fluxo_campos')).map((x) => x.chave));
    let chave = texto(corpo.chave, { campo: 'a chave', max: 60 });
    if (chave) {
      if (!chaveValida(chave)) falha(400, 'Chave inválida (letras minúsculas, números e _, começando por letra).');
      if (usadas.has(chave)) falha(409, 'Já existe um campo com essa chave.');
    } else {
      const base = chaveDe(rotulo).slice(0, 55);
      chave = chaveValida(base) ? base : 'campo';
      for (let n = 2; usadas.has(chave); n++) chave = `${base}_${n}`;
    }
    const campo = await linha(`INSERT INTO fluxo_campos (chave, rotulo, tipo, opcoes, ajuda, alvo) VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, chave, rotulo, tipo, opcoes, ajuda, ativo, alvo`, [chave, rotulo, tipo, JSON.stringify(opcoes), ajuda, alvo])
      .catch(nomeRepetido('Já existe um campo com essa chave.'));
    await auditar(u, req, 'campo.criar', 'fluxo_campo', campo.id, { chave, tipo, alvo });
    return [201, { campo }];
  }
  if (!id) return null;
  const atual = await linha('SELECT * FROM fluxo_campos WHERE id = $1', [id]);
  if (!atual) falha(404, 'Campo não encontrado.');
  if (m === 'PATCH') {
    // chave e tipo não mudam: os cartões já guardam valores neles (crie outro campo e desative este)
    if (corpo.chave !== undefined && corpo.chave !== atual.chave) falha(400, 'A chave de um campo não muda.');
    if (corpo.tipo !== undefined && corpo.tipo !== atual.tipo) falha(400, 'O tipo de um campo não muda. Crie outro campo e desative este.');
    if (corpo.alvo !== undefined && corpo.alvo !== atual.alvo) falha(400, 'O alvo de um campo (cartão, cliente ou processo) não muda.');
    const rotulo = corpo.rotulo === undefined ? atual.rotulo : texto(corpo.rotulo, { campo: 'o nome do campo', max: 120, obrigatorio: true });
    const ajuda = corpo.ajuda === undefined ? atual.ajuda : texto(corpo.ajuda, { campo: 'o texto de ajuda', max: 500 });
    const opcoes = corpo.opcoes === undefined || !TIPOS_COM_LISTA.includes(atual.tipo) ? atual.opcoes : normalizarOpcoes(atual.tipo, corpo.opcoes);
    const ativo = booleano(corpo.ativo, atual.ativo);
    const campo = await linha(`UPDATE fluxo_campos SET rotulo = $2, ajuda = $3, opcoes = $4, ativo = $5 WHERE id = $1
      RETURNING id, chave, rotulo, tipo, opcoes, ajuda, ativo, alvo`, [id, rotulo, ajuda, JSON.stringify(opcoes), ativo]);
    await auditar(u, req, 'campo.editar', 'fluxo_campo', id, { chave: campo.chave, ativo });
    return [200, { campo }];
  }
  if (m === 'DELETE') {
    const emFormulario = await linha(`SELECT 1 FROM fluxo_formularios f, jsonb_array_elements(f.itens) i
      WHERE (i->>'campo_id')::int = $1 OR (i->'visivel_se'->>'campo_id')::int = $1 LIMIT 1`, [id]);
    const tabela = { cartao: 'cards', cliente: 'clientes', processo: 'processos' }[atual.alvo];
    const comValor = await emUsoDeTodos(`SELECT 1 AS n FROM ${tabela} WHERE valores -> $1 IS NOT NULL LIMIT 1`, [atual.chave]);
    if (emFormulario || comValor) falha(409, 'Este campo está em uso (formulário ou cartão). Desative-o em vez de apagar.');
    await query('DELETE FROM fluxo_campos WHERE id = $1', [id]);
    await auditar(u, req, 'campo.apagar', 'fluxo_campo', id, { chave: atual.chave });
    return [200, { ok: true }];
  }
  return null;
}

// ---------- roteador ----------
export async function rotasFluxos(req, caminho, corpo, u, params) {
  if (!/^\/api\/(fluxos|fluxo-campos|cards)(\/|$)/.test(caminho)) return null;
  const m = req.method;
  let r;
  u.__semValores = calcularSemValores(u, await permissoesDe(u));

  if (caminho.startsWith('/api/fluxo-campos')) return rotasCampos(m, caminho, corpo, u, req, params);

  if ((r = caminho.match(/^\/api\/cards\/(\d+)(?:\/(mover|enviar|arquivar|desarquivar|comentarios|tarefas|conferir-prazo|cumprir|desfazer-cumprir))?$/))) {
    const id = Number(r[1]);
    if (!r[2] && m === 'GET') return verCard(id, u);
    if (!r[2] && m === 'PATCH') return editarCard(id, corpo, u, req);
    if (r[2] && m === 'POST') return acaoNoCard(id, r[2], corpo, u, req);
    return null;
  }

  if (caminho === '/api/fluxos' && m === 'GET') return listarFluxos(u);
  if (caminho === '/api/fluxos' && m === 'POST') {
    exigirAdvogado(u);
    const { colunas, config } = await lerFluxo(corpo, false, null);
    const fluxo = await linha(`INSERT INTO fluxos (nome, descricao, cor, setor, config, criado_por, posicao)
      VALUES ($1, $2, $3, $4, $5, $6, (SELECT coalesce(max(posicao) + 1, 0) FROM fluxos)) RETURNING *`,
    [colunas.nome, colunas.descricao, colunas.cor, colunas.setor, JSON.stringify(config), u.id])
      .catch(nomeRepetido('Já existe um quadro com esse nome.'));
    await auditar(u, req, 'fluxo.criar', 'fluxo', fluxo.id, { nome: fluxo.nome });
    return [201, { fluxo: { ...fluxo, conta_id: undefined } }];
  }
  if (caminho === '/api/fluxos/ordem' && m === 'PUT') {
    exigirAdvogado(u);
    const visiveis = (await linhas('SELECT id, config FROM fluxos')).filter((f) => podeVerFluxo(u, f.config));
    await reordenar('fluxos', corpo.ids, visiveis);
    await auditar(u, req, 'fluxo.ordenar', 'fluxo', null);
    return [200, { ok: true }];
  }

  r = caminho.match(/^\/api\/fluxos\/(\d+)(?:\/(cards|duplicados|importar|transicoes|formularios|fases)(?:\/(\d+|ordem))?)?$/);
  if (!r) return null;
  const fluxoId = Number(r[1]);
  const [, , parte, sub] = r;

  if (parte === 'cards' && !sub) {
    if (m === 'GET') return listarCards(fluxoId, u, params);
    if (m === 'POST') return criarCard(fluxoId, corpo, u);
    return null;
  }
  if (parte === 'duplicados' && !sub && m === 'GET') {
    await buscarFluxo(fluxoId, u);
    const grupos = [...(await marcasDoFluxo(fluxoId, await catalogo()))].filter(([, cards]) => cards.length > 1)
      .map(([marca, cards]) => ({ por: marca.split(':')[0], valor: marca.slice(marca.indexOf(':') + 1), cards }));
    return [200, { grupos }];
  }
  if (parte === 'importar' && !sub && m === 'POST') return importarCsv(fluxoId, corpo, u, req);
  if (!parte && m === 'GET') return detalharFluxo(fluxoId, u);

  // daqui para baixo é configuração
  exigirAdvogado(u);
  const fluxo = await buscarFluxo(fluxoId, u);
  if (!parte && m === 'PATCH') {
    const { colunas, config } = await lerFluxo(corpo, true, fluxoId);
    if (Object.keys(config).length) colunas.config = JSON.stringify({ ...fluxo.config, ...config });
    const chaves = Object.keys(colunas);
    if (!chaves.length) falha(400, 'Nada para alterar.');
    const novo = await linha(`UPDATE fluxos SET ${chaves.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING *`,
      [fluxoId, ...chaves.map((k) => colunas[k])]).catch(nomeRepetido('Já existe um quadro com esse nome.'));
    await auditar(u, req, 'fluxo.editar', 'fluxo', fluxoId, { nome: novo.nome, ativo: novo.ativo, config: novo.config });
    return [200, { fluxo: { ...novo, conta_id: undefined } }];
  }
  if (!parte && m === 'DELETE') {
    const mensagem = 'Há cartões neste quadro (inclusive arquivados). Desative o quadro em vez de apagar.';
    if (await emUsoDeTodos('SELECT 1 AS n FROM cards WHERE fluxo_id = $1 LIMIT 1', [fluxoId])) falha(409, mensagem);
    await query('DELETE FROM fluxos WHERE id = $1', [fluxoId]).catch(emUso(mensagem));
    await auditar(u, req, 'fluxo.apagar', 'fluxo', fluxoId, { nome: fluxo.nome });
    return [200, { ok: true }];
  }
  if (parte === 'transicoes' && !sub && m === 'PUT') return salvarTransicoes(fluxoId, corpo, u, req);
  if (parte === 'formularios' && !sub && m === 'PUT') return salvarFormulario(fluxoId, corpo, u, req);
  if (parte === 'fases' && sub === 'ordem' && m === 'PUT') {
    await reordenar('fluxo_fases', corpo.ids, await fasesDe(fluxoId));
    await auditar(u, req, 'fase.ordenar', 'fluxo', fluxoId);
    return [200, { ok: true }];
  }
  if (parte === 'fases' && sub !== 'ordem') return rotasFases(m, fluxoId, sub ? Number(sub) : null, corpo, u, req);
  return null;
}
