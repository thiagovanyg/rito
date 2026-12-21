-- E09: campos personalizados em clientes e processos, e marca de origem para a importação do Infinitum.
-- O catálogo de campos (fluxo_campos, E03) ganha um "alvo": cartao (padrão, como antes), cliente ou processo.
-- Os valores ficam em clientes.valores e processos.valores, no mesmo formato dos cartões ({chave: valor}).
-- origem_id guarda o código do registro no sistema de origem (Infinitum): rodar a importação duas vezes não duplica.
-- As tabelas já têm isolamento por escritório (RLS); as colunas novas herdam a regra.
ALTER TABLE fluxo_campos ADD COLUMN IF NOT EXISTS alvo text NOT NULL DEFAULT 'cartao';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fluxo_campos_alvo_check') THEN
    ALTER TABLE fluxo_campos ADD CONSTRAINT fluxo_campos_alvo_check CHECK (alvo IN ('cartao', 'cliente', 'processo'));
  END IF;
END $$;

ALTER TABLE clientes ADD COLUMN IF NOT EXISTS valores jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS origem_id text;
ALTER TABLE processos ADD COLUMN IF NOT EXISTS valores jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE processos ADD COLUMN IF NOT EXISTS origem_id text;
CREATE UNIQUE INDEX IF NOT EXISTS clientes_origem ON clientes (conta_id, origem_id) WHERE origem_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS processos_origem ON processos (conta_id, origem_id) WHERE origem_id IS NOT NULL;
