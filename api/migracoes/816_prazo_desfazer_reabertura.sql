-- E14b parte 1: "Desfazer" depois de reabrir um prazo. Reabrir apaga a data e o autor do cumprimento; aqui fica o que havia
-- antes ({situacao, cumprido_em, cumprido_por}), para o desfazer devolver a data ORIGINAL (cumprir de novo gravaria a de
-- hoje, e o prazo passaria a contar como cumprido com atraso). Tabela já isolada por escritório (RLS); só ganha a coluna.
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS antes_de_reabrir jsonb;
