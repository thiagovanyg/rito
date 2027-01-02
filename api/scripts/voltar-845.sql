-- Desfaz a migração 845 (ritmo das respostas automáticas), para voltar à versão anterior do Rito.
-- Conversas, mensagens e configurações não mudam. Quem estava esperando uma resposta automática nesta hora vai para a fila da equipe.
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-845.sql
-- É tudo ou nada.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '845_wa_ritmo.sql') THEN
    RAISE EXCEPTION 'A migração 845 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '845_wa_ritmo.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 845 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
END $$;

UPDATE wa_conversas c SET aguardando_equipe_desde = COALESCE(c.aguardando_equipe_desde, now()), com_assistente = false
  FROM wa_esperas e WHERE e.conta_id = c.conta_id AND e.conversa_id = c.id AND e.situacao IN ('esperando', 'enviando') AND c.excluida_em IS NULL;
DROP TABLE IF EXISTS wa_esperas;

DELETE FROM schema_migracoes WHERE versao = '845_wa_ritmo.sql';
COMMIT;
