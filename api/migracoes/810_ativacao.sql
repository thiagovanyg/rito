-- E10 (Ativação repensada): contrato assinado leva o cartão do CRM para a Ativação sozinho, cadastra cliente e caso
-- a partir dos dados do cartão e pede os documentos certos para o tipo de ação.

-- Um registro por escritório: de onde ler os dados do cliente no cartão e a lista de documentos de cada tipo de ação.
CREATE TABLE IF NOT EXISTS ativacao_config (
  conta_id         integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  campo_cpf        text NOT NULL DEFAULT 'cpf',
  campo_email      text,
  campo_telefone   text NOT NULL DEFAULT 'whatsapp',
  campo_tipo_acao  text,                                  -- campo do cartão com o tipo de ação (ex.: Trabalhista)
  campo_documentos text,                                  -- campo de texto do cartão que recebe a lista pedida (opcional)
  listas           jsonb NOT NULL DEFAULT '{}'::jsonb,    -- { "Trabalhista": ["RG", "CTPS"], "*": ["RG", "CPF"] }
  atualizado_em    timestamptz NOT NULL DEFAULT now()
);

-- Documentos pedidos ao cliente, por cartão: o que falta e o que já chegou.
CREATE TABLE IF NOT EXISTS card_documentos_pedidos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id     integer NOT NULL,
  nome        text NOT NULL,
  recebido    boolean NOT NULL DEFAULT false,
  arquivo_id  integer,
  recebido_em timestamptz,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, card_id, nome),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, arquivo_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE SET NULL (arquivo_id)
);
CREATE INDEX IF NOT EXISTS card_documentos_pedidos_card ON card_documentos_pedidos (conta_id, card_id);

DO $$
BEGIN
  ALTER TABLE ativacao_config ENABLE ROW LEVEL SECURITY;
  ALTER TABLE ativacao_config FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ativacao_config' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON ativacao_config USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
  -- os pedidos seguem a visibilidade do cartão (processo restrito)
  ALTER TABLE card_documentos_pedidos ENABLE ROW LEVEL SECURITY;
  ALTER TABLE card_documentos_pedidos FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'card_documentos_pedidos' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON card_documentos_pedidos
      USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = card_documentos_pedidos.card_id))
      WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = card_documentos_pedidos.card_id));
  END IF;
END $$;
