-- Protocolo registrado "por fora": o dia em que ele foi feito (não o do registro) e se é ação nova ou petição em processo
-- que já existia. O painel "Contratos e protocolos" conta por essas duas informações.
ALTER TABLE card_protocolos ADD COLUMN IF NOT EXISTS data_protocolo date;           -- vazio = o dia do registro
ALTER TABLE card_protocolos ADD COLUMN IF NOT EXISTS acao_nova boolean NOT NULL DEFAULT false;
