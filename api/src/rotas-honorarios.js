// Rotas de Honorários: o combinado e o recebido (Issue #25).
// Acesso: o dono e quem tem a permissão faturar (com acesso a todos os processos), com isolamento RLS por conta.
// Contas com modalidade 'fatura' nascem do faturamento (#58): cancelar é pela fatura, não aqui.
// Parcelado e mensal têm parcelas com vencimento próprio (src/parcelas.js): só a vencida conta como atraso.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';
import { COM_PARCELAS, MAX_PARCELAS, SQL_PAGAMENTOS, SQL_PARCELAS, distribuir, dividir, gravarParcelas, mesesDepois, resumir } from './parcelas.js';

const MAX_TOTAIS = 20000; // linhas lidas para somar os totais (a lista devolve só a primeira página)

const MAX_LISTA = 1000;
const MAX_VALOR = 1000000000;

const MODALIDADES = ['fixo', 'parcelado', 'mensal', 'exito'];
const FORMAS = ['pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro'];
const SITUACOES = ['aberto', 'quitado', 'cancelado'];

function numeroDecimal(v, { campo, min = 0, max = 100 } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) falha(400, `${campo} inválido.`);
  return Math.round(n * 100) / 100;
}

function formatarContrato(h, hojeIso) {
  const recebido = Number(h.recebido_centavos || 0);
  const combinado = Number(h.valor_total_centavos || 0);
  const saldo = Math.max(0, combinado - recebido);
  const venc = h.vencimento ? String(h.vencimento).slice(0, 10) : null;
  const parcelas = h.parcelas_linhas ? distribuir(h.parcelas_linhas, h.pagamentos_linhas || [], { situacao: h.situacao, hoje: hojeIso }) : null;
  const venceu = h.situacao === 'aberto' && saldo > 0 && venc !== null && venc < hojeIso;
  const cobranca = parcelas ? resumir(parcelas)
    : { atrasado_centavos: venceu ? saldo : 0, proximo_vencimento: h.situacao === 'aberto' && saldo > 0 ? venc : null };
  return {
    id: h.id,
    cliente_id: h.cliente_id,
    cliente_nome: h.cliente_nome || null,
    processo_id: h.processo_id,
    numero_cnj: h.numero_cnj || null,
    descricao: h.descricao,
    modalidade: h.modalidade,
    valor_total_centavos: combinado,
    recebido_centavos: recebido,
    em_aberto_centavos: h.situacao === 'cancelado' ? 0 : saldo,
    parcelas: parcelas ? parcelas.length : h.parcelas,
    cobrancas: parcelas, // só parcelado e mensal
    pagamentos_qtd: Number(h.pagamentos_qtd || 0),
    percentual_exito: h.percentual_exito != null ? Number(h.percentual_exito) : null,
    vencimento: venc,
    situacao: h.situacao,
    ...cobranca,
    atrasado: cobranca.atrasado_centavos > 0,
    observacoes: h.observacoes,
    criado_em: h.criado_em,
  };
}

const SELECT_HONORARIO = `SELECT h.*, c.nome AS cliente_nome, p.numero_cnj, ${SQL_PARCELAS} AS parcelas_linhas, ${SQL_PAGAMENTOS} AS pagamentos_linhas,
    COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0)::bigint AS recebido_centavos,
    (SELECT count(*) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id)::int AS pagamentos_qtd
  FROM honorarios h
  JOIN clientes c ON c.id = h.cliente_id
  LEFT JOIN processos p ON p.id = h.processo_id`;

const paraAuditoria = (h) => ({ situacao: h.situacao, descricao: h.descricao, valor_total_centavos: h.valor_total_centavos, percentual_exito: h.percentual_exito,
  vencimento: h.vencimento, ...(h.cobrancas ? { parcelas: h.cobrancas.map((p) => [p.vencimento, p.valor_centavos]) } : {}) });

