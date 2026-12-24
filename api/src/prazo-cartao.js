// O prazo que um cartão de quadro mostra, e se uma pessoa já o conferiu (E14c, passo 3).
//
// Cartão que veio de uma PUBLICAÇÃO pode trazer uma data que ninguém conferiu (sugerida pela IA). Ele só conta como
// conferido quando: (a) advogado ou assistente jurídico, com o próprio login, confirmou o prazo, disse que não há
// prazo ou digitou a data; ou (b) já existe um prazo criado a partir daquela publicação. A conferência guarda a data
// (no histórico do cartão): se depois a data do cartão mudar por outro caminho (automação, IA, outra pessoa), o
// cartão volta a pedir conferência. Corrigir a data da publicação também pede (src/publicacoes.js), mesmo que já
// houvesse prazo criado: ele foi contado da data antiga.
//
// `prazo_efetivo` é a data que vale para a cor, a ordem e a contagem: a mais próxima entre tudo o que se conhece.
// Enquanto ninguém conferiu, a sugestão da IA entra na conta, para um prazo urgente nunca ficar escondido. Depois que
// alguém cria o prazo da publicação, vale o prazo criado: sai a data da IA que ninguém confirmou no cartão e a data de
// prazo já cumprido.
//
// `prazo_fatal` é o mesmo sem o limite de dias da fase: é o prazo que o cartão mostra. O campo de formulário
// `prazo_peticao` é esse mesmo prazo e anda junto com a coluna (espelharPrazoFatal). O prazo de quem faz o trabalho não é
// uma segunda data do cartão: é o vencimento da tarefa (`tarefa` = a aberta que vence primeiro).
//
// Publicação sem conferência não chega a fase de conclusão ou de perda nem é arquivada (exigirPrazoConferido).
//
// "Fim do caminho" = fase de conclusão, que não é de perda, e que nenhuma automação passa adiante. Só ali o prazo fatal conta como cumprido:
// "Concluído" no Peticionamento envia o cartão para o Protocolo, e a peça ainda não foi protocolada. Cartão com prazo
// aberto só vai para conclusão ou perda, ou é arquivado, por advogado ou assistente jurídico (exigirQuemEncerra).
//
// Prazo fatal já definido só muda ou é apagado por advogado ou assistente jurídico (exigirQuemMudaPrazo): senão bastava
// apagar a data para o cartão sair da frente. Os demais anotam a data onde não há nenhuma.
import { ehAdvogado, ehJuridico } from './auth.js';
import { linha } from './db.js';
import { falha } from './http.js';
import { lerAjustes } from './ajustes.js';
import { feriadosNacionais, hoje, somarDias } from './datas.js';

/** Quem confere prazo: advogado, responsável ou assistente jurídico, clicando com o próprio login (nunca por token). */
export const podeConferirPrazo = (u) => ehAdvogado(u) && !u.via_token;

