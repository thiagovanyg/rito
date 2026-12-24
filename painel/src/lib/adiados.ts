// Mudanças que esperam 5 segundos antes de ir para o servidor. Enquanto esperam, "Desfazer" só as descarta: nada
// foi gravado e nenhuma automação disparou. Trocar de tela, esconder ou fechar a página grava na hora, para a
// mudança não se perder. A fila fica fora das telas, por isso sobrevive à troca de tela.
import type { Mudanca } from './quadros-cartao.ts';

export const ESPERA_MS = 5000;

export interface Adiado {
  id: number;
  /** o que o aviso escreve: 'Movido para “Revisão”: título' */
  texto: string;
  mudancas: Mudanca[];
  /** envia ao servidor; chamado uma vez só */
  gravar: () => Promise<unknown>;
  enviando: boolean;
}
export interface EstadoAdiados { fila: Adiado[]; falhas: Array<{ id: number; texto: string }> }

export function criarFila(espera = ESPERA_MS) {
  let estado: EstadoAdiados = { fila: [], falhas: [] };
  let proximo = 0;
  const relogios = new Map<number, ReturnType<typeof setTimeout>>();
  const envios = new Map<number, Promise<void>>();
  const assinantes = new Set<() => void>();
  const gravados = new Set<() => unknown>();

  const mudar = (novo: Partial<EstadoAdiados>) => { estado = { ...estado, ...novo }; assinantes.forEach((f) => f()); };
  const tirar = (id: number) => mudar({ fila: estado.fila.filter((a) => a.id !== id) });

  function gravarAgora(id: number): Promise<void> {
    const item = estado.fila.find((a) => a.id === id);
    if (!item) return Promise.resolve();
    const emCurso = envios.get(id);
    if (emCurso) return emCurso;
    clearTimeout(relogios.get(id));
    relogios.delete(id);
    // chamado aqui, sem esperar nada: ao fechar a página o pedido precisa sair neste instante
    let pedido: Promise<unknown>;
    try { pedido = item.gravar(); } catch (e) { pedido = Promise.reject(e); }
    mudar({ fila: estado.fila.map((a) => (a.id === id ? { ...a, enviando: true } : a)) });
    const fim = pedido
      .catch((e: unknown) => {
        const motivo = e instanceof Error ? e.message : 'Algo deu errado.';
        mudar({ falhas: [...estado.falhas, { id, texto: `Não foi gravado: ${item.texto}. ${motivo}` }] });
      })
      // as telas releem do servidor antes de o item sair da fila, para o cartão não "voltar" por um instante
      .then(() => Promise.allSettled([...gravados].map((f) => f())))
      .then(() => { envios.delete(id); tirar(id); });
    envios.set(id, fim);
    return fim;
  }

  return {
    estado: () => estado,
    assinar(f: () => void) { assinantes.add(f); return () => { assinantes.delete(f); }; },
    /** avisa a tela depois de cada gravação */
    aoGravar(f: () => unknown) { gravados.add(f); return () => { gravados.delete(f); }; },
    adiar(item: Pick<Adiado, 'texto' | 'mudancas' | 'gravar'>): number {
      const id = ++proximo;
      mudar({ fila: [...estado.fila, { ...item, id, enviando: false }] });
      relogios.set(id, setTimeout(() => { void gravarAgora(id); }, espera));
      return id;
    },
    /** descarta o que ainda não foi enviado; devolve false se já era tarde */
    desfazer(id: number): boolean {
      const item = estado.fila.find((a) => a.id === id);
      if (!item || item.enviando) return false;
      clearTimeout(relogios.get(id));
      relogios.delete(id);
      tirar(id);
      return true;
    },
    gravarAgora,
    gravarTudo: () => Promise.all(estado.fila.map((a) => gravarAgora(a.id))).then(() => undefined),
    /** antes de abrir ou mexer de novo num cartão, o que estava esperando é gravado */
    gravarDoCartao: (card: number) => Promise.all(estado.fila.filter((a) => a.mudancas.some((m) => m.card.id === card))
      .map((a) => gravarAgora(a.id))).then(() => undefined),
    fecharFalha: (id: number) => mudar({ falhas: estado.falhas.filter((f) => f.id !== id) }),
  };
}

export const adiados = criarFila();

if (typeof window !== 'undefined') {
  // fechar, recarregar ou sair do endereço; esconder a aba (no celular a página pode ser encerrada sem aviso)
  window.addEventListener('pagehide', () => { void adiados.gravarTudo(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void adiados.gravarTudo(); });
}
