// Visões só de leitura do painel: financeiro único, relatórios e busca global.
// Só lê o que as rotas existentes já mostram, dentro da RLS do escritório (comConta) e com as mesmas
// exigências de papel: financeiro = quem fatura; jurídico (processos, prazos, peças, documentos) = papel jurídico.
import { parceladosEmAberto } from './parcelas.js';
import { linha, linhas } from './db.js';
import { contendo, semAcentoSql } from './busca.js';
import { data, falha, inteiro, texto } from './http.js';
import { ehJuridico } from './auth.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { podeVerFluxo } from './fluxos.js';
import { hoje } from './datas.js';
import { prazosEmDia } from './prazos-em-dia.js';
import { prazosDosPaineis } from './rotas-afazeres.js';
import { equipeDoPedido } from './rotas-equipes.js';

const n = (v) => Number(v || 0);

function periodo(params, mesesPadrao = 6) {
  const hojeIso = hoje();
  const ate = data(params.get('ate'), { campo: 'até' }) || hojeIso;
  let de = data(params.get('de'), { campo: 'de' });
  if (!de) {
    const d = new Date(`${ate.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (mesesPadrao - 1));
    de = d.toISOString().slice(0, 10);
  }
  if (de > ate) falha(400, 'O início do período vem depois do fim.');
  return { de, ate, hojeIso };
}

// meses entre de e ate, no formato AAAA-MM (para os gráficos não pularem mês sem movimento)
function mesesEntre(de, ate) {
  const out = [];
  const d = new Date(`${de.slice(0, 7)}-01T12:00:00Z`);
  const fim = ate.slice(0, 7);
  while (d.toISOString().slice(0, 7) <= fim && out.length < 37) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}
const porMes = (meses, rows, campo = 'total') => {
  const m = new Map(rows.map((r) => [r.mes, n(r[campo])]));
  return meses.map((mes) => ({ mes, valor: m.get(mes) || 0 }));
};

// Honorários esperados (passo 6): o que já está combinado é o "a receber" dos totais. Aqui vai só o que é incerto ou serve de
// referência, nunca somado a ele: o êxito (percentual × valor da causa, só se ganhar) e o valor das causas. O que não dá
// para calcular é contado à parte, para a soma nunca parecer completa. Sem nada para somar, o valor é nulo, nunca zero.
async function esperados() {
  // honorário estimado: o que alguém digitou no processo (ou veio do cartão). Nunca somado ao "a receber" nem ao êxito possível.
  // Do estimado sai o êxito já recebido (o que passou da parte fixa dos contratos de êxito do processo).
  const est = await linha(`
    WITH c AS (SELECT h.processo_id, bool_or(h.situacao = 'aberto' OR h.valor_total_centavos > 0) AS tem,
        sum(GREATEST(0, COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0) - h.valor_total_centavos))::bigint AS recebido
      FROM honorarios h WHERE h.modalidade = 'exito' AND h.processo_id IS NOT NULL AND h.situacao <> 'cancelado' GROUP BY 1)
    SELECT count(*) FILTER (WHERE p.honorarios_estimados_centavos IS NOT NULL)::int AS processos,
      count(*) FILTER (WHERE p.honorarios_estimados_centavos IS NULL AND c.tem)::int AS sem_estimativa,
      sum(GREATEST(0, p.honorarios_estimados_centavos - COALESCE(c.recebido, 0)))::bigint AS soma
    FROM processos p LEFT JOIN c ON c.processo_id = p.id WHERE p.arquivado_em IS NULL`);
  const contratos = await linhas(`
    SELECT h.valor_total_centavos::bigint AS fixo, h.percentual_exito, h.processo_id, p.id AS achado, p.valor_causa, p.arquivado_em,
      COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0)::bigint AS recebido
    FROM honorarios h LEFT JOIN processos p ON p.id = h.processo_id
    WHERE h.modalidade = 'exito'
      -- quitado com parte fixa: a fixa foi paga (a conta fecha sozinha), o êxito continua por receber
      AND (h.situacao = 'aberto' OR (h.situacao = 'quitado' AND h.valor_total_centavos > 0))`);
  const exito = { contratos: contratos.length, estimados: 0, valor_centavos: null, sem_percentual: 0, sem_processo: 0, sem_valor_causa: 0, processo_arquivado: 0 };
  for (const c of contratos) {
    const pct = n(c.percentual_exito);
    if (!(pct > 0)) exito.sem_percentual += 1;
    else if (!c.processo_id || !c.achado) exito.sem_processo += 1;
    else if (c.arquivado_em) exito.processo_arquivado += 1;
    else if (!(n(c.valor_causa) > 0)) exito.sem_valor_causa += 1;
    else {
      // valor da causa está em reais; o que passou da parte fixa já é êxito recebido
      const estimado = Math.round(n(c.valor_causa) * pct); // reais × percentual = centavos
      const jaPago = Math.max(0, n(c.recebido) - n(c.fixo));
      exito.valor_centavos = (exito.valor_centavos ?? 0) + Math.max(0, estimado - jaPago);
      exito.estimados += 1;
    }
  }
  const p = await linha(`SELECT count(*)::int AS processos, count(*) FILTER (WHERE valor_causa > 0)::int AS com_valor,
      sum(valor_causa) FILTER (WHERE valor_causa > 0) AS soma
    FROM processos WHERE arquivado_em IS NULL`);
  return {
    exito,
    // sem_estimativa: processos com contrato de êxito e nenhum honorário estimado
    estimado: { processos: est.processos, sem_estimativa: est.sem_estimativa, valor_centavos: est.processos ? n(est.soma) : null },
    causas: {
      processos: p.processos, com_valor: p.com_valor, sem_valor: p.processos - p.com_valor,
      valor_causa_centavos: p.com_valor ? Math.round(n(p.soma) * 100) : null,
    },
  };
}

async function financeiro(u, params) {
  await exigirFaturar(u);
  const { de, ate, hojeIso } = periodo(params);
  const meses = mesesEntre(de, ate);

  const contratos = await linha(`
    WITH h AS (
      SELECT h.id, h.situacao, h.valor_total_centavos::bigint AS total, h.vencimento,
        EXISTS (SELECT 1 FROM honorarios_parcelas pa WHERE pa.honorario_id = h.id) AS com_parcelas,
        COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0)::bigint AS recebido
      FROM honorarios h WHERE h.situacao <> 'cancelado')
    SELECT count(*)::int AS contratos,
      COALESCE(sum(total), 0)::bigint AS combinado,
      COALESCE(sum(recebido), 0)::bigint AS recebido,
      COALESCE(sum(GREATEST(total - recebido, 0)) FILTER (WHERE situacao = 'aberto'), 0)::bigint AS a_receber,
      COALESCE(sum(GREATEST(total - recebido, 0)) FILTER (WHERE situacao = 'aberto' AND vencimento < $1::date AND NOT com_parcelas), 0)::bigint AS atrasado,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento < $1::date AND total > recebido AND NOT com_parcelas)::int AS contratos_atrasados
    FROM h`, [hojeIso]);
  // parcelado e mensal: só a parcela vencida está em atraso, não o saldo inteiro
  const parcelados = await parceladosEmAberto(hojeIso);
  const atrasados = [...parcelados.values()].filter((p) => p.atrasado_centavos > 0);

  const entradasMes = await linhas(`SELECT to_char(data_pagamento, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
    FROM honorarios_pagamentos WHERE data_pagamento BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
  const saidasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
    FROM despesas WHERE data BETWEEN $1 AND $2 AND situacao <> 'glosado' GROUP BY 1`, [de, ate]);
  const faturadoMes = await linhas(`SELECT to_char(emitida_em, 'YYYY-MM') AS mes, sum(valor_total_centavos)::bigint AS total
    FROM faturas WHERE situacao = 'emitida' AND emitida_em::date BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);

  const mesAtual = hojeIso.slice(0, 7);
  const doMes = (rows) => n(rows.find((r) => r.mes === mesAtual)?.total);

  const horas = await linha(`SELECT
      COALESCE(sum(minutos) FILTER (WHERE situacao = 'aberto'), 0)::int AS minutos_a_revisar,
      COALESCE(sum(minutos) FILTER (WHERE situacao = 'aprovado' AND faturavel), 0)::int AS minutos_a_faturar,
      COALESCE(sum((minutos::numeric / 60) * COALESCE(valor_hora_centavos, 0)) FILTER (WHERE situacao = 'aprovado' AND faturavel), 0)::bigint AS valor_a_faturar
    FROM apontamentos`);
  const despesasAbertas = await linha(`SELECT count(*)::int AS qtd, COALESCE(sum(valor_centavos), 0)::bigint AS total
    FROM despesas WHERE situacao = 'aberto'`);

  // lançamentos: entradas (pagamentos), saídas (despesas) e faturas emitidas, do mais novo para o mais velho
  const lancamentos = await linhas(`
    SELECT * FROM (
      SELECT 'entrada' AS tipo, pg.id, pg.data_pagamento AS data, pg.valor_centavos::bigint AS valor,
        h.descricao, c.nome AS cliente_nome, h.cliente_id, pg.forma AS detalhe, 'recebido' AS situacao
      FROM honorarios_pagamentos pg JOIN honorarios h ON h.id = pg.honorario_id LEFT JOIN clientes c ON c.id = h.cliente_id
      WHERE pg.data_pagamento BETWEEN $1 AND $2
      UNION ALL
      SELECT 'saida', d.id, d.data, d.valor_centavos::bigint, d.descricao, c.nome, cs.cliente_id,
        COALESCE(td.nome, 'Despesa'), d.situacao
      FROM despesas d JOIN casos cs ON cs.id = d.caso_id LEFT JOIN clientes c ON c.id = cs.cliente_id
      LEFT JOIN tipos_despesa td ON td.id = d.tipo_despesa_id
      WHERE d.data BETWEEN $1 AND $2 AND d.situacao <> 'glosado'
      UNION ALL
      SELECT 'fatura', f.id, f.emitida_em::date, f.valor_total_centavos::bigint, 'Fatura nº ' || f.numero, c.nome, f.cliente_id,
        cs.titulo, f.situacao
      FROM faturas f JOIN casos cs ON cs.id = f.caso_id LEFT JOIN clientes c ON c.id = f.cliente_id
      WHERE f.emitida_em::date BETWEEN $1 AND $2
    ) x ORDER BY data DESC, id DESC LIMIT 500`, [de, ate]);

  const aReceber = await linhas(`
    SELECT h.id, h.descricao, h.vencimento, h.modalidade, c.nome AS cliente_nome, h.cliente_id,
      GREATEST(h.valor_total_centavos - COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0), 0)::bigint AS saldo
    FROM honorarios h LEFT JOIN clientes c ON c.id = h.cliente_id
    WHERE h.situacao = 'aberto'
    ORDER BY h.vencimento NULLS LAST, h.id LIMIT 200`);

  return {
    periodo: { de, ate },
    esperados: await esperados(),
    totais: {
      combinado_centavos: n(contratos.combinado),
      recebido_centavos: n(contratos.recebido),
      a_receber_centavos: n(contratos.a_receber),
      atrasado_centavos: n(contratos.atrasado) + atrasados.reduce((s, p) => s + p.atrasado_centavos, 0),
      contratos: contratos.contratos,
      contratos_atrasados: contratos.contratos_atrasados + atrasados.length,
      recebido_mes_centavos: doMes(entradasMes),
      despesas_mes_centavos: doMes(saidasMes),
      faturado_mes_centavos: doMes(faturadoMes),
      horas_a_revisar_min: horas.minutos_a_revisar,
      horas_a_faturar_min: horas.minutos_a_faturar,
      valor_a_faturar_centavos: n(horas.valor_a_faturar),
      despesas_abertas: despesasAbertas.qtd,
      despesas_abertas_centavos: n(despesasAbertas.total),
    },
    serie: meses.map((mes, i) => ({
      mes,
      entradas_centavos: porMes(meses, entradasMes)[i].valor,
      saidas_centavos: porMes(meses, saidasMes)[i].valor,
      faturado_centavos: porMes(meses, faturadoMes)[i].valor,
    })),
    lancamentos: lancamentos.map((l) => ({ ...l, valor: n(l.valor), data: String(l.data instanceof Date ? l.data.toISOString() : l.data).slice(0, 10) })),
    a_receber: aReceber.map((r) => {
      const vencimento = parcelados.has(r.id) ? parcelados.get(r.id).proximo_vencimento
        : r.vencimento ? String(r.vencimento instanceof Date ? r.vencimento.toISOString() : r.vencimento).slice(0, 10) : null;
      return { ...r, saldo: n(r.saldo), vencimento, atrasado: !!vencimento && vencimento < hojeIso };
    }).filter((r) => r.saldo > 0),
  };
}

