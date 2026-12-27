// Painel "Contratos e protocolos": o controle que o escritório fazia em planilha. SÓ LEITURA, contado pelo histórico:
//   • contrato fechado = o cartão entrou numa fase de ganho de um quadro comercial e não voltou atrás. Vale mesmo depois
//     de ele seguir para outro quadro (a automação leva na hora) ou ser arquivado no fim do caminho;
//   • protocolo = card_protocolos (feito pelo Rito ou registrado "por fora") e petição protocolada direto do processo.
//   • antes do Rito = contratos_historico, a planilha do escritório importada uma vez.
// Quem não pode ver um processo não vê nem conta o cartão dele (RLS).
import { linha, linhas, query, transacao, fusoAtual } from './db.js';
import { booleano, data, falha, texto } from './http.js';
import { lerNumeroCnj } from './cnj.js';
import { hoje, diasEntre } from './datas.js';
import { comCargo, temEspecial } from './cargos.js';

export const DIMENSOES = ['tipo', 'area', 'canal', 'responsavel', 'tribunal'];

const chaveAtiva = async (...chaves) => {
  for (const chave of chaves.filter(Boolean)) {
    if (await linha("SELECT 1 FROM fluxo_campos WHERE chave = $1 AND alvo = 'cartao' AND ativo", [chave])) return chave;
  }
  return null;
};
/** O campo "de onde veio o lead": o escolhido no CRM ou os nomes de costume. */
export const chaveDaOrigem = async () => chaveAtiva((await linha('SELECT campo_origem FROM crm_config'))?.campo_origem, 'origem', 'origem_do_lead');

/**
 * Contratos fechados dos quadros (com config.fases_ganho). A última passagem do cartão pelo quadro comercial decide: se foi
 * para uma fase de ganho, é contrato, na data dessa passagem.
 */
export async function contratosFechados(quadros) {
  const ganho = quadros.flatMap((f) => f.config?.fases_ganho || []);
  if (!ganho.length) return [];
  return linhas(`WITH passagem AS (
      SELECT DISTINCT ON (e.card_id, fa.fluxo_id) e.card_id, fa.fluxo_id, fa.id AS fase_id, e.criado_em
      FROM card_eventos e JOIN fluxo_fases fa ON fa.id = (CASE e.tipo WHEN 'criado' THEN e.dados->>'fase_id' ELSE e.dados->>'para_fase_id' END)::int
      WHERE e.tipo IN ('criado', 'moveu', 'fluxo') AND fa.fluxo_id = ANY($1::int[])
      ORDER BY e.card_id, fa.fluxo_id, e.id DESC)
    SELECT p.card_id, p.fluxo_id AS quadro_id, p.fase_id, to_char(p.criado_em AT TIME ZONE $3::text, 'YYYY-MM-DD') AS data,
      c.titulo, c.valores, c.arquivado, c.fluxo_id, f.nome AS fluxo_nome, fa.nome AS fase_nome,
      coalesce(f.config->'fases_perda', '[]'::jsonb) @> to_jsonb(c.fase_id) AS desistiu,
      cl.nome AS cliente, us.nome AS responsavel, pr.tribunal, pr.numero_cnj
    FROM passagem p JOIN cards c ON c.id = p.card_id JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
    LEFT JOIN clientes cl ON cl.id = c.cliente_id LEFT JOIN usuarios us ON us.id = c.responsavel_id LEFT JOIN processos pr ON pr.id = c.processo_id
    WHERE p.fase_id = ANY($2::int[]) ORDER BY p.criado_em, p.card_id`, [quadros.map((f) => f.id), ganho, fusoAtual()]);
}

const protocolosFeitos = () => linhas(`SELECT cp.card_id, c.fluxo_id, c.titulo, c.valores, cp.acao_nova, cp.numero,
      coalesce(cp.data_protocolo::text, to_char(coalesce(x.data_protocolo, cp.criado_em) AT TIME ZONE $1::text, 'YYYY-MM-DD')) AS data,
      cl.nome AS cliente, us.nome AS responsavel, pr.tribunal, pr.numero_cnj, pr.tipo_acao, pr.area
    FROM card_protocolos cp JOIN cards c ON c.id = cp.card_id LEFT JOIN peticoes x ON x.id = cp.peticao_id
    LEFT JOIN clientes cl ON cl.id = c.cliente_id LEFT JOIN usuarios us ON us.id = c.responsavel_id LEFT JOIN processos pr ON pr.id = c.processo_id
  UNION ALL
  SELECT NULL, NULL, x.titulo, '{}'::jsonb, false, coalesce(x.protocolo, 'sem número'),
      to_char(coalesce(x.data_protocolo, x.criado_em) AT TIME ZONE $1::text, 'YYYY-MM-DD'),
      (SELECT string_agg(cl.nome, ', ' ORDER BY cl.nome) FROM processo_clientes pc JOIN clientes cl ON cl.id = pc.cliente_id WHERE pc.processo_id = pr.id),
      us.nome, pr.tribunal, pr.numero_cnj, pr.tipo_acao, pr.area
    FROM peticoes x JOIN processos pr ON pr.id = x.processo_id LEFT JOIN usuarios us ON us.id = x.protocolado_por
    WHERE x.situacao = 'protocolada' AND NOT EXISTS (SELECT 1 FROM card_protocolos cp WHERE cp.peticao_id = x.id)
  ORDER BY data`, [fusoAtual()]);

