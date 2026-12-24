// Qual quadro está aberto: fica no endereço (?quadro=3#procedimentos) e avisa o menu lateral e a tela.
// Cada quadro aberto é um passo do histórico: o "voltar" do navegador vai de um quadro para o anterior.
import { anotarEndereco } from './endereco.ts';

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
    url.hash = '#procedimentos';
    if (url.href !== window.location.href) { window.history.pushState(null, '', url); anotarEndereco(); }
  }
  window.dispatchEvent(new CustomEvent(EVENTO_QUADRO, { detail: id }));
}