async function relatorios(u, params, equipe) {
  const { de, ate, hojeIso } = periodo(params);
  const meses = mesesEntre(de, ate);
  const out = { periodo: { de, ate }, meses };

  // clientes e contatos (todo mundo da equipe vê)
  const novosClientes = await linhas(`SELECT to_char(criado_em, 'YYYY-MM') AS mes, count(*)::int AS total
    FROM clientes WHERE criado_em::date BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
  const leads = await linhas(`SELECT origem, situacao, count(*)::int AS total FROM leads
    WHERE criado_em::date BETWEEN $1 AND $2 GROUP BY 1, 2`, [de, ate]).catch(() => []);
  const totClientes = await linha(`SELECT count(*) FILTER (WHERE ativo)::int AS ativos, count(*)::int AS todos FROM clientes`);
  out.clientes = {
    ativos: totClientes.ativos, todos: totClientes.todos,
    novos_por_mes: porMes(meses, novosClientes),
    leads_por_origem: Object.values(leads.reduce((acc, l) => {
      const a = acc[l.origem] || (acc[l.origem] = { origem: l.origem, total: 0, convertidos: 0 });
      a.total += l.total; if (l.situacao === 'virou_cliente') a.convertidos += l.total;
      return acc;
    }, {})),
  };

  if (ehJuridico(u)) {
    // a mesma lista da tela Prazos (com os prazos que estão só em cartões): o número bate com a lista que ele abre
    const { hoje: hojeEsc, prazos: ps } = await prazosDosPaineis(u, { equipe });
    const noPeriodo = (d) => !!d && d >= de && d <= ate;
    const aberto = (p) => p.situacao === 'aberto', cumprido = (p) => p.situacao === 'cumprido', perdido = (p) => p.situacao === 'perdido';
    const atrasado = (p) => aberto(p) && !!p.data && p.data < hojeEsc;
    const quantos = (lista, f) => lista.filter(f).length;
    const feitos = ps.filter((p) => cumprido(p) && noPeriodo(p.dia));
    const prazos = {
      cumpridos: feitos.length, no_prazo: quantos(feitos, (p) => !!p.data && p.dia <= p.data),
      perdidos: quantos(ps, (p) => perdido(p) && noPeriodo(p.data)), abertos: quantos(ps, aberto), atrasados: quantos(ps, atrasado),
    };
    const porResponsavel = new Map();
    for (const p of ps) {
      if (!aberto(p) && !noPeriodo(p.data)) continue;
      const id = p.responsavel?.id ?? null;
      if (!porResponsavel.has(id)) porResponsavel.set(id, { id, nome: p.responsavel?.nome || 'Sem responsável', lista: [] });
      porResponsavel.get(id).lista.push(p);
    }
    const porPessoa = [...porResponsavel.values()].map(({ id, nome, lista }) => ({ id, nome, cumpridos: quantos(lista, cumprido),
      abertos: quantos(lista, aberto), atrasados: quantos(lista, atrasado), perdidos: quantos(lista, perdido) }))
      .sort((a, b) => b.abertos - a.abertos || b.cumpridos - a.cumpridos || a.nome.localeCompare(b.nome));
    const processos = await linhas(`SELECT COALESCE(upper(tribunal), '—') AS tribunal, count(*)::int AS total,
        count(*) FILTER (WHERE arquivado_em IS NULL)::int AS ativos
      FROM processos GROUP BY 1 ORDER BY 2 DESC`);
    // o percentual é o mesmo do Radar e da Jurimetria: sempre os últimos 30 dias, qualquer que seja o período escolhido
    const emDia = await prazosEmDia({ equipe });
    out.prazos = {
      ...prazos,
      taxa_no_prazo: emDia.percentual,
      em_dia: emDia,
      por_mes: meses.map((mes) => {
        const doMes = ps.filter((p) => noPeriodo(p.data) && p.data.slice(0, 7) === mes);
        return { mes, cumpridos: quantos(doMes, cumprido), perdidos: quantos(doMes, (p) => perdido(p) || atrasado(p)) };
      }),
      por_pessoa: porPessoa,
    };
    out.processos = { por_tribunal: processos, total: processos.reduce((s, p) => s + p.total, 0), ativos: processos.reduce((s, p) => s + p.ativos, 0) };
  }

  // produtividade (horas) e financeiro: só para quem fatura
  let fatura = true;
  try { await exigirFaturar(u); } catch { fatura = false; }
  if (fatura) {
    const horasPessoa = await linhas(`SELECT us.nome, sum(a.minutos)::int AS minutos,
        sum(a.minutos) FILTER (WHERE a.faturavel)::int AS faturaveis,
        sum(a.minutos) FILTER (WHERE a.situacao IN ('aprovado', 'faturado'))::int AS aprovados
      FROM apontamentos a JOIN usuarios us ON us.id = a.usuario_id
      WHERE a.data BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [de, ate]);
    const horasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(minutos)::int AS total
      FROM apontamentos WHERE data BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
    const receitaCliente = await linhas(`SELECT c.nome, sum(pg.valor_centavos)::bigint AS total
      FROM honorarios_pagamentos pg JOIN honorarios h ON h.id = pg.honorario_id JOIN clientes c ON c.id = h.cliente_id
      WHERE pg.data_pagamento BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [de, ate]);
    const entradasMes = await linhas(`SELECT to_char(data_pagamento, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
      FROM honorarios_pagamentos WHERE data_pagamento BETWEEN $1 AND $2 GROUP BY 1`, [de, ate]);
    const saidasMes = await linhas(`SELECT to_char(data, 'YYYY-MM') AS mes, sum(valor_centavos)::bigint AS total
      FROM despesas WHERE data BETWEEN $1 AND $2 AND situacao <> 'glosado' GROUP BY 1`, [de, ate]);
    out.produtividade = { por_pessoa: horasPessoa.map((h) => ({ ...h, faturaveis: h.faturaveis || 0, aprovados: h.aprovados || 0 })), por_mes: porMes(meses, horasMes) };
    out.financeiro = {
      entradas_por_mes: porMes(meses, entradasMes),
      saidas_por_mes: porMes(meses, saidasMes),
      receita_por_cliente: receitaCliente.map((r) => ({ nome: r.nome, total: n(r.total) })),
    };
  }
  return out;
}

async function buscaGlobal(u, params) {
  const q = texto(params.get('q'), { campo: 'busca', max: 100 }) || '';
  const limite = inteiro(params.get('limite'), { campo: 'limite', min: 1, max: 20 }) || 6;
  if (q.trim().length < 2) return { q, grupos: [] };
  const like = contendo(q);
  const dig = q.replace(/\D/g, '');
  const likeDig = dig.length >= 3 ? `%${dig}%` : null;
  const grupos = [];

  const clientes = await linhas(`SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, ativo FROM clientes
    WHERE ${semAcentoSql('nome')} LIKE $1 OR ${semAcentoSql('email')} LIKE $1 OR ($2::text IS NOT NULL AND (regexp_replace(COALESCE(cpf_cnpj, ''), '\\D', '', 'g') LIKE $2 OR regexp_replace(COALESCE(telefone, ''), '\\D', '', 'g') LIKE $2))
    ORDER BY ativo DESC, lower(nome) LIMIT $3`, [like, likeDig, limite]);
  if (clientes.length) grupos.push({ tipo: 'clientes', itens: clientes.map((c) => ({ id: c.id, titulo: c.nome, sub: [c.tipo_pessoa, c.cpf_cnpj, c.ativo ? null : 'inativo'].filter(Boolean).join(' · ') })) });

  if (ehJuridico(u)) {
    const processos = await linhas(`SELECT p.id, p.numero_cnj, p.classe, upper(p.tribunal) AS tribunal,
        (SELECT string_agg(c.nome, ', ') FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = p.id) AS clientes
      FROM processos p
      WHERE ${semAcentoSql('p.numero_cnj')} LIKE $1 OR ($2::text IS NOT NULL AND p.numero_limpo LIKE $2) OR ${semAcentoSql('p.classe')} LIKE $1
        OR EXISTS (SELECT 1 FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = p.id AND ${semAcentoSql('c.nome')} LIKE $1)
      ORDER BY p.id DESC LIMIT $3`, [like, likeDig, limite]);
    if (processos.length) grupos.push({ tipo: 'processos', itens: processos.map((p) => ({ id: p.id, titulo: p.numero_cnj, sub: [p.tribunal, p.classe, p.clientes].filter(Boolean).join(' · ') })) });

    const prazos = await linhas(`SELECT z.id, z.descricao, z.vencimento, z.situacao, c.nome AS cliente_nome FROM prazos z
      LEFT JOIN clientes c ON c.id = z.cliente_id
      WHERE ${semAcentoSql('z.descricao')} LIKE $1 OR ${semAcentoSql('c.nome')} LIKE $1
      ORDER BY z.situacao = 'aberto' DESC, z.vencimento DESC LIMIT $2`, [like, limite]);
    if (prazos.length) grupos.push({ tipo: 'prazos', itens: prazos.map((z) => ({ id: z.id, titulo: z.descricao, sub: [String(z.vencimento instanceof Date ? z.vencimento.toISOString() : z.vencimento).slice(0, 10).split('-').reverse().join('/'), z.situacao, z.cliente_nome].filter(Boolean).join(' · ') })) });

    const pecas = await linhas(`SELECT id, titulo, situacao FROM pecas WHERE ${semAcentoSql('titulo')} LIKE $1 ORDER BY atualizado_em DESC NULLS LAST, id DESC LIMIT $2`, [like, limite]).catch(() => []);
    if (pecas.length) grupos.push({ tipo: 'pecas', itens: pecas.map((p) => ({ id: p.id, titulo: p.titulo, sub: p.situacao })) });

    // anexo de cartão só aparece para quem vê o quadro dele
    const quadros = (await linhas('SELECT id, config FROM fluxos')).filter((f) => podeVerFluxo(u, f.config)).map((f) => f.id);
    const docs = await linhas(`SELECT d.id, d.titulo, d.nome_arquivo, c.nome AS cliente_nome FROM documentos_arquivos d
      LEFT JOIN clientes c ON c.id = d.cliente_id
      WHERE (${semAcentoSql('d.titulo')} LIKE $1 OR ${semAcentoSql('d.nome_arquivo')} LIKE $1)
        AND (d.card_id IS NULL OR EXISTS (SELECT 1 FROM cards k WHERE k.id = d.card_id AND k.fluxo_id = ANY($3::int[])))
      ORDER BY d.id DESC LIMIT $2`, [like, limite, quadros]).catch(() => []);
    if (docs.length) grupos.push({ tipo: 'documentos', itens: docs.map((d) => ({ id: d.id, titulo: d.titulo, sub: [d.nome_arquivo, d.cliente_nome].filter(Boolean).join(' · ') })) });
  }
  return { q, grupos };
}

export async function rotasRelatorios(req, caminho, _corpo, u, params) {
  if (req.method !== 'GET') return null;
  if (caminho === '/api/financeiro/resumo') return [200, await financeiro(u, params)];
  if (caminho === '/api/relatorios') return [200, await relatorios(u, params, equipeDoPedido(req))];
  if (caminho === '/api/busca') return [200, await buscaGlobal(u, params)];
  return null;
}
