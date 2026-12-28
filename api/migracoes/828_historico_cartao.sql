-- O caso veio do histórico e ganhou cartão no Rito: a linha aponta para ele, e o painel conta o caso uma vez só, com o
-- protocolo que o cartão registrar. Um cartão, uma linha. Apagar o cartão só desfaz a ligação.
ALTER TABLE contratos_historico ADD COLUMN IF NOT EXISTS card_id integer;
ALTER TABLE contratos_historico DROP CONSTRAINT IF EXISTS contratos_historico_card_fk;
ALTER TABLE contratos_historico ADD CONSTRAINT contratos_historico_card_fk
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE SET NULL (card_id);
CREATE UNIQUE INDEX IF NOT EXISTS contratos_historico_card ON contratos_historico (conta_id, card_id) WHERE card_id IS NOT NULL;
