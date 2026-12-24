// Prazos e tarefas juntos (E14c, passo 4): a lista da tela Prazos, da Home e dos números do menu.
//   GET /api/afazeres          → { hoje, itens }
//   GET /api/afazeres/numeros  → os números da Home (src/numeros-do-dia.js)
//
// Vêm TODOS os abertos, sem limite (nenhum atrasado nem de hoje fica de fora), e os concluídos dos últimos 30 dias.
// "prazo" é só o fatal: os prazos cadastrados e os cartões com prazo fatal. Um cartão e o prazo criado da mesma
// publicação são um item só (src/prazo-ligado.js). Publicação sem conferência aparece para definir o prazo.
//
// Cartão de quadro que a pessoa não vê: se é de um processo a que ela tem acesso, o prazo confirmado aparece como prazo
// do processo, sem o nome do cartão nem do quadro, e abre o processo.
import { linhas } from './db.js';
import { ehAdvogado, ehJuridico } from './auth.js';
import { comCargo, pode } from './cargos.js';
import { podeVerFluxo } from './fluxos.js';
import { podeConferirPrazo, selecionarCards, sqlFimDoCaminho } from './prazo-cartao.js';
import { equipeDoPedido } from './rotas-equipes.js';
import { soTarefasVisiveis } from './rotas-escritorio.js';
import { lerAjustes } from './ajustes.js';
import { numerosDoDia } from './numeros-do-dia.js';
import { hoje as hojeLocal } from './datas.js';

export const DIAS_FEITOS = 30;

const pessoa = (id, nome) => (id ? { id, nome } : null);

async function prazos({ equipe }) {
  const vals = [DIAS_FEITOS];
  let daEquipe = '';
  if (equipe) { vals.push(equipe); daEquipe = `AND EXISTS (SELECT 1 FROM processos pe WHERE pe.id = z.processo_id AND pe.setor_id = $2)`; }
  return linhas(`SELECT z.id, z.descricao, z.vencimento, z.situacao, z.cumprido_em, z.intimacao_id, z.cumprido_pelo_cartao, z.processo_id,
      p.numero_cnj, z.cliente_id, c.nome AS cliente_nome, z.responsavel_id, r.nome AS responsavel_nome
    FROM prazos z LEFT JOIN processos p ON p.id = z.processo_id LEFT JOIN clientes c ON c.id = z.cliente_id
    LEFT JOIN usuarios r ON r.id = z.responsavel_id
    WHERE (z.situacao = 'aberto' OR (z.situacao = 'cumprido' AND z.cumprido_em >= now() - make_interval(days => $1))) ${daEquipe}
    ORDER BY z.vencimento, z.id`, vals);
}

async function cartoes(u, { equipe, veQuadros, veProcessos }) {
  const quadros = veQuadros ? (await linhas('SELECT id, config FROM fluxos')).filter((f) => podeVerFluxo(u, f.config)).map((f) => f.id) : [];
  const fimDoQuadro = new Set((await linhas(`SELECT DISTINCT fa.fluxo_id FROM fluxo_fases fa WHERE fa.ativo AND ${sqlFimDoCaminho('fa')}`)).map((x) => x.fluxo_id));
  const vals = [quadros];
  let daEquipe = '';
  if (equipe) {
    vals.push(equipe);
    daEquipe = `AND (x.processo_id IS NULL OR EXISTS (SELECT 1 FROM processos pe WHERE pe.id = x.processo_id AND pe.setor_id = $2))`;
  }
  const lista = await linhas(`SELECT x.id, x.titulo, x.fluxo_id, x.fluxo_nome, x.fase_nome, x.entrou_na_fase_em, x.responsavel_id, x.responsavel_nome,
      x.cliente_id, x.cliente_nome, x.processo_id, p.numero_cnj, x.publicacoes, x.prazo_fatal, x.prazo_a_conferir,
      ${sqlFimDoCaminho('fa')} AS fim,
      (coalesce(x.fluxo_config->'fases_perda', '[]'::jsonb) @> to_jsonb(x.fase_id)) AS perdido
    FROM (${selecionarCards(u)} WHERE NOT c.arquivado AND (c.fluxo_id = ANY($1::int[])${veProcessos ? ' OR c.processo_id IS NOT NULL' : ''})) x
    JOIN fluxo_fases fa ON fa.id = x.fase_id
    LEFT JOIN processos p ON p.id = x.processo_id
    WHERE (x.prazo_fatal IS NOT NULL OR x.prazo_a_conferir OR EXISTS (SELECT 1 FROM prazos z WHERE z.cumprido_pelo_cartao = x.id)) ${daEquipe}
    ORDER BY x.prazo_fatal NULLS LAST, x.id`, vals);
  return lista.map((c) => ({ ...c, tem_fim: fimDoQuadro.has(c.fluxo_id), restrito: !quadros.includes(c.fluxo_id) }));
}

async function tarefas(u) {
  const vals = [DIAS_FEITOS];
  const visiveis = await soTarefasVisiveis(u, vals);
  return linhas(`SELECT t.id, t.titulo, t.vencimento, t.situacao, t.concluida_em, t.card_id, k.titulo AS card_titulo, f.nome AS fluxo_nome,
      t.processo_id, p.numero_cnj, t.cliente_id, c.nome AS cliente_nome, t.responsavel_id, r.nome AS responsavel_nome
    FROM tarefas t LEFT JOIN usuarios r ON r.id = t.responsavel_id LEFT JOIN clientes c ON c.id = t.cliente_id
    LEFT JOIN processos p ON p.id = t.processo_id LEFT JOIN cards k ON k.id = t.card_id LEFT JOIN fluxos f ON f.id = k.fluxo_id
    WHERE (t.situacao = 'aberta' OR (t.situacao = 'concluida' AND t.concluida_em >= now() - make_interval(days => $1))) AND ${visiveis}
    ORDER BY t.vencimento NULLS LAST, t.id`, vals);
}

