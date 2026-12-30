-- WhatsApp, etapa 3: privacidade do número pessoal.
--  • Todo número pessoal tem DONO DO APARELHO: a pessoa da equipe que o usa (wa_numeros.usuario_id).
--  • A conversa de número pessoal, e tudo o que pende dela (mensagens, edições, arquivos, notas, triagem, fila do Drive), só
--    aparece para essa pessoa e para as rotinas do servidor. Nem o dono do escritório vê. Quem garante é o banco: mesmo que
--    uma rota esqueça de conferir, a linha não vem.
--  • Número pessoal sem pessoa definida (os cadastrados antes desta migração) não aparece para ninguém.
--  • Número pessoal não muda de pessoa nem deixa de ser pessoal, e número com conversa não vira pessoal: senão as conversas
--    antigas mudariam de mãos.
-- Para voltar atrás basta trocar o código: a versão anterior funciona com este banco, que continua escondendo as conversas.
-- scripts/voltar-836.sql só é preciso para voltar ainda mais (api/README.md).

ALTER TABLE wa_numeros ADD COLUMN usuario_id integer;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_usuario_fk FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id);
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_pessoa_check CHECK (usuario_id IS NULL OR funcao = 'pessoal');

-- Rotina do servidor: sessão sem usuário que disse ver tudo (src/db.js). Conexão que não passou por comConta não é rotina.
CREATE FUNCTION rotina_do_servidor() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT usuario_atual() IS NULL AND ve_todos_processos() $$;

-- A regra diz quem VÊ, não quem deixa de ver: conversa sem número (Instagram), de número que não é pessoal, ou do próprio.
ALTER POLICY isolamento ON wa_conversas
  USING (conta_id = conta_atual() AND (rotina_do_servidor() OR numero_id IS NULL
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor() OR numero_id IS NULL
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())));

-- O que pende da conversa segue a conversa (a consulta de dentro passa pela regra acima)
DO $$
DECLARE t text; regra text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_mensagens', 'wa_midias', 'wa_notas_internas', 'triagens'] LOOP
    regra := format('conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = %I.conversa_id))', t);
    EXECUTE format('ALTER POLICY isolamento ON %I USING (%s) WITH CHECK (%s)', t, regra, regra);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['wa_mensagens_edicoes', 'wa_mensagens_chaves'] LOOP
    regra := format('conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_mensagens m WHERE m.id = %I.mensagem_id))', t);
    EXECUTE format('ALTER POLICY isolamento ON %I USING (%s) WITH CHECK (%s)', t, regra, regra);
  END LOOP;
END $$;
ALTER POLICY isolamento ON drive_fila
  USING (conta_id = conta_atual() AND (rotina_do_servidor() OR conversa_id IS NULL OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = drive_fila.conversa_id)))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor() OR conversa_id IS NULL OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = drive_fila.conversa_id)));

-- As travas do número pessoal valem também para a rotina do servidor e para a versão anterior do Rito
CREATE FUNCTION wa_numero_pessoal_travas() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER wa_numero_pessoal_travas BEFORE INSERT OR UPDATE OF funcao, usuario_id ON wa_numeros
  FOR EACH ROW EXECUTE FUNCTION wa_numero_pessoal_travas();

-- Conversas pessoais que já existam saem da esteira do escritório: sem lead, sem equipe e sem responsável
UPDATE wa_conversas c SET lead_id = NULL, setor_id = NULL, responsavel_id = NULL, responsavel_desde = NULL, aguardando_equipe_desde = NULL
FROM wa_numeros n WHERE n.conta_id = c.conta_id AND n.id = c.numero_id AND n.funcao = 'pessoal';
DELETE FROM wa_numero_setores ns USING wa_numeros n WHERE n.conta_id = ns.conta_id AND n.id = ns.numero_id AND n.funcao = 'pessoal';
