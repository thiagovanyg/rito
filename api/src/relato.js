// O relato do caso, em versões (WhatsApp, etapa 9; migração 843).
//   • rascunho: só para quem pode abrir a conversa de onde veio (no número pessoal, só a própria pessoa: o banco garante);
//   • aprovado: quem vê o cartão vê. O texto original da IA, os fatos apagados, o que a IA não leu e os arquivos que não foram para o
//     cartão ficam em relatos_privado, que só abre para quem abre a conversa;
//   • mexer num relato aprovado cria uma versão nova, a aprovar de novo; o aprovado nunca muda;
//   • "Apontamentos e apurações" é texto só de gente: a IA da análise nunca o lê (relato-analise.js não abre esta tabela). Só vai para o
//     agente de petição se a pessoa marcar a caixa (src/relato-peticao.js).
import crypto from 'node:crypto';
import { comoRotina, linha, linhas, query, transacao } from './db.js';
import { falha } from './http.js';
import { ehAdvogado } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { comCargo, conversaNoAlcance, pode } from './cargos.js';
import { numeroPessoal } from './wa-pessoal.js';
import { detectarPrescricao } from './prescricao.js';
import { gastoDaAnalise } from './ia-gastos.js';
import { nomeDoModelo } from './ia-provedores.js';
import { anexarAosCartoes, apagarDoDisco, gravarArquivosDoHistorico } from './wa-historico.js';
import { caminhoArquivo } from './wa-midia.js';
import { existsSync } from 'node:fs';

export const MAX_FATO = 4000;
export const MAX_FALTA = 500;
export const MAX_APONTAMENTOS = 20000;
const MAX_ITENS = 1000;

// ---------- quem pode ----------
/** A conversa, se a pessoa pode abri-la; senão null. A de número pessoal o banco já esconde das outras pessoas (836). */
export async function conversaAberta(conversaId, u) {
  if (!conversaId || (comCargo(u) && !pode(u.cargo.permissoes, 'whatsapp', 'ver'))) return null;
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  return conv && await conversaNoAlcance(u, conv) ? conv : null;
}
/** Trilha: a conversa pessoal nunca é ligada ao cartão, que tem o nome do contato. */
export const alvoDaTrilha = async (conv, cardId) => (await numeroPessoal(conv.numero_id) ? { entidade: 'wa_conversa', entidadeId: conv.id } : { entidade: 'card', entidadeId: cardId });

// ---------- conteúdo ----------
export function dataDoFato(v) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(String(v ?? '').trim());
  if (!m || m[1] < '1900' || m[1] > '2199') return null;
  if (m[2] && (m[2] < '01' || m[2] > '12')) return null;
  if (m[3]) { const d = new Date(`${m[0]}T12:00:00Z`); if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[0]) return null; }
  return m[0];
}
// em ordem de data; sem data, no fim; na mesma data, a ordem em que apareceram
const ordenar = (fatos) => fatos.map((f, i) => [f, i]).sort(([a, i], [b, j]) => (!a.data - !b.data) || (a.data || '').localeCompare(b.data || '') || i - j).map(([f]) => f);
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// a data do fato fica separada do texto; prescricao.js lê frase por frase e precisa das duas juntas
const comData = (f) => (f.data ? f.texto.split(/[.!?\n]+/).filter((x) => x.trim()).map((x) => `em ${f.data.length > 4 ? `${MESES[Number(f.data.slice(5, 7)) - 1]} de ` : ''}${f.data.slice(0, 4)} ${x}`).join('. ') : '');
const alertas = (textos) => detectarPrescricao(textos.join('\n')).motivos;
const prescricaoDosFatos = (fatos) => alertas(fatos.flatMap((f) => [f.texto, comData(f)]));
const montar = (c) => ({ ...c, fatos: ordenar(c.fatos), prescricao: [...new Set([...prescricaoDosFatos(c.fatos), ...(c.prescricao_conversa || [])])] });
const novoId = () => crypto.randomBytes(6).toString('hex');