const base = (x) => ({
  responsavel: pessoa(x.responsavel_id, x.responsavel_nome),
  cliente: pessoa(x.cliente_id, x.cliente_nome),
  processo: x.processo_id ? { id: x.processo_id, numero_cnj: x.numero_cnj } : null,
});

/** Junta prazos, cartões e tarefas num formato só, sem contar duas vezes o que é a mesma coisa. */
export async function listarAfazeres(u, { equipe = null } = {}) {
  const ve = (modulo, acao = 'ver') => !comCargo(u) || pode(u.cargo.permissoes, modulo, acao);
  const juridico = ehJuridico(u);
  const { fuso } = await lerAjustes();
  const zs = juridico && ve('processos') ? await prazos({ equipe }) : [];
  const cs = juridico && (ve('fluxos') || ve('processos')) ? await cartoes(u, { equipe, veQuadros: ve('fluxos'), veProcessos: ve('processos') }) : [];
  const ts = ve('agenda') ? await tarefas(u) : [];
  const corte = Date.now() - DIAS_FEITOS * 86400000;
  const usados = new Set();
  const itens = [];
  const maisCedo = new Map(); // prazo cadastrado → data anterior a ele, que está só num cartão que a pessoa não vê

  const podePrazo = ehAdvogado(u) && ve('processos', 'editar');
  for (const c of cs) {
    if (c.perdido) continue;
    let data = c.prazo_fatal;
    const ligados = zs.filter((z) => !usados.has(z.id) && c.publicacoes?.includes(z.intimacao_id));
    const aberto = ligados.find((z) => z.situacao === 'aberto');
    if (c.restrito) {
      if (c.fim || !data || c.prazo_a_conferir) continue;
      if (aberto) { if (data < aberto.vencimento) maisCedo.set(aberto.id, data); continue; }
      itens.push({
        chave: `card:${c.id}`, tipo: 'prazo', titulo: 'Prazo fatal do processo', data, a_conferir: false, feito: false, feito_em: null,
        card_id: null, prazo_id: null, tarefa_id: null, quadro: null, fase: null, cumprir: null, ...base(c),
      });
      continue;
    }
    if (c.fim) {
      // no fim do caminho o cartão é "feito"; um prazo ainda aberto da publicação continua aparecendo sozinho
      if (aberto || new Date(c.entrou_na_fase_em).getTime() < corte) continue;
      const cumprido = ligados.find((z) => z.cumprido_pelo_cartao === c.id);
      if (cumprido) usados.add(cumprido.id);
      // o prazo cumprido pelo cartão leva a data dele: o cartão continua sendo a única linha
      data ||= cumprido?.vencimento ?? null;
      if (!data) continue;
    } else if (aberto) usados.add(aberto.id);
    if (!data && !c.prazo_a_conferir) continue;
    const zid = c.fim ? null : aberto?.id;
    itens.push({
      chave: `card:${c.id}`, tipo: 'cartao', titulo: c.titulo, data, a_conferir: c.prazo_a_conferir,
      feito: c.fim, feito_em: c.fim ? c.entrou_na_fase_em : null, card_id: c.id, prazo_id: zid || null, tarefa_id: null,
      quadro: c.fluxo_nome, fase: c.fase_nome,
      cumprir: !c.fim && !c.prazo_a_conferir && c.tem_fim && podeConferirPrazo(u) && ve('fluxos', 'editar') ? 'cartao' : null,
      ...base({ ...c, responsavel_id: c.responsavel_id ?? aberto?.responsavel_id, responsavel_nome: c.responsavel_nome ?? aberto?.responsavel_nome }),
    });
  }
  for (const z of zs) {
    if (usados.has(z.id)) continue;
    const feito = z.situacao === 'cumprido';
    itens.push({
      chave: `prazo:${z.id}`, tipo: 'prazo', titulo: z.descricao, data: (!feito && maisCedo.get(z.id)) || z.vencimento, a_conferir: false,
      feito, feito_em: feito ? z.cumprido_em : null, card_id: null, prazo_id: z.id, tarefa_id: null, quadro: null, fase: null,
      ...(!feito && maisCedo.has(z.id) ? { antecipado: true } : {}),
      cumprir: !feito && podePrazo ? 'prazo' : null, ...base(z),
    });
  }
  for (const t of ts) {
    const feito = t.situacao === 'concluida';
    itens.push({
      chave: `tarefa:${t.id}`, tipo: 'tarefa', titulo: t.titulo, data: t.vencimento, a_conferir: false,
      feito, feito_em: feito ? t.concluida_em : null, card_id: t.card_id, prazo_id: null, tarefa_id: t.id,
      quadro: t.fluxo_nome, fase: null, cartao: t.card_titulo,
      cumprir: !feito && ve('agenda', 'editar') ? 'tarefa' : null, ...base(t),
    });
  }
  return { hoje: hojeLocal(new Date(), fuso), itens };
}

export async function rotasAfazeres(req, caminho, corpo, u) {
  if (req.method === 'GET' && caminho === '/api/afazeres/numeros') return [200, await numerosDoDia(u, { equipe: equipeDoPedido(req) })];
  if (caminho !== '/api/afazeres' || req.method !== 'GET') return null;
  return [200, await listarAfazeres(u, { equipe: equipeDoPedido(req) })];
}
