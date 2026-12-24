-- E14c (passo 4): o prazo criado a partir de uma publicação e o cartão dela são um item só. Quando o cartão chega ao fim
-- do caminho, o prazo é cumprido junto; se o cartão voltar, o prazo reabre. Esta coluna diz qual cartão cumpriu.
ALTER TABLE prazos ADD COLUMN IF NOT EXISTS cumprido_pelo_cartao integer;
