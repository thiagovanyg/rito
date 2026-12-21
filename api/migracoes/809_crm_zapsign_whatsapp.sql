-- E10 do plano: CRM + ZapSign + WhatsApp com três números.
--  • cada número de WhatsApp ganha uma "função" (pessoal, campanhas, pós-venda ou geral) e limites de envio;
--  • configuração do CRM (quadro e fase onde nasce o lead, rodízio de responsáveis);
--  • ZapSign pela API oficial (credencial cifrada, modelo e variáveis) e os contratos gerados por cartão.

-- ---------- números de WhatsApp ----------
-- pessoal: só registra conversa de quem já é cliente ou lead e NUNCA envia por automação nem IA;
-- campanhas: API oficial da Meta (anúncios); pós-venda: envios espaçados; geral: o comportamento de antes.
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS funcao text NOT NULL DEFAULT 'geral'
  CHECK (funcao IN ('geral', 'pessoal', 'campanhas', 'posvenda'));
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS limite_hora integer CHECK (limite_hora IS NULL OR limite_hora BETWEEN 1 AND 500);
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS max_textos_iguais integer CHECK (max_textos_iguais IS NULL OR max_textos_iguais BETWEEN 1 AND 50);

-- ---------- CRM: um registro por escritório ----------
CREATE TABLE IF NOT EXISTS crm_config (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  ativo           boolean NOT NULL DEFAULT false,         -- lead novo vira cartão sozinho
  fluxo_id        integer,                                -- quadro do CRM
  fase_id         integer,                                -- fase onde o lead nasce (NOVO LEAD)
  rodizio_ids     integer[] NOT NULL DEFAULT '{}',        -- quem recebe os leads, na ordem
  rodizio_ultimo  integer,                                -- último que recebeu
  campo_telefone  text NOT NULL DEFAULT 'whatsapp',       -- chave dos campos do quadro
  campo_origem    text,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, fluxo_id) REFERENCES fluxos (conta_id, id) ON DELETE SET NULL (fluxo_id),
  FOREIGN KEY (conta_id, fluxo_id, fase_id) REFERENCES fluxo_fases (conta_id, fluxo_id, id) ON DELETE SET NULL (fase_id)
);

-- ---------- ZapSign ----------
CREATE TABLE IF NOT EXISTS zapsign_config (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  modo            text NOT NULL DEFAULT 'simulado' CHECK (modo IN ('simulado', 'sandbox', 'producao')),
  token_cifrado   text,
  token_fim       text,
  modelo_id       text,                                   -- código do modelo (DOCX) no ZapSign
  variaveis       jsonb NOT NULL DEFAULT '[]'::jsonb,     -- [{ de: "{{NOME}}", valor: "{{card.titulo}}" }]
  campos          jsonb NOT NULL DEFAULT '{}'::jsonb,     -- chaves dos campos do cartão: status, link, documento, assinado, telefone, email
  webhook_token   text,                                   -- vai no endereço que o ZapSign chama
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);

-- endereço de entrada do ZapSign: sem RLS (como automacao_entradas), para achar o escritório pelo SHA-256 do token
CREATE TABLE IF NOT EXISTS zapsign_entradas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL UNIQUE REFERENCES contas(id) ON DELETE CASCADE,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contratos_zapsign (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id        integer NOT NULL,
  doc_token      text NOT NULL,                           -- código do documento no ZapSign
  signatario     text,
  link           text,                                    -- link de assinatura (só para quem assina)
  situacao       text NOT NULL DEFAULT 'enviado' CHECK (situacao IN ('enviado', 'assinado', 'recusado', 'expirado')),
  simulado       boolean NOT NULL DEFAULT false,
  documento_id   integer,                                 -- PDF assinado guardado nos documentos
  criado_por     integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, doc_token),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS contratos_zapsign_por_card ON contratos_zapsign (conta_id, card_id);

-- ---------- isolamento entre escritórios ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_config', 'zapsign_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;

  -- o contrato de um cartão segue a visibilidade do cartão (processo restrito)
  ALTER TABLE contratos_zapsign ENABLE ROW LEVEL SECURITY;
  ALTER TABLE contratos_zapsign FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'contratos_zapsign' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON contratos_zapsign
      USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = contratos_zapsign.card_id))
      WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = contratos_zapsign.card_id));
  END IF;
END $$;
