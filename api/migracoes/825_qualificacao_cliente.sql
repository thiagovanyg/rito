-- Qualificação da pessoa física na ficha do cliente (CPC, art. 319, II). Vem do cartão na Ativação e entra na petição.
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS nacionalidade text;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS estado_civil text;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS profissao text;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS rg text;               -- número e órgão emissor
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS data_nascimento date;
