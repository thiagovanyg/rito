-- Desfaz a migração 838 (várias conexões por QR Code). Quase nunca é preciso: para voltar à versão anterior do Rito basta trocar o
-- código, que ignora os números pessoais por QR. Este roteiro só serve para voltar AINDA MAIS (ele vem antes do
-- scripts/voltar-837.sql). Explicação: api/README.md, "Voltar atrás da etapa 5 (migração 838)".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-838.sql
-- É tudo ou nada: se há número por QR ainda ativo, ele para sem mudar nada (desative pela tela, para o Rito sair do celular da pessoa).
-- Perde-se o limite de pessoais e o telefone que cada pessoal usava. O número desativado fica como "simulador", desativado, e as
-- conversas continuam só da pessoa.
BEGIN;

DO $$
DECLARE n bigint;
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '838_wa_varias_sessoes_qr.sql') THEN
    RAISE EXCEPTION 'A migração 838 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '838_wa_varias_sessoes_qr.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 838 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
  LOCK TABLE wa_numeros, wa_conexoes IN ACCESS EXCLUSIVE MODE;
  SELECT count(*) INTO n FROM wa_numeros WHERE provedor = 'baileys' AND ativo;
  IF n > 0 THEN
    RAISE EXCEPTION '% número(s) pessoal(is) por QR Code ainda ativo(s). Desative pela tela antes. Nada foi mudado.', n;
  END IF;
END $$;

UPDATE wa_numeros SET provedor = 'simulador', conectado = false WHERE provedor = 'baileys';
ALTER TABLE wa_numeros DROP COLUMN situacao, DROP COLUMN ultimo_erro, DROP COLUMN conectado_em, DROP COLUMN telefone_conectado;
ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_provedor_check;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_provedor_check
  CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi', 'conexao') AND (provedor = 'conexao') = principal);
ALTER TABLE wa_conexoes DROP COLUMN max_pessoais_qr;

DELETE FROM schema_migracoes WHERE versao = '838_wa_varias_sessoes_qr.sql';
COMMIT;
