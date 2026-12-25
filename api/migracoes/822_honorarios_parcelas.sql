-- E14c (pedido do usuário em 25/12/2026): cada parcela com o próprio vencimento, contrato mensal e honorários estimados.
-- Antes o contrato parcelado guardava um vencimento só e, vencida a 1ª parcela, o saldo inteiro aparecia em atraso.
ALTER TABLE honorarios DROP CONSTRAINT IF EXISTS honorarios_modalidade_check;
ALTER TABLE honorarios ADD CONSTRAINT honorarios_modalidade_check CHECK (modalidade IN ('fixo', 'parcelado', 'mensal', 'exito', 'fatura'));

-- Só os contratos 'parcelado' e 'mensal' têm parcelas. A soma delas é sempre honorarios.valor_total_centavos.
-- Paga ou em atraso não fica gravado: é calculado dos pagamentos (src/parcelas.js).
CREATE TABLE IF NOT EXISTS honorarios_parcelas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  honorario_id    integer NOT NULL,
  numero          integer NOT NULL CHECK (numero >= 1),
  valor_centavos  integer NOT NULL CHECK (valor_centavos > 0),
  vencimento      date,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, honorario_id, numero),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE honorarios_parcelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE honorarios_parcelas FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'honorarios_parcelas' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON honorarios_parcelas USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;

-- o pagamento pode dizer qual parcela quitou; sem dizer (os antigos), abate das mais antigas
ALTER TABLE honorarios_pagamentos ADD COLUMN IF NOT EXISTS parcela_id integer;
ALTER TABLE honorarios_pagamentos DROP CONSTRAINT IF EXISTS honorarios_pagamentos_parcela_fkey;
ALTER TABLE honorarios_pagamentos ADD CONSTRAINT honorarios_pagamentos_parcela_fkey
  FOREIGN KEY (conta_id, parcela_id) REFERENCES honorarios_parcelas (conta_id, id) ON DELETE SET NULL (parcela_id);

-- contratos parcelados que já existem: partes iguais (os centavos que sobram vão para as primeiras), um mês entre elas
INSERT INTO honorarios_parcelas (conta_id, honorario_id, numero, valor_centavos, vencimento)
SELECT h.conta_id, h.id, g.n,
  h.valor_total_centavos / q.qtd + CASE WHEN g.n <= h.valor_total_centavos % q.qtd THEN 1 ELSE 0 END,
  (h.vencimento + make_interval(months => g.n - 1))::date
FROM honorarios h
CROSS JOIN LATERAL (SELECT LEAST(h.parcelas, h.valor_total_centavos) AS qtd) q
CROSS JOIN LATERAL generate_series(1, q.qtd) AS g(n)
WHERE h.modalidade = 'parcelado' AND h.valor_total_centavos > 0
ON CONFLICT DO NOTHING;

-- o que o escritório espera receber de honorários no processo, digitado por alguém ou trazido do cartão do CRM
ALTER TABLE processos ADD COLUMN IF NOT EXISTS honorarios_estimados_centavos bigint
  CHECK (honorarios_estimados_centavos IS NULL OR honorarios_estimados_centavos > 0);
