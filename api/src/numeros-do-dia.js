// Os números da Home (E14c, passo 4), contados no servidor e só do que a pessoa pode ver. "Hoje" é o dia do escritório.
// Cada número que o cargo não alcança vem como null: a tela não mostra, em vez de mostrar zero.
//   GET /api/afazeres/numeros
import { conversaVisivel } from './leads-visiveis.js';
import { linha, linhas } from './db.js';
import { ehJuridico } from './auth.js';
import { comCargo, conversaNoAlcance, pode } from './cargos.js';
import { sqlPrazosDeCartao } from './prazos-em-dia.js';
import { lerAjustes } from './ajustes.js';
import { hoje as hojeLocal, somarDias } from './datas.js';

export const SEMANAS = 8;
const DOCUMENTOS_QUE_NAO_SAO_PETICAO = ['procuracao', 'contrato'];

/** contatos que receberam resposta e mensagens enviadas, hoje e ontem, só das conversas no alcance da pessoa */
async function atendimento(u, { hoje, fuso, equipe }) {
  const ontem = somarDias(hoje, -1);
  const rs = await linhas(`SELECT m.conversa_id, m.autor, (m.criado_em AT TIME ZONE $2)::date::text AS dia,
      c.responsavel_id, c.setor_id, c.numero_id
    FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id
    WHERE m.direcao = 'saida' AND m.erro IS NULL AND m.autor IN ('ia', 'equipe', 'modelo')
      AND (m.criado_em AT TIME ZONE $2)::date >= $1::date AND ($3::int IS NULL OR c.setor_id = $3::int)`, [ontem, fuso, equipe]);
  const alcance = new Map();
  for (const m of rs) {
    if (!alcance.has(m.conversa_id)) alcance.set(m.conversa_id, await conversaNoAlcance(u, m));
  }
  const vistas = rs.filter((m) => alcance.get(m.conversa_id));
  // "atendido" é quem recebeu resposta: modelo de campanha não conta
  const atendidos = (dia) => new Set(vistas.filter((m) => m.dia === dia && m.autor !== 'modelo').map((m) => m.conversa_id)).size;
  const hojes = vistas.filter((m) => m.dia === hoje);
  return { contatos: atendidos(hoje), contatos_ontem: atendidos(ontem), mensagens: hojes.length,
    mensagens_ia: hojes.filter((m) => m.autor === 'ia').length };
}

async function peticoes({ hoje, fuso }) {
  return linha(`SELECT count(*) FILTER (WHERE (criado_em AT TIME ZONE $2)::date = $1::date)::int AS feitas,
      count(*) FILTER (WHERE situacao = 'revisao' AND aprovada_em IS NULL)::int AS aguardando
    FROM pecas WHERE NOT (tipo = ANY($3)) AND situacao <> 'arquivada'`, [hoje, fuso, DOCUMENTOS_QUE_NAO_SAO_PETICAO]);
}

/** prazos cumpridos e petições aprovadas por semana (segunda a domingo): as últimas 8 e as 8 anteriores */
async function semanas({ hoje, fuso, equipe, comPrazos, comPecas }) {
  const diaDaSemana = (new Date(`${hoje}T12:00:00Z`).getUTCDay() + 6) % 7;
  const desta = somarDias(hoje, -diaDaSemana);
  const inicio = somarDias(desta, -7 * (2 * SEMANAS - 1));
  const feitos = [];
  if (comPrazos) {
    feitos.push(...await linhas(`SELECT (cumprido_em AT TIME ZONE $2)::date::text AS dia, (cumprido_em AT TIME ZONE $2)::date > vencimento AS atrasado
      FROM prazos p WHERE situacao = 'cumprido' AND (cumprido_em AT TIME ZONE $2)::date >= $1::date
        AND ($3::int IS NULL OR EXISTS (SELECT 1 FROM processos pe WHERE pe.id = p.processo_id AND pe.setor_id = $3::int))`, [inicio, fuso, equipe]));
    feitos.push(...await linhas(`SELECT k.entrou::text AS dia, k.entrou > k.vencimento AS atrasado FROM (${sqlPrazosDeCartao('$2', '$3')}) k
      WHERE k.fim AND k.entrou >= $1::date`, [inicio, fuso, equipe]));
  }
  if (comPecas) {
    feitos.push(...await linhas(`SELECT (aprovada_em AT TIME ZONE $2)::date::text AS dia, FALSE AS atrasado
      FROM pecas WHERE aprovada_em IS NOT NULL AND (aprovada_em AT TIME ZONE $2)::date >= $1::date AND NOT (tipo = ANY($3))`,
    [inicio, fuso, DOCUMENTOS_QUE_NAO_SAO_PETICAO]));
  }
  const balde = (de) => {
    const ate = somarDias(de, 6);
    const nela = feitos.filter((f) => f.dia >= de && f.dia <= ate);
    return { total: nela.length, atrasados: nela.filter((f) => f.atrasado).length };
  };
  return Array.from({ length: SEMANAS }, (_, i) => {
    const de = somarDias(desta, -7 * (SEMANAS - 1 - i));
    return { de, ...balde(de), anterior: balde(somarDias(de, -7 * SEMANAS)).total };
  });
}

export async function numerosDoDia(u, { equipe = null } = {}) {
  const ve = (modulo) => !comCargo(u) || pode(u.cargo.permissoes, modulo, 'ver');
  const juridico = ehJuridico(u);
  const { fuso } = await lerAjustes();
  const hoje = hojeLocal(new Date(), fuso);
  const zap = ve('whatsapp') ? await atendimento(u, { hoje, fuso, equipe }) : null;
  const comPrazos = juridico && ve('processos');
  const comPecas = juridico && ve('pecas');
  const um = async (sql) => Number((await linha(sql)).n);
  return {
    hoje,
    atendimento: zap,
    peticoes: comPecas ? await peticoes({ hoje, fuso }) : null,
    semanas: comPrazos || comPecas ? await semanas({ hoje, fuso, equipe, comPrazos, comPecas }) : null,
    // petições já montadas que ainda não foram ao tribunal (ou cujo envio precisa ser conferido)
    a_protocolar: comPecas ? await um("SELECT count(*)::int AS n FROM peticoes WHERE situacao IN ('rascunho', 'recusada', 'incerta', 'enviando')") : null,
    novidades: {
      publicacoes: juridico && ve('intimacoes') ? await um('SELECT count(*)::int AS n FROM intimacoes WHERE lida_em IS NULL AND principal_id IS NULL AND NOT cancelada') : null,
      publicacoes_sem_cartao: juridico && ve('intimacoes')
        ? await um('SELECT count(*)::int AS n FROM intimacoes WHERE lida_em IS NULL AND principal_id IS NULL AND NOT cancelada AND card_id IS NULL') : null,
      andamentos: juridico && ve('processos') ? await um(`SELECT count(*)::int AS n FROM movimentacoes m JOIN processos p ON p.id = m.processo_id
        WHERE m.vista_em IS NULL AND p.arquivado_em IS NULL`) : null,
      contatos: ve('clientes') ? await um(`SELECT count(*)::int AS n FROM leads l WHERE situacao = 'novo' AND ${conversaVisivel('l')}`) : null,
    },
  };
}
