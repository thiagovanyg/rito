-- E11 (pedido do usuário): os agentes de IA não ficam presos ao Claude. Cada agente escolhe o provedor (guardado na
-- configuração da versão: config.provedor; agente sem esse campo = Claude). Esta tabela guarda UMA chave por provedor
-- e por escritório (cifrada), o endereço (só provedor "compatível com ChatGPT") e o aceite do dono para enviar dados
-- àquele provedor na nuvem (o aceite de um provedor NÃO vale para outro).
CREATE TABLE IF NOT EXISTS ia_provedores (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  provedor       text NOT NULL CHECK (provedor IN ('claude', 'openai', 'gemini', 'deepseek', 'grok', 'ollama', 'compativel')),
  chave_cifrada  text,
  chave_fim      text,
  url            text,
  aceite_nuvem   boolean NOT NULL DEFAULT false,
  aceite_em      timestamptz,
  aceite_por     integer,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, provedor),
  FOREIGN KEY (conta_id, aceite_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (aceite_por)
);

ALTER TABLE ia_provedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE ia_provedores FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'ia_provedores' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON ia_provedores USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;
