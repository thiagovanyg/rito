-- WhatsApp, etapa 9 (segunda entrega): o relato APROVADO vira o rascunho de uma peça, escrito pelo agente de petição.
--  • Cada pedido guarda só identificadores: de que versão do relato, quais fatos e se os apontamentos da equipe foram junto. O texto
--    dos fatos, os apontamentos e a tese NÃO ficam aqui.
--  • A peça guarda de qual relato e de qual versão nasceu. Ela nasce rascunho: aprovação, protocolo e citações não mudam.
--  • O gasto destas chamadas entra no mesmo limite do dia da análise (ia_gastos).
-- Para desfazer: scripts/voltar-844.sql (api/README.md).

CREATE TABLE relato_peticoes (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id          integer NOT NULL,
  relato_id        integer NOT NULL,                       -- relato apagado (LGPD): o pedido some junto e a peça não é gravada
  relato_versao    integer NOT NULL,
  agente_id        integer NOT NULL,
  agente_versao    integer NOT NULL,
  execucao_id      integer,
  peca_id          integer,
  usuario_id       integer,                                -- quem pediu
  situacao         text NOT NULL DEFAULT 'fila' CHECK (situacao IN ('fila', 'rodando', 'pronta', 'falhou', 'interrompida', 'cancelada')),
  etapa            text NOT NULL DEFAULT 'fila' CHECK (etapa IN ('fila', 'preparo', 'tese', 'pesquisa', 'redacao', 'gravacao')),
  etapa_em         timestamptz NOT NULL DEFAULT now(),
  pedido           jsonb NOT NULL DEFAULT '{}'::jsonb,     -- { fatos: [identificadores], apontamentos: true|false }
  provedor         text NOT NULL,
  modelo           text NOT NULL,
  custo_estimado   numeric(12,6),                          -- nulo = preço desconhecido
  motivo           text,                                   -- por que não terminou (sem conteúdo)
  avisos           jsonb NOT NULL DEFAULT '[]'::jsonb,     -- o que conferir na peça pronta (sem conteúdo)
  criado_em        timestamptz NOT NULL DEFAULT now(),
  terminado_em     timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, relato_id) REFERENCES relatos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, agente_id) REFERENCES agentes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
-- dois cliques não geram duas peças
CREATE UNIQUE INDEX relato_peticoes_uma ON relato_peticoes (conta_id, card_id) WHERE situacao IN ('fila', 'rodando');
CREATE INDEX relato_peticoes_card ON relato_peticoes (conta_id, card_id, id DESC);
CREATE INDEX relato_peticoes_pessoa ON relato_peticoes (conta_id, usuario_id, terminado_em);

ALTER TABLE relato_peticoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE relato_peticoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON relato_peticoes USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- sem chave estrangeira no relato: a peça continua dizendo de que versão nasceu, mesmo que ele seja apagado
ALTER TABLE pecas ADD COLUMN relato_id integer, ADD COLUMN relato_versao integer;
ALTER TABLE ia_gastos ADD COLUMN peticao_id integer;       -- como analise_id: o gasto fica quando o pedido é apagado
