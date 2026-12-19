-- Conferência dupla de publicações (E07): além do DJEN, o escritório cadastra outros sistemas de captação, que mandam
-- as publicações para um endereço próprio. Nada é apagado: o que chega fica guardado como veio (publicacoes_recebidas)
-- e repetida só se junta sozinha com mesmo processo, mesma data e mesmo texto.

ALTER TABLE intimacoes ALTER COLUMN djen_id DROP NOT NULL;
ALTER TABLE intimacoes
  ADD COLUMN IF NOT EXISTS fontes text[] NOT NULL DEFAULT '{djen}',       -- 'djen' e/ou a chave das outras fontes
  ADD COLUMN IF NOT EXISTS ids_externos jsonb NOT NULL DEFAULT '{}',      -- { fonte: [marca de cada item recebido] }
  ADD COLUMN IF NOT EXISTS possivel_repetida_de integer,                  -- parecida com outra: uma pessoa decide
  ADD COLUMN IF NOT EXISTS juntada_por integer,                           -- quem juntou à mão
  ADD COLUMN IF NOT EXISTS fontes_antes text[],                           -- fontes da outra antes de juntar (para separar)
  ADD COLUMN IF NOT EXISTS card_id integer,                               -- cartão criado na Controladoria
  ADD COLUMN IF NOT EXISTS ia_sugestao jsonb,
  ADD COLUMN IF NOT EXISTS ia_conferida_em timestamptz,
  ADD COLUMN IF NOT EXISTS ia_conferida_por integer;
CREATE INDEX IF NOT EXISTS intimacoes_sem_card ON intimacoes (conta_id, criado_em) WHERE card_id IS NULL;

CREATE TABLE IF NOT EXISTS fontes_publicacao (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  chave       text NOT NULL,
  mapa        jsonb NOT NULL DEFAULT '{}',  -- onde está cada dado, quando os nomes comuns não servem
  ativa       boolean NOT NULL DEFAULT true,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, chave)
);

CREATE TABLE IF NOT EXISTS publicacoes_recebidas (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fonte_id    integer NOT NULL,
  recebido_em timestamptz NOT NULL DEFAULT now(),
  corpo       text NOT NULL,                -- exatamente o que chegou
  situacao    text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'lida', 'com_falhas', 'resolvida')),
  itens       integer NOT NULL DEFAULT 0,
  problemas   jsonb NOT NULL DEFAULT '[]',
  FOREIGN KEY (conta_id, fonte_id) REFERENCES fontes_publicacao (conta_id, id)
);
CREATE INDEX IF NOT EXISTS publicacoes_recebidas_falhas ON publicacoes_recebidas (conta_id, id) WHERE situacao IN ('pendente', 'com_falhas');

CREATE TABLE IF NOT EXISTS controladoria (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id        integer,                  -- quadro onde nascem os cartões (null = não cria)
  fase_id         integer,
  criar_processo  boolean NOT NULL DEFAULT true,
  usar_ia         boolean NOT NULL DEFAULT false,
  ativada_em      timestamptz,
  relatorio_em    date                      -- último dia em que o relatório das 7h foi feito
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fontes_publicacao', 'publicacoes_recebidas', 'controladoria'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- endereço de entrada de cada fonte: sem RLS, como automacao_entradas, para achar o escritório pelo SHA-256 do token
CREATE TABLE IF NOT EXISTS publicacao_entradas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  fonte_id    integer NOT NULL,
  UNIQUE (conta_id, fonte_id),
  FOREIGN KEY (conta_id, fonte_id) REFERENCES fontes_publicacao (conta_id, id) ON DELETE CASCADE
);
