// A conta do vencimento, num lugar só: a fila de publicações, "Calcular prazo" e a criação do prazo dão o mesmo dia.
import { calcularVencimento } from './datas.js';
import { calendarioDoTribunal, anosDoPrazo } from './calendarios.js';
import { lerAjustes } from './ajustes.js';

/** `feriados` pode vir pronto (quem calcula muitos de uma vez lê os ajustes uma só vez). */
export async function calcularPrazo({ inicio, dias, diasUteis = true, tribunal = null, feriados = null }) {
  const lista = feriados ?? (await lerAjustes()).feriados;
  const calendario = tribunal ? await calendarioDoTribunal(tribunal, anosDoPrazo(inicio, dias)) : null;
  return { vencimento: calcularVencimento(inicio, dias, { diasUteis, feriados: lista, calendario }), calendario, feriados: lista };
}
