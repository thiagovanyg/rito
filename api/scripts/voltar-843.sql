-- Desfaz a migração 843 (relato da conversa), para voltar à versão anterior do Rito.
-- ATENÇÃO: os relatos (rascunhos e aprovados), os apontamentos da equipe e o registro de gastos com a IA são APAGADOS. Os documentos
-- que já foram para "Arquivos" do cartão continuam lá. Cartões, conversas e os outros agentes não mudam; os agentes que montam
-- relato são desligados e arquivados, porque a versão anterior não sabe o que fazer com eles.
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-843.sql
-- É tudo ou nada.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '843_wa_relato.sql') THEN
    RAISE EXCEPTION 'A migração 843 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '843_wa_relato.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 843 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
END $$;

UPDATE agentes a SET ativo = false, arquivado = true FROM agentes_versoes v
  WHERE v.conta_id = a.conta_id AND v.agente_id = a.id AND v.versao = a.versao_atual AND v.config->>'tarefa' = 'relato_conversa';
DROP TABLE IF EXISTS relatos_privado;
DROP TABLE IF EXISTS relatos;
DROP TABLE IF EXISTS relato_analises;
DROP TABLE IF EXISTS ia_gastos;
DROP TABLE IF EXISTS ia_limites;

DELETE FROM schema_migracoes WHERE versao = '843_wa_relato.sql';
COMMIT;