const textoDe = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.join(', ') : '');

/** Quantos contratos, ações novas e outras petições em cada valor da dimensão; o vazio aparece, para ser completado. */
export function agrupar(contratos, protocolos, dimensao) {
  const mapa = new Map();
  const somar = (x, chave) => {
    const nome = x[dimensao] || 'Não informado';
    if (!mapa.has(nome)) mapa.set(nome, { nome, contratos: 0, novas: 0, outras: 0 });
    mapa.get(nome)[chave] += 1;
  };
  contratos.forEach((c) => somar(c, 'contratos'));
  protocolos.forEach((p) => somar(p, p.acao_nova ? 'novas' : 'outras'));
  return [...mapa.values()].sort((a, b) => (b.contratos + b.novas + b.outras) - (a.contratos + a.novas + a.outras) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Tudo o que o painel mostra de um ano (ou de um mês dele). `quadros`: os comerciais que a pessoa pode ver. */
export async function montarContratos(quadros, { ano = null, mes = null } = {}) {
  const atual = hoje();
  const origem = await chaveDaOrigem();
  const tipoAcao = await chaveAtiva((await linha('SELECT campo_tipo_acao FROM ativacao_config'))?.campo_tipo_acao, 'tipo_acao');
  const arrumar = (x) => ({
    card_id: x.card_id, fluxo_id: x.fluxo_id, titulo: x.titulo, data: x.data, cliente: x.cliente || textoDe(x.valores.nome_completo) || null,
    parte_contraria: textoDe(x.valores.parte_contraria) || null, tipo: textoDe(x.valores[tipoAcao]) || x.tipo_acao || null,
    area: textoDe(x.valores.area_direito) || x.area || null, canal: textoDe(x.valores[origem]) || null, responsavel: x.responsavel || null,
    tribunal: (x.tribunal || textoDe(x.valores.tribunal)).toUpperCase() || null, processo: x.numero_cnj || textoDe(x.valores.numero_processo) || null,
  });
  const brutos = await contratosFechados(quadros);
  const contratos = brutos.map((x) => ({ ...arrumar(x), onde: `${x.fluxo_nome}: ${x.fase_nome}`, parado: x.arquivado || x.desistiu }));
  const protocolos = (await protocolosFeitos()).map((x) => ({ ...arrumar(x), numero: x.numero, acao_nova: x.acao_nova }));

  for (const h of await linhas(`SELECT cliente, parte_contraria, tipo, area, canal, responsavel, contrato_em::text, desistiu, protocolo_em::text, acao_nova,
      processo, tribunal FROM contratos_historico ORDER BY id`)) {
    const { contrato_em, protocolo_em, desistiu, acao_nova, ...resto } = h;
    const base = { card_id: null, fluxo_id: null, titulo: h.cliente, ...resto };
    if (contrato_em) contratos.push({ ...base, data: contrato_em, protocolado_em: protocolo_em, parado: desistiu, onde: desistiu ? 'Desistiu' : 'Anterior ao Rito' });
    if (protocolo_em) protocolos.push({ ...base, data: protocolo_em, numero: h.processo, acao_nova });
  }
  for (const lista of [contratos, protocolos]) lista.sort((a, b) => a.data.localeCompare(b.data));

  const primeiro = new Map(); // cartão -> data do primeiro protocolo
  for (const p of protocolos) if (p.card_id && !primeiro.has(p.card_id)) primeiro.set(p.card_id, p.data);
  for (const c of contratos) if (c.card_id) c.protocolado_em = primeiro.get(c.card_id) || null;

  const anoAtual = Number(atual.slice(0, 4));
  const escolhido = ano || anoAtual;
  const anos = [...new Set([anoAtual, escolhido, ...[...contratos, ...protocolos].map((x) => Number(x.data.slice(0, 4)))])].sort((a, b) => b - a);
  const periodo = mes ? `${escolhido}-${String(mes).padStart(2, '0')}` : String(escolhido);
  const no = (lista, prefixo) => lista.filter((x) => x.data.startsWith(prefixo));
  const contar = (prefixo) => {
    const p = no(protocolos, prefixo);
    const novas = p.filter((x) => x.acao_nova).length;
    return { contratos: no(contratos, prefixo).length, novas, outras: p.length - novas };
  };
  const dentro = { contratos: no(contratos, periodo), protocolos: no(protocolos, periodo) };
  const esperas = dentro.contratos.filter((c) => c.protocolado_em).map((c) => Math.max(0, diasEntre(c.data, c.protocolado_em)));
  return {
    ano: escolhido, mes, anos, configurado: quadros.some((f) => f.config?.fases_ganho?.length),
    resumo: { mes_atual: { mes: atual.slice(0, 7), ...contar(atual.slice(0, 7)) }, periodo: contar(periodo),
      dias_ate_protocolo: esperas.length ? Math.round(esperas.reduce((a, b) => a + b, 0) / esperas.length) : null },
    por_mes: Array.from({ length: 12 }, (_, i) => { const m = `${escolhido}-${String(i + 1).padStart(2, '0')}`; return { mes: m, ...contar(m) }; }),
    por: Object.fromEntries(DIMENSOES.map((d) => [d, agrupar(dentro.contratos, dentro.protocolos, d)])),
    // de qualquer ano: o que foi contratado e ainda espera o primeiro protocolo
    esperando: contratos.filter((c) => !c.protocolado_em && !c.parado).map((c) => ({ ...c, dias: diasEntre(c.data, atual) })),
    contratos: dentro.contratos, protocolos: dentro.protocolos,
  };
}

// ---------- histórico de antes do Rito ----------
/** Confere tudo antes; só grava com simular = false. O que já entrou (mesma linha de origem ou mesmo processo) é pulado. */
export async function importarHistorico(corpo) {
  const origem = texto(corpo.origem, { campo: 'a origem', max: 60, obrigatorio: true });
  if (!Array.isArray(corpo.itens) || !corpo.itens.length || corpo.itens.length > 2000) falha(400, 'Envie de 1 a 2.000 linhas.');
  const itens = corpo.itens.map((x, i) => {
    const onde = `linha ${i + 1}`;
    const t = (chave, max = 200, obrigatorio = false) => texto(x?.[chave], { campo: `${chave} (${onde})`, max, obrigatorio });
    const cnj = x?.processo ? lerNumeroCnj(String(x.processo)) : null;
    if (cnj?.erro) falha(400, `Processo da ${onde}: ${cnj.erro}`);
    const item = { origem_id: t('origem_id', 60, true), cliente: t('cliente', 200, true), parte_contraria: t('parte_contraria'), tipo: t('tipo'), area: t('area'),
      canal: t('canal'), responsavel: t('responsavel'), contrato_em: data(x.contrato_em, { campo: `a data do contrato (${onde})` }), desistiu: booleano(x.desistiu, false),
      protocolo_em: data(x.protocolo_em, { campo: `a data do protocolo (${onde})` }), acao_nova: booleano(x.acao_nova, true), processo: cnj?.formatado || null, tribunal: t('tribunal', 20) };
    if (!item.contrato_em && !item.protocolo_em) falha(400, `A ${onde} não tem data de contrato nem de protocolo.`);
    if ([item.contrato_em, item.protocolo_em].some((d) => d && d > hoje())) falha(400, `A ${onde} tem data futura.`);
    return item;
  });
  const simular = booleano(corpo.simular, true);
  let novos = 0;
  const DESFAZER = Symbol('prévia');
  try {
    await transacao(async () => {
      for (const item of itens) {
        const chaves = Object.keys(item);
        novos += (await query(`INSERT INTO contratos_historico (origem, ${chaves.join(', ')}) VALUES ($1, ${chaves.map((_, i) => `$${i + 2}`).join(', ')})
          ON CONFLICT DO NOTHING`, [origem, ...chaves.map((k) => item[k])])).rowCount;
      }
      if (simular) throw DESFAZER;
    });
  } catch (e) { if (e !== DESFAZER) throw e; }
  return { simulado: simular, novos, ja_existiam: itens.length - novos };
}

// ---------- arquivo para abrir no Excel ----------
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');
const COLUNAS = {
  contratos: [['Data', (x) => dataBr(x.data)], ['Cliente', (x) => x.cliente], ['Parte contrária', (x) => x.parte_contraria], ['Área', (x) => x.area], ['Tipo de ação', (x) => x.tipo],
    ['Canal', (x) => x.canal], ['Responsável', (x) => x.responsavel], ['Primeiro protocolo', (x) => dataBr(x.protocolado_em)], ['Processo', (x) => x.processo], ['Onde está', (x) => x.onde]],
  protocolos: [['Data', (x) => dataBr(x.data)], ['Cliente', (x) => x.cliente], ['Parte contrária', (x) => x.parte_contraria], ['Área', (x) => x.area], ['Tipo de ação', (x) => x.tipo],
    ['O que é', (x) => (x.acao_nova ? 'Ação nova' : 'Petição em processo existente')], ['Protocolo', (x) => x.numero], ['Processo', (x) => x.processo], ['Tribunal', (x) => x.tribunal], ['Responsável', (x) => x.responsavel]],
};
/** Célula de CSV: aspas dobradas e, se começar como fórmula, um apóstrofo (o Excel não a executa). */
export const celula = (v) => { const t = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
export function planilha(qual, itens) {
  const colunas = COLUNAS[qual] || falha(400, 'Escolha contratos ou protocolos.');
  return Buffer.from(`﻿${[colunas.map(([n]) => celula(n)), ...itens.map((x) => colunas.map(([, f]) => celula(f(x))))].map((l) => l.join(';')).join('\r\n')}\r\n`, 'utf8');
}
export const podeExportar = (u) => !comCargo(u) || temEspecial(u.cargo.permissoes, 'exportar');
