-- E07b: histórico das consultas ao DJEN (Relatório das Consultas). Sem texto de publicação: só quando, o quê e o
-- resultado.
CREATE TABLE IF NOT EXISTS consultas_publicacao (
  id        bigserial PRIMARY KEY,
  conta_id  integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo      text NOT NULL CHECK (tipo IN ('oab', 'termo', 'processo')),
  alvo_id   integer NOT NULL,
  rotulo    text NOT NULL,
  manual    boolean NOT NULL DEFAULT false,
  ok        boolean NOT NULL,
  novas     integer,
  erro      text,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consultas_publicacao_quando ON consultas_publicacao (conta_id, id DESC);

DO $$
BEGIN
  ALTER TABLE consultas_publicacao ENABLE ROW LEVEL SECURITY;
  ALTER TABLE consultas_publicacao FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS isolamento ON consultas_publicacao;
  CREATE POLICY isolamento ON consultas_publicacao USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
END $$;
