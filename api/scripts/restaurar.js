// npm run restaurar -- caminho/do/arquivo.ritobkp [pasta com as cópias do WhatsApp; padrão: whatsapp/, ao lado do arquivo]
import path from 'node:path';
import { restaurarBackup } from '../src/backup.js';

try {
  if (!process.argv[2]) throw new Error('Informe o arquivo: npm run restaurar -- backups/arquivo.ritobkp');
  const r = await restaurarBackup({ url: process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL, origem: path.resolve(process.argv[2]), senha: process.env.RITO_CHAVE_BACKUP,
    ...(process.argv[3] && { cofreMidias: path.resolve(process.argv[3]) }) });
  console.log(`Restaurado. ${r.total} documento(s) conferido(s).`);
  console.log(`Arquivos do WhatsApp: ${r.midias.restauradas} de ${r.midias.total} trazido(s) de volta.`);
  if (r.problemas.length) {
    console.error(`ATENÇÃO, há arquivos com problema:\n- ${r.problemas.join('\n- ')}`);
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`Restauração não feita: ${e.message}`);
  process.exitCode = 1;
}
