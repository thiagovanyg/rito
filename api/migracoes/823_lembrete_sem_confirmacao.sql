-- E14c (decisão do usuário em 25/12/2026): lembrete ou aviso que o WhatsApp não confirmou fica 'incerta' e NÃO é repetido
-- sozinho (o cliente poderia receber duas vezes). A equipe confere no celular e, se não chegou, manda de novo.
ALTER TABLE wa_fila DROP CONSTRAINT IF EXISTS wa_fila_situacao_check;
ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_situacao_check CHECK (situacao IN ('pendente', 'enviada', 'cancelada', 'erro', 'revisao', 'incerta'));
