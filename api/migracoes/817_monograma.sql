-- E14c (passo 2): monograma do escritório no canto do menu, um para o tema claro e outro para o escuro.
-- Data URL, conferida em src/identidade.js como a logo.
ALTER TABLE identidade_visual ADD COLUMN IF NOT EXISTS monograma text;
ALTER TABLE identidade_visual ADD COLUMN IF NOT EXISTS monograma_escuro text;
