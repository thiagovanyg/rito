// Número pessoal (wa_numeros.funcao = 'pessoal'): as conversas dele são só da pessoa que o usa (wa_numeros.usuario_id).
// Quem esconde é o banco (migração 836): para qualquer outra pessoa, inclusive o dono do escritório, a conversa não existe.
// Aqui fica a mesma regra para o código que precisa dizer "não" com clareza, ou que roda como rotina do servidor (que vê tudo).
import { linha } from './db.js';
import { falha } from './http.js';

/** O número é pessoal? Devolve { usuario_id } (null = ninguém definido) ou null se não for. Chamar dentro do escritório. */
export async function numeroPessoal(numeroId) {
  return numeroId ? linha("SELECT usuario_id FROM wa_numeros WHERE id = $1 AND funcao = 'pessoal'", [numeroId]) : null;
}

/** Número extra por QR Code (nem a Organização): nada sai sozinho por ele. Vale para o pessoal também. Dentro do escritório. */
export async function soPelaPessoa(numeroId) {
  return !!numeroId && !!(await linha("SELECT 1 FROM wa_numeros WHERE id = $1 AND provedor = 'baileys' AND NOT principal", [numeroId]));
}

/** Conversa de número pessoal: só a própria pessoa segue. As outras recebem a mesma resposta de uma conversa que não existe. */
export async function exigirPessoaDoNumero(conv, usuarioId) {
  const n = await numeroPessoal(conv.numero_id);
  if (n && (!usuarioId || n.usuario_id !== usuarioId)) falha(404, 'Conversa não encontrada.');
}

/** Condição SQL: a conversa (apelido da tabela) NÃO é de número pessoal */
export const naoPessoal = (c) => `NOT EXISTS (SELECT 1 FROM wa_numeros np WHERE np.id = ${c}.numero_id AND np.funcao = 'pessoal')`;