const proximaVersao = (cardId) => comoRotina(() => linha('SELECT coalesce(max(versao), 0) + 1 AS v FROM relatos WHERE card_id = $1', [cardId])).then((r) => r.v);

/** Grava o que a IA escreveu como rascunho novo (dentro da transação e da identidade de quem pediu). O anterior fica nas versões. */
export async function gravarRascunho({ analise: a, conv, u, fatos, faltas, custo, ultimaId, mensagens, naoLidos, documentos }) {
  await query('SELECT id FROM cards WHERE id = $1 FOR UPDATE', [a.card_id]); // uma versão por vez no cartão
  // a origem tem de existir NESTA conversa, agora
  const existem = new Set((await linhas('SELECT id FROM wa_mensagens WHERE conversa_id = $1', [conv.id])).map((x) => x.id));
  const midias = new Set((await linhas('SELECT id FROM wa_midias WHERE conversa_id = $1', [conv.id])).map((x) => x.id));
  const doContato = mensagens.filter((m) => m.direcao === 'entrada' && existem.has(m.id)).flatMap((m) => [m.texto, m.transcricao_situacao === 'pronta' ? m.transcricao_texto : null]).filter(Boolean);
  const prontos = fatos.map((f) => ({ id: novoId(), data: f.data, texto: f.texto, origem: f.origem && existem.has(f.origem.mensagem_id) && (!f.origem.midia_id || midias.has(f.origem.midia_id)) ? f.origem : null }));
  const conteudo = montar({ fatos: prontos, faltas, prescricao_conversa: alertas(doContato) });
  // os apontamentos da equipe passam para o rascunho novo; as correções dos fatos ficam na versão de onde vieram
  const antes = await linha('SELECT apontamentos, apontamentos_por, apontamentos_em FROM relatos WHERE card_id = $1 AND (conversa_id = $2 OR rascunho_de IS NULL) ORDER BY versao DESC LIMIT 1', [a.card_id, conv.id]);
  await query(`UPDATE relatos SET situacao = 'substituido' WHERE card_id = $1 AND rascunho_de = $2 AND situacao = 'rascunho'`, [a.card_id, conv.id]);
  const pessoal = !!(await numeroPessoal(conv.numero_id));
  const r = await linha(`INSERT INTO relatos (card_id, conversa_id, rascunho_de, analise_id, versao, conteudo, apontamentos, apontamentos_por, apontamentos_em, provedor, modelo, custo_usd, ate_mensagem_id, criado_por, atualizado_por)
    VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13) RETURNING id`,
  [a.card_id, conv.id, a.id, await proximaVersao(a.card_id), JSON.stringify(conteudo), antes?.apontamentos || '', antes?.apontamentos_por ?? null, antes?.apontamentos_em ?? null, a.provedor, a.modelo, custo, ultimaId, u.id]);
  await query('INSERT INTO relatos_privado (relato_id, conversa_id, original, nao_lidos, documentos) VALUES ($1, $2, $3, $4, $5)', [r.id, conv.id,
    JSON.stringify({ fatos: prontos, faltas }), JSON.stringify(naoLidos), JSON.stringify(documentos.filter((d) => midias.has(d.midia_id)).map((d) => ({ ...d, marcado: !pessoal })))]);
  return r.id;
}

