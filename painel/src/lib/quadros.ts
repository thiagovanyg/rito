// Qual quadro está aberto em Procedimentos: fica no endereço (?quadro=3) e avisa o menu lateral e a tela.
export const EVENTO_QUADRO = 'rito:quadro';
export const EVENTO_QUADROS_MUDOU = 'rito:quadros-mudou';

export const quadroDoEndereco = () => Number(new URLSearchParams(window.location.search).get('quadro')) || 0;

/** `novo` só pede a janela de criar quadro (a tela precisa já estar aberta ou abrir em seguida). */
export function irParaQuadro(id: number | 'novo') {
  if (id === 'novo') {
    sessionStorage.setItem('rito-novo-quadro', '1');
  } else {
    const url = new URL(window.location.href);
    url.searchParams.set('quadro', String(id));
    window.history.replaceState(null, '', url);
  }
  window.dispatchEvent(new CustomEvent(EVENTO_QUADRO, { detail: id }));
}
