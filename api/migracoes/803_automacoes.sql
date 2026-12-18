-- Automações dos quadros (E05 do plano): "Quando acontecer X, se Y, então faça Z".
-- A própria tabela de execuções é a fila: o que está 'pendente' ou 'aguardando' roda quando rodar_em chega.

CREATE TABLE IF NOT EXISTS automacoes (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id         integer NOT NULL,
  nome             text NOT NULL,
  descricao        text,
  ativa            boolean NOT NULL DEFAULT false,
  gatilho          jsonb NOT NULL,
  condicoes        jsonb NOT NULL DEFAULT '{"modo":"todas","itens":[]}'::jsonb,
  acoes            jsonb NOT NULL DEFAULT '[]'::jsonb,
  segredo_cifrado  text,          -- assina os avisos enviados a outros sistemas (ação "chamar webhook")
  criado_por       integer,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  atualizado_em    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, fluxo_id) REFERENCES fluxos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS automacoes_por_fluxo ON automacoes (conta_id, fluxo_id);

CREATE TABLE IF NOT EXISTS automacao_execucoes (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  automacao_id   integer NOT NULL,
  card_id        integer,
  -- só identificadores (nunca texto de mensagem ou dados do cliente)
  evento         jsonb NOT NULL DEFAULT '{}'::jsonb,
  acoes          jsonb NOT NULL DEFAULT '[]'::jsonb,   -- cópia: editar a automação não muda o que já está na fila
  alvo           text NOT NULL,                        -- cartão ou conversa (trava contra repetição)
  chave          text,                                 -- impede disparar duas vezes o mesmo prazo/agendamento
  nivel          integer NOT NULL DEFAULT 1,           -- quantas automações em cadeia
  situacao       text NOT NULL DEFAULT 'pendente'
                   CHECK (situacao IN ('pendente', 'aguardando', 'rodando', 'ok', 'erro', 'ignorada')),
  proximo_passo  integer NOT NULL DEFAULT 0,
  passos         jsonb NOT NULL DEFAULT '[]'::jsonb,
  erro           text,
  rodar_em       timestamptz NOT NULL DEFAULT now(),
  reservado_em   timestamptz,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  terminou_em    timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, automacao_id) REFERENCES automacoes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS automacao_execucoes_fila ON automacao_execucoes (conta_id, rodar_em)
  WHERE situacao IN ('pendente', 'aguardando', 'rodando');
CREATE INDEX IF NOT EXISTS automacao_execucoes_alvo ON automacao_execucoes (conta_id, automacao_id, alvo, criado_em);
CREATE UNIQUE INDEX IF NOT EXISTS automacao_execucoes_chave ON automacao_execucoes (conta_id, automacao_id, chave)
  WHERE chave IS NOT NULL;

-- endereço de entrada (webhook recebido): sem RLS, como wa_numero_rotas, para achar o escritório pelo SHA-256 do token
CREATE TABLE IF NOT EXISTS automacao_entradas (
  token_hash    text PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  automacao_id  integer NOT NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, automacao_id),
  FOREIGN KEY (conta_id, automacao_id) REFERENCES automacoes (conta_id, id) ON DELETE CASCADE
);

-- código do contato no outro sistema (para o webhook de entrada atualizar o mesmo cartão)
ALTER TABLE cards ADD COLUMN IF NOT EXISTS id_externo text;
CREATE INDEX IF NOT EXISTS cards_por_id_externo ON cards (conta_id, fluxo_id, id_externo) WHERE id_externo IS NOT NULL;

-- um número de WhatsApp só envia por automação se o responsável marcar (começa desligado: o número pessoal fica fora)
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS envia_automacao boolean NOT NULL DEFAULT false;
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS ultimo_envio_auto timestamptz;

-- isolamento entre escritórios
DO $$
BEGIN
  ALTER TABLE automacoes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE automacoes FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'automacoes' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON automacoes USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;

  -- o registro de um cartão segue a visibilidade do cartão (processo restrito)
  ALTER TABLE automacao_execucoes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE automacao_execucoes FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'automacao_execucoes' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON automacao_execucoes
      USING (conta_id = conta_atual() AND (card_id IS NULL OR EXISTS (SELECT 1 FROM cards c WHERE c.id = automacao_execucoes.card_id)))
      WITH CHECK (conta_id = conta_atual() AND (card_id IS NULL OR EXISTS (SELECT 1 FROM cards c WHERE c.id = automacao_execucoes.card_id)));
  END IF;
END $$;
