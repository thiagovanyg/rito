// A trilha de auditoria em português: a API guarda a ação e os detalhes em código; aqui viram uma frase que diz o que foi
// feito ("Cumpriu o prazo “Contestação”") e uma linha com o que mudou. Detalhe sem tradução fica de fora: nunca código na tela.

export interface RegistroParaDescrever {
  acao: string;
  entidade: string;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  /** nome do item mexido (a API busca na hora; nulo quando foi apagado) */
  alvo?: string | null;
  /** nomes das pessoas, clientes e processos citados nos detalhes */
  nomes?: { antes?: Record<string, string>; depois?: Record<string, string> };
}

// o que foi feito; o nome do item entra no fim, ou no lugar de {} quando a frase continua
const FRASES: Record<string, string> = {
  'auth.cadastro': 'Criou o escritório no Rito',
  'auth.entrar': 'Entrou no Rito',
  'auth.sair': 'Saiu do Rito',
  'identidade.salvar': 'Mudou o logo, o nome ou as cores do escritório',
  'identidade.restaurar': 'Voltou o visual do escritório ao padrão',
  'ajustes.alterar': 'Mudou as configurações do escritório',
  // clientes e contatos
  'cliente.criar': 'Cadastrou o cliente',
  'cliente.editar': 'Alterou o cadastro do cliente',
  'cliente.valores': 'Preencheu campos do cliente',
  'lead.virar_cliente': 'Transformou o contato em cliente:',
  'lgpd.exportar_cliente': 'Exportou os dados pessoais do cliente (LGPD)',
  'lgpd.anonimizar_cliente': 'Apagou os dados pessoais de um cliente (LGPD)',
  'painel.importar_historico': 'Importou contratos e protocolos de antes do Rito',
  'painel.ligar_historico': 'Ligou contratos de antes do Rito aos cartões deles',
  'painel.apagar_historico': 'Apagou uma importação de contratos e protocolos',
  'painel.exportar': 'Baixou a lista de contratos ou de protocolos',
  // processos
  'processo.criar': 'Cadastrou o processo',
  'processo.editar': 'Alterou o processo',
  'processo.arquivar': 'Arquivou o processo',
  'processo.compartilhar': 'Deu acesso a outra pessoa no processo',
  'processo.descompartilhar': 'Retirou o acesso de uma pessoa no processo',
  'processo.equipe': 'Mudou a equipe do processo',
  'processo.valor_causa': 'Mudou o valor da causa do processo',
  'processo.honorarios_estimados': 'Mudou os honorários estimados do processo',
  'processo.honorarios_do_cartao': 'Levou os honorários do cartão para o processo',
  'processo.cadastrar_do_cartao': 'Cadastrou, a partir de um cartão, o processo',
  'processo.cadastro_por_oab': 'Cadastrou processos pela busca por OAB',
  'processo.valores': 'Preencheu campos do processo',
  // prazos e publicações
  'prazo.criar': 'Criou o prazo',
  'prazo.cumprir': 'Cumpriu o prazo',
  'prazo.adiar': 'Adiou o prazo',
  'prazo.reabrir': 'Reabriu o prazo',
  'prazo.desfazer-reabertura': 'Desfez a reabertura do prazo',
  'prazo.perdido': 'Marcou como perdido o prazo',
  'publicacao.consultar_agora': 'Consultou as publicações na hora',
  'publicacao.lida': 'Marcou como lida uma publicação do processo',
  'publicacao.nao_lida': 'Voltou para pendente uma publicação do processo',
  'publicacao.analise_conferida': 'Conferiu a análise da IA de uma publicação',
  'publicacao.analise_desfeita': 'Desfez a conferência da análise da IA de uma publicação',
  'publicacao.limpar_fila': 'Marcou como lidas as publicações antigas da fila',
  'prazo.desfazer_criacao': 'Desfez a criação do prazo',
  'publicacao.juntar': 'Juntou publicações repetidas do processo',
  'publicacao.separar': 'Separou publicações que estavam juntas, do processo',
  'publicacao.nao-repetida': 'Marcou como não repetida uma publicação do processo',
  'publicacao.data-conferida': 'Conferiu a data de uma publicação do processo',
  'publicacao.fonte_criar': 'Cadastrou a fonte de publicações',
  'publicacao.fonte_editar': 'Alterou a fonte de publicações',
  'publicacao.fonte_endereco': 'Trocou o endereço de recebimento da fonte de publicações',
  'publicacao.envio_reprocessar': 'Mandou ler de novo um envio de publicações',
  'publicacao.envio_descartar': 'Descartou um envio de publicações',
  'controladoria.configurar': 'Mudou as opções da Controladoria',
  // quadros e cartões
  'fluxo.criar': 'Criou o quadro',
  'fluxo.editar': 'Alterou o quadro',
  'fluxo.apagar': 'Apagou o quadro',
  'fluxo.ordenar': 'Mudou a ordem dos quadros',
  'fluxo.passagens': 'Mudou os caminhos permitidos entre as fases do quadro',
  'fluxo.importar': 'Importou cartões para o quadro',
  'fluxo.importar_modelo': 'Importou quadros prontos',
  'fase.criar': 'Criou uma fase no quadro',
  'fase.editar': 'Alterou uma fase do quadro',
  'fase.apagar': 'Apagou uma fase do quadro',
  'fase.ordenar': 'Mudou a ordem das fases do quadro',
  'formulario.salvar': 'Mudou o formulário de uma fase do quadro',
  'campo.criar': 'Criou o campo',
  'campo.editar': 'Alterou o campo',
  'campo.apagar': 'Apagou o campo',
  'card.prazo_conferido': 'Conferiu o prazo fatal do cartão',
  'card.sem_prazo': 'Marcou que não há prazo no cartão',
  'card.cumprimento_desfeito': 'Desfez o cumprimento do prazo do cartão',
  'card.valores': 'Preencheu campos do cartão',
  'automacao.criar': 'Criou a automação',
  'automacao.editar': 'Alterou a automação',
  'automacao.apagar': 'Apagou a automação',
  'automacao.rodar_de_novo': 'Rodou de novo a automação',
  'automacao.endereco_novo': 'Trocou o endereço de entrada da automação',
  'automacao.segredo_novo': 'Trocou a chave de segurança da automação',
  'automacao.numero': 'Mudou se as automações podem enviar pelo número',
  'crm.config': 'Mudou as opções do CRM',
  'crm.cartao.criar': 'Criou, a partir de uma conversa, o cartão',
  'crm.cartao.mensagem': 'Enviou mensagem pelo cartão',
  'crm.cartao.transcrever': 'Pediu a transcrição dos áudios ao criar o cartão',
  'ativacao.config': 'Mudou as listas de documentos da ativação',
  'ativacao.documento': 'Atualizou um documento pedido no cartão',
  'importacao.infinitum': 'Importou dados do Infinitum',
  // peças e petições
  'peca.gerar': 'Gerou com a IA o rascunho da peça',
  'peca.editar': 'Alterou a peça',
  'peca.aprovar': 'Aprovou a peça',
  'peca.protocolar_por_fora': 'Registrou o protocolo, feito fora do Rito, da peça',
  'peticao.rascunho': 'Criou o rascunho da petição',
  'peticao.editar': 'Alterou a petição',
  'peticao.apagar': 'Apagou uma petição em rascunho',
  'peticao.aprovar': 'Aprovou a petição',
  'peticao.protocolar': 'Protocolou no tribunal a petição',
  'peticao.protocolo': 'Protocolou no tribunal a petição',
  'relato.analisar': 'Pediu a análise da conversa por IA',
  'relato.transcrever': 'Pediu a transcrição dos áudios para a análise da conversa',
  'relato.cancelar_analise': 'Cancelou a análise da conversa por IA',
  'relato.aprovar': 'Aprovou o relato do caso',
  'relato.descartar': 'Descartou o rascunho do relato',
  'relato.editar': 'Abriu uma versão nova do relato para corrigir',
  'relato.usar_na_peticao': 'Usou o relato aprovado para a IA escrever o rascunho de uma peça',
  'relato.cancelar_peticao': 'Cancelou o rascunho de peça feito a partir do relato',
  'agente.limite_do_dia': 'Mudou o limite de gasto por dia da IA',
  'agente.criar': 'Criou o agente de IA',
  'agente.editar': 'Alterou o agente de IA',
  'agente.ajustar': 'Ajustou o agente de IA',
  'agente.ligar': 'Ligou o agente de IA',
  'agente.desligar': 'Desligou o agente de IA',
  'agente.executar': 'Usou o agente de IA',
  'jusratio.configurar': 'Mudou as opções da pesquisa de jurisprudência',
  'acervo.remover': 'Tirou uma decisão do acervo',
  'documento.upload': 'Guardou o documento',
  'documento.adendo': 'Acrescentou um adendo ao documento',
  'documento.download': 'Baixou o documento',
  // financeiro
  'honorario.criar': 'Criou o contrato de honorários de',
  'honorario.editar': 'Alterou o contrato de honorários de',
  'honorario.pagamento': 'Lançou um pagamento no contrato de',
  'honorario.estorno': 'Desfez um pagamento no contrato de',
  'honorario.parcela': 'Alterou uma parcela do contrato de',
  'honorario.acrescentar': 'Acrescentou meses ao contrato de',
  'honorario.encerrar': 'Encerrou o contrato de honorários de',
  'fatura.emitir': 'Emitiu a fatura de',
  'fatura.cancelar': 'Cancelou a fatura de',
  'faturamento.config': 'Mudou as opções de faturamento',
  'caso.criar': 'Abriu o caso',
  'caso.editar': 'Alterou o caso',
  'caso.ligar_processo': 'Ligou um processo ao caso',
  'caso.soltar_processo': 'Desligou um processo do caso',
  'caso.cobranca': 'Mudou a forma de cobrança do caso',
  'caso.valores_profissional': 'Mudou o valor da hora por profissional no caso',
  'categoria.criar': 'Criou a categoria profissional',
  'categoria.editar': 'Alterou a categoria profissional',
  'tabela_honorarios.criar': 'Criou a tabela de honorários',
  'tabela_honorarios.editar': 'Alterou a tabela de honorários',
  'tabela_honorarios.itens': 'Mudou os valores da tabela de honorários',
  'tipos_atividade.criar': 'Criou o tipo de atividade',
  'tipos_atividade.editar': 'Alterou o tipo de atividade',
  'tipos_despesa.criar': 'Criou o tipo de despesa',
  'tipos_despesa.editar': 'Alterou o tipo de despesa',
  'apontamento.criar': 'Lançou horas de trabalho',
  'apontamento.editar': 'Alterou um lançamento de horas',
  'apontamento.excluir': 'Apagou um lançamento de horas',
  'apontamento.aprovar': 'Aprovou horas lançadas',
  'apontamento.glosar': 'Recusou horas lançadas',
  'apontamento.reabrir': 'Reabriu um lançamento de horas',
  'despesa.criar': 'Lançou a despesa',
  'despesa.editar': 'Alterou a despesa',
  'despesa.excluir': 'Apagou uma despesa',
  'despesa.aprovar': 'Aprovou a despesa',
  'despesa.glosar': 'Recusou a despesa',
  'despesa.reabrir': 'Reabriu a despesa',
  'despesa.reembolsar': 'Registrou o reembolso da despesa',
  'despesa.desfazer_reembolso': 'Desfez o reembolso da despesa',
  // equipe
  'equipe.criar': 'Adicionou à equipe',
  'equipe.alterar_permissao': 'Alterou o acesso de',
  'equipe.alterar_faturamento': 'Alterou as permissões financeiras de',
  'equipe.alterar_processos': 'Mudou quais processos pode ver:',
  'equipe.liberar_tarefas': 'Liberou ver as tarefas dos outros para',
  'equipe.retirar_tarefas': 'Retirou o acesso às tarefas dos outros de',
  'setor.membros': 'Mudou quem faz parte da equipe',
  'certificado.autorizacao': 'Mudou o uso do certificado digital por',
  'mni.credencial_cadastrar': 'Cadastrou um acesso ao tribunal',
  'mni.credencial_trocar': 'Trocou um acesso ao tribunal',
  'mni.credencial_remover': 'Removeu um acesso ao tribunal',
  // WhatsApp
  'whatsapp.config': 'Mudou as opções do WhatsApp',
  'whatsapp.respostas_clientes': 'Ligou ou desligou as respostas automáticas a clientes',
  'whatsapp.assistente': 'Mudou o assistente de contatos novos',
  'whatsapp.ia': 'Mudou a IA do WhatsApp',
  'whatsapp.assinatura': 'Mudou a assinatura das mensagens do WhatsApp',
  'whatsapp.setor_criar': 'Criou a equipe',
  'whatsapp.setor_editar': 'Alterou a equipe',
  'whatsapp.numero.criar': 'Cadastrou o número de WhatsApp',
  'whatsapp.numero.editar': 'Alterou o número de WhatsApp',
  'whatsapp.numero.apagar': 'Apagou um número de WhatsApp',
  'whatsapp.numero.desativar': 'Desativou o número de WhatsApp',
  'whatsapp.numero.conectar': 'Conectou por QR Code o número de WhatsApp',
  'whatsapp.numero.desconectar': 'Desconectou o número de WhatsApp',
  'whatsapp.numero.limite': 'Mudou o limite de números por QR Code',
  'whatsapp.numero.destino': 'Mudou onde entram os contatos novos de um número',
  'whatsapp.conversa_atualizar': 'Atualizou a conversa com',
  'whatsapp.conversa_puxar': 'Assumiu a conversa com',
  'whatsapp.resposta_cancelar': 'Cancelou uma resposta automática na conversa com',
  'whatsapp.resposta_cancelar_tarde': 'Tentou cancelar uma resposta automática que já estava saindo na conversa com',
  'whatsapp.conversa_soltar': 'Devolveu à fila a conversa com',
  'whatsapp.lixeira_excluir': 'Excluiu conversas do WhatsApp (foram para a lixeira)',
  'whatsapp.lixeira_restaurar': 'Restaurou conversa da lixeira do WhatsApp',
  'whatsapp.lixeira_apagar': 'Lixeira do WhatsApp: apagou de vez o que passou de 30 dias',
  'whatsapp.lixeira_apagar_agora': 'Apagou de vez uma conversa da lixeira do WhatsApp',
  'whatsapp.ignorado_desfazer': 'Deixou de ignorar um contato do WhatsApp',
  'whatsapp.nota_interna': 'Anotou na conversa com',
  'whatsapp.mensagem_editar': 'Editou uma mensagem na conversa com',
  'whatsapp.midia_enviar': 'Enviou um arquivo na conversa com',
  'whatsapp.avisar_cliente': 'Avisou o cliente pelo WhatsApp sobre o processo',
  'whatsapp.aviso_aprovar': 'Aprovou um aviso ao cliente',
  'whatsapp.aviso_descartar': 'Descartou um aviso ao cliente',
  // integrações
  'conexao.whatsapp_provedor': 'Mudou a forma de conexão do WhatsApp',
  'conexao.whatsapp_webhook_configurar': 'Configurou o recebimento de mensagens do WhatsApp',
  'conexao.whatsapp_webhook_rotacionar': 'Trocou a chave de recebimento do WhatsApp',
  'ia.provedor.alterar': 'Mudou a conta de IA do escritório',
  'meta.configurar': 'Mudou a integração com a Meta',
  'google.conectar': 'Conectou o Google',
  'google.desconectar': 'Desconectou o Google',
  'google.agenda': 'Escolheu a agenda do Google',
  'google.cliente': 'Cadastrou o acesso do escritório ao Google',
  'google.modo': 'Mudou o modo de uso do Google',
  'google.opcoes': 'Mudou as opções do Google',
  'drive.enviar': 'Enviou um arquivo ao Google Drive',
  'drive.enviar.automatico': 'Enviou sozinho um arquivo ao Google Drive',
  'drive.descartar': 'Descartou um envio ao Google Drive',
  'zapsign.config': 'Mudou as opções do ZapSign',
  'zapsign.contrato.gerar': 'Gerou o contrato para assinatura do cartão',
  'zapsign.contrato.simular': 'Simulou a assinatura do contrato do cartão',
  'zapsign.endereco.trocar': 'Trocou o endereço de recebimento do ZapSign',
  'coletor.parear': 'Conectou o coletor do PJe',
  'coletor.remover': 'Removeu o coletor do PJe',
  'mcp.chamada': 'Consultou o Rito pelo Claude',
};
export const temFrase = (acao: string) => acao in FRASES;