// ---------- o que a tela recebe ----------
const NOMES = (ids) => (ids.length ? linhas('SELECT id, nome FROM usuarios WHERE id = ANY($1::int[])', [ids]).then((l) => new Map(l.map((x) => [x.id, x.nome]))) : Promise.resolve(new Map()));
const rotuloSemNome = (o) => `PDF${o.pagina ? `, página ${o.pagina}` : ''}`;
/** `aberta`: quem pede pode abrir a conversa de onde o relato veio. Sem isso, a origem vai sem link e nada do que é privado aparece. */
async function apresentar(r, aberta) {
  const p = aberta ? await linha('SELECT original, apagados, nao_lidos, documentos FROM relatos_privado WHERE relato_id = $1', [r.id]) : null;
  const c = r.conteudo;
  const pessoas = await NOMES([...new Set([r.criado_por, r.aprovado_por, r.apontamentos_por, c.faltas_por, ...[...c.fatos, ...(p?.apagados || [])].flatMap((f) => [f.corrigido_por, f.acrescentado_por, f.apagado_por])].filter(Boolean))]);
  const originais = new Map((p?.original?.fatos || []).map((f) => [f.id, f]));
  const fato = (f) => ({ id: f.id, data: f.data, texto: f.texto, origem: f.origem ? (p ? { ...f.origem, rotulo: originais.get(f.id)?.origem?.rotulo || f.origem.rotulo } : { tipo: f.origem.tipo, rotulo: f.origem.rotulo }) : null,
    corrigido_por: f.corrigido_por ? pessoas.get(f.corrigido_por) || 'pessoa removida' : null, acrescentado_por: f.acrescentado_por ? pessoas.get(f.acrescentado_por) || 'pessoa removida' : null,
    texto_ia: f.corrigido_por && originais.has(f.id) ? { data: originais.get(f.id).data, texto: originais.get(f.id).texto } : null });
  return { id: r.id, versao: r.versao, situacao: r.situacao, revisao: r.revisao, fatos: c.fatos.map(fato), faltas: c.faltas, faltas_por: c.faltas_por ? pessoas.get(c.faltas_por) || null : null,
    prescricao: c.prescricao || [], documentos: c.documentos || [], apontamentos: r.apontamentos, apontamentos_por: pessoas.get(r.apontamentos_por) || null, apontamentos_em: r.apontamentos_em,
    modelo_nome: nomeDoModelo(r.provedor, r.modelo), custo_usd: r.custo_usd === null ? null : Number(r.custo_usd), analisado_em: r.analisado_em, criado_por: pessoas.get(r.criado_por) || null,
    aprovado_por: pessoas.get(r.aprovado_por) || null, aprovado_em: r.aprovado_em, atualizado_em: r.atualizado_em,
    privado: p ? { apagados: p.apagados.map(fato), nao_lidos: p.nao_lidos, documentos: p.documentos } : null };
}

async function analiseParaTela(cardId, conv) {
  const a = await linha(`SELECT a.*, u.nome AS usuario_nome, a.id = (SELECT max(id) FROM relato_analises WHERE card_id = $1 AND conversa_id = $2) AS ultima
    FROM relato_analises a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.card_id = $1 AND a.conversa_id = $2 ORDER BY a.id DESC LIMIT 1`, [cardId, conv.id]);
  if (!a || a.situacao === 'pronta') return null;
  const g = await gastoDaAnalise(a.id);
  return { id: a.id, situacao: a.situacao, etapa: a.etapa, parte: a.parte, partes: a.partes, transcrever: !!a.pedido.transcrever, etapa_em: a.etapa_em, motivo: a.motivo, pedida_por: a.usuario_nome, criado_em: a.criado_em, terminado_em: a.terminado_em,
    custo_usd: g.custo_usd, cobrada: g.chamadas > 0 };
}

