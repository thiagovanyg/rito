-- Timbrado do escritório nas peças: uma linha por escritório, vale para toda peça (escrita por pessoa ou por agente).
-- Dois jeitos: 'pagina' (uma imagem A4 inteira por trás do texto) ou 'faixas' (imagem de topo e/ou de rodapé, de borda a borda).
-- As imagens ficam aqui como data URL (PNG ou JPEG, conferidos pelos bytes na API), como as imagens das peças.
CREATE TABLE IF NOT EXISTS pecas_timbrado (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  modo            text NOT NULL DEFAULT 'pagina' CHECK (modo IN ('pagina', 'faixas')),
  imagem_pagina   text,
  imagem_topo     text,
  imagem_rodape   text,
  aparece         text NOT NULL DEFAULT 'todas' CHECK (aparece IN ('todas', 'primeira')),
  atualizado_por  integer,
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pecas_timbrado'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
