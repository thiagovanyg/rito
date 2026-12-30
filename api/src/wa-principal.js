// A "Organização": o número principal do escritório na lista de números (wa_numeros.principal, migração 835).
// A linha não tem provedor nem credencial próprios (provedor 'conexao'): a conexão é a de wa_conexoes e a sessão do QR fica
// na pasta conta-<id> (src/whatsapp.js). Tudo aqui roda dentro do escritório (comConta).
import { linha } from './db.js';

/** O número principal, em SQL (a RLS já limita ao escritório). */
export const SQL_PRINCIPAL = '(SELECT id FROM wa_numeros WHERE principal)';

/** Id da Organização, ou null se o escritório ainda não usou o número principal. */
export const idPrincipal = async () => (await linha('SELECT id FROM wa_numeros WHERE principal'))?.id ?? null;

/** Este número é a Organização? */
export const ehPrincipal = async (numeroId) => !!(await linha('SELECT 1 FROM wa_numeros WHERE id = $1 AND principal', [numeroId]));

/** Id da Organização, criada no primeiro uso. Duas chamadas juntas não criam duas (índice wa_numeros_um_principal). */
export async function garantirPrincipal() {
  let id = await idPrincipal();
  // o escritório pode já ter um número com este nome (o nome é único): tenta o seguinte
  for (const nome of ['Organização', 'Organização (principal)', `Organização (principal) ${Date.now()}`]) {
    if (id) break;
    id = (await linha(`INSERT INTO wa_numeros (nome, provedor, principal) VALUES ($1, 'conexao', true) ON CONFLICT DO NOTHING RETURNING id`, [nome]))?.id ?? await idPrincipal();
  }
  return id;
}
