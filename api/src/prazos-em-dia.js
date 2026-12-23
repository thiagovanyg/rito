// "Prazos em dia": a ÚNICA conta, usada no Radar, na Jurimetria e nos Relatórios (para os três mostrarem o mesmo número).
//
// Em dia = cumprido até o vencimento. Entram na conta os prazos que já deveriam estar resolvidos:
// - cumpridos com vencimento nos últimos 30 dias (no prazo ou com atraso);
// - marcados como perdidos, com vencimento de 30 dias para cá;
// - vencidos e ainda abertos, de qualquer data (senão o esquecido há mais de um mês sumia da conta).
// Prazo que ainda vai vencer (ou vence hoje e está aberto) não entra. Sem nada para contar: null, nunca 100%.
import { linha } from './db.js';
import { hoje as hojeLocal } from './datas.js';
import { lerAjustes } from './ajustes.js';

export const META_EM_DIA = 90;
export const DIAS_EM_DIA = 30;
export const DEFINICAO_EM_DIA = `Cumpridos até o vencimento, entre os que venceram nos últimos ${DIAS_EM_DIA} dias. `
  + 'Perdido conta contra, e vencido ainda aberto conta sempre.';

// equipe: a escolhida no painel (equipeDoPedido); vazia = tudo o que a pessoa enxerga (a RLS recorta)
export async function prazosEmDia({ equipe = null } = {}) {
  const { fuso } = await lerAjustes();
  const c = await linha(`WITH z AS (
      SELECT situacao, vencimento, COALESCE((cumprido_em AT TIME ZONE $2)::date, vencimento) AS cumprido_dia
      FROM prazos p
      WHERE $4::int IS NULL OR EXISTS (SELECT 1 FROM processos pe WHERE pe.id = p.processo_id AND pe.setor_id = $4::int)
    )
    SELECT
      count(*) FILTER (WHERE situacao = 'cumprido' AND vencimento BETWEEN $1::date - $3::int AND $1::date AND cumprido_dia <= vencimento)::int AS no_prazo,
      count(*) FILTER (WHERE situacao = 'cumprido' AND vencimento BETWEEN $1::date - $3::int AND $1::date AND cumprido_dia > vencimento)::int AS com_atraso,
      count(*) FILTER (WHERE situacao = 'perdido' AND vencimento >= $1::date - $3::int)::int AS perdidos,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento < $1::date)::int AS vencidos_abertos
    FROM z`, [hojeLocal(new Date(), fuso), fuso, DIAS_EM_DIA, equipe || null]);
  const total = c.no_prazo + c.com_atraso + c.perdidos + c.vencidos_abertos;
  const percentual = total ? Math.round((c.no_prazo / total) * 1000) / 10 : null;
  return { ...c, total, percentual, meta: META_EM_DIA, abaixo_da_meta: percentual !== null && percentual < META_EM_DIA,
    dias: DIAS_EM_DIA, definicao: DEFINICAO_EM_DIA };
}
