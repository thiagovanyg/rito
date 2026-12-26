// Jurimetria jurídica (sub-aba do Monitoramento): "Atenção agora" e os gráficos de processos, publicações, prazos e
// audiências. SÓ LEITURA. Tudo passa pela RLS (db.js/comConta): cada pessoa só conta o que pode ver.
// Nomes de autores e réus: só de processos cadastrados que a pessoa vê e que NÃO estão em segredo de justiça.
// As quantidades usam a chave `n` (e não `total`): o filtro de valores dos cargos (cargos.js) apaga chaves `total*`.
// A jurimetria da Gestão (jurimetria.js) é outra tela e continua só com números.
import { linha, linhas } from './db.js';
import { falha, inteiro } from './http.js';
import { exigirAdvogado, exigirJuridico } from './auth.js';
import { comCargo, pode } from './cargos.js';
import { hoje as hojeLocal, somarDias } from './datas.js';
import { equipeDoPedido } from './rotas-equipes.js';
import { prazosDosPaineis } from './rotas-afazeres.js';

const MESES_PUBLICACOES = 12;
const MESES_AUDIENCIAS = 6; // para trás e para a frente
const TOP = 10;

// ---------- cálculos puros ----------

/** 'AAAA-MM' deslocado de n meses */
export function somarMeses(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const chaveNome = (nome) => String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** [{ nome, processo_id }] -> os nomes que aparecem em mais processos (o mesmo processo conta uma vez só) */
export function maisFrequentes(registros, limite = TOP) {
  const mapa = new Map();
  for (const r of registros) {
    const chave = chaveNome(r.nome);
    if (!chave) continue;
    if (!mapa.has(chave)) mapa.set(chave, { nome: r.nome.replace(/\s+/g, ' ').trim(), processos: new Set() });
    mapa.get(chave).processos.add(r.processo_id);
  }
  return [...mapa.values()].map((x) => ({ nome: x.nome, n: x.processos.size }))
    .sort((a, b) => b.n - a.n || a.nome.localeCompare(b.nome)).slice(0, limite);
}

// ---------- consultas ----------

async function atencaoAgora(hoje, oab, prazos) {
  const em2 = somarDias(hoje, 2);
  // filtro por OAB: prazos que nasceram de publicação dela ou que são do(a) advogado(a) dela
  const dela = oab ? new Set((await linhas('SELECT id FROM intimacoes WHERE oab_id = $1', [oab.id])).map((x) => x.id)) : null;
  const abertos = prazos.filter((z) => z.situacao === 'aberto'
    && (!oab || z.publicacoes.some((id) => dela.has(id)) || (!!oab.usuario_id && z.responsavel?.id === oab.usuario_id)));
  const i = await linha(`SELECT count(*) FILTER (WHERE i.lida_em IS NULL)::int AS nao_lidas,
      count(*) FILTER (WHERE i.ia_sugestao ->> 'dias' IS NOT NULL AND i.ia_conferida_em IS NULL
        AND NOT EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id))::int AS so_ia
    FROM intimacoes i WHERE NOT i.cancelada AND i.principal_id IS NULL AND ($1::int IS NULL OR i.oab_id = $1)`, [oab?.id ?? null]);
  return { prazos_abertos: abertos.length, vencem_2_dias: abertos.filter((z) => z.data && z.data >= hoje && z.data <= em2).length,
    vencidos: abertos.filter((z) => z.data && z.data < hoje).length, conferidos: abertos.filter((z) => !z.a_conferir).length,
    so_ia: i.so_ia, nao_lidas: i.nao_lidas };
}

export async function montarJurimetriaJuridica(u, { oabId = null, agora = Date.now(), equipe = null } = {}) {
  const hoje = hojeLocal(new Date(agora));
  const mesAtual = hoje.slice(0, 7);

  const oabs = await linhas(`SELECT o.id, o.numero, o.uf, o.usuario_id, u.nome AS usuario_nome
    FROM oabs_monitoradas o LEFT JOIN usuarios u ON u.id = o.usuario_id WHERE o.ativo ORDER BY o.uf, o.numero`);
  const oab = oabId ? oabs.find((o) => o.id === oabId) : null;
  if (oabId && !oab) falha(404, 'OAB não encontrada.');

  const processos = await linha(`SELECT count(*)::int AS n,
      count(*) FILTER (WHERE coalesce(nivel_sigilo, 0) > 0)::int AS sigilosos FROM processos`);
  const agrupar = (coluna, vazio) => linhas(`SELECT coalesce(nullif(trim(${coluna}), ''), '${vazio}') AS nome, count(*)::int AS n
    FROM processos GROUP BY 1 ORDER BY n DESC, nome`);

  const porTipo = await linhas(`SELECT coalesce(nullif(trim(tipo_comunicacao), ''), '(sem tipo)') AS nome, count(*)::int AS n
    FROM intimacoes WHERE NOT cancelada AND principal_id IS NULL GROUP BY 1 ORDER BY n DESC, nome`);

  const primeiroMes = somarMeses(mesAtual, 1 - MESES_PUBLICACOES);
  const contagemMes = new Map((await linhas(`SELECT to_char(data_disponibilizacao, 'YYYY-MM') AS mes, count(*)::int AS n,
      count(*) FILTER (WHERE tipo_comunicacao ILIKE 'intima%')::int AS intimacoes
    FROM intimacoes WHERE NOT cancelada AND principal_id IS NULL AND data_disponibilizacao >= $1 GROUP BY 1`,
  [`${primeiroMes}-01`])).map((l) => [l.mes, l]));
  const porMes = Array.from({ length: MESES_PUBLICACOES }, (_, i) => {
    const mes = somarMeses(primeiroMes, i);
    return { mes, publicacoes: contagemMes.get(mes)?.n || 0, intimacoes: contagemMes.get(mes)?.intimacoes || 0 };
  });

  // urgência pela mesma régua do semáforo do painel (painel/src/lib/semaforo.ts)
  // (a mesma lista da tela Prazos, com os que estão só em cartões; sem data = falta definir)
  const { prazos } = await prazosDosPaineis(u, { equipe });
  const amanha = somarDias(hoje, 1), em3 = somarDias(hoje, 3);
  const abertos = prazos.filter((z) => z.situacao === 'aberto');
  const comData = (f) => abertos.filter((z) => z.data && f(z.data)).length;
  const urgencia = { vencidos: comData((d) => d < hoje), hoje: comData((d) => d === hoje), amanha: comData((d) => d === amanha),
    ate_3: comData((d) => d > amanha && d <= em3), mais_de_3: comData((d) => d > em3), sem_data: abertos.filter((z) => !z.data).length };

  const contagem = await linha(`SELECT count(*) FILTER (WHERE dias_uteis)::int AS uteis,
      count(*) FILTER (WHERE NOT dias_uteis)::int AS corridos FROM prazos WHERE dias IS NOT NULL`);

  const origem = await linha(`SELECT
      count(*) FILTER (WHERE z.intimacao_id IS NOT NULL AND i.ia_conferida_em IS NOT NULL AND i.ia_sugestao ->> 'dias' IS NOT NULL)::int AS ia_conferida,
      count(*) FILTER (WHERE z.intimacao_id IS NOT NULL AND (i.ia_conferida_em IS NULL OR i.ia_sugestao ->> 'dias' IS NULL))::int AS publicacao,
      count(*) FILTER (WHERE z.intimacao_id IS NULL AND z.movimentacao_id IS NOT NULL)::int AS andamento,
      count(*) FILTER (WHERE z.intimacao_id IS NULL AND z.movimentacao_id IS NULL)::int AS manual
    FROM prazos z LEFT JOIN intimacoes i ON i.id = z.intimacao_id`);
  const soIa = await linha(`SELECT count(*)::int AS n FROM intimacoes i WHERE NOT i.cancelada AND i.principal_id IS NULL
    AND i.ia_sugestao ->> 'dias' IS NOT NULL AND i.ia_conferida_em IS NULL
    AND NOT EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id)`);

  // audiências por mês: o mês de cada uma é o do fuso do escritório
  const audiencias = await linhas(`SELECT inicio FROM compromissos
    WHERE tipo = 'audiencia' AND situacao <> 'cancelado' AND inicio >= $1 AND inicio < $2`,
  [`${somarMeses(mesAtual, -MESES_AUDIENCIAS - 1)}-01`, `${somarMeses(mesAtual, MESES_AUDIENCIAS + 2)}-01`]);
  const audMes = new Map();
  for (const a of audiencias) {
    const mes = hojeLocal(new Date(a.inicio)).slice(0, 7);
    audMes.set(mes, (audMes.get(mes) || 0) + 1);
  }
  const porMesAudiencia = Array.from({ length: MESES_AUDIENCIAS * 2 + 1 }, (_, i) => {
    const mes = somarMeses(mesAtual, i - MESES_AUDIENCIAS);
    return { mes, n: audMes.get(mes) || 0 };
  });

  // autores e réus: três origens (partes do PJe, clientes do processo e destinatários das publicações), sempre presas
  // a um processo visível e sem segredo de justiça
  const nomes = await linhas(`WITH abertos AS (SELECT id FROM processos WHERE coalesce(nivel_sigilo, 0) = 0)
    SELECT 'autor' AS lado, pp.nome, pp.processo_id FROM processo_partes pp JOIN abertos a ON a.id = pp.processo_id WHERE pp.polo = 'AT'
    UNION ALL SELECT 'reu', pp.nome, pp.processo_id FROM processo_partes pp JOIN abertos a ON a.id = pp.processo_id WHERE pp.polo = 'PA'
    UNION ALL SELECT CASE pc.polo WHEN 'ativo' THEN 'autor' ELSE 'reu' END, c.nome, pc.processo_id
      FROM processo_clientes pc JOIN abertos a ON a.id = pc.processo_id JOIN clientes c ON c.id = pc.cliente_id
      WHERE pc.polo IN ('ativo', 'passivo')
    UNION ALL SELECT CASE d ->> 'polo' WHEN 'A' THEN 'autor' ELSE 'reu' END, d ->> 'nome', i.processo_id
      FROM intimacoes i JOIN abertos a ON a.id = i.processo_id, jsonb_array_elements(i.destinatarios) d
      WHERE NOT i.cancelada AND d ->> 'polo' IN ('A', 'P')`);

  return {
    hoje,
    oabs: oabs.map(({ id, numero, uf, usuario_nome }) => ({ id, numero, uf, usuario_nome })),
    atencao: await atencaoAgora(hoje, oab, prazos),
    processos: { n: processos.n, sigilosos: processos.sigilosos,
      por_tribunal: await agrupar('upper(tribunal)', '(sem tribunal)'),
      por_classe: await agrupar('classe', '(sem classe)'),
      orgaos: await agrupar('orgao_julgador', '(sem órgão)') },
    publicacoes: { por_tipo: porTipo, por_mes: porMes },
    prazos: { urgencia, contagem, origem: { ...origem, cartao: prazos.filter((z) => !z.cadastrado).length, so_ia: soIa.n } },
    audiencias: porMesAudiencia,
    autores: maisFrequentes(nomes.filter((x) => x.lado === 'autor')),
    reus: maisFrequentes(nomes.filter((x) => x.lado === 'reu')),
  };
}

export async function rotasJurimetriaJuridica(req, caminho, corpo, u, params) {
  if (req.method !== 'GET' || caminho !== '/api/jurimetria/juridica') return null;
  exigirJuridico(u);
  exigirAdvogado(u);
  // tem nomes e prazos: não basta o módulo Relatórios (que é o da rota em cargos.js)
  if (comCargo(u) && !(pode(u.cargo.permissoes, 'processos') && pode(u.cargo.permissoes, 'intimacoes'))) {
    falha(403, `Seu cargo (${u.cargo.nome}) precisa ver Processos e Intimações para abrir esta tela.`);
  }
  return [200, await montarJurimetriaJuridica(u, { oabId: inteiro(params.get('oab'), { campo: 'oab' }), equipe: equipeDoPedido(req) })];
}
