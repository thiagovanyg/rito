// Confirmação, aviso e pergunta do próprio Rito, no lugar das janelas do navegador.
// A janela é desenhada por <Dialogos /> (ui/Dialogos.tsx), uma vez só, na raiz do painel.

export interface Pedido {
  titulo: string;
  /** o que vai ser afetado, em frases curtas; quebras de linha aparecem */
  texto?: string;
  /** o verbo do que será feito: "Apagar", "Arquivar"… */
  botao?: string;
  cancelar?: string;
  /** pergunta um texto; sem isto a janela só confirma */
  campo?: { rotulo: string; valor?: string };
  soAviso?: boolean;
  /** null: desistiu */
  responder: (resposta: string | null) => void;
}

let desenhar: ((p: Pedido) => void) | null = null;
export const ligarJanelas = (f: typeof desenhar) => { desenhar = f; };

function pedir(p: Omit<Pedido, 'responder'>): Promise<string | null> {
  // sem onde desenhar, ninguém confirmou: nada é feito
  return new Promise((responder) => (desenhar ? desenhar({ ...p, responder }) : responder(null)));
}

type SemCampo = Omit<Pedido, 'responder' | 'campo' | 'soAviso'>;
export const confirmar = (p: SemCampo): Promise<boolean> => pedir(p).then((r) => r !== null);
export const avisar = (p: Pick<Pedido, 'titulo' | 'texto'>): Promise<void> => pedir({ ...p, soAviso: true }).then(() => undefined);
export const perguntar = (p: SemCampo & { campo: NonNullable<Pedido['campo']> }): Promise<string | null> => pedir(p);