const LIMITES = { fato: MAX_FATO, falta: MAX_FALTA, apontamentos: MAX_APONTAMENTOS };
/** A aba "Relato do caso". `conv` = a conversa do cartão, se a pessoa pode abri-la. */
export async function lerRelato(card, conv, u) {
  // o banco já escondeu os rascunhos de conversa pessoal; os das outras conversas dependem do alcance do cargo
  const todos = await linhas('SELECT * FROM relatos WHERE card_id = $1 ORDER BY versao DESC', [card.id]);
  const abertas = new Map();
  for (const id of new Set(todos.map((r) => r.conversa_id).filter(Boolean))) abertas.set(id, !!(await conversaAberta(id, u)));
  const visiveis = todos.filter((r) => r.situacao === 'aprovado' || abertas.get(r.rascunho_de));
  const rascunho = visiveis.find((r) => r.situacao === 'rascunho') || null;
  const aprovado = visiveis.find((r) => r.situacao === 'aprovado') || null;
  const base = rascunho || aprovado;
  const novas = conv && base && base.conversa_id === conv.id
    ? (await linha(`SELECT count(*)::int AS n FROM wa_mensagens WHERE conversa_id = $1 AND id > $2 AND NOT (direcao = 'saida' AND erro IS NOT NULL)`, [conv.id, base.ate_mensagem_id])).n : 0;
  const juridico = ehAdvogado(u);
  return { tem_conversa: !!conv, pessoal: conv ? !!(await numeroPessoal(conv.numero_id)) : false, limites: LIMITES,
    pode_analisar: juridico && !!conv, pode_mexer_rascunho: juridico && !!rascunho, pode_editar_aprovado: juridico && !rascunho && !!aprovado && !!abertas.get(aprovado.conversa_id),
    analise: conv ? await analiseParaTela(card.id, conv) : null,
    rascunho: rascunho && await apresentar(rascunho, true), aprovado: aprovado && await apresentar(aprovado, !!abertas.get(aprovado.conversa_id)), mensagens_novas: novas,
    versoes: await Promise.all([visiveis].map(async (l) => { const n = await NOMES([...new Set(l.flatMap((r) => [r.criado_por, r.aprovado_por]).filter(Boolean))]);
      return l.map((r) => ({ id: r.id, versao: r.versao, situacao: r.situacao, criado_em: r.criado_em, criado_por: n.get(r.criado_por) || null, aprovado_em: r.aprovado_em, aprovado_por: n.get(r.aprovado_por) || null })); })).then(([l]) => l) };
}
export async function lerVersao(card, id, u) {
  const r = await linha('SELECT * FROM relatos WHERE id = $1 AND card_id = $2', [id, card.id]);
  const aberta = r ? !!(await conversaAberta(r.conversa_id, u)) : false;
  if (!r || (r.situacao !== 'aprovado' && !aberta)) falha(404, 'Versão não encontrada.');
  return apresentar(r, aberta);
}

// ---------- mexer no rascunho ----------
const VELHO = 'Este rascunho mudou depois que você abriu. Confira como ficou e faça de novo.';
/**
 * Trava o rascunho do cartão, confere quem pede e roda fn. Só dono, advogado e assistente, e só com a conversa ao alcance.
 * A tela diz qual rascunho está mostrando (relato_id) e em que revisão: a revisão recomeça em 1 a cada rascunho, sozinha não basta.
 */
async function comRascunho(card, u, { relato_id: relatoId, revisao }, fn) {
  if (!ehAdvogado(u)) falha(403, 'Só dono, advogado e assistente jurídico mexem no relato.');
  return transacao(async () => {
    for (const r of await linhas(`SELECT * FROM relatos WHERE card_id = $1 AND situacao = 'rascunho' ORDER BY versao DESC FOR UPDATE`, [card.id])) {
      const conv = await conversaAberta(r.rascunho_de, u);
      if (!conv) continue;
      if (Number(relatoId) !== r.id || Number(revisao) !== r.revisao) falha(409, VELHO);
      const p = await linha('SELECT * FROM relatos_privado WHERE relato_id = $1', [r.id]);
      return fn(r, p, conv);
    }
    return falha(404, 'Não há rascunho de relato neste cartão.');
  });
}
const salvar = async (r, u, { conteudo = r.conteudo, apontamentos } = {}) => query(`UPDATE relatos SET conteudo = $2, revisao = revisao + 1, atualizado_por = $3, atualizado_em = now()${apontamentos === undefined ? '' : ', apontamentos = $4, apontamentos_por = $3, apontamentos_em = now()'} WHERE id = $1`,
  [r.id, JSON.stringify(montar(conteudo)), u.id, ...(apontamentos === undefined ? [] : [apontamentos])]);

