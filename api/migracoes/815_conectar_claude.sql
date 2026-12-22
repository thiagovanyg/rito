-- E14 do plano: o Claude consulta o Rito (MCP), só leitura, com a identidade de quem criou o acesso.
--  • tokens_api ganha o escopo "mcp": serve só ao endereço /api/mcp (o resto da API recusa) e nunca é de escrita;
--  • mcp_config: um registro por escritório. Nasce DESLIGADO; só o dono liga, com aceite (os dados que o Claude consultar
--    vão para a nuvem da Anthropic, sem o filtro de sigilo do Rito) e escolhe quem pode criar acesso (por papel ou por cargo).

ALTER TABLE tokens_api DROP CONSTRAINT IF EXISTS tokens_api_escopo_check;
ALTER TABLE tokens_api ADD CONSTRAINT tokens_api_escopo_check CHECK (escopo IN ('leitura', 'escrita', 'coletor', 'mcp'));

CREATE TABLE IF NOT EXISTS mcp_config (
  conta_id       integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  ligado         boolean NOT NULL DEFAULT false,
  aceite_em      timestamptz,
  aceite_por     integer,
  papeis         text[] NOT NULL DEFAULT '{}'
                 CHECK (papeis <@ ARRAY['advogado', 'assistente', 'estagiario', 'secretaria']::text[]),  -- quem NÃO tem cargo próprio
  cargos         integer[] NOT NULL DEFAULT '{}',                                                          -- cargos do escritório liberados
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mcp_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
