-- WhatsApp, etapa 8: cada número pode ter o próprio destino para os contatos novos (quadro, fase e se o cartão nasce sozinho).
-- Nulo = usa o destino geral do escritório (crm_config), como antes. Sem chave estrangeira de propósito: se o quadro ou a fase
-- forem apagados, o número continua sabendo que tinha um destino, a tela avisa e o contato novo vai para o geral.
-- No número pessoal o destino é só a sugestão do "Criar cartão": o cartão nunca nasce sozinho. O isolamento por escritório
-- é o da própria wa_numeros (RLS).
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS destino_fluxo_id integer;
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS destino_fase_id integer;
ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS destino_auto boolean;

ALTER TABLE wa_numeros DROP CONSTRAINT IF EXISTS wa_numeros_destino_check;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_destino_check
  CHECK ((destino_fase_id IS NULL OR destino_fluxo_id IS NOT NULL) AND (funcao <> 'pessoal' OR destino_auto IS NOT TRUE));