const MODULOS: Record<string, string> = {
  sessao: 'Acessos', cliente: 'Clientes', processo: 'Processos', processos: 'Processos', prazo: 'Prazos', documento: 'Documentos',
  honorario: 'Honorários', fatura: 'Financeiro', faturamento_config: 'Financeiro', despesa: 'Financeiro', apontamento: 'Financeiro', caso: 'Casos',
  categoria_profissional: 'Financeiro', tabela_honorarios: 'Financeiro', tipos_atividade: 'Financeiro', tipos_despesa: 'Financeiro',
  equipe: 'Equipe', usuarios: 'Equipe', setor: 'Equipe', wa_setor: 'Equipe', credenciais_mni: 'Tribunais', coletor: 'Tribunais',
  card: 'Quadros', fluxo: 'Quadros', fluxo_campo: 'Quadros', automacao: 'Automações', crm: 'CRM', ativacao: 'Ativação', importacao: 'Importação',
  pecas: 'Peças', peticao: 'Petições', peticoes: 'Petições', agentes: 'Agentes de IA', jusratio: 'Jurisprudência', acervo_decisoes: 'Jurisprudência',
  intimacao: 'Publicações', fonte_publicacao: 'Publicações', publicacao_recebida: 'Publicações', consulta_publicacao: 'Publicações', controladoria: 'Controladoria',
  wa_conexao: 'WhatsApp', wa_conversa: 'WhatsApp', wa_fila: 'WhatsApp', wa_numero: 'WhatsApp', meta_integracao: 'Integrações', google: 'Google',
  drive_fila: 'Google Drive', zapsign: 'ZapSign', ia_provedores: 'IA', mcp: 'Claude', identidade_visual: 'Configurações', ajustes: 'Configurações',
};
export const moduloDaAuditoria = (entidade: string) => MODULOS[entidade] ?? 'Outros';

