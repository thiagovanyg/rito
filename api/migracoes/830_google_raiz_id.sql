-- Google Drive: guarda o id da pasta principal ("Clientes").
-- Assim a pessoa pode MOVER ou RENOMEAR essa pasta dentro do Drive sem o Rito perdê-la nem criar outra igual.
-- A tabela google_config já tem isolamento por escritório (814_google.sql); a coluna nova herda a regra.
ALTER TABLE google_config ADD COLUMN IF NOT EXISTS raiz_id text;
