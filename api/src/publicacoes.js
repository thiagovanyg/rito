// Publicações de outros sistemas de captação (E07): guarda o que chega, traduz e confere contra o DJEN.
// Ordem que não muda: primeiro grava como veio (nada se perde se o resto falhar), depois lê.
import crypto from 'node:crypto';
import { banco, comConta, transacao, linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { somarDias, temExpediente, diasEntre } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { emitir } from './webhooks.js';
import { dataPublicacao } from './intimacoes.js';
import { listarItens, traduzirItem, mesmoTexto, semelhanca, normalizar, marcaDoItem, SEMELHANCA } from './publicacoes-regras.js';

export const hashDoToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
export const novoToken = () => `pub_${crypto.randomBytes(32).toString('base64url')}`;

/** Trava por escritório: DJEN e outras fontes gravando ao mesmo tempo não criam a mesma publicação duas vezes. */
export const travarPublicacoes = () => query('SELECT pg_advisory_xact_lock(804, conta_atual())');

const usos = new Map();
function contar(chave, janela, teto) {
  const agora = Date.now();
  const u = usos.get(chave);
  if (!u || agora - u.inicio >= janela) { if (usos.size > 5000) usos.clear(); usos.set(chave, { inicio: agora, n: 1 }); }
  else if (++u.n > teto) falha(429, 'Muitos envios para este endereço. Aguarde e mande de novo.');
}

export async function acharFonte(token) {
  if (!/^pub_[A-Za-z0-9_-]{30,80}$/.test(token)) falha(404, 'Endereço não encontrado.');
  const hash = hashDoToken(token);
  const rota = (await banco().query(`SELECT e.conta_id, e.fonte_id FROM publicacao_entradas e JOIN contas c ON c.id = e.conta_id
    WHERE e.token_hash = $1 AND c.ativo`, [hash])).rows[0];
  if (!rota) falha(404, 'Endereço não encontrado.');
  // folgados de propósito: recusar um envio pode significar perder uma publicação
  contar(`m:${hash}`, 60000, 900);
  contar(`d:${hash}`, 86400000, 20000);
  return rota;
}

/** POST do sistema de captação. Responde 200 assim que o que chegou está guardado, mesmo que não dê para ler. */
export async function receberPublicacoes(rota, corpo) {
  const id = await comConta(rota.conta_id, async () => {
    if (!(await linha('SELECT 1 FROM fontes_publicacao WHERE id = $1 AND ativa', [rota.fonte_id]))) falha(404, 'Endereço desativado.');
    return (await linha('INSERT INTO publicacoes_recebidas (fonte_id, corpo) VALUES ($1, $2) RETURNING id', [rota.fonte_id, corpo.replace(/\0/g, '')])).id;
  });
  try {
    await processarRecebida(rota.conta_id, id);
  } catch (e) {
    console.error('Publicações (recebida):', e.message); // fica "pendente": a rotina tenta de novo
  }
  return { recebido: true, protocolo: id };
}

const MAX_TENTATIVAS = 5;

/** A rotina não conseguiu processar: conta a tentativa e, depois de algumas, para de insistir e mostra na tela. */
export async function contarFalha(contaId, id) {
  await comConta(contaId, () => query(`UPDATE publicacoes_recebidas SET tentativas = tentativas + 1,
      situacao = CASE WHEN tentativas + 1 >= $2 THEN 'com_falhas' ELSE situacao END,
      problemas = CASE WHEN tentativas + 1 >= $2 THEN $3::jsonb ELSE problemas END
    WHERE id = $1 AND situacao = 'pendente'`,
  [id, MAX_TENTATIVAS, JSON.stringify([{ item: 0, motivo: `O Rito tentou ${MAX_TENTATIVAS} vezes e não conseguiu processar este envio. Confira o que chegou.` }])]));
}

/** Envio grande demais: não dá para guardar o conteúdo, mas o responsável precisa saber que ele existiu. */
export async function registrarRecusa(rota, bytes, teto) {
  const mb = (n) => `${Math.ceil(n / 1048576)} MB`;
  const tamanho = bytes > teto ? `de cerca de ${mb(bytes)} ` : '';
  await comConta(rota.conta_id, () => query(`INSERT INTO publicacoes_recebidas (fonte_id, corpo, situacao, problemas)
    SELECT id, '', 'com_falhas', $2::jsonb FROM fontes_publicacao WHERE id = $1 AND ativa`,
  [rota.fonte_id, JSON.stringify([{ item: 0, motivo: `Envio ${tamanho}RECUSADO por passar de ${mb(teto)}. O conteúdo não foi guardado: peça ao sistema de captação para reenviar em partes menores.` }])]));
}

export async function processarRecebida(contaId, id) {
  const r = await comConta(contaId, () => transacao(async () => {
    await travarPublicacoes();
    const rec = await linha(`SELECT r.id, r.corpo, f.chave, f.mapa FROM publicacoes_recebidas r
      JOIN fontes_publicacao f ON f.id = r.fonte_id WHERE r.id = $1`, [id]);
    if (!rec) return null;
    let itens = [];
    const problemas = [];
    try {
      let dados;
      try { dados = JSON.parse(rec.corpo); } catch {
        // alguns sistemas mandam como formulário (campo=valor&...)
        if (!/^[\w.%\[\]-]+=/.test(rec.corpo)) throw new Error('formato');
        dados = Object.fromEntries(new URLSearchParams(rec.corpo));
      }
      itens = listarItens(dados);
    } catch { problemas.push({ item: 0, motivo: 'O que chegou não está num formato que o Rito saiba ler.' }); }
    if (!itens.length && !problemas.length) problemas.push({ item: 0, motivo: 'O envio veio vazio.' });
    const chegaram = [];
    for (const [n, bruto] of itens.entries()) {
      const t = traduzirItem(bruto, rec.mapa);
      if (t.problema) { problemas.push({ item: n + 1, motivo: t.problema }); continue; }
      try {
        const novo = await transacao(() => gravarDeFonte(rec.chave, t.item));
        if (novo) chegaram.push(novo);
      } catch (e) {
        console.error('Publicações (item):', e.message);
        problemas.push({ item: n + 1, motivo: 'Falha ao gravar este item. Tente ler de novo.' });
      }
    }
    await query('UPDATE publicacoes_recebidas SET situacao = $2, itens = $3, problemas = $4 WHERE id = $1',
      [id, problemas.length ? 'com_falhas' : 'lida', itens.length, JSON.stringify(problemas.slice(0, 100))]);
    if (chegaram.length) await emitir('intimacao.nova', { intimacoes: chegaram.slice(0, 50) });
    return { chegaram, problemas };
  }));
  if (r?.chegaram.length) await depoisDeChegar(contaId, r.chegaram);
  return r;
}

/** Automações e cartões: falha aqui não desfaz a captura. */
export async function depoisDeChegar(contaId, chegaram, opcoes = {}) {
  await comConta(contaId, async () => {
    await import('./automacoes.js').then((a) => a.aoChegarIntimacao(chegaram, opcoes)).catch((e) => console.error('Automações (intimação nova):', e.message));
  });
  await import('./controladoria.js').then((c) => c.criarCartoes(contaId)).catch((e) => console.error('Controladoria:', e.message));
}

const SELO_DATA = '[Data a conferir] ';

// a data ficou confirmada por outra entrega (ou pelo DJEN): tira a marca da publicação e do título do cartão
async function dispensarConferencia(ids) {
  await query(`UPDATE cards SET titulo = replace(titulo, $2, ''), atualizado_em = now()
    WHERE id IN (SELECT card_id FROM intimacoes WHERE id = ANY($1) AND data_a_conferir)`, [ids, SELO_DATA]);
  await query('UPDATE intimacoes SET data_a_conferir = false WHERE id = ANY($1)', [ids]);
}

// um item de outra fonte. Devolve a linha nova (para as automações) ou null quando só somou a fonte a uma que existe.
async function gravarDeFonte(fonte, item) {
  const { feriados } = await lerAjustes();
  if (item.soPublicacao) {
    // veio só a data de publicação: a disponibilização é o dia com expediente anterior
    let d = somarDias(item.data_publicacao, -1);
    while (!temExpediente(d, new Set(feriados))) d = somarDias(d, -1);
    item.data_disponibilizacao = d;
  }
  item.data_publicacao ||= dataPublicacao(item.data_disponibilizacao, feriados);
  const marca = marcaDoItem(item);
  if (await linha(`SELECT 1 FROM intimacoes WHERE numero_limpo = $1 AND ids_externos -> $2 ? $3`, [item.numero_limpo, fonte, marca])) return null; // reenvio

  const vizinhas = await linhas(`SELECT id, texto, data_disponibilizacao::text AS data, cancelada, principal_id, fontes FROM intimacoes
    WHERE numero_limpo = $1 AND data_disponibilizacao BETWEEN $2::date - 4 AND $2::date + 4 AND juntada_por IS NULL ORDER BY id`,
  [item.numero_limpo, item.data_disponibilizacao]);
  const iguais = vizinhas.filter((v) => !v.cancelada && v.data === item.data_disponibilizacao && mesmoTexto(v.texto, item.texto));
  if (iguais.length) {
    await query(`UPDATE intimacoes SET fontes = CASE WHEN $2 = ANY(fontes) THEN fontes ELSE fontes || $2::text END,
        ids_externos = jsonb_set(ids_externos, ARRAY[$2::text], coalesce(ids_externos -> $2::text, '[]'::jsonb) || to_jsonb($3::text))
      WHERE id = ANY($1)`, [iguais.map((v) => v.id), fonte, marca]);
    // outra entrega disse a data com clareza e bateu: não há mais o que conferir
    if (!item.dataAConferir) await dispensarConferencia(iguais.map((v) => v.id));
    return null;
  }
  // na dúvida ficam as duas, marcada para uma pessoa conferir
  const parecida = maisParecida(item, vizinhas);
  const nova = await linha(`INSERT INTO intimacoes (djen_id, numero_limpo, numero_cnj, sigla_tribunal, tipo_comunicacao, tipo_documento,
      nome_orgao, data_disponibilizacao, data_publicacao, texto, link, processo_id, fontes, ids_externos, possivel_repetida_de, data_a_conferir)
    VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, (SELECT id FROM processos WHERE numero_limpo = $1 AND arquivado_em IS NULL),
      ARRAY[$11::text], jsonb_build_object($11::text, jsonb_build_array($12::text)), $13, $14)
    RETURNING id, numero_cnj, processo_id, sigla_tribunal, tipo_documento, data_publicacao`,
  [item.numero_limpo, item.numero_cnj, item.sigla_tribunal, item.tipo_comunicacao, item.tipo_documento, item.nome_orgao,
    item.data_disponibilizacao, item.data_publicacao, item.texto, item.link, fonte, marca, parecida?.id ?? null, item.dataAConferir]);
  return nova;
}

/** Entre as do mesmo processo em datas próximas, a que parece ser a mesma (só para avisar; nunca junta). */
export function maisParecida(item, vizinhas) {
  let melhor = null;
  for (const v of vizinhas) {
    if (v.id === item.id) continue;
    const perto = Math.abs(diasEntre(v.data, item.data_disponibilizacao));
    const n = normalizar(item.texto);
    const s = n && n === normalizar(v.texto) ? 1 : semelhanca(v.texto, item.texto);
    // mesmo dia: parecida, ou uma das duas sem texto; outro dia (até 4): só se o texto for quase o mesmo
    const vale = perto === 0 ? s > SEMELHANCA || !n || !normalizar(v.texto) : s > SEMELHANCA && n.length >= 40;
    if (vale && (!melhor || s > melhor.s)) melhor = { id: v.id, s };
  }
  return melhor;
}

/**
 * Antes de gravar um lote do DJEN (chamado por intimacoes.js, na mesma transação): a publicação que outra fonte já
 * trouxe recebe os dados oficiais do DJEN em vez de virar uma segunda linha.
 */
export async function adotarDoDjen(lote) {
  const soDeFora = await linhas(`SELECT id, numero_limpo, texto, data_disponibilizacao::text AS data FROM intimacoes
    WHERE djen_id IS NULL AND juntada_por IS NULL AND numero_limpo = ANY($1)`, [[...new Set(lote.map((c) => c.numero_limpo))]]);
  if (!soDeFora.length) return [];
  const jaTem = new Set((await linhas('SELECT djen_id FROM intimacoes WHERE djen_id = ANY($1::bigint[])', [lote.map((c) => c.djen_id)])).map((r) => Number(r.djen_id)));
  const adotadas = [];
  for (const c of lote) {
    if (jaTem.has(c.djen_id) || c.cancelada) continue;
    const i = soDeFora.findIndex((e) => e.numero_limpo === c.numero_limpo && e.data === c.data_disponibilizacao && mesmoTexto(e.texto, c.texto));
    if (i < 0) continue;
    const [e] = soDeFora.splice(i, 1);
    await query(`UPDATE intimacoes SET djen_id = $2, hash = $3, numero_comunicacao = $4, sigla_tribunal = $5, tipo_comunicacao = $6,
        tipo_documento = $7, nome_orgao = $8, nome_classe = $9, meio = $10, data_publicacao = $11, texto = $12, link = $13,
        destinatarios = $14, advogados = $15, chave_texto = chave_intimacao($16, $12), possivel_repetida_de = NULL,
        fontes = CASE WHEN 'djen' = ANY(fontes) THEN fontes ELSE array_prepend('djen', fontes) END
      WHERE id = $1`,
    [e.id, c.djen_id, c.hash ?? null, c.numero_comunicacao ?? null, c.sigla_tribunal, c.tipo_comunicacao, c.tipo_documento, c.nome_orgao,
      c.nome_classe, c.meio, c.data_publicacao, c.texto, c.link, JSON.stringify(c.destinatarios || []), JSON.stringify(c.advogados || []), c.numero_limpo]);
    await dispensarConferencia([e.id]);
    adotadas.push(e.id);
  }
  return adotadas;
}

/** Depois de gravar o lote do DJEN: avisa quando uma publicação de outra fonte parece ser uma das novas. */
export async function marcarParecidas(idsNovos) {
  if (!idsNovos.length) return;
  const novas = await linhas(`SELECT id, numero_limpo, texto, data_disponibilizacao::text AS data_disponibilizacao FROM intimacoes WHERE id = ANY($1)`, [idsNovos]);
  const soDeFora = await linhas(`SELECT id, numero_limpo, texto, data_disponibilizacao::text AS data_disponibilizacao FROM intimacoes
    WHERE djen_id IS NULL AND juntada_por IS NULL AND possivel_repetida_de IS NULL AND numero_limpo = ANY($1)`, [[...new Set(novas.map((n) => n.numero_limpo))]]);
  for (const e of soDeFora) {
    const par = maisParecida(e, novas.filter((n) => n.numero_limpo === e.numero_limpo).map((n) => ({ ...n, data: n.data_disponibilizacao })));
    if (par) await query('UPDATE intimacoes SET possivel_repetida_de = $2 WHERE id = $1', [e.id, par.id]);
  }
}

/** A mesma publicação em várias linhas (uma por parte): todas mostram quem captou, seja qual for a principal. */
export async function espalharFontes(chaves) {
  await query(`UPDATE intimacoes i SET fontes = g.fontes
    FROM (SELECT x.chave_texto, x.data_disponibilizacao, array_agg(DISTINCT f ORDER BY f) AS fontes
      FROM intimacoes x, unnest(x.fontes) f WHERE x.chave_texto = ANY($1) GROUP BY 1, 2) g
    WHERE i.chave_texto = g.chave_texto AND i.data_disponibilizacao = g.data_disponibilizacao AND NOT i.fontes @> g.fontes`, [chaves]);
}

// ---------- decisão de uma pessoa ----------
/** Uma pessoa confirma a data marcada, ou informa a data de disponibilização certa. */
export async function confirmarData(id, novaData, usuarioId = null) {
  return transacao(async () => {
    await travarPublicacoes();
    const a = await linha(`SELECT id, card_id, numero_limpo, texto, ia_sugestao, data_a_conferir,
      data_disponibilizacao::text AS data FROM intimacoes WHERE id = $1`, [id]);
    if (!a?.data_a_conferir) falha(409, 'Esta publicação não tem data a conferir.');
    const corrigida = !!novaData && novaData !== a.data;
    await query('UPDATE intimacoes SET data_a_conferir = false WHERE id = $1', [id]);
    if (corrigida) {
      const { feriados } = await lerAjustes();
      // a sugestão da IA contou da data errada: sai, para ser refeita
      await query('UPDATE intimacoes SET data_disponibilizacao = $2, data_publicacao = $3, ia_sugestao = NULL WHERE id = $1',
        [id, novaData, dataPublicacao(novaData, feriados)]);
      const vizinhas = await linhas(`SELECT id, texto, data_disponibilizacao::text AS data FROM intimacoes
        WHERE numero_limpo = $1 AND data_disponibilizacao BETWEEN $2::date - 4 AND $2::date + 4 AND juntada_por IS NULL AND id <> $3`,
      [a.numero_limpo, novaData, id]);
      const par = maisParecida({ id, texto: a.texto, data_disponibilizacao: novaData }, vizinhas);
      if (par) await query('UPDATE intimacoes SET possivel_repetida_de = $2 WHERE id = $1', [id, par.id]);
    }
    const card = a.card_id && await linha('SELECT id, titulo, valores FROM cards WHERE id = $1', [a.card_id]);
    if (card) {
      const valores = { ...card.valores };
      if (corrigida) {
        if (valores.data === a.data) valores.data = novaData;
        // só sai o que a IA preencheu e ninguém trocou
        if (a.ia_sugestao?.vencimento && valores.data_prazo_ia === a.ia_sugestao.vencimento) delete valores.data_prazo_ia;
        if (String(valores.analise_ia || '').startsWith('[Sugerido pela IA')) delete valores.analise_ia;
        await query('INSERT INTO card_comentarios (card_id, texto) VALUES ($1, $2)', [card.id,
          `Data de disponibilização corrigida de ${a.data.split('-').reverse().join('/')} para ${novaData.split('-').reverse().join('/')}. Confira os prazos e tarefas já criados com a data antiga.`]);
        // o prazo conferido contou da data errada: o cartão volta a pedir conferência (src/prazo-cartao.js)
        await query(`INSERT INTO card_eventos (card_id, tipo, dados, usuario_id) VALUES ($1, 'campo', $2, $3)`,
          [card.id, JSON.stringify({ campo: 'prazo', conferido: false, motivo: 'data_corrigida' }), usuarioId]);
      }
      await query('UPDATE cards SET titulo = $2, valores = $3, atualizado_em = now() WHERE id = $1',
        [card.id, card.titulo.replace(SELO_DATA, ''), JSON.stringify(valores)]);
    }
    return { id, data_conferida: true, corrigida };
  });
}
export async function juntar(id, outraId, usuarioId) {
  return transacao(async () => {
    await travarPublicacoes();
    const par = await linhas('SELECT id, numero_limpo, fontes, card_id, principal_id, juntada_por, cancelada FROM intimacoes WHERE id = ANY($1)', [[id, outraId]]);
    const a = par.find((x) => x.id === id);
    let b = par.find((x) => x.id === outraId);
    if (!a || !b || id === outraId) falha(404, 'Publicação não encontrada.');
    if (a.numero_limpo !== b.numero_limpo) falha(400, 'São de processos diferentes: não dá para juntar.');
    if (a.juntada_por) falha(409, 'Esta publicação já foi juntada a outra.');
    if (b.principal_id === id) falha(409, 'As duas já estão juntas.');
    if (b.principal_id) b = await linha('SELECT id, numero_limpo, fontes, card_id, principal_id, cancelada FROM intimacoes WHERE id = $1', [b.principal_id]);
    if (b.id === id || b.principal_id === id) falha(409, 'As duas já estão juntas.');
    if (b.cancelada) falha(409, 'A outra foi cancelada pelo tribunal: juntar esconderia esta. Marque como "não é repetida".');
    // as cópias desta passam para a outra; ficam anotadas (na auditoria) para o "separar" devolver
    const copias = (await linhas('UPDATE intimacoes SET principal_id = $2 WHERE principal_id = $1 RETURNING id', [id, b.id])).map((x) => x.id);
    await query(`UPDATE intimacoes SET principal_id = $2, chave_texto = NULL, juntada_por = $3, fontes_antes = $4, possivel_repetida_de = $2,
      lida_em = coalesce(lida_em, now()) WHERE id = $1`, [id, b.id, usuarioId, b.fontes]);
    await query('UPDATE intimacoes SET fontes = $2 WHERE id = $1', [b.id, [...new Set([...b.fontes, ...a.fontes])]]);
    // o cartão repetido vai para os arquivados (dá para trazer de volta)
    if (a.card_id && b.card_id && a.card_id !== b.card_id) await query('UPDATE cards SET arquivado = true, atualizado_em = now() WHERE id = $1', [a.card_id]);
    if (a.card_id && !b.card_id) await query('UPDATE intimacoes SET card_id = $2 WHERE id = $1', [b.id, a.card_id]);
    return { id, junto_de: b.id, copias };
  });
}

export async function separar(id) {
  return transacao(async () => {
    await travarPublicacoes();
    const a = await linha('SELECT id, principal_id, fontes_antes, card_id, juntada_por FROM intimacoes WHERE id = $1', [id]);
    if (!a?.juntada_por) falha(409, 'Esta publicação não foi juntada à mão.');
    if (a.principal_id && a.fontes_antes) await query('UPDATE intimacoes SET fontes = $2 WHERE id = $1', [a.principal_id, a.fontes_antes]);
    const junta = await linha(`SELECT depois FROM auditoria WHERE acao = 'publicacao.juntar' AND entidade = 'intimacao'
      AND entidade_id = $1 ORDER BY id DESC LIMIT 1`, [String(id)]);
    const copias = Array.isArray(junta?.depois?.copias) ? junta.depois.copias.filter(Number.isInteger) : [];
    if (copias.length && a.principal_id) await query('UPDATE intimacoes SET principal_id = $1 WHERE id = ANY($2::int[]) AND principal_id = $3', [id, copias, a.principal_id]);
    await query(`UPDATE intimacoes SET principal_id = NULL, juntada_por = NULL, fontes_antes = NULL, possivel_repetida_de = NULL,
      lida_em = NULL, lida_por = NULL WHERE id = $1`, [id]);
    if (a.card_id) await query('UPDATE cards SET arquivado = false, atualizado_em = now() WHERE id = $1', [a.card_id]);
    return { id, separada: true };
  });
}
