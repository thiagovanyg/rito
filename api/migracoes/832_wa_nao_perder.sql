-- Não perder mensagem do número conectado por QR (etapa 1 da reorganização do WhatsApp).
-- pelo_celular: a equipe escreveu no celular (ou em outro aparelho ligado ao número), não pelo Rito. Não basta olhar
-- usuario_id vazio: ele também fica vazio quando a pessoa que respondeu sai do escritório.
ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS pelo_celular boolean NOT NULL DEFAULT false;

-- mensagem recuperada entra com a hora em que foi escrita: a ordem da conversa passa a ser (criado_em, id), não só o id
CREATE INDEX IF NOT EXISTS wa_mensagens_ordem ON wa_mensagens (conta_id, conversa_id, criado_em, id);

-- o mesmo contato pode vir com dois endereços (telefone e "@lid"): a conversa também é procurada pelo telefone
CREATE INDEX IF NOT EXISTS wa_conversas_telefone ON wa_conversas (conta_id, numero) WHERE numero IS NOT NULL;
