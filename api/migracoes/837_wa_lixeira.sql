-- WhatsApp, etapa 4: excluir conversa.
--  • Lixeira: a conversa excluída fica 30 dias guardada (excluida_em, excluida_por) e some para TODAS as pessoas, com tudo o que
--    pende dela (mensagens, edições, arquivos, notas, triagem, fila do Drive). Quem esconde é o banco, na mesma regra da 836:
--    só aparece quando o código diz que está mexendo na lixeira (app.lixeira, src/db.js comLixeira), e mesmo assim cada um só
--    alcança o que já podia ver (a de número pessoal continua sendo só da pessoa dele).
--  • A versão anterior do Rito não conhece app.lixeira: com ela no ar, as excluídas continuam escondidas (api/README.md, "Voltar atrás").
--  • Mensagem do contato que o Rito ainda não tinha tira a conversa da lixeira, mesmo escrita ANTES da exclusão (a conexão tinha
--    caído, e quem excluiu não a viu): decisão do escritório, para nenhum recado se perder. É um gatilho, para valer também na
--    versão anterior. A da equipe (celular) só tira se foi escrita depois da exclusão.
--  • exclusao_*: exclusão pedida, esperando o histórico ser gravado no cartão. Até lá a conversa continua na lista.
--    exclusao_ate_mensagem: a última que existia no pedido; se entrar outra, com qualquer hora, a pessoa ainda não a viu e nada é excluído.
--  • wa_conversas_apagadas: sobra da conversa apagada de vez, sem nome, telefone nem conteúdo (só códigos para comparar).
--    Impede que mensagem antiga recrie a conversa, que o contato vire outro lead e que receba a saudação de novo.
--  • wa_ignorados: contatos que a pessoa mandou ignorar, por número. Guarda quantas mensagens chegaram e a data da última, sem texto.

ALTER TABLE wa_conversas ADD COLUMN excluida_em timestamptz;
ALTER TABLE wa_conversas ADD COLUMN excluida_por integer;
ALTER TABLE wa_conversas ADD COLUMN exclusao_pedida_em timestamptz;
ALTER TABLE wa_conversas ADD COLUMN exclusao_pedida_por integer;
ALTER TABLE wa_conversas ADD COLUMN exclusao_ate_mensagem integer;
ALTER TABLE wa_conversas ADD COLUMN exclusao_tentar_em timestamptz;
ALTER TABLE wa_conversas ADD COLUMN exclusao_aviso text;
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_excluida_por_fk FOREIGN KEY (conta_id, excluida_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (excluida_por);
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_exclusao_pedida_por_fk FOREIGN KEY (conta_id, exclusao_pedida_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (exclusao_pedida_por);
CREATE INDEX wa_conversas_lixeira ON wa_conversas (conta_id, excluida_em) WHERE excluida_em IS NOT NULL;
CREATE INDEX wa_conversas_exclusao_pedida ON wa_conversas (conta_id, exclusao_pedida_em) WHERE exclusao_pedida_em IS NOT NULL;

CREATE FUNCTION lixeira_aberta() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.lixeira', true), '') = 'on' $$;

-- A rotina do servidor continua vendo tudo: sem isso, a mensagem que chega para uma conversa excluída seria recusada pelo banco.
ALTER POLICY isolamento ON wa_conversas
  USING (conta_id = conta_atual() AND (rotina_do_servidor() OR ((excluida_em IS NULL OR lixeira_aberta()) AND (numero_id IS NULL
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())))))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor() OR ((excluida_em IS NULL OR lixeira_aberta()) AND (numero_id IS NULL
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())))));

