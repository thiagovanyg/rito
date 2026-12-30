-- Edição de mensagens do WhatsApp (QR Code): a mensagem mostra o texto novo e cada texto anterior fica guardado aqui.
-- editado_por: quem editou pelo Rito; vazio = editada no WhatsApp (pelo contato, ou pela equipe no celular).
ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS editada_em timestamptz;

CREATE TABLE IF NOT EXISTS wa_mensagens_edicoes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  mensagem_id     integer NOT NULL,
  texto_anterior  text NOT NULL,
  editado_por     integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),   -- quando este texto foi trocado
  FOREIGN KEY (conta_id, mensagem_id) REFERENCES wa_mensagens (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, editado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (editado_por)
);
CREATE INDEX IF NOT EXISTS wa_mensagens_edicoes_mensagem ON wa_mensagens_edicoes (conta_id, mensagem_id);

ALTER TABLE wa_mensagens_edicoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_mensagens_edicoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_mensagens_edicoes USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
