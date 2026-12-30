-- WhatsApp, etapa 6: conversa fixada no alto da lista. Vale só para quem fixou (uma linha por conversa e pessoa; até 10 por
-- pessoa, conferido na API). Só aparece enquanto a conversa aparece: a da lixeira some junto, e volta se for restaurada.
-- Apagada de vez a conversa (ou a pessoa), a linha vai junto. Nada é movido: para voltar atrás, scripts/voltar-840.sql.
CREATE TABLE wa_fixadas (
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id  integer NOT NULL,
  usuario_id   integer NOT NULL,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, conversa_id, usuario_id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX wa_fixadas_pessoa ON wa_fixadas (conta_id, usuario_id);

ALTER TABLE wa_fixadas ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_fixadas FORCE ROW LEVEL SECURITY;
-- só a própria pessoa, e só de conversa que ela vê (a consulta de dentro passa pela regra de wa_conversas)
CREATE POLICY isolamento ON wa_fixadas
  USING (conta_id = conta_atual() AND (rotina_do_servidor()
    OR (usuario_id = usuario_atual() AND EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_fixadas.conversa_id))))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor()
    OR (usuario_id = usuario_atual() AND EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_fixadas.conversa_id))));
