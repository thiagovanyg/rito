-- Desfaz a migração 835 (conversa por número), para voltar à versão anterior do Rito.
-- Como usar, o que se perde e quando NÃO usar: api/README.md, "Voltar atrás da etapa 2 (migração 835)".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-835.sql
-- É tudo ou nada: se algum contato já tem conversa em dois números, ou uma mensagem está nos dois lados, a versão anterior não
-- consegue guardar isso. O script para sem mudar nada, e a volta tem de ser pelo backup de antes da atualização.
BEGIN;

DO $$
DECLARE n bigint;
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '835_wa_conversa_por_numero.sql') THEN
    RAISE EXCEPTION 'A migração 835 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '835_wa_conversa_por_numero.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 835 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
  LOCK TABLE wa_conversas, wa_mensagens, wa_numeros IN ACCESS EXCLUSIVE MODE;
  SELECT count(*) INTO n FROM (SELECT 1 FROM wa_conversas GROUP BY conta_id, jid HAVING count(*) > 1) x;
  IF n > 0 THEN
    RAISE EXCEPTION '% contato(s) têm conversa em mais de um número: a versão anterior não guarda isso. Volte pelo backup. Nada foi mudado.', n;
  END IF;
  SELECT count(*) INTO n FROM (SELECT 1 FROM wa_mensagens WHERE wa_id IS NOT NULL GROUP BY conta_id, wa_id HAVING count(*) > 1) x;
  IF n > 0 THEN
    RAISE EXCEPTION '% mensagem(ns) estão gravadas em dois números: a versão anterior não guarda isso. Volte pelo backup. Nada foi mudado.', n;
  END IF;
END $$;

DROP INDEX wa_mensagens_wa_id;
CREATE UNIQUE INDEX wa_mensagens_wa_id ON wa_mensagens (conta_id, wa_id) WHERE wa_id IS NOT NULL;

ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_com_numero;
UPDATE wa_conversas c SET numero_id = NULL FROM wa_numeros n WHERE n.conta_id = c.conta_id AND n.id = c.numero_id AND n.principal;
DROP INDEX wa_conversas_contato;
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_conta_id_jid_key UNIQUE (conta_id, jid);
ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_numero_fk;
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_numero_fk
  FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE SET NULL (numero_id);

DELETE FROM wa_numeros WHERE principal;
DROP INDEX wa_numeros_um_principal;
ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_principal_check;
ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_provedor_check;
ALTER TABLE wa_numeros DROP COLUMN principal;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_provedor_check CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi'));

DELETE FROM schema_migracoes WHERE versao = '835_wa_conversa_por_numero.sql';
COMMIT;
