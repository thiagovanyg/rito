// Do cartão (CRM) para o processo: quando os dois são ligados, o honorário estimado e o percentual de êxito que alguém
// preencheu no cartão, ou nos cartões de onde ele veio, passam para o processo. Só preenchem o que está VAZIO: nunca
// trocam o que já está no processo nem num contrato. Nenhum valor volta na resposta (quem liga pode não ver valores).
import { linha, linhas, query } from './db.js';
import { registrarAuditoria } from './auditoria.js';

export const CAMPO_ESTIMADO = 'honorarios_estimados';
export const CAMPO_PERCENTUAL = 'honorarios_percentual';
export const CAMPOS_DE_HONORARIOS = [CAMPO_ESTIMADO, CAMPO_PERCENTUAL];

/** "30% (trinta por cento)" → 30. Sem um percentual único e claro, nada. */
export function lerPercentual(v) {
  if (v === null || v === undefined || v === '') return null;
  const achados = typeof v === 'number' ? [v] : [...String(v).matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)].map((m) => Number(m[1].replace(',', '.')));
  return achados.length === 1 && achados[0] > 0 && achados[0] <= 100 ? achados[0] : null;
}

export async function levarHonorariosAoProcesso(cardId) {
  // o próprio cartão primeiro; depois aquele de onde ele nasceu, e assim por diante
  const cartoes = await linhas(`WITH RECURSIVE caminho AS (
      SELECT c.id, c.processo_id, c.cliente_id, c.valores, 0 AS passo FROM cards c WHERE c.id = $1
      UNION ALL
      SELECT o.id, o.processo_id, o.cliente_id, o.valores, k.passo + 1 FROM caminho k
        JOIN card_eventos e ON e.card_id = k.id AND e.tipo = 'criado' AND e.dados->>'origem_card_id' ~ '^[0-9]+$'
        JOIN cards o ON o.id = (e.dados->>'origem_card_id')::int
      WHERE k.passo < 10)
    SELECT * FROM caminho ORDER BY passo`, [cardId]);
  const processoId = cartoes[0]?.processo_id;
  if (!processoId) return;
  // cartão de origem ligado a OUTRO processo não empresta os honorários dele
  const servem = cartoes.filter((c) => !c.processo_id || c.processo_id === processoId);
  const primeiro = (ler) => servem.map((c) => ler(c.valores || {})).find((v) => v) ?? null;
  const estimado = primeiro((v) => (Number.isSafeInteger(v[CAMPO_ESTIMADO]) && v[CAMPO_ESTIMADO] > 0 ? v[CAMPO_ESTIMADO] : null));
  const percentual = primeiro((v) => lerPercentual(v[CAMPO_PERCENTUAL]));
  const depois = { card_id: cardId };

  if (estimado) {
    const r = await query('UPDATE processos SET honorarios_estimados_centavos = $2 WHERE id = $1 AND honorarios_estimados_centavos IS NULL', [processoId, estimado]);
    if (r.rowCount) depois.honorarios_estimados_centavos = estimado;
  }
  if (percentual && !(await linha(`SELECT 1 FROM honorarios WHERE processo_id = $1 AND situacao <> 'cancelado' LIMIT 1`, [processoId]))) {
    const doProcesso = await linhas('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1 LIMIT 2', [processoId]);
    const clienteId = servem.find((c) => c.cliente_id)?.cliente_id ?? (doProcesso.length === 1 ? doProcesso[0].cliente_id : null);
    // um contrato de êxito deste cliente ainda sem processo pode ser este mesmo: criar outro contaria duas vezes
    const talvezSeja = clienteId && await linha(`SELECT 1 FROM honorarios WHERE cliente_id = $1 AND processo_id IS NULL AND modalidade = 'exito'
      AND situacao = 'aberto' LIMIT 1`, [clienteId]);
    if (clienteId && !talvezSeja) {
      const h = await linha(`INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, percentual_exito)
        VALUES ($1, $2, 'Honorários de êxito', 'exito', 0, $3) RETURNING id`, [clienteId, processoId, percentual]);
      Object.assign(depois, { honorario_id: h.id, percentual_exito: percentual });
    }
  }
  if (Object.keys(depois).length > 1) {
    await registrarAuditoria({ usuario: null, acao: 'processo.honorarios_do_cartao', entidade: 'processo', entidadeId: processoId, depois });
  }
}