// limite avisado, nunca cortado em silêncio
function textoLivre(v, max, nome, { vazio = false } = {}) {
  if (typeof v !== 'string') falha(400, `Informe ${nome}.`);
  const t = v.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (!t && !vazio) falha(400, `Escreva ${nome}.`);
  if (t.length > max) falha(400, `${nome[0].toUpperCase()}${nome.slice(1)} passou do limite de ${max.toLocaleString('pt-BR')} letras (tem ${t.length.toLocaleString('pt-BR')}). Nada foi gravado nem cortado.`);
  return t;
}
function dataInformada(v) {
  if (v === null || v === undefined || v === '') return null;
  return dataDoFato(v) || falha(400, 'A data do fato é inválida. Use dia, mês e ano, só mês e ano, ou só o ano.');
}
const cabeMais = (l) => { if (l.length >= MAX_ITENS) falha(400, `O relato tem o máximo de ${MAX_ITENS} itens.`); };

export const acrescentarFato = (card, u, corpo) => comRascunho(card, u, corpo, async (r) => {
  cabeMais(r.conteudo.fatos);
  const f = { id: novoId(), data: dataInformada(corpo.data), texto: textoLivre(corpo.texto, MAX_FATO, 'o que aconteceu'), origem: null, acrescentado_por: u.id, acrescentado_em: new Date().toISOString() };
  await salvar(r, u, { conteudo: { ...r.conteudo, fatos: [...r.conteudo.fatos, f] } });
});

export const mudarFato = (card, u, fatoId, corpo) => comRascunho(card, u, corpo, async (r, p) => {
  const { fatos } = r.conteudo;
  if (corpo.apagado === false) { // desfazer
    const f = p.apagados.find((x) => x.id === fatoId) || falha(404, 'Este fato não está entre os apagados.');
    const { apagado_por: _p, apagado_em: _e, ...volta } = f;
    await query('UPDATE relatos_privado SET apagados = $2 WHERE relato_id = $1', [r.id, JSON.stringify(p.apagados.filter((x) => x.id !== fatoId))]);
    return salvar(r, u, { conteudo: { ...r.conteudo, fatos: [...fatos, volta] } });
  }
  const f = fatos.find((x) => x.id === fatoId) || falha(404, 'Este fato não está mais no rascunho.');
  if (corpo.apagado === true) { // sai do relato na hora; fica só na parte protegida, para o "Desfazer"
    await query('UPDATE relatos_privado SET apagados = $2 WHERE relato_id = $1', [r.id, JSON.stringify([...p.apagados, { ...f, apagado_por: u.id, apagado_em: new Date().toISOString() }])]);
    return salvar(r, u, { conteudo: { ...r.conteudo, fatos: fatos.filter((x) => x.id !== fatoId) } });
  }
  const novo = { ...f, data: corpo.data === undefined ? f.data : dataInformada(corpo.data), texto: corpo.texto === undefined ? f.texto : textoLivre(corpo.texto, MAX_FATO, 'o que aconteceu') };
  if (novo.data === f.data && novo.texto === f.texto) return null;
  const daIa = (p.original.fatos || []).find((x) => x.id === fatoId);
  if (daIa && daIa.texto === novo.texto && daIa.data === novo.data) { delete novo.corrigido_por; delete novo.corrigido_em; } // voltou ao texto da IA
  else if (daIa) Object.assign(novo, { corrigido_por: u.id, corrigido_em: new Date().toISOString() });
  return salvar(r, u, { conteudo: { ...r.conteudo, fatos: fatos.map((x) => (x.id === fatoId ? novo : x)) } });
});

