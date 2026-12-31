-- Desfaz a migração 841 (QR Code nos números extras da Organização), para voltar à versão anterior do Rito. Antes, desative em
-- Números os extras por QR Code, para saírem dos celulares. A regra nova do banco fica (a versão anterior funciona com ela, e
-- há números desativados que não caberiam na antiga): o roteiro só tira o registro da migração, para os roteiros mais antigos
-- poderem rodar. Explicação: api/README.md, "Voltar atrás dos números extras por QR".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-841.sql
-- É tudo ou nada. Nenhum número, conversa nem mensagem muda.
BEGIN;

DO $$
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '841_wa_qr_extras.sql') THEN
    RAISE EXCEPTION 'A migração 841 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '841_wa_qr_extras.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 841 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM wa_numeros WHERE provedor = 'baileys' AND funcao <> 'pessoal' AND ativo) THEN
    RAISE EXCEPTION 'Desative antes os números extras por QR Code (em Números), para saírem dos celulares. Nada foi mudado.';
  END IF;
END $$;

DELETE FROM schema_migracoes WHERE versao = '841_wa_qr_extras.sql';
COMMIT;
