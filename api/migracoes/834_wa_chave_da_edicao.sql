-- Edição feita no celular ou pelo contato vem cifrada com uma chave que chegou na mensagem original: sem ela, não abre.
-- Em tabela própria para nunca sair junto com a mensagem nas respostas da API. Apagada depois de 31 dias (src/whatsapp.js):
-- o WhatsApp só aceita editar por 15 minutos e guarda por até 30 dias o que não conseguiu entregar.
CREATE TABLE IF NOT EXISTS wa_mensagens_chaves (
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  mensagem_id  integer NOT NULL,
  chave        bytea NOT NULL,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, mensagem_id),
  FOREIGN KEY (conta_id, mensagem_id) REFERENCES wa_mensagens (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE wa_mensagens_chaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_mensagens_chaves FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_mensagens_chaves USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