/** O total do contrato é sempre a soma das parcelas; a situação acompanha o que já foi pago. */
async function refazerTotal(h) {
  const soma = Number((await linha('SELECT COALESCE(sum(valor_centavos), 0)::bigint AS s FROM honorarios_parcelas WHERE honorario_id = $1', [h.id])).s);
  if (soma > MAX_VALOR) falha(400, 'A soma das parcelas passa do limite por contrato (R$ 10 milhões).');
  await query(`UPDATE honorarios SET valor_total_centavos = $2, situacao = $3, atualizado_em = now(),
      parcelas = (SELECT count(*) FROM honorarios_parcelas WHERE honorario_id = $1) WHERE id = $1`,
  [h.id, soma, h.recebido_centavos >= soma ? 'quitado' : 'aberto']);
}

async function mudarParcela(h, parcelaId, corpo) {
  const p = h.cobrancas.find((x) => x.id === parcelaId);
  if (!p) falha(404, 'Parcela não encontrada.');
  if (p.situacao === 'paga') falha(409, 'Esta parcela já foi paga.');
  const valor = corpo.valor_centavos === undefined ? p.valor_centavos : inteiro(corpo.valor_centavos, { campo: 'o valor da parcela', min: 1, max: MAX_VALOR, obrigatorio: true });
  if (valor < p.pago_centavos) falha(400, 'O valor não pode ser menor do que já foi pago desta parcela.');
  const venc = corpo.vencimento === undefined ? p.vencimento : data(corpo.vencimento, { campo: 'vencimento' });
  if (!venc && p.vencimento) falha(400, 'Informe o vencimento.');
  if (valor === p.valor_centavos && venc === p.vencimento) falha(400, 'Nada para alterar.');
  await query('UPDATE honorarios_parcelas SET valor_centavos = $2, vencimento = $3 WHERE id = $1', [p.id, valor, venc]);
  await refazerTotal(h);
}

async function acrescentarMeses(h, corpo) {
  if (h.modalidade !== 'mensal') falha(400, 'Só o contrato mensal pode ganhar meses.');
  const meses = inteiro(corpo.meses, { campo: 'quantos meses', min: 1, max: MAX_PARCELAS, obrigatorio: true });
  if (h.cobrancas.length + meses > MAX_PARCELAS) falha(400, `O contrato pode ter até ${MAX_PARCELAS} meses.`);
  const ultima = h.cobrancas.reduce((a, b) => (b.vencimento > a.vencimento ? b : a));
  const valor = inteiro(corpo.valor_centavos, { campo: 'o valor por mês', min: 1, max: MAX_VALOR }) ?? ultima.valor_centavos;
  const { n } = await linha('SELECT max(numero) AS n FROM honorarios_parcelas WHERE honorario_id = $1', [h.id]);
  const dia = Number(h.vencimento.slice(8, 10)); // o dia combinado, mesmo que a última tenha caído num mês curto
  await gravarParcelas(h.id, Array(meses).fill(valor), mesesDepois(ultima.vencimento, 1, dia), { aPartirDe: n + 1, dia });
  await refazerTotal(h);
}

/** Tira as parcelas ainda sem nenhum pagamento que vencem da data em diante. O que já venceu e o que foi pago ficam. */
async function encerrar(h, corpo) {
  const de = data(corpo.a_partir_de, { campo: 'a data' }) || hoje();
  const saem = h.cobrancas.filter((p) => p.pago_centavos === 0 && p.situacao !== 'paga' && (!p.vencimento || p.vencimento >= de));
  if (!saem.length) falha(400, 'Não há parcela a cancelar a partir dessa data.');
  if (saem.length === h.cobrancas.length) {
    // nada pago e nada vencido: é o contrato inteiro que se cancela, e as parcelas ficam guardadas nele
    await query(`UPDATE honorarios SET situacao = 'cancelado', atualizado_em = now() WHERE id = $1`, [h.id]);
    return;
  }
  await query('DELETE FROM honorarios_parcelas WHERE honorario_id = $1 AND id = ANY($2::int[])', [h.id, saem.map((p) => p.id)]);
  await refazerTotal(h);
}