// nome de pessoa e número de processo não levam aspas
const SEM_ASPAS = new Set(['cliente', 'processo', 'processos', 'equipe', 'usuarios', 'honorario', 'fatura', 'wa_conversa', 'intimacao', 'setor', 'wa_setor']);
const GENERICAS: Array<[RegExp, string]> = [
  [/(criar|cadastrar|novo)$/, 'Cadastrou um item'], [/(editar|alterar|configurar|config|salvar)$/, 'Fez uma alteração'],
  [/(apagar|excluir|remover|descartar)$/, 'Apagou um item'], [/(enviar|enviado)$/, 'Fez um envio'],
];

const SITUACOES: Record<string, string> = {
  aberto: 'aberto', aberta: 'aberta', cumprido: 'cumprido', perdido: 'perdido', cancelado: 'cancelado', cancelada: 'cancelada', quitado: 'quitado', ativo: 'ativo', encerrado: 'encerrado',
  aprovado: 'aprovado', glosado: 'recusado', faturado: 'faturado', emitida: 'emitida', recusada: 'recusada pela conferência', pendente: 'pendente', reembolsado: 'reembolsado',
};
const CARGOS: Record<string, string> = { dono: 'dono(a)', advogado: 'advogado(a)', assistente: 'assistente jurídico', estagiario: 'estagiário(a)', secretaria: 'secretaria' };
const MODALIDADES: Record<string, string> = { fixo: 'valor fixo', exito: 'êxito', mensal: 'mensal', parcelado: 'parcelado', fatura: 'fatura', hora: 'por hora' };
const FORMAS: Record<string, string> = { pix: 'Pix', dinheiro: 'dinheiro', boleto: 'boleto', transferencia: 'transferência', cartao: 'cartão', cheque: 'cheque', outro: 'outra forma' };

