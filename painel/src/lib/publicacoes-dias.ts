// Ajudas da lista de publicações: dias sem nada numa linha só, e o porquê de uma data adiada pelo recesso.

export interface Bloco<T> {
  /** o dia mais recente e o mais antigo do bloco (iguais quando é um dia só) */
  ate: string;
  de: string;
  dias: number;
  itens: T[];
  /** o que dizer de um bloco sem publicação ("sem publicação", "não consultado"…); null quando há itens */
  vazio: string | null;
}

/** Junta os dias vazios seguidos que têm a mesma explicação. A ordem de entrada é a da tela (recente primeiro). */
export function juntarDiasVazios<T>(dias: Array<[string, T[]]>, semItens: (d: string) => string): Array<Bloco<T>> {
  const blocos: Array<Bloco<T>> = [];
  for (const [dia, itens] of dias) {
    const vazio = itens.length ? null : semItens(dia);
    const anterior = blocos[blocos.length - 1];
    if (vazio && anterior?.vazio === vazio) { anterior.de = dia; anterior.dias += 1; }
    else blocos.push({ ate: dia, de: dia, dias: 1, itens, vazio });
  }
  return blocos;
}

// recesso do fórum: 20/12 a 06/01 (Res. CNJ 244/2016), o mesmo que a API usa para a data de publicação
const noRecesso = (s: string) => s.slice(5) >= '12-20' || s.slice(5) <= '01-06';

/** A frase para quando o recesso empurrou a data de publicação; null quando não foi o caso. */
export function explicaRecesso(disponibilizada?: string | null, publicacao?: string | null): string | null {
  if (!disponibilizada || !publicacao) return null;
  const fim = publicacao.slice(0, 10);
  const d = new Date(`${disponibilizada.slice(0, 10)}T12:00:00Z`);
  for (let n = 0; n < 40; n++) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dia = d.toISOString().slice(0, 10);
    if (dia >= fim) return null;
    if (noRecesso(dia)) {
      return 'A data de publicação pula o recesso do fórum (20/12 a 06/01) e cai no primeiro dia com expediente. Os prazos processuais ficam suspensos até 20/01 (CPC, art. 220).';
    }
  }
  return null;
}