export const mudarRascunho = (card, u, corpo) => comRascunho(card, u, corpo, async (r, p) => {
  const conteudo = { ...r.conteudo };
  if (corpo.faltas !== undefined) {
    if (!Array.isArray(corpo.faltas)) falha(400, 'A lista do que falta é inválida.');
    if (corpo.faltas.length > MAX_ITENS) falha(400, `A lista tem o máximo de ${MAX_ITENS} itens.`);
    conteudo.faltas = corpo.faltas.map((x) => textoLivre(x, MAX_FALTA, 'o que falta', { vazio: true })).filter(Boolean);
    if (JSON.stringify(conteudo.faltas) !== JSON.stringify(r.conteudo.faltas)) conteudo.faltas_por = u.id;
  }
  if (corpo.documentos !== undefined) {
    if (!Array.isArray(corpo.documentos)) falha(400, 'A lista de documentos é inválida.');
    const marcas = new Map(corpo.documentos.map((d) => [Number(d?.midia_id), d]));
    const docs = p.documentos.map((d) => { const m = marcas.get(d.midia_id); return m ? { ...d, marcado: m.marcado === true, tipo: m.tipo === undefined ? d.tipo : textoLivre(m.tipo ?? '', 120, 'o tipo do documento', { vazio: true }) || null } : d; });
    await query('UPDATE relatos_privado SET documentos = $2 WHERE relato_id = $1', [r.id, JSON.stringify(docs)]);
  }
  const ap = corpo.apontamentos === undefined ? undefined : textoLivre(corpo.apontamentos, MAX_APONTAMENTOS, 'os apontamentos', { vazio: true });
  await salvar(r, u, { conteudo, ...(ap === undefined || ap === r.apontamentos ? {} : { apontamentos: ap }) });
});

// ---------- aprovar, descartar, editar ----------
export async function aprovar(card, u, corpo, req) {
  const escritos = []; let sobraram = [];
  try {
    const versao = await comRascunho(card, u, corpo, async (r, p, conv) => {
      const marcados = p.documentos.filter((d) => d.marcado);
      const midias = marcados.length ? await linhas('SELECT id, nome, mime, tamanho, sha256, caminho FROM wa_midias WHERE id = ANY($1::int[]) AND conversa_id = $2', [marcados.map((d) => d.midia_id), conv.id]) : [];
      const porId = new Map(midias.map((m) => [m.id, m]));
      const sumiu = marcados.find((d) => { const m = porId.get(d.midia_id); return !m || !existsSync(caminhoArquivo(m.caminho)); });
      if (sumiu) falha(409, `O arquivo "${sumiu.nome}" não está mais no servidor. Desmarque-o para aprovar.`);
      if (midias.length) {
        const titulos = new Map(marcados.map((d) => [porId.get(d.midia_id).sha256, d.tipo || (d.tipo_arquivo === 'pdf' ? d.nome : 'Foto da conversa')]));
        const docs = await gravarArquivosDoHistorico(u.conta_id, { cartoes: [card.id], midias }, [], escritos);
        sobraram = await anexarAosCartoes(docs.map((d) => ({ ...d, titulo: titulos.get(d.sha256).slice(0, 200) })), u.id);
      }
      // daqui em diante quem vê o cartão lê: o nome do PDF que não foi marcado fica só na parte protegida (relatos_privado.original)
      const vao = new Set(marcados.map((d) => d.midia_id));
      const originais = new Map((p.original.fatos || []).map((f) => [f.id, f]));
      const fatos = r.conteudo.fatos.map((f) => (f.origem?.tipo === 'pdf' ? { ...f, origem: { ...f.origem, rotulo: vao.has(f.origem.midia_id) ? originais.get(f.id)?.origem?.rotulo || f.origem.rotulo : rotuloSemNome(f.origem) } } : f));
      await query('UPDATE relatos SET conteudo = $2 WHERE id = $1', [r.id, JSON.stringify({ ...r.conteudo, fatos, documentos: marcados.map((d) => ({ nome: d.nome, tipo: d.tipo })) })]);
      await query(`UPDATE relatos SET situacao = 'aprovado', rascunho_de = NULL, aprovado_por = $2, aprovado_em = now(), revisao = revisao + 1 WHERE id = $1`, [r.id, u.id]);
      // aprovado = visível no cartão: a trilha aponta para ele, sem dizer de que conversa veio
      await registrarAuditoria({ usuario: u, acao: 'relato.aprovar', entidade: 'card', entidadeId: card.id, depois: { relato_id: r.id, versao: r.versao, documentos: marcados.length }, req, obrigatoria: true });
      return r.versao;
    });
    await apagarDoDisco(sobraram);
    return versao;
  } catch (e) { await apagarDoDisco(escritos); throw e; }
}