-- "número com conversas não vira pessoal" (836) conta também as que estão na lixeira
CREATE OR REPLACE FUNCTION wa_numero_pessoal_travas() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE antes text := coalesce(current_setting('app.lixeira', true), ''); tem boolean;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.funcao = 'pessoal' AND NEW.funcao <> 'pessoal' THEN
      RAISE EXCEPTION 'Número pessoal não deixa de ser pessoal: as conversas dele apareceriam para a equipe.' USING ERRCODE = 'check_violation';
    END IF;
    -- só pode ficar SEM pessoa (cadastro apagado)
    IF OLD.funcao = 'pessoal' AND NEW.usuario_id IS NOT NULL AND NEW.usuario_id IS DISTINCT FROM OLD.usuario_id THEN
      RAISE EXCEPTION 'Número pessoal não muda de pessoa: as conversas dele apareceriam para outra.' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.funcao <> 'pessoal' AND NEW.funcao = 'pessoal' THEN
      PERFORM set_config('app.lixeira', 'on', false);
      tem := EXISTS (SELECT 1 FROM wa_conversas c WHERE c.conta_id = NEW.conta_id AND c.numero_id = NEW.id);
      PERFORM set_config('app.lixeira', antes, false);
    END IF;
    IF tem THEN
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

-- A repetida não chega aqui: o código a recusa pelo wa_id antes de gravar. A hora que vem do WhatsApp não tem fração de segundo:
-- a da equipe no mesmo segundo da exclusão conta como nova.
CREATE FUNCTION wa_mensagem_tira_da_lixeira() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE wa_conversas SET excluida_em = NULL, excluida_por = NULL
    WHERE conta_id = NEW.conta_id AND id = NEW.conversa_id AND excluida_em IS NOT NULL
      AND (NEW.direcao = 'entrada' OR NEW.criado_em >= date_trunc('second', excluida_em));
  RETURN NULL;
END $$;
CREATE TRIGGER wa_mensagem_tira_da_lixeira AFTER INSERT ON wa_mensagens FOR EACH ROW EXECUTE FUNCTION wa_mensagem_tira_da_lixeira();

CREATE TABLE wa_conversas_apagadas (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_id    integer,                               -- por qual número do escritório era (nulo: Instagram)
  contato_jid  text NOT NULL,                         -- códigos do contato (sha256), em vez do endereço e do telefone
  contato_fone text,
  lead_id      integer,                               -- o contato do escritório continua sendo o mesmo quando ele voltar
  ultima_em    timestamptz,                           -- hora da última mensagem: a saudação só se repete depois de 30 dias parada
  mensagens    text[] NOT NULL DEFAULT '{}',          -- códigos das mensagens dos últimos 31 dias: repetida pelo provedor não volta
  excluida_em  timestamptz NOT NULL,
  apagada_em   timestamptz NOT NULL DEFAULT now(),
  arquivos     text[] NOT NULL DEFAULT '{}',          -- arquivos que ainda faltam tirar do disco
  FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id)
);
CREATE INDEX wa_conversas_apagadas_jid ON wa_conversas_apagadas (conta_id, contato_jid);
CREATE INDEX wa_conversas_apagadas_fone ON wa_conversas_apagadas (conta_id, contato_fone) WHERE contato_fone IS NOT NULL;

CREATE TABLE wa_ignorados (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_id   integer NOT NULL,
  jid         text NOT NULL,
  numero      text,
  nome        text,
  mensagens   integer NOT NULL DEFAULT 0,
  ultima_em   timestamptz,
  criado_por  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, numero_id, jid),
  FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_conversas_apagadas', 'wa_ignorados'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
-- as apagadas são só para o servidor decidir; ninguém consulta
CREATE POLICY isolamento ON wa_conversas_apagadas
  USING (conta_id = conta_atual() AND rotina_do_servidor()) WITH CHECK (conta_id = conta_atual() AND rotina_do_servidor());
-- os ignorados do número pessoal, só a pessoa dele (mesma regra da 836)
CREATE POLICY isolamento ON wa_ignorados
  USING (conta_id = conta_atual() AND (rotina_do_servidor()
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor()
    OR numero_id IN (SELECT n.id FROM wa_numeros n WHERE n.funcao <> 'pessoal' OR n.usuario_id = usuario_atual())));
