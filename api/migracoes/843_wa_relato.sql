-- WhatsApp, etapa 9 (primeira entrega): a IA lê a conversa e escreve um RASCUNHO do relato, que uma pessoa corrige e aprova.
--  • O rascunho segue a mesma proteção da conversa (836): no número pessoal, só a própria pessoa o vê, e quem garante é o banco.
--    Depois de aprovado, quem vê o cartão vê o relato. O que só interessa a quem abre a conversa (o texto original da IA, os fatos
--    apagados, o que a IA não leu e os nomes dos arquivos que não foram para o cartão) fica em relatos_privado, que nunca se abre.
--  • Conversa apagada de vez: o rascunho some junto (rascunho_de, em cascata) e o relato aprovado continua no cartão.
--  • ia_gastos soma o dinheiro gasto no dia, sem nenhum conteúdo, e continua valendo mesmo que a conversa seja apagada.
-- Para desfazer: scripts/voltar-843.sql (api/README.md).

-- ---------- cada pedido de análise ----------
CREATE TABLE relato_analises (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id          integer NOT NULL,
  conversa_id      integer NOT NULL,
  agente_id        integer NOT NULL,
  agente_versao    integer NOT NULL,
  execucao_id      integer,
  usuario_id       integer,                                -- quem pediu
  situacao         text NOT NULL DEFAULT 'fila' CHECK (situacao IN ('fila', 'rodando', 'pronta', 'falhou', 'interrompida', 'cancelada')),
  etapa            text NOT NULL DEFAULT 'fila' CHECK (etapa IN ('fila', 'audios', 'preparo', 'leitura', 'gravacao')),
  parte            integer NOT NULL DEFAULT 0,
  partes           integer NOT NULL DEFAULT 0,
  etapa_em         timestamptz NOT NULL DEFAULT now(),
  pedido           jsonb NOT NULL DEFAULT '{}'::jsonb,     -- só identificadores: arquivos desmarcados e se é para transcrever os áudios
  provedor         text NOT NULL,
  modelo           text NOT NULL,
  custo_estimado   numeric(12,6),                          -- nulo = preço desconhecido
  motivo           text,                                   -- por que não terminou, em português simples (sem conteúdo)
  criado_em        timestamptz NOT NULL DEFAULT now(),
  terminado_em     timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, agente_id) REFERENCES agentes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
-- dois cliques não geram duas análises
CREATE UNIQUE INDEX relato_analises_uma ON relato_analises (conta_id, card_id, conversa_id) WHERE situacao IN ('fila', 'rodando');
CREATE INDEX relato_analises_card ON relato_analises (conta_id, card_id, id DESC);
CREATE INDEX relato_analises_pessoa ON relato_analises (conta_id, usuario_id, terminado_em);

-- ---------- o relato, em versões ----------
CREATE TABLE relatos (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id          integer NOT NULL,
  conversa_id      integer,                                -- de onde veio (nulo = a conversa foi apagada)
  rascunho_de      integer,                                -- a conversa que protege o rascunho; nulo só depois de aprovado
  analise_id       integer,
  versao           integer NOT NULL,
  situacao         text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'substituido', 'aprovado')),
  revisao          integer NOT NULL DEFAULT 1,             -- muda a cada gravação: ninguém aprova o que não leu
  conteudo         jsonb NOT NULL,                         -- fatos, o que falta, possível prescrição
  apontamentos     text NOT NULL DEFAULT '',               -- texto livre da equipe: nunca vai para a IA
  apontamentos_por integer,
  apontamentos_em  timestamptz,
  provedor         text NOT NULL,
  modelo           text NOT NULL,
  custo_usd        numeric(12,6),                          -- nulo = custo não calculado
  analisado_em     timestamptz NOT NULL DEFAULT now(),
  ate_mensagem_id  integer NOT NULL DEFAULT 0,             -- a última mensagem que a IA leu
  criado_por       integer,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  atualizado_por   integer,
  atualizado_em    timestamptz NOT NULL DEFAULT now(),
  aprovado_por     integer,
  aprovado_em      timestamptz,
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, card_id, versao),
  CONSTRAINT relatos_rascunho_protegido CHECK ((situacao = 'aprovado') = (rascunho_de IS NULL)),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE SET NULL (conversa_id),
  FOREIGN KEY (conta_id, rascunho_de) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, analise_id) REFERENCES relato_analises (conta_id, id) ON DELETE SET NULL (analise_id),
  FOREIGN KEY (conta_id, apontamentos_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (apontamentos_por),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, atualizado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (atualizado_por),
  FOREIGN KEY (conta_id, aprovado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (aprovado_por)
);
CREATE UNIQUE INDEX relatos_um_rascunho ON relatos (conta_id, card_id, rascunho_de) WHERE situacao = 'rascunho';

CREATE TABLE relatos_privado (
  relato_id    integer PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id  integer NOT NULL,
  original     jsonb NOT NULL DEFAULT '{}'::jsonb,         -- o texto da IA, como veio
  apagados     jsonb NOT NULL DEFAULT '[]'::jsonb,         -- fatos que a pessoa apagou antes de aprovar
  nao_lidos    jsonb NOT NULL DEFAULT '[]'::jsonb,
  documentos   jsonb NOT NULL DEFAULT '[]'::jsonb,         -- os arquivos lidos, com o tipo; quais a pessoa marcou
  FOREIGN KEY (conta_id, relato_id) REFERENCES relatos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE
);

-- ---------- dinheiro ----------
-- uma linha por chamada à IA, gravada ANTES da chamada com o valor estimado e trocada pelo real no fim: se o Rito cair no meio,
-- o que pode ter sido cobrado continua contando no limite do dia
CREATE TABLE ia_gastos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  uso         text NOT NULL,                               -- relato_conversa
  analise_id  integer,                                     -- sem chave estrangeira: o gasto fica quando a conversa é apagada
  provedor    text NOT NULL,
  modelo      text NOT NULL,
  custo_usd   numeric(12,6),                               -- nulo = custo não calculado (nunca zero)
  previsto    boolean NOT NULL DEFAULT true,               -- true = é a estimativa (o provedor não confirmou o uso)
  tokens_entrada integer,
  tokens_saida   integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE INDEX ia_gastos_dia ON ia_gastos (conta_id, criado_em);

CREATE TABLE ia_limites (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  teto_dia_usd    numeric(8,2) NOT NULL DEFAULT 5 CHECK (teto_dia_usd BETWEEN 0 AND 1000),
  atualizado_por  integer,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, atualizado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (atualizado_por)
);

-- ---------- quem vê o quê ----------
DO $$
DECLARE t text; regra text;
BEGIN
  FOREACH t IN ARRAY ARRAY['relato_analises', 'relatos', 'relatos_privado', 'ia_gastos', 'ia_limites'] LOOP
    regra := 'conta_id = conta_atual()' || CASE t
      WHEN 'relatos' THEN ' AND (rotina_do_servidor() OR rascunho_de IS NULL OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = relatos.rascunho_de))'
      WHEN 'relato_analises' THEN ' AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = relato_analises.conversa_id))'
      WHEN 'relatos_privado' THEN ' AND (rotina_do_servidor() OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.id = relatos_privado.conversa_id))'
      ELSE '' END;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (%s) WITH CHECK (%s)', t, regra, regra);
  END LOOP;
END $$;
