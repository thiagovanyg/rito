// O prazo que um cartão de quadro mostra, e se uma pessoa já o conferiu (E14c, passo 3).
//
// Cartão que veio de uma PUBLICAÇÃO pode trazer uma data que ninguém conferiu (sugerida pela IA). Ele só conta como
// conferido quando: (a) advogado ou assistente jurídico, com o próprio login, confirmou o prazo, disse que não há
// prazo ou digitou a data; ou (b) já existe um prazo criado a partir daquela publicação. A conferência guarda a data
// (no histórico do cartão): se depois a data do cartão mudar por outro caminho (automação, IA, outra pessoa), o
// cartão volta a pedir conferência.
//
// `prazo_efetivo` é a data que vale para a cor, a ordem e a contagem: a mais próxima entre tudo o que se conhece.
// Enquanto ninguém conferiu, a sugestão da IA entra na conta, para um prazo urgente nunca ficar escondido.
import { ehAdvogado, ehJuridico } from './auth.js';

/** Quem confere prazo: advogado, responsável ou assistente jurídico, clicando com o próprio login (nunca por token). */
export const podeConferirPrazo = (u) => ehAdvogado(u) && !u.via_token;

/** Campos de formulário em que a pessoa digita o prazo do cartão. */
export const CAMPOS_DE_PRAZO = ['prazo_peticao', 'prazo_fatal_defesa'];

export const DIAS_URGENTE = 3;
export const ORDENS = ['prazo', 'sem_prazo', 'novos', 'antigos'];

// texto de um campo → data; o que não tiver cara de data é ignorado
const comoData = (expr) => `CASE WHEN ${expr} ~ '^\\d{4}-\\d{2}-\\d{2}' THEN left(${expr}, 10)::date END`;

/**
 * SELECT dos cartões com as colunas de prazo. Recebe quem pede: prazos cadastrados e publicações são conteúdo
 * jurídico, e não entram na data de quem não o vê.
 */
export function selecionarCards(u) {
  const juridico = ehJuridico(u) ? 'TRUE' : 'FALSE';
  return `SELECT c.*, f.nome AS fluxo_nome, f.config AS fluxo_config, fa.nome AS fase_nome,
    (c.entrou_na_fase_em::date + fa.prazo_dias)::text AS vence_na_fase_em,
    r.nome AS responsavel_nome, cl.nome AS cliente_nome,
    pc.publicacao, pc.fase_fechada, pc.prazo_efetivo, pc.prazo_sugerido,
    (pc.publicacao AND NOT pc.conferido AND NOT pc.fase_fechada) AS prazo_a_conferir
  FROM cards c
  JOIN fluxos f ON f.id = c.fluxo_id
  JOIN fluxo_fases fa ON fa.id = c.fase_id
  LEFT JOIN usuarios r ON r.id = c.responsavel_id
  LEFT JOIN clientes cl ON cl.id = c.cliente_id
  CROSS JOIN LATERAL (
    SELECT p.publicacao, x.fase_fechada, ok.conferido,
      least(
        c.prazo,
        c.entrou_na_fase_em::date + fa.prazo_dias,
        CASE WHEN p.publicacao AND ${juridico} THEN reg.aberto END,
        CASE WHEN p.publicacao AND ok.conferido AND c.prazo IS NULL THEN (conf.dados->>'data')::date END,
        CASE WHEN p.publicacao AND NOT ok.conferido THEN least(
          ${comoData("c.valores->>'data_prazo_ia'")},
          ${CAMPOS_DE_PRAZO.map((k) => comoData(`c.valores->>'${k}'`)).join(', ')},
          CASE WHEN ${juridico} THEN ia.vencimento END) END
      )::text AS prazo_efetivo,
      CASE WHEN p.publicacao THEN coalesce(c.prazo, ${comoData("c.valores->>'data_prazo_ia'")},
        CASE WHEN ${juridico} THEN ia.vencimento END)::text END AS prazo_sugerido
    FROM (SELECT EXISTS (SELECT 1 FROM card_eventos e LEFT JOIN automacoes a ON a.id = e.automacao_id
        WHERE e.card_id = c.id AND e.tipo = 'criado'
          AND (e.dados->>'origem' = 'publicacao' OR a.gatilho->>'tipo' = 'intimacao_nova')) AS publicacao) p
    CROSS JOIN (SELECT (fa.conclusao OR coalesce(f.config->'fases_perda', '[]'::jsonb) @> to_jsonb(c.fase_id)) AS fase_fechada) x
    LEFT JOIN LATERAL (SELECT e.dados FROM card_eventos e
      WHERE p.publicacao AND e.card_id = c.id AND e.dados->>'conferido' = 'true' ORDER BY e.id DESC LIMIT 1) conf ON TRUE
    CROSS JOIN LATERAL (SELECT array_agg(n.id) AS ids FROM (
        SELECT i.id FROM intimacoes i WHERE p.publicacao AND i.card_id = c.id
        UNION SELECT (e.dados->>'intimacao_id')::int FROM card_eventos e
          WHERE p.publicacao AND e.card_id = c.id AND e.tipo = 'criado' AND e.dados->>'intimacao_id' IS NOT NULL) n) pub
    CROSS JOIN LATERAL (SELECT count(*) > 0 AS existe, min(z.vencimento) FILTER (WHERE z.situacao = 'aberto') AS aberto
      FROM prazos z WHERE z.intimacao_id = ANY(pub.ids)) reg
    CROSS JOIN LATERAL (SELECT min(${comoData("i.ia_sugestao->>'vencimento'")}) AS vencimento
      FROM intimacoes i WHERE i.id = ANY(pub.ids)) ia
    CROSS JOIN LATERAL (SELECT coalesce(reg.existe OR (conf.dados IS NOT NULL AND (
        c.prazo::text IS NOT DISTINCT FROM conf.dados->>'data'
        OR (c.prazo IS NULL AND conf.dados->>'data' IN (${CAMPOS_DE_PRAZO.map((k) => `c.valores->>'${k}'`).join(', ')}))
      )), FALSE) AS conferido) ok
  ) pc`;
}

/**
 * ORDER BY sobre `selecionarCards` (apelido `x`). Em qualquer ordenação: primeiro o que vence em 3 dias ou menos
 * (o mais urgente na frente), logo depois o que ninguém conferiu; só então a ordem escolhida. Em fase de conclusão
 * ou de perda não há urgência. `hoje` é o parâmetro SQL ($n) com a data de hoje.
 */
export function ordenarCards(ordem, hoje) {
  const urgente = `(NOT x.fase_fechada AND x.prazo_efetivo IS NOT NULL AND x.prazo_efetivo::date <= ${hoje}::date + ${DIAS_URGENTE})`;
  const prazo = 'CASE WHEN x.fase_fechada THEN NULL ELSE x.prazo_efetivo END';
  const escolhida = {
    prazo: `${prazo} ASC NULLS LAST, x.entrou_na_fase_em DESC`,
    sem_prazo: `(${prazo} IS NOT NULL) ASC, ${prazo} ASC NULLS LAST, x.entrou_na_fase_em DESC`,
    novos: 'x.criado_em DESC',
    antigos: 'x.criado_em ASC',
  }[ordem];
  return `CASE WHEN ${urgente} THEN 0 WHEN x.prazo_a_conferir THEN 1 ELSE 2 END,
    CASE WHEN ${urgente} THEN x.prazo_efetivo END ASC NULLS LAST,
    ${escolhida}, x.id DESC`;
}
