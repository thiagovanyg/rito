// Horas trabalhadas: ESCONDIDAS do painel a pedido do escritório (24/12/2026). O código, a API e os dados continuam.
// Para voltar a mostrar (menu, busca, botão Novo, cronômetro, cartões do Financeiro e dos Relatórios, lembretes e
// valor-hora), troque só esta linha para true.
export const HORAS_VISIVEIS: boolean = false;

/** lembrete do Radar/sino que só fala de horas ("você não lançou horas", "horas esperam revisão") */
export const lembreteDeHoras = (i: object) => {
  const l = i as { destino?: string | null; alvo?: string | null };
  return !HORAS_VISIVEIS && (l.destino === 'horas' || l.alvo === 'horas');
};
