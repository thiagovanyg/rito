// Fuso horário por estado (UF), para o "hoje" do escritório.
//
// Fonte: Lei 12.876/2013, que alterou o Decreto 2.784/1913 e deixou o país com três fusos no continente:
//   • UTC-3 (horário de Brasília): todos os estados não listados abaixo;
//   • UTC-4: MT, MS, RO, RR e a parte do AM a leste da linha que vai de Tabatinga a Porto Acre;
//   • UTC-5: AC e a parte do AM a oeste dessa linha.
// Fernando de Noronha (PE) fica em UTC-2, mas é um distrito, não um estado: quem atende de lá escolhe o fuso à mão.
// Municípios do AM a oeste da linha (UTC-5, ex.: Eirunepé, Tabatinga) também escolhem à mão: a UF sozinha não decide.
// Os nomes são os da base IANA (tzdata): America/Rio_Branco = UTC-5, America/Manaus = UTC-4.

// padrão do escritório que não escolheu nada em Configurações (decisão de 24/12/2026: Manaus/AM)
export const FUSO_PADRAO = 'America/Manaus';
// horário oficial dos tribunais e do CNJ (DataJud, DJEN, MNI): não muda com a escolha do escritório
export const FUSO_BRASILIA = 'America/Sao_Paulo';

const POR_UF = {
  AC: 'America/Rio_Branco',
  AM: 'America/Manaus',
  RO: 'America/Porto_Velho',
  RR: 'America/Boa_Vista',
  MT: 'America/Cuiaba',
  MS: 'America/Campo_Grande',
};

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

export const ufValida = (uf) => typeof uf === 'string' && UFS.includes(uf);
export const fusoDaUF = (uf) => (ufValida(uf) ? POR_UF[uf] || FUSO_BRASILIA : FUSO_PADRAO);

// confere se o nome existe na base IANA do Node (impede gravar texto qualquer em "fuso")
export function fusoValido(nome) {
  // só nome de lugar ("America/Manaus"): deslocamento ("-04:00") tem o sinal invertido no PostgreSQL
  if (typeof nome !== 'string' || !/^[A-Za-z][A-Za-z_/-]{2,63}$/.test(nome)) return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: nome }); return true; } catch { return false; }
}

/** O fuso do escritório, a partir dos ajustes gravados: o escolhido; sem ele, o da UF; sem UF, Manaus. */
export const fusoDosAjustes = (d) => (fusoValido(d?.fuso) ? d.fuso : fusoDaUF(d?.uf));
