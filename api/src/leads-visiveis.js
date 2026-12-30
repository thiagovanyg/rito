// O contato (lead) guarda uma cópia da última mensagem e um resumo do assistente. Com a conversa dele na lixeira (e nenhuma outra
// aberta), o que ele escreveu não aparece em lugar nenhum: o Radar deixa o contato de fora, e as listas mostram só o nome.
/** O contato como as listas o mostram, quando a conversa dele não está visível. */
export const semOQueEscreveu = (lead) => ({ ...lead, mensagem: null, resumo: null, wa_contato_id: null });
/** Condição SQL: o contato (apelido da tabela) não tem conversa, ou tem alguma fora da lixeira. */
export const conversaVisivel = (l) => `(${l}.wa_contato_id IS NULL OR EXISTS (SELECT 1 FROM wa_conversas vis WHERE (vis.id = ${l}.wa_contato_id OR vis.lead_id = ${l}.id) AND vis.excluida_em IS NULL))`;
