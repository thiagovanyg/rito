-- Desfaz as migrações 839 (conversas fixadas) e 840 (fotos dos contatos). Para voltar à versão anterior do Rito basta trocar o
-- código; este roteiro é RECOMENDADO junto, porque a versão anterior não conhece a tabela das fotos e não as apagaria num pedido
-- da LGPD. Explicação: api/README.md, "Voltar atrás da etapa 6 (migrações 839 e 840)".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-840.sql
-- É tudo ou nada. Perde-se quem tinha fixado cada conversa e as fotos guardadas (a versão nova busca de novo). Nenhuma conversa
-- nem mensagem muda.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '840_wa_fotos.sql') THEN
    RAISE EXCEPTION 'A migração 840 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '840_wa_fotos.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 840 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
END $$;

DROP TABLE wa_fotos;
DROP TABLE wa_fixadas;

DELETE FROM schema_migracoes WHERE versao IN ('839_wa_fixadas.sql', '840_wa_fotos.sql');
COMMIT;