const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const dia = (v: unknown) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : null; };
const reais = (v: unknown) => (typeof v === 'number' ? (v / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ') : null);
const simNao = (sim: string, nao: string) => (v: unknown) => (v === true ? sim : v === false ? nao : null);
const deLista = (lista: Record<string, string>) => (v: unknown) => lista[String(v)] ?? null;
const numero = (v: unknown) => (typeof v === 'number' ? String(v) : Array.isArray(v) ? String(v.length) : null);
const minutos = (v: unknown) => (typeof v === 'number' ? `${Math.floor(v / 60)}h${String(v % 60).padStart(2, '0')}` : null);

// campo guardado → [rótulo, como mostrar]; rótulo vazio = o próprio texto já diz tudo
const DETALHES: Record<string, [string, (v: unknown) => string | null]> = {
  vencimento: ['vencimento', dia], prazo: ['prazo', dia], data: ['data', dia], data_pagamento: ['pago em', dia],
  situacao: ['situação', deLista(SITUACOES)], aprovacao: ['a aprovação anterior foi', deLista(SITUACOES)],
  valor_causa_centavos: ['valor da causa', reais], honorarios_estimados_centavos: ['honorários estimados', reais], valor_total_centavos: ['total', (v) => (v ? reais(v) : null)], valor_centavos: ['valor', reais],
  percentual_exito: ['êxito', (v) => (v != null && v !== '' && Number(v) ? `${String(v).replace('.', ',')}%` : null)],
  conversas: ['conversas', numero], com_historico: ['', simNao('com histórico guardado no cartão', '')],
  modalidade: ['', deLista(MODALIDADES)], forma: ['', deLista(FORMAS)], parcelas: ['parcelas', numero], minutos: ['tempo', minutos],
  papel: ['cargo', deLista(CARGOS)], acesso_processos: ['processos', deLista({ todos: 'vê todos', proprios: 'vê só os seus' })],
  ativo: ['', simNao('ativado', 'desativado')], ativa: ['', simNao('ligada', 'desligada')], arquivado: ['', () => null],
  consultar: ['', simNao('pode consultar', 'não pode consultar')], protocolar: ['', simNao('pode protocolar', 'não pode protocolar')],
  usar_ia: ['', simNao('com IA', 'sem IA')], envia_automacao: ['', simNao('pode enviar', 'não pode enviar')], assinar_equipe: ['', simNao('com assinatura', 'sem assinatura')],
  recebido: ['', simNao('recebido', 'voltou a pendente')], corrigida: ['', (v) => (v === true ? 'data corrigida' : null)], aceite_nuvem: ['', (v) => (v === true ? 'uso de IA na nuvem aceito' : null)],
  versao: ['versão', numero], citacoes_nao_verificadas: ['citações não verificadas', (v) => (v ? numero(v) : null)], protocolo: ['protocolo', texto], certificado_de: ['certificado de', texto],
  usuarios: ['pessoas', numero], cartoes: ['cartões', numero], cadastrados: ['cadastrados', numero], oab: ['OAB', texto], agenda: ['agenda', texto], tribunal: ['tribunal', texto],
  modo: ['modo', deLista({ simulado: 'simulado', real: 'de verdade', producao: 'de verdade', teste: 'teste' })], nome_exibido: ['nome', texto],
  provedor: ['provedor', deLista({ simulador: 'simulador', meta: 'API oficial da Meta', gateway: 'QR Code', baileys: 'QR Code', ollama: 'Ollama', claude: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', nenhum: 'nenhum' })],
};
const CITADOS: Record<string, string> = { cliente_id: 'cliente', processo_id: 'processo', responsavel_id: 'responsável', usuario_id: 'pessoa', equipe_id: 'equipe' };
const DO_PROPRIO_ITEM: Record<string, string[]> = { cliente_id: ['cliente'], processo_id: ['processo', 'processos'], usuario_id: ['equipe', 'usuarios'], equipe_id: [] };

export function descreverAuditoria(r: RegistroParaDescrever): { frase: string; detalhes: string } {
  const antes = r.antes ?? {};
  const depois = r.depois ?? {};
  const nome = texto(r.alvo) ?? texto(depois.pessoa) ?? texto(depois.titulo) ?? texto(depois.nome) ?? texto(antes.nome) ?? texto(antes.titulo);
  const base = FRASES[r.acao] ?? `${GENERICAS.find(([re]) => re.test(r.acao))?.[1] ?? 'Fez uma mudança'} em ${moduloDaAuditoria(r.entidade)}`;
  let frase = base;
  if (nome && temFrase(r.acao)) frase = `${base} ${SEM_ASPAS.has(r.entidade) ? nome : `“${nome}”`}`;
  else if (!nome) frase = base.replace(/ (de|com|para|por)$|:$/, ''); // sem o nome, não deixa a frase no ar

  const partes: string[] = [];
  const somar = (rotulo: string, de: string | null, para: string | null, mudou: boolean) => {
    if (mudou && de && para && de !== para) partes.push(rotulo ? `${rotulo}: de ${de} para ${para}` : para);
    else if (mudou && de && !para) partes.push(rotulo ? `${rotulo}: era ${de}, ficou em branco` : `era ${de}`);
    else if (para && (!mudou || de !== para)) partes.push(`${rotulo ? `${rotulo}: ` : ''}${para}`);
  };
  for (const [campo, [rotulo, mostrar]] of Object.entries(DETALHES)) {
    if (!(campo in depois) && !(campo in antes)) continue;
    if (campo === 'situacao' && !(campo in antes) && r.entidade === 'prazo') continue; // a frase já diz: cumpriu, reabriu, deu como perdido
    if ((campo === 'ativo' || campo === 'ativa') && depois[campo] === true && !(campo in antes)) continue; // sem o antes, não dá para dizer que foi ativado agora
    if (campo === 'modalidade' && depois.modalidade === 'exito' && Number(depois.percentual_exito)) continue; // "êxito: 30%" já diz
    somar(rotulo, campo in antes ? mostrar(antes[campo]) : null, campo in depois ? mostrar(depois[campo]) : null, campo in antes && campo in depois);
    if (campo in antes && !(campo in depois)) { const v = mostrar(antes[campo]); if (v) partes.push(`${rotulo ? `${rotulo}: ` : ''}${v}`); }
  }
  for (const [campo, rotulo] of Object.entries(CITADOS)) {
    if (DO_PROPRIO_ITEM[campo]?.includes(r.entidade)) continue;
    somar(rotulo, r.nomes?.antes?.[campo] ?? null, r.nomes?.depois?.[campo] ?? null, campo in antes && campo in depois);
  }
  const [era, ficou] = [texto(antes.nome), texto(depois.nome)];
  if (era && ficou && era !== ficou) partes.unshift(`nome: de “${era}” para “${ficou}”`);
  if ('descricao' in antes && 'descricao' in depois && (antes.descricao || '') !== (depois.descricao || '')) partes.push('descrição alterada');
  if (antes.cor && depois.cor && antes.cor !== depois.cor) partes.push('cor alterada');
  if (texto(depois.nome) && nome && depois.nome !== nome && temFrase(r.acao) && r.acao.startsWith('fase.')) partes.unshift(`fase: ${texto(depois.nome)}`);
  return { frase, detalhes: partes.join(' · ') };
}