export async function rotasHonorarios(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if (caminho === '/api/honorarios' && m === 'GET') {
    await exigirFaturar(u);
    const vals = [];
    const where = [];
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); where.push(`h.cliente_id = $${vals.length}`); }
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); where.push(`h.processo_id = $${vals.length}`); }
    const sit = opcao(params.get('situacao'), [...SITUACOES, 'todos'], { campo: 'situação', padrao: 'todos' });
    if (sit !== 'todos') { vals.push(sit); where.push(`h.situacao = $${vals.length}`); }
    // Totais sobre TODAS as linhas do filtro (até MAX_TOTAIS), não só sobre a página da lista: antes o resumo era a soma
    // das primeiras N linhas e ficava menor que o real, sem aviso, quando o escritório passava do limite.
    const rows = await linhas(
      `${SELECT_HONORARIO} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY h.situacao = 'aberto' DESC, h.vencimento NULLS LAST, h.id DESC LIMIT ${MAX_TOTAIS + 1}`,
      vals,
    );
    const truncado = rows.length > MAX_TOTAIS;
    const hojeIso = hoje();
    const todos = rows.slice(0, MAX_TOTAIS).map((x) => formatarContrato(x, hojeIso));
    const lista = todos.slice(0, MAX_LISTA);
    const ativos = todos.filter((x) => x.situacao !== 'cancelado');
    const combinado_centavos = ativos.reduce((s, x) => s + x.valor_total_centavos, 0);
    const recebido_centavos = ativos.reduce((s, x) => s + x.recebido_centavos, 0);
    const em_aberto_centavos = ativos.reduce((s, x) => s + x.em_aberto_centavos, 0);
    const atrasado_centavos = ativos.reduce((s, x) => s + x.atrasado_centavos, 0);
    const percentual_recebido = combinado_centavos > 0 ? Math.min(100, Math.round((recebido_centavos / combinado_centavos) * 100)) : 0;
    return [200, {
      honorarios: lista,
      resumo: { combinado_centavos, recebido_centavos, em_aberto_centavos, atrasado_centavos, percentual_recebido, contratos: todos.length, truncado, lista_incompleta: todos.length > lista.length },
    }];
  }

  if (caminho === '/api/honorarios' && m === 'POST') {
    await exigirFaturar(u);
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 250, obrigatorio: true });
    const modalidade = opcao(corpo.modalidade, MODALIDADES, { campo: 'modalidade', padrao: 'fixo' });
    const mensal = modalidade === 'mensal';
    const parcelas = inteiro(corpo.parcelas, { campo: mensal ? 'quantos meses' : 'parcelas', min: 1, max: MAX_PARCELAS, obrigatorio: mensal }) || 1;
    // mensal: informa-se o valor de cada mês; o total é a soma
    const porMes = mensal ? inteiro(corpo.valor_parcela_centavos, { campo: 'o valor por mês', min: 1, max: MAX_VALOR, obrigatorio: true }) : null;
    const valorCentavos = mensal ? porMes * parcelas : inteiro(corpo.valor_total_centavos, {
      campo: 'o valor combinado',
      min: modalidade === 'exito' ? 0 : 1,
      max: MAX_VALOR,
      obrigatorio: true,
    });
    if (valorCentavos > MAX_VALOR) falha(400, 'A soma dos meses passa do limite por contrato (R$ 10 milhões).');
    if (modalidade === 'parcelado' && valorCentavos < parcelas) falha(400, 'O valor é pequeno demais para tantas parcelas.');
    const percentualExito = numeroDecimal(corpo.percentual_exito, { campo: 'percentual de êxito', min: 0, max: 100 });
    const vencimento = data(corpo.vencimento, { campo: 'vencimento' });
    if (mensal && !vencimento) falha(400, 'Informe o primeiro vencimento.');
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const criado = await transacao(async () => {
      const novo = await linha(
      `INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, parcelas, percentual_exito, vencimento, observacoes, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [clienteId, processoId, descricao, modalidade, valorCentavos, parcelas, percentualExito, vencimento, observacoes, u.id],
      );
      if (mensal) await gravarParcelas(novo.id, Array(parcelas).fill(porMes), vencimento);
      else if (modalidade === 'parcelado') await gravarParcelas(novo.id, dividir(valorCentavos, parcelas), vencimento);
      return novo;
    });
    const completo = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [criado.id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.criar', entidade: 'honorario', entidadeId: completo.id, depois: { id: completo.id, cliente_id: completo.cliente_id, processo_id: completo.processo_id, modalidade: completo.modalidade, valor_total_centavos: completo.valor_total_centavos,
      parcelas: completo.parcelas, percentual_exito: completo.percentual_exito, vencimento: completo.vencimento }, req });
    return [201, { honorario: completo }];
  }

  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)$/))) {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const atual = await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]);
    if (!atual) falha(404, 'Honorário não encontrado.');
    if (m === 'GET') {
      const pagamentos = await linhas(
        `SELECT pg.id, pg.valor_centavos, pg.data_pagamento, pg.forma, pg.observacoes, pg.criado_em, us.nome AS criado_por_nome
         FROM honorarios_pagamentos pg LEFT JOIN usuarios us ON us.id = pg.criado_por
         WHERE pg.honorario_id = $1 ORDER BY pg.data_pagamento DESC, pg.id DESC`,
        [id],
      );
      return [200, { honorario: formatarContrato(atual, hoje()), pagamentos }];
    }
    if (m === 'PATCH') {
      const sets = [];
      const vals = [id];
      if (corpo.situacao !== undefined) {
        const sit = opcao(corpo.situacao, SITUACOES, { campo: 'situação' });
        if (sit === 'cancelado' && atual.situacao !== 'cancelado') {
          // cancelar aqui deixaria a fatura emitida e as horas presas a ela
          const f = await linha(`SELECT numero FROM faturas WHERE honorario_id = $1 AND situacao = 'emitida'`, [id]);
          if (f) falha(409, `Esta conta veio da fatura nº ${f.numero}. Cancele a fatura em Faturamento; a conta é cancelada junto.`, { fatura_numero: f.numero });
        }
        // reabrir a conta de uma fatura cancelada cobraria de novo horas já liberadas (e talvez refaturadas)
        if (atual.modalidade === 'fatura' && atual.situacao === 'cancelado' && sit !== 'cancelado') {
          falha(409, 'Esta conta é de uma fatura cancelada e não pode ser reaberta. Emita uma nova fatura em Faturamento.');
        }
        vals.push(sit);
        sets.push(`situacao = $${vals.length}`);
      }
      const temParcelas = !!atual.parcelas_linhas;
      if (atual.modalidade === 'fatura' && (corpo.descricao !== undefined || corpo.valor_total_centavos !== undefined || corpo.percentual_exito !== undefined)) {
        falha(409, 'Esta conta veio de uma fatura: o valor e a descrição são os da fatura.');
      }
      if (corpo.descricao !== undefined) { vals.push(texto(corpo.descricao, { campo: 'a descrição', max: 250, obrigatorio: true })); sets.push(`descricao = $${vals.length}`); }
      let percentual = atual.percentual_exito != null ? Number(atual.percentual_exito) : null;
      if (corpo.percentual_exito !== undefined) {
        percentual = numeroDecimal(corpo.percentual_exito, { campo: 'percentual de êxito', min: 0, max: 100 });
        if (atual.modalidade !== 'exito') falha(400, 'Só o contrato de êxito tem percentual.');
        vals.push(percentual); sets.push(`percentual_exito = $${vals.length}`);
      }
      if (corpo.valor_total_centavos !== undefined) {
        if (temParcelas) falha(400, 'Neste contrato o valor é o das parcelas. Mude na parcela.');
        const novo = inteiro(corpo.valor_total_centavos, { campo: 'o valor combinado', min: atual.modalidade === 'exito' ? 0 : 1, max: MAX_VALOR, obrigatorio: true });
        const recebido = Number(atual.recebido_centavos);
        // no êxito, o recebido pode passar da parte fixa (é o próprio êxito)
        if (atual.modalidade !== 'exito' && novo < recebido) falha(400, 'O valor não pode ser menor do que o cliente já pagou.');
        vals.push(novo); sets.push(`valor_total_centavos = $${vals.length}`);
        if (corpo.situacao === undefined && atual.situacao !== 'cancelado') sets.push(`situacao = '${novo > 0 && recebido >= novo ? 'quitado' : 'aberto'}'`);
      }
      const fixo = corpo.valor_total_centavos !== undefined ? Number(corpo.valor_total_centavos) : Number(atual.valor_total_centavos);
      if (corpo.percentual_exito !== undefined && !(percentual > 0) && !fixo) falha(400, 'Informe o percentual de êxito ou um valor fixo.');
      if (corpo.vencimento !== undefined && temParcelas) falha(400, 'Neste contrato cada parcela tem a própria data. Mude na parcela.');
      if (corpo.vencimento !== undefined) { vals.push(data(corpo.vencimento, { campo: 'vencimento' })); sets.push(`vencimento = $${vals.length}`); }
      if (corpo.observacoes !== undefined) { vals.push(texto(corpo.observacoes, { campo: 'observações', max: 2000 })); sets.push(`observacoes = $${vals.length}`); }
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      // só grava se a situação ainda é a que foi lida (ex.: fatura cancelada ao mesmo tempo)
      vals.push(atual.situacao);
      const alterado = await query(`UPDATE honorarios SET ${sets.join(', ')} WHERE id = $1 AND situacao = $${vals.length}`, vals);
      if (!alterado.rowCount) falha(409, 'A conta mudou enquanto você editava (pagamento ou fatura). Atualize a tela.');
      const depois = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
      await registrarAuditoria({ usuario: u, acao: 'honorario.editar', entidade: 'honorario', entidadeId: id, antes: paraAuditoria(formatarContrato(atual, hoje())), depois: paraAuditoria(depois), req });
      return [200, { honorario: depois }];
    }
  }

  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)\/pagamentos$/)) && m === 'POST') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const h = await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]);
    if (!h) falha(404, 'Honorário não encontrado.');
    if (h.situacao === 'cancelado') falha(400, 'Não dá para lançar pagamento em contrato cancelado.');
    const valorCentavos = inteiro(corpo.valor_centavos, { campo: 'o valor pago', min: 1, max: 1000000000, obrigatorio: true });
    const dataPg = data(corpo.data_pagamento, { campo: 'data do pagamento' }) || hoje();
    const forma = opcao(corpo.forma, FORMAS, { campo: 'forma de pagamento', padrao: 'pix' });
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 500 });
    const parcelaId = inteiro(corpo.parcela_id, { campo: 'parcela' });
    const pg = await transacao(async () => {
      // trava o contrato: um cancelamento (ex.: de fatura) ao mesmo tempo não deixa pagamento em contrato cancelado
      const atual = await linha('SELECT situacao, valor_total_centavos FROM honorarios WHERE id = $1 FOR UPDATE', [id]);
      if (atual.situacao === 'cancelado') falha(400, 'Não dá para lançar pagamento em contrato cancelado.');
      if (parcelaId && !(await linha('SELECT 1 FROM honorarios_parcelas WHERE id = $1 AND honorario_id = $2', [parcelaId, id]))) falha(400, 'Esta parcela não é deste contrato. Atualize a tela.');
      const somaAntes = Number((await linha('SELECT COALESCE(sum(valor_centavos), 0)::bigint AS s FROM honorarios_pagamentos WHERE honorario_id = $1', [id])).s);
      const valorTotal = Number(atual.valor_total_centavos);
      if (valorTotal > 0 && somaAntes + valorCentavos > valorTotal) {
        falha(400, 'O valor pago excede o saldo em aberto do contrato.');
      }
      const novo = await linha(
        `INSERT INTO honorarios_pagamentos (honorario_id, valor_centavos, data_pagamento, forma, observacoes, criado_por, parcela_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [id, valorCentavos, dataPg, forma, observacoes, u.id, parcelaId],
      );
      const soma = somaAntes + valorCentavos;
      if (valorTotal > 0 && soma >= valorTotal) {
        await query(`UPDATE honorarios SET situacao = 'quitado', atualizado_em = now() WHERE id = $1`, [id]);
      }
      return novo;
    });
    const atualizado = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.pagamento', entidade: 'honorario', entidadeId: id, depois: { pagamento_id: pg.id, parcela_id: parcelaId, valor_centavos: valorCentavos, forma, data_pagamento: dataPg }, req });
    return [201, { pagamento: pg, honorario: atualizado }];
  }

  // parcelas: mudar a data ou o valor de uma, acrescentar meses, encerrar daqui para a frente
  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)\/(parcelas|encerrar)(?:\/(\d+))?$/))
    && ((r[2] === 'parcelas' && ((r[3] && m === 'PATCH') || (!r[3] && m === 'POST'))) || (r[2] === 'encerrar' && !r[3] && m === 'POST'))) {
    await exigirFaturar(u);
    const id = Number(r[1]);
    let antes;
    const acao = r[2] === 'encerrar' ? 'honorario.encerrar' : r[3] ? 'honorario.parcela' : 'honorario.acrescentar';
    await transacao(async () => {
      if (!(await linha('SELECT 1 FROM honorarios WHERE id = $1 FOR UPDATE', [id]))) falha(404, 'Honorário não encontrado.');
      antes = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
      if (!COM_PARCELAS.includes(antes.modalidade) || !antes.cobrancas) falha(400, 'Este contrato não tem parcelas.');
      if (antes.situacao === 'cancelado') falha(409, 'Este contrato está cancelado.');
      if (r[3]) await mudarParcela(antes, Number(r[3]), corpo);
      else if (r[2] === 'parcelas') await acrescentarMeses(antes, corpo);
      else await encerrar(antes, corpo);
    });
    const depois = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
    await registrarAuditoria({ usuario: u, acao, entidade: 'honorario', entidadeId: id, antes: paraAuditoria(antes), depois: paraAuditoria(depois), req });
    return [200, { honorario: depois }];
  }

  // estorno: remove o pagamento (fica na auditoria com valor, forma e data) e reabre a conta quitada
  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)\/pagamentos\/(\d+)$/)) && m === 'DELETE') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const pgId = Number(r[2]);
    const removido = await transacao(async () => {
      const h = await linha('SELECT situacao, valor_total_centavos FROM honorarios WHERE id = $1 FOR UPDATE', [id]);
      if (!h) falha(404, 'Honorário não encontrado.');
      if (h.situacao === 'cancelado') falha(400, 'Não dá para estornar pagamento de contrato cancelado. Reabra o contrato antes.');
      const pg = await linha('DELETE FROM honorarios_pagamentos WHERE id = $1 AND honorario_id = $2 RETURNING id, valor_centavos, forma, data_pagamento', [pgId, id]);
      if (!pg) falha(404, 'Pagamento não encontrado.');
      const soma = Number((await linha('SELECT COALESCE(sum(valor_centavos), 0)::bigint AS s FROM honorarios_pagamentos WHERE honorario_id = $1', [id])).s);
      if (h.situacao === 'quitado' && soma < Number(h.valor_total_centavos)) {
        await query(`UPDATE honorarios SET situacao = 'aberto', atualizado_em = now() WHERE id = $1`, [id]);
      }
      return pg;
    });
    const atualizado = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.estorno', entidade: 'honorario', entidadeId: id, antes: { pagamento_id: removido.id, valor_centavos: Number(removido.valor_centavos), forma: removido.forma, data_pagamento: removido.data_pagamento }, depois: { situacao: atualizado.situacao }, req });
    return [200, { honorario: atualizado }];
  }

  return null;
}
