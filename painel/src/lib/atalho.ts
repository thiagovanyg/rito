/** como o atalho da busca se chama no teclado da pessoa (os dois funcionam nos dois) */
export const teclaDaBusca = (plataforma: string) => (/mac|iphone|ipad/i.test(plataforma) ? '⌘K' : 'Ctrl K');
