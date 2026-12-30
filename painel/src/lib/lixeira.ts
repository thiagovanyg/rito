// Textos de "Excluir conversa" (WhatsApp, etapa 4), separados da tela para poderem ser testados.
export interface ResumoExclusao { conversas: number; com_cartao: number; pessoais: number; pessoais_com_cartao: number; lembretes: number; dias: number; historico_disponivel: boolean; recusadas: Array<{ id: number; motivo: string }> }
export interface ResultadoExclusao { excluidas: number; em_andamento: number; recusadas: Array<{ id: number; motivo: string }> }

/** o que a janela de confirmação diz: o que sai, o que fica e o que vai para o cartão */
export function frasesDaExclusao(c: ResumoExclusao): Array<[string, string[]]> {
  const varias = c.conversas > 1;
  const sai = ['As mensagens, as fotos, os áudios, os documentos e as notas internas.'];
  if (c.lembretes) sai.push(c.lembretes === 1 ? 'O lembrete automático que ainda ia ser enviado é cancelado.' : `Os ${c.lembretes} lembretes automáticos que ainda iam ser enviados são cancelados.`);
  const fica = ['A conversa no celular e no WhatsApp.', `Por ${c.dias} dias, tudo na lixeira, de onde dá para restaurar. Depois é apagado de vez (nas cópias de segurança, até mais 30 dias).`, 'O cadastro do cliente, os processos e o que já foi para o Google Drive.'];
  const blocos: Array<[string, string[]]> = [['Sai do Rito', sai], ['Fica', fica]];
  if (c.com_cartao) {
    const quem = varias ? (c.com_cartao === 1 ? 'Uma destas conversas tem cartão.' : `${c.com_cartao} destas conversas têm cartão.`) : 'Esta conversa tem cartão.';
    const itens = [`${quem} O cartão continua, e antes de sair a conversa é guardada nele, em PDF, com os áudios transcritos e os arquivos. Pode levar alguns minutos.`];
    if (c.pessoais_com_cartao) itens.push(`Atenção: ${varias ? 'há' : 'é'} conversa do seu número pessoal, e quem vê o quadro do cartão vai poder ler esse histórico.`);
    if (!c.historico_disponivel) itens.push('O servidor não está conseguindo gerar PDF agora, então conversa com cartão não será excluída.');
    blocos.push(['No cartão', itens]);
  }
  if (c.recusadas.length) blocos.push(['Não entra nesta exclusão', c.recusadas.map((r) => r.motivo)]);
  return blocos;
}

export function resultadoDaExclusao(r: ResultadoExclusao): string {
  const p: string[] = [];
  if (r.excluidas) p.push(r.excluidas === 1 ? 'Conversa excluída. Ela fica 30 dias na lixeira.' : `${r.excluidas} conversas excluídas. Elas ficam 30 dias na lixeira.`);
  if (r.em_andamento) p.push(r.em_andamento === 1 ? 'Uma conversa com cartão sai da lista assim que o histórico for guardado nele.' : `${r.em_andamento} conversas com cartão saem da lista assim que o histórico for guardado.`);
  if (r.recusadas.length) p.push(`${r.recusadas.length === 1 ? 'Uma não foi excluída' : `${r.recusadas.length} não foram excluídas`}: ${r.recusadas[0].motivo}`);
  return p.join(' ');
}
