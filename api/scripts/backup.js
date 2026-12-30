// npm run backup [-- caminho/do/arquivo.ritobkp]
import path from 'node:path';
import { criarBackup } from '../src/backup.js';

const agora = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
const destino = path.resolve(process.argv[2] || path.join('backups', `rito-${agora}.ritobkp`));

try {
  const r = await criarBackup({ url: process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL, destino, senha: process.env.RITO_CHAVE_BACKUP });
  console.log(`Backup gravado em ${r.destino} (${r.total} documento(s) conferido(s)).`);
  console.log(`Arquivos do WhatsApp: ${r.midias.total} registrado(s), ${r.midias.novas} cópia(s) nova(s), ${r.midias.retiradas} retirada(s) por exclusão.`);
  if (r.problemas.length) {
    console.error(`ATENÇÃO, o backup foi gravado, mas há arquivos com problema:\n- ${r.problemas.join('\n- ')}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`Backup não feito: ${e.message}`);
  process.exitCode = 1;
}