/** Campos de formulário em que a pessoa digita o prazo do cartão. */
export const CAMPO_FATAL = 'prazo_peticao';
export const CAMPOS_DE_PRAZO = [CAMPO_FATAL, 'prazo_fatal_defesa'];
/** Quantos dias antes do fatal se sugere o vencimento da tarefa. */
export const DIAS_ANTES_DO_FATAL = 3;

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
    pc.publicacao, pc.publicacoes, pc.fase_fechada, pc.prazo_efetivo, pc.prazo_fatal, pc.prazo_reservado, pc.conferido AS prazo_conferido, pc.prazo_sugerido, pc.prazo_refazer,
    (pc.publicacao AND NOT pc.conferido AND NOT pc.fase_fechada) AS prazo_a_conferir,
    (SELECT json_build_object('id', t.id, 'titulo', t.titulo, 'vencimento', t.vencimento, 'responsavel_nome', ut.nome,
        'abertas', (count(*) OVER ())::int)
      FROM tarefas t LEFT JOIN usuarios ut ON ut.id = t.responsavel_id
      WHERE t.card_id = c.id AND t.situacao = 'aberta' ORDER BY t.vencimento NULLS LAST, t.id LIMIT 1) AS tarefa
  FROM cards c
  JOIN fluxos f ON f.id = c.fluxo_id
  JOIN fluxo_fases fa ON fa.id = c.fase_id
  LEFT JOIN usuarios r ON r.id = c.responsavel_id
  LEFT JOIN clientes cl ON cl.id = c.cliente_id
  CROSS JOIN LATERAL (
    SELECT p.publicacao, pub.ids AS publicacoes, x.fase_fechada, ok.conferido, fatal.data::text AS prazo_fatal,
      least(fatal.data, c.entrou_na_fase_em::date + fa.prazo_dias)::text AS prazo_efetivo,
      -- há prazo registrado, mas quem pede não vê prazos: a tela não pode dizer que não existe
      (p.publicacao AND NOT ${juridico} AND reg.aberto IS NOT NULL) AS prazo_reservado,
      -- a data da publicação foi corrigida e ninguém conferiu depois: a data que está no cartão contou da errada, e não é
      -- sugerida (um clique a confirmaria)
      (NOT ok.conferido AND coalesce(conf.dados->>'conferido' = 'false', FALSE)) AS prazo_refazer,
      CASE WHEN p.publicacao AND (ok.conferido OR conf.dados->>'conferido' IS DISTINCT FROM 'false') THEN coalesce(c.prazo, ${comoData("c.valores->>'data_prazo_ia'")},
        CASE WHEN ${juridico} THEN ia.vencimento END)::text END AS prazo_sugerido
    FROM (SELECT EXISTS (SELECT 1 FROM card_eventos e LEFT JOIN automacoes a ON a.id = e.automacao_id
        WHERE e.card_id = c.id AND e.tipo = 'criado'
          AND (e.dados->>'origem' = 'publicacao' OR a.gatilho->>'tipo' = 'intimacao_nova')) AS publicacao) p
    CROSS JOIN (SELECT (fa.conclusao OR coalesce(f.config->'fases_perda', '[]'::jsonb) @> to_jsonb(c.fase_id)) AS fase_fechada) x
    -- a última conferência e quando se pediu para refazer. Agregado de propósito: com ORDER BY e LIMIT 1 o banco varria
    -- o histórico de todos os cartões
    CROSS JOIN LATERAL (SELECT (array_agg(e.dados ORDER BY e.id DESC))[1] AS dados,
        max(e.criado_em) FILTER (WHERE e.dados->>'conferido' = 'false') AS refazer
      FROM card_eventos e WHERE p.publicacao AND e.card_id = c.id AND e.dados->>'conferido' IS NOT NULL) conf
    CROSS JOIN LATERAL (SELECT array_agg(n.id) AS ids FROM (
        SELECT i.id FROM intimacoes i WHERE p.publicacao AND i.card_id = c.id
        UNION SELECT (e.dados->>'intimacao_id')::int FROM card_eventos e
          WHERE p.publicacao AND e.card_id = c.id AND e.tipo = 'criado' AND e.dados->>'intimacao_id' IS NOT NULL) n) pub
    CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE conf.refazer IS NULL OR z.criado_em > conf.refazer) > 0 AS existe,
        min(z.vencimento) FILTER (WHERE z.situacao = 'aberto') AS aberto,
        array_agg(z.vencimento) FILTER (WHERE z.situacao <> 'aberto') AS encerrados
      FROM prazos z WHERE z.intimacao_id = ANY(pub.ids)) reg
    CROSS JOIN LATERAL (SELECT min(${comoData("i.ia_sugestao->>'vencimento'")}) AS vencimento
      FROM intimacoes i WHERE i.id = ANY(pub.ids)) ia
    CROSS JOIN LATERAL (SELECT coalesce(reg.existe OR (conf.dados->>'conferido' = 'true' AND (
        c.prazo::text IS NOT DISTINCT FROM conf.dados->>'data'
        OR (c.prazo IS NULL AND conf.dados->>'data' IN (${CAMPOS_DE_PRAZO.map((k) => `c.valores->>'${k}'`).join(', ')}))
      )), FALSE) AS conferido) ok
    CROSS JOIN LATERAL (SELECT least(
        CASE WHEN ok.conferido AND reg.existe AND (c.prazo = ANY(reg.encerrados) OR (
            c.prazo IN (${comoData("c.valores->>'data_prazo_ia'")}, ia.vencimento)
            AND coalesce(conf.dados->>'conferido' = 'true' AND conf.dados->>'data' = c.prazo::text, FALSE) IS FALSE))
          THEN NULL ELSE c.prazo END,
        CASE WHEN p.publicacao AND ${juridico} THEN reg.aberto END,
        CASE WHEN p.publicacao AND ok.conferido AND c.prazo IS NULL
          AND (conf.dados->>'data')::date <> ALL(coalesce(reg.encerrados, '{}')) THEN (conf.dados->>'data')::date END,
        CASE WHEN p.publicacao AND NOT ok.conferido THEN least(
          ${comoData("c.valores->>'data_prazo_ia'")},
          ${CAMPOS_DE_PRAZO.map((k) => comoData(`c.valores->>'${k}'`)).join(', ')},
          CASE WHEN ${juridico} THEN ia.vencimento END) END
      ) AS data) fatal
  ) pc`;
}

/** O prazo fatal deste cartão já está resolvido (data definida ou, em publicação, conferido)? Então a fase não o cobra de novo. */
export const prazoResolvido = (card) => (card.publicacao ? !card.prazo_a_conferir : !!card.prazo);

/**
 * O campo "Prazo fatal" do formulário e o prazo do cartão são a mesma data: mudou um, muda o outro. Automação que define o
 * prazo não preenche o campo vazio: quem o preenche é uma pessoa. Muda e devolve `colunas`.
 */
export async function espelharPrazoFatal(antes, colunas, { automacao = false } = {}) {
  const campo = (colunas.valores ?? antes.valores)?.[CAMPO_FATAL] ?? null;
  const mudouCampo = colunas.valores !== undefined && campo !== (antes.valores?.[CAMPO_FATAL] ?? null);
  const mudouPrazo = colunas.prazo !== undefined && (colunas.prazo ?? null) !== (antes.prazo ?? null);
  if (colunas.prazo !== undefined && (mudouPrazo || !mudouCampo)) {
    const novo = colunas.prazo ?? null;
    if (novo === campo || (campo === null && automacao)) return colunas;
    if (campo === null && !(await linha('SELECT 1 FROM fluxo_campos WHERE chave = $1 AND ativo', [CAMPO_FATAL]))) return colunas;
    colunas.valores = { ...(colunas.valores ?? antes.valores) };
    if (novo) colunas.valores[CAMPO_FATAL] = novo; else delete colunas.valores[CAMPO_FATAL];
  } else if (mudouCampo) colunas.prazo = campo ? String(campo).slice(0, 10) : null;
  return colunas;
}

/**
 * Dias corridos antes de uma data; caindo em fim de semana ou feriado, antecipa; nunca antes de hoje. O recesso não conta:
 * ele suspende prazo processual, não o trabalho do escritório (com ele, tarefa de um fatal em 20/01 recuaria até dezembro).
 */
export async function vencimentoAntesDe(base, dias = DIAS_ANTES_DO_FATAL) {
  const feriados = new Set((await lerAjustes()).feriados);
  const folga = (d) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || feriadosNacionais(Number(d.slice(0, 4))).has(d) || feriados.has(d);
  let d = somarDias(base, -dias);
  while (folga(d)) d = somarDias(d, -1);
  return d < hoje() ? hoje() : d;
}

/** Fase de conclusão ou de perda. */
const faseFechada = async (faseId) => (await linha(`SELECT (fa.conclusao OR coalesce(f.config->'fases_perda', '[]'::jsonb) @> to_jsonb(fa.id)) AS fechada
  FROM fluxo_fases fa JOIN fluxos f ON f.id = fa.fluxo_id WHERE fa.id = $1`, [faseId]))?.fechada === true;

/**
 * Publicação cujo prazo ninguém conferiu não é concluída nem arquivada: o alerta sumiria do quadro. Vale para pessoa e
 * para automação. `faseId` = fase de destino; sem ela, o cartão está sendo arquivado.
 */
export async function exigirPrazoConferido(cardId, faseId = null) {
  if (faseId !== null && !(await faseFechada(faseId))) return;
  const card = await linha(`${selecionarCards({ papel: 'dono' })} WHERE c.id = $1`, [cardId]);
  if (card?.prazo_a_conferir) {
    falha(409, `Ninguém conferiu o prazo desta publicação ainda. Antes de ${faseId === null ? 'arquivar' : 'concluir'}, um advogado ou assistente jurídico precisa abrir o cartão e clicar em "Confirmar prazo" ou "Não há prazo".`);
  }
}

/** SQL: a fase `fa` é o fim do caminho? Fase de perda não é: desqualificar um contato não cumpre prazo. Automação pausada também conta: melhor mostrar o prazo a mais do que a menos. */
export const sqlFimDoCaminho = (fa = 'fa') => `(${fa}.conclusao AND NOT EXISTS (SELECT 1 FROM automacoes au
  WHERE au.gatilho->>'tipo' = 'entrou_fase' AND au.gatilho->>'fase_id' = ${fa}.id::text AND au.acoes @> '[{"tipo":"enviar"}]'::jsonb)
  AND NOT EXISTS (SELECT 1 FROM fluxos fx WHERE fx.id = ${fa}.fluxo_id AND coalesce(fx.config->'fases_perda', '[]'::jsonb) @> to_jsonb(${fa}.id)))`;

export const fimDoCaminho = async (faseId) => (await linha(`SELECT ${sqlFimDoCaminho('fa')} AS fim FROM fluxo_fases fa WHERE fa.id = $1`, [faseId]))?.fim === true;

/**
 * Quem tira um prazo aberto da frente: só advogado ou assistente jurídico, com o próprio login. `faseId` = fase de
 * destino; sem ela, o cartão está sendo arquivado. Cartão sem prazo, perdido ou já no fim do caminho não muda.
 */
export async function exigirQuemEncerra(cardId, u, faseId = null) {
  if (podeConferirPrazo(u)) return;
  if (faseId !== null && !(await faseFechada(faseId))) return;
  const card = await linha(`${selecionarCards({ papel: 'dono' })} WHERE c.id = $1`, [cardId]);
  // sem conferência, quem barra é exigirPrazoConferido (vale para todos, com a mensagem que diz o que fazer)
  if (!card?.prazo_fatal || card.prazo_a_conferir || card.arquivado) return;
  if (card.fase_fechada && (card.fluxo_config?.fases_perda?.includes(card.fase_id) || await fimDoCaminho(card.fase_id))) return;
  falha(403, `Este cartão tem prazo fatal. Só advogado ou assistente jurídico pode ${faseId === null ? 'arquivá-lo' : 'concluí-lo ou dá-lo como perdido'}.`);
}

/**
 * Mudar ou apagar um prazo fatal já definido: só advogado ou assistente jurídico. `colunas` e `novos` = o que a pessoa
 * mandou para o cartão e para o formulário. Mandar de novo a mesma data não é mudar. Em publicação que ninguém conferiu
 * a data é só anotação: qualquer um anota, e o cartão continua pedindo conferência.
 */
export function exigirQuemMudaPrazo(card, colunas, novos, u) {
  if (ehAdvogado(u) || card.prazo_a_conferir) return;
  const dia = (v) => (v ? String(v).slice(0, 10) : null);
  const [campo, defesa] = CAMPOS_DE_PRAZO.map((k) => dia(card.valores[k]));
  const definido = card.prazo_reservado || dia(card.prazo_fatal) || (!card.publicacao && campo);
  const mudou = (v, ...atuais) => v !== undefined && !atuais.includes(dia(v));
  if ((definido && (mudou(colunas.prazo, dia(card.prazo)) || mudou(novos[CAMPO_FATAL], campo, dia(card.prazo))))
    || (defesa && mudou(novos[CAMPOS_DE_PRAZO[1]], defesa))) {
    falha(403, 'O prazo fatal deste cartão já está definido. Só advogado ou assistente jurídico pode mudar ou apagar.');
  }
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
