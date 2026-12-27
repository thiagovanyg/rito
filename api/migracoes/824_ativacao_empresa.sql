-- Ativação: o cartão diz se o cliente é pessoa física ou empresa, e o cadastro automático lê o CNPJ e o nome nos campos certos.
ALTER TABLE ativacao_config ADD COLUMN IF NOT EXISTS campo_tipo_cliente text;  -- escolha entre Pessoa Física e Pessoa Jurídica (opcional)
ALTER TABLE ativacao_config ADD COLUMN IF NOT EXISTS campo_cnpj text;          -- campo do CNPJ, quando é separado do CPF (opcional)
ALTER TABLE ativacao_config ADD COLUMN IF NOT EXISTS campo_nome text;          -- nome do cliente; vazio = título do cartão
