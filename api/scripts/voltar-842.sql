-- Desfaz a migração 842 (destino dos contatos novos por número), para voltar à versão anterior do Rito. O que foi configurado
-- em cada número se perde e todos voltam a usar o destino geral. Cartões, conversas e números não mudam.
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-842.sql
-- É tudo ou nada.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '842_wa_destino_numero.sql') THEN
    RAISE EXCEPTION 'A migração 842 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '842_wa_destino_numero.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 842 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
END $$;

ALTER TABLE wa_numeros DROP CONSTRAINT IF EXISTS wa_numeros_destino_check;
ALTER TABLE wa_numeros DROP COLUMN IF EXISTS destino_fluxo_id;
ALTER TABLE wa_numeros DROP COLUMN IF EXISTS destino_fase_id;
ALTER TABLE wa_numeros DROP COLUMN IF EXISTS destino_auto;

DELETE FROM schema_migracoes WHERE versao = '842_wa_destino_numero.sql';
COMMIT;
