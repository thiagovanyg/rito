// Parcelas dos contratos de honorários (parcelado e mensal): datas, divisão do valor e o que está pago ou em atraso.
// O que está pago NÃO fica gravado na parcela: sai dos pagamentos, para estorno e recebimento nunca desencontrarem.
import { linhas, query } from './db.js';

export const COM_PARCELAS = ['parcelado', 'mensal'];
export const MAX_PARCELAS = 120;

/** A mesma data, `meses` depois. `dia` é o dia combinado: 31 vira o último dia do mês curto e volta a 31 no seguinte. */
export function mesesDepois(iso, meses, dia = Number(iso.slice(8, 10))) {
  const [a, m] = iso.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m + meses, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + meses, Math.min(dia, ultimo))).toISOString().slice(0, 10);
}

/** Partes iguais; os centavos que sobram vão para as primeiras (R$ 10,00 em 3 = 3,34 + 3,33 + 3,33). */
export const dividir = (total, n) => Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));

export async function gravarParcelas(honorarioId, valores, primeiro, { aPartirDe = 1, dia } = {}) {
  await query(`INSERT INTO honorarios_parcelas (honorario_id, numero, valor_centavos, vencimento)
    SELECT $1, x.numero, x.valor, x.vencimento FROM unnest($2::int[], $3::int[], $4::date[]) AS x(numero, valor, vencimento)`,
  [honorarioId, valores.map((_, i) => aPartirDe + i), valores, valores.map((_, i) => (primeiro ? mesesDepois(primeiro, i, dia) : null))]);
}

/**
 * Distribui o recebido: primeiro o que foi lançado numa parcela, depois o resto, das mais antigas para as mais novas.
 * parcelas: [{ id, numero, valor, vencimento }] · pagamentos: [{ parcela_id, valor }] (centavos)
 */
export function distribuir(parcelas, pagamentos, { situacao = 'aberto', hoje }) {
  const lista = [...parcelas].sort((a, b) => a.numero - b.numero).map((p, i) => ({
    id: p.id, ordem: i + 1, valor_centavos: Number(p.valor), vencimento: p.vencimento ? String(p.vencimento).slice(0, 10) : null, pago_centavos: 0,
  }));
  const porId = new Map(lista.map((p) => [p.id, p]));
  let solto = 0;
  for (const pg of pagamentos) {
    const p = porId.get(pg.parcela_id);
    const cabe = p ? Math.min(Number(pg.valor), p.valor_centavos - p.pago_centavos) : 0;
    if (p) p.pago_centavos += cabe;
    solto += Number(pg.valor) - cabe;
  }
  const porData = [...lista].sort((a, b) => (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999') || a.ordem - b.ordem);
  for (const p of porData) {
    const cabe = Math.min(solto, p.valor_centavos - p.pago_centavos);
    p.pago_centavos += cabe;
    solto -= cabe;
  }
  for (const p of lista) {
    p.falta_centavos = situacao === 'aberto' ? p.valor_centavos - p.pago_centavos : 0;
    p.situacao = p.pago_centavos >= p.valor_centavos || situacao === 'quitado' ? 'paga'
      : situacao === 'cancelado' ? 'cancelada'
        : p.vencimento && p.vencimento < hoje ? 'atrasada' : 'aberta';
  }
  return lista;
}

/** Do que falta: quanto já venceu e quando vence a próxima. */
export function resumir(parcelas) {
  const faltam = parcelas.filter((p) => p.falta_centavos > 0);
  const datas = faltam.map((p) => p.vencimento).filter(Boolean).sort();
  return {
    atrasado_centavos: faltam.filter((p) => p.situacao === 'atrasada').reduce((s, p) => s + p.falta_centavos, 0),
    proximo_vencimento: datas[0] ?? null,
  };
}

/** Pedaços de SQL com as parcelas e os pagamentos do contrato `h`, no formato que distribuir() espera. */
export const SQL_PARCELAS = `(SELECT json_agg(json_build_object('id', pa.id, 'numero', pa.numero, 'valor', pa.valor_centavos, 'vencimento', pa.vencimento))
    FROM honorarios_parcelas pa WHERE pa.honorario_id = h.id)`;
export const SQL_PAGAMENTOS = `(SELECT json_agg(json_build_object('parcela_id', pg.parcela_id, 'valor', pg.valor_centavos) ORDER BY pg.data_pagamento, pg.id)
    FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id)`;

/** Contratos abertos com parcelas, já calculados: Map(id → { atrasado_centavos, proximo_vencimento }). */
export async function parceladosEmAberto(hoje) {
  const rows = await linhas(`SELECT h.id, ${SQL_PARCELAS} AS parcelas_linhas, ${SQL_PAGAMENTOS} AS pagamentos_linhas
    FROM honorarios h WHERE h.situacao = 'aberto' AND EXISTS (SELECT 1 FROM honorarios_parcelas x WHERE x.honorario_id = h.id)`);
  return new Map(rows.map((r) => [r.id, resumir(distribuir(r.parcelas_linhas || [], r.pagamentos_linhas || [], { hoje }))]));
}
