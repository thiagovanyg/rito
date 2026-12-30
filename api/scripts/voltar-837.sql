-- Desfaz a migração 837 (excluir conversa, lixeira e contatos ignorados). Quase nunca é preciso: para voltar à versão anterior do
-- Rito basta trocar o código, e o banco continua escondendo as conversas excluídas. Este roteiro só serve para voltar AINDA MAIS
-- (ele vem antes do scripts/voltar-836.sql). Explicação: api/README.md, "Voltar atrás da etapa 4 (migração 837)".
-- Rode com o Rito PARADO e backup feito, com o usuário do banco que roda as migrações (BYPASSRLS):
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/voltar-837.sql
-- É tudo ou nada: se há conversa na lixeira, desfazer a mostraria de novo para a equipe. O script para sem mudar nada.
-- Perde-se a lista de contatos ignorados (as mensagens deles voltam a entrar) e a marca das conversas já apagadas.
BEGIN;

DO $$
DECLARE n bigint; regra text := 'conta_id = conta_atual() AND (rotina_do_servidor() OR numero_id IS NULL
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> ''pessoal'' OR n.usuario_id = usuario_atual()))';
BEGIN
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Rode com o usuário das migrações (BYPASSRLS). Nada foi mudado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migracoes WHERE versao = '837_wa_lixeira.sql') THEN
    RAISE EXCEPTION 'A migração 837 não está aplicada neste banco. Nada foi mudado.';
  END IF;
  IF EXISTS (SELECT 1 FROM schema_migracoes WHERE versao > '837_wa_lixeira.sql') THEN
    RAISE EXCEPTION 'Há migração mais nova que a 837 aplicada: desfaça a mais nova primeiro. Nada foi mudado.';
  END IF;
  LOCK TABLE wa_numeros, wa_conversas, wa_mensagens, wa_conversas_apagadas IN ACCESS EXCLUSIVE MODE;
  SELECT count(*) INTO n FROM wa_conversas WHERE excluida_em IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION '% conversa(s) da lixeira voltariam a aparecer. Restaure ou apague de vez pela tela da Lixeira antes. Nada foi mudado.', n;
  END IF;
  SELECT count(*) INTO n FROM wa_conversas_apagadas WHERE arquivos <> '{}';
  IF n > 0 THEN
    RAISE EXCEPTION '% conversa(s) apagada(s) ainda têm arquivo no disco: ligue o Rito novo por alguns minutos para ele terminar. Nada foi mudado.', n;
  END IF;
  EXECUTE format('ALTER POLICY isolamento ON wa_conversas USING (%s) WITH CHECK (%s)', regra, regra);
END $$;

DROP TRIGGER wa_mensagem_tira_da_lixeira ON wa_mensagens;
DROP FUNCTION wa_mensagem_tira_da_lixeira();
DROP TABLE wa_ignorados;
DROP TABLE wa_conversas_apagadas;
DROP FUNCTION lixeira_aberta();
ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_excluida_por_fk;
ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_exclusao_pedida_por_fk;
ALTER TABLE wa_conversas DROP COLUMN excluida_em, DROP COLUMN excluida_por, DROP COLUMN exclusao_pedida_em, DROP COLUMN exclusao_pedida_por,
  DROP COLUMN exclusao_ate_mensagem, DROP COLUMN exclusao_tentar_em, DROP COLUMN exclusao_aviso;

-- a função de antes (836)
CREATE OR REPLACE FUNCTION wa_numero_pessoal_travas() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.funcao = 'pessoal' AND NEW.funcao <> 'pessoal' THEN
      RAISE EXCEPTION 'Número pessoal não deixa de ser pessoal: as conversas dele apareceriam para a equipe.' USING ERRCODE = 'check_violation';
    END IF;
    -- só pode ficar SEM pessoa (cadastro apagado)
    IF OLD.funcao = 'pessoal' AND NEW.usuario_id IS NOT NULL AND NEW.usuario_id IS DISTINCT FROM OLD.usuario_id THEN
      RAISE EXCEPTION 'Número pessoal não muda de pessoa: as conversas dele apareceriam para outra.' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.funcao <> 'pessoal' AND NEW.funcao = 'pessoal' AND EXISTS (SELECT 1 FROM wa_conversas c WHERE c.conta_id = NEW.conta_id AND c.numero_id = NEW.id) THEN
      RAISE EXCEPTION 'Número que já tem conversas não vira pessoal: elas sumiriam para a equipe.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- ninguém cadastra número pessoal em nome de outra pessoa
  IF NEW.usuario_id IS NOT NULL AND usuario_atual() IS NOT NULL AND NEW.usuario_id <> usuario_atual()
    AND (TG_OP = 'INSERT' OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id) THEN
    RAISE EXCEPTION 'O número pessoal é cadastrado pela própria pessoa.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DELETE FROM schema_migracoes WHERE versao = '837_wa_lixeira.sql';
COMMIT;
