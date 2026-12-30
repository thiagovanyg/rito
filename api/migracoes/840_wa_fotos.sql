-- WhatsApp, etapa 6: foto de perfil dos contatos (uma linha por conversa), só dos números por QR Code. A imagem fica no banco,
-- não em arquivo: assim some junto com a conversa e entra no backup. foto vazia: sem foto ou escondida pelo contato.
-- A rotina que busca é a src/wa-fotos.js (WA_FOTOS=0 desliga tudo). Para voltar atrás: scripts/voltar-840.sql (a versão
-- anterior não conhece esta tabela e não apagaria a foto num pedido da LGPD).
CREATE TABLE wa_fotos (
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id  integer NOT NULL,
  foto         bytea,
  mime         text CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  versao       integer NOT NULL DEFAULT 1,
  buscada_em   timestamptz,
  proxima_em   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, conversa_id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE wa_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_fotos FORCE ROW LEVEL SECURITY;
-- a foto segue a conversa, como as mídias (migração 836)
CREATE POLICY isolamento ON wa_fotos
  USING (conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_fotos.conversa_id)))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_fotos.conversa_id)));
