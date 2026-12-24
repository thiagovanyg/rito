// Roda antes de a tela ser desenhada: quem escolheu o tema claro não vê o escuro piscar. O escuro é o padrão.
try {
  if (window.localStorage.getItem('rito-tema-escolha') === 'claro') document.documentElement.classList.remove('tema-escuro');
} catch (e) {
  // armazenamento bloqueado: fica o escuro
}
