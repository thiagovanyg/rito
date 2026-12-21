-- E12: painel configurável de cada pessoa (quais blocos aparecem e em que ordem). Uma linha por pessoa.
CREATE TABLE IF NOT EXISTS painel_preferencias (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL,
  blocos        jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ id, visivel }] na ordem escolhida
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, usuario_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE painel_preferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE painel_preferencias FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'painel_preferencias' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON painel_preferencias USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;
