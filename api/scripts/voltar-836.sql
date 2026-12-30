-- Desfaz a migração 836 (privacidade do número pessoal). Quase nunca é preciso: para voltar à versão anterior do Rito basta
-- trocar o código, e o banco continua escondendo as conversas do número pessoal. Este roteiro só serve para voltar AINDA MAIS
-- (ele vem antes do scripts/voltar-835.sql). Explicação: api/README.md, "Voltar atrás da etapa 3 (migração 836)".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-836.sql
-- É tudo ou nada: se há conversa em número pessoal, desfazer a mostraria para o escritório inteiro. O script para sem mudar nada.
BEGIN;

DO $$
DECLARE n bigint; t text;
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '836_wa_privacidade_pessoal.sql') THEN
    RAISE EXCEPTION 'A migração 836 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '836_wa_privacidade_pessoal.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 836 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
  LOCK TABLE wa_numeros, wa_conversas IN ACCESS EXCLUSIVE MODE;
  SELECT count(*) INTO n FROM wa_conversas c JOIN wa_numeros x ON x.conta_id = c.conta_id AND x.id = c.numero_id WHERE x.funcao = 'pessoal';
  IF n > 0 THEN
    RAISE EXCEPTION '% conversa(s) de número pessoal apareceriam para o escritório inteiro. Nada foi mudado.', n;
  END IF;
  FOREACH t IN ARRAY ARRAY['wa_conversas', 'wa_mensagens', 'wa_midias', 'wa_notas_internas', 'triagens', 'wa_mensagens_edicoes', 'wa_mensagens_chaves', 'drive_fila'] LOOP
    EXECUTE format('ALTER POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

DROP TRIGGER wa_numero_pessoal_travas ON wa_numeros;
DROP FUNCTION wa_numero_pessoal_travas();
DROP FUNCTION rotina_do_servidor();
ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_pessoa_check;
ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_usuario_fk;
ALTER TABLE wa_numeros DROP COLUMN usuario_id;

DELETE FROM schema_migracoes WHERE versao = '836_wa_privacidade_pessoal.sql';
COMMIT;
