-- WhatsApp, etapa 10: o ritmo das respostas automáticas da Organização (src/wa-ritmo.js).
--  • Cada linha é UMA resposta que o Rito vai dar sozinho: espera um tempo sorteado, junta as mensagens seguidas do contato e sai uma vez.
--    O que se adia é o atendimento, não o texto: aqui ficam só identificadores e horas, nunca o que foi escrito ou o que será respondido.
--  • Uma espera por conversa. Número pessoal e extras por QR Code nunca têm linha aqui. Conversa apagada leva as linhas junto.
--  • Segue a proteção da conversa: quem não vê a conversa não vê a espera.
-- Para desfazer: scripts/voltar-845.sql (api/README.md).

CREATE TABLE wa_esperas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id     integer NOT NULL,
  atendente       text NOT NULL DEFAULT 'atendimento',     -- quem vai responder (src/wa-ritmo.js, ATENDENTES)
  situacao        text NOT NULL DEFAULT 'esperando' CHECK (situacao IN ('esperando', 'enviando', 'enviada', 'incerta', 'falhou', 'cancelada', 'vencida')),
  mensagens       integer[] NOT NULL,                      -- as mensagens do contato que esta resposta considera
  pedidos         jsonb NOT NULL DEFAULT '[]'::jsonb,      -- o que o contato pediu e já foi feito na entrada (SAIR, 1 e 2 do lembrete), sem texto
  saudacao        boolean NOT NULL DEFAULT false,          -- a entrada decidiu que é caso de saudação ao contato novo
  -- como a conversa estava quando a espera começou: o que mudar depois cancela a resposta
  cliente_id      integer,
  ja_pausada      boolean NOT NULL DEFAULT false,
  responsavel_id  integer,
  primeira_em     timestamptz NOT NULL,                    -- a primeira mensagem: o adiamento tem um teto a partir daqui
  sair_em         timestamptz NOT NULL,                    -- a hora sorteada
  tentar_em       timestamptz NOT NULL,                    -- quando o relógio pega (um pouco antes, para o "digitando…")
  reservada_em    timestamptz,                             -- o envio começou: daqui em diante nunca se repete
  saindo          boolean NOT NULL DEFAULT false,          -- uma mensagem já foi entregue ao WhatsApp: cancelar não a traz de volta
  motivo          text,                                    -- por que não saiu (sem conteúdo)
  terminou_em     timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX wa_esperas_uma ON wa_esperas (conta_id, conversa_id) WHERE situacao = 'esperando';
CREATE INDEX wa_esperas_vez ON wa_esperas (conta_id, tentar_em) WHERE situacao IN ('esperando', 'enviando');
CREATE INDEX wa_esperas_conversa ON wa_esperas (conta_id, conversa_id);

ALTER TABLE wa_esperas ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_esperas FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_esperas
  USING (conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_esperas.conversa_id)))
  WITH CHECK (conta_id = conta_atual() AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = wa_esperas.conversa_id)));
