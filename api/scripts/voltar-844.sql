-- Desfaz a migração 844 (usar o relato na petição), para voltar à versão anterior do Rito.
-- As peças já geradas continuam onde estão, ligadas ao cartão; perde-se só o registro dos pedidos e de qual versão do relato cada
-- peça nasceu. Relatos, apontamentos, agentes e gastos não mudam.
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-844.sql
-- É tudo ou nada.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '844_wa_relato_peticao.sql') THEN
    RAISE EXCEPTION 'A migração 844 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '844_wa_relato_peticao.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 844 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
END $$;

DROP TABLE IF EXISTS relato_peticoes;
ALTER TABLE pecas DROP COLUMN IF EXISTS relato_id, DROP COLUMN IF EXISTS relato_versao;
ALTER TABLE ia_gastos DROP COLUMN IF EXISTS peticao_id;

DELETE FROM schema_migracoes WHERE versao = '844_wa_relato_peticao.sql';
COMMIT;