export const descartar = (card, u, corpo, req) => comRascunho(card, u, corpo, async (r, _p, conv) => {
  await query('DELETE FROM relatos WHERE id = $1', [r.id]);
  await registrarAuditoria({ usuario: u, acao: 'relato.descartar', ...(await alvoDaTrilha(conv, card.id)), depois: { relato_id: r.id, versao: r.versao }, req, obrigatoria: true });
});

/** Mexer num aprovado: nasce uma versão nova, em rascunho, a partir dele. */
export async function editarAprovado(card, u, req) {
  if (!ehAdvogado(u)) falha(403, 'Só dono, advogado e assistente jurídico mexem no relato.');
  await transacao(async () => {
    await query('SELECT id FROM cards WHERE id = $1 FOR UPDATE', [card.id]);
    const r = await linha(`SELECT * FROM relatos WHERE card_id = $1 AND situacao = 'aprovado' ORDER BY versao DESC LIMIT 1`, [card.id]);
    if (!r) falha(404, 'Não há relato aprovado neste cartão.');
    if (!r.conversa_id) falha(409, 'A conversa de onde este relato veio foi apagada. O relato aprovado continua valendo, mas não dá mais para editá-lo.');
    const conv = await conversaAberta(r.conversa_id, u);
    if (!conv) falha(403, 'Só quem pode abrir a conversa de onde este relato veio pode editá-lo.');
    if (await linha(`SELECT 1 FROM relatos WHERE card_id = $1 AND rascunho_de = $2 AND situacao = 'rascunho'`, [card.id, conv.id])) falha(409, 'Já existe um rascunho deste relato. Aprove-o ou descarte-o antes.');
    const { documentos: _d, ...conteudo } = r.conteudo;
    const novo = await linha(`INSERT INTO relatos (card_id, conversa_id, rascunho_de, analise_id, versao, conteudo, apontamentos, apontamentos_por, apontamentos_em, provedor, modelo, custo_usd, analisado_em, ate_mensagem_id, criado_por, atualizado_por)
      SELECT card_id, conversa_id, conversa_id, analise_id, $2, $3, apontamentos, apontamentos_por, apontamentos_em, provedor, modelo, custo_usd, analisado_em, ate_mensagem_id, $4, $4 FROM relatos WHERE id = $1 RETURNING id, versao`,
    [r.id, await proximaVersao(card.id), JSON.stringify(conteudo), u.id]);
    await query(`INSERT INTO relatos_privado (relato_id, conversa_id, original, apagados, nao_lidos, documentos) SELECT $2, conversa_id, original, apagados, nao_lidos, documentos FROM relatos_privado WHERE relato_id = $1`, [r.id, novo.id]);
    await registrarAuditoria({ usuario: u, acao: 'relato.editar', ...(await alvoDaTrilha(conv, card.id)), depois: { relato_id: novo.id, versao: novo.versao }, req });
  });
}

// ---------- LGPD ----------
/** Exclusão de dados do titular: relatos (rascunhos que ninguém mais vê e aprovados) e análises dos cartões e conversas dele. */
export const apagarRelatosDoTitular = (cartoes, conversas) => comoRotina(async () => {
  await query('DELETE FROM relato_analises WHERE card_id = ANY($1::int[]) OR conversa_id = ANY($2::int[])', [cartoes, conversas]);
  return (await query('DELETE FROM relatos WHERE card_id = ANY($1::int[]) OR conversa_id = ANY($2::int[])', [cartoes, conversas])).rowCount || 0;
});
