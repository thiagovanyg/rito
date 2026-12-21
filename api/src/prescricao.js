// Alerta de "possível prescrição, conferir" (E11 do plano). Só para a EQUIPE: vira comentário no cartão do lead e nunca
// é dito ao cliente. Lê o relato do contato (sem IA, só padrões de texto) e procura fato antigo:
//   • trabalhista: saída/dispensa há mais de 2 anos (CF, art. 7º, XXIX);
//   • consumidor: fato há mais de 5 anos (CDC, art. 27);
//   • reparação civil: fato há mais de 3 anos (CC, art. 206, §3º, V).
// É um aviso para o advogado conferir (a conta real depende de interrupção, suspensão, tipo de verba etc.), não um parecer.
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const NUM = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };

/** Quantos anos (inteiros, aproximados) se passaram desde o fato citado no texto; null se não há como saber. */
function anosDesde(trecho, hoje) {
  const t = semAcento(trecho);
  let m = /\bha\s+(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+anos?\b/.exec(t) || /\b(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+anos?\s+atras\b/.exec(t);
  if (m) return Number(m[1]) || NUM[m[1]] || null;
  m = /\b(?:em|desde|de)\s+(?:(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+)?((?:19|20)\d{2})\b/.exec(t);
  if (m) {
    const mes = /(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s+de\s+(?:19|20)\d{2}/.exec(t);
    const ref = new Date(Date.UTC(Number(m[1]), mes ? MESES[mes[1]] - 1 : 6, 1));
    return Math.floor((hoje - ref) / (365.25 * 86400000));
  }
  return null;
}

const TRABALHO = /\b(demit|dispens|mandad[oa] embora|rescis|saida da empresa|sai da empresa|sai do emprego|fui desligad|desligamento|carteira assinada|horas extras?|fgts|verbas rescis|aviso previo|empregad|trabalhei)/;
const CONSUMO = /\b(compra|comprei|produto|garantia|plano de saude|banco|cartao|financiamento|cobranca|negativ|nome sujo|seguro|loja|consumidor)/;
const CIVIL = /\b(acidente|batida|bati|indeniza|danos? (moral|material)|atropel|erro medico|cobraram indevid|ofensa|difam)/;

export function detectarPrescricao(textoRelato, { hoje = new Date() } = {}) {
  const t = semAcento(textoRelato);
  const motivos = [];
  // frase por frase: o prazo citado tem que estar na mesma frase do fato
  for (const frase of t.split(/[.!?\n]+/)) {
    const anos = anosDesde(frase, hoje);
    if (anos === null) continue;
    if (TRABALHO.test(frase) && anos >= 2) motivos.push(`relato de caso trabalhista com fato há cerca de ${anos} anos (prazo de 2 anos depois da saída, CF art. 7º, XXIX)`);
    else if (CONSUMO.test(frase) && anos >= 5) motivos.push(`relato de consumo com fato há cerca de ${anos} anos (prazo de 5 anos, CDC art. 27)`);
    else if (CIVIL.test(frase) && anos >= 3) motivos.push(`relato de reparação civil com fato há cerca de ${anos} anos (prazo de 3 anos, CC art. 206, §3º, V)`);
  }
  return { possivel: motivos.length > 0, motivos: [...new Set(motivos)] };
}

export const textoDoAlerta = (motivos) => `⚠ Possível prescrição, conferir (só para a equipe, não dizer ao cliente): ${motivos.join('; ')}. O Rito leu o relato do contato e a conta real depende de interrupção, suspensão e do tipo de pedido.`;
