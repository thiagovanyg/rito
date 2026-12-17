-- Identidade visual, parte 2: símbolo quadrado (menu recolhido e ícone da aba do navegador) e imagem de fundo
-- da tela de login. Data URL, conferidas em src/identidade.js.
ALTER TABLE identidade_visual ADD COLUMN IF NOT EXISTS simbolo text;
ALTER TABLE identidade_visual ADD COLUMN IF NOT EXISTS fundo_login text;
