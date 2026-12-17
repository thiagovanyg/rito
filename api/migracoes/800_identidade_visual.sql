-- Identidade visual do escritório (E02 do plano): nome exibido, cores e logos. Uma linha por escritório;
-- sem linha (ou com o campo nulo) vale o visual padrão do Rito. A logo fica como data URL (PNG, WebP ou SVG,
-- até 300 KB, conferida em src/identidade.js). `logo_escura` é a opcional para o tema escuro.
CREATE TABLE IF NOT EXISTS identidade_visual (
  conta_id            integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome_exibido        text,
  cor_primaria        text CHECK (cor_primaria ~ '^#[0-9a-f]{6}$'),
  cor_primaria_escura text CHECK (cor_primaria_escura ~ '^#[0-9a-f]{6}$'),
  logo                text,
  logo_escura         text,
  atualizado_em       timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['identidade_visual'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
