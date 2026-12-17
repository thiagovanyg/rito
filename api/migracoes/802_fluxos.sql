-- Fluxos de trabalho (E03 do plano): quadros (os "POPs"), fases, campos, formulários, cartões e histórico.
-- Um cartão nunca é copiado de um fluxo para outro: o mesmo cartão muda de fluxo levando todos os valores. Por isso
-- os campos ficam num catálogo do escritório (fluxo_campos, chave única) e cada formulário só escolhe quais mostra.

CREATE TABLE IF NOT EXISTS fluxos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  descricao   text,
  cor         text CHECK (cor ~ '^#[0-9a-f]{6}$'),
  setor       text NOT NULL DEFAULT 'operacional' CHECK (setor IN ('comercial', 'operacional', 'juridico', 'controladoria')),
  posicao     integer NOT NULL DEFAULT 0,
  ativo       boolean NOT NULL DEFAULT true,
  -- cargos (quem vê o quadro; vazio = todos com acesso a quadros), motivos_de_perda, fases_ganho, fases_perda,
  -- campo_valor, restringir_movimento, layout_card (ver src/fluxos.js)
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE UNIQUE INDEX IF NOT EXISTS fluxos_nome ON fluxos (conta_id, lower(nome));

CREATE TABLE IF NOT EXISTS fluxo_fases (
  id                   serial PRIMARY KEY,
  conta_id             integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id             integer NOT NULL,
  nome                 text NOT NULL,
  descricao            text,
  cor                  text CHECK (cor ~ '^#[0-9a-f]{6}$'),
  posicao              integer NOT NULL DEFAULT 0,
  conclusao            boolean NOT NULL DEFAULT false,
  prazo_dias           integer CHECK (prazo_dias BETWEEN 1 AND 3650),
  mover_ao_vencer_para integer,
  ativo                boolean NOT NULL DEFAULT true,
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, fluxo_id, id),
  FOREIGN KEY (conta_id, fluxo_id) REFERENCES fluxos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, fluxo_id, mover_ao_vencer_para) REFERENCES fluxo_fases (conta_id, fluxo_id, id)
    ON DELETE SET NULL (mover_ao_vencer_para)
);
CREATE INDEX IF NOT EXISTS fluxo_fases_por_fluxo ON fluxo_fases (conta_id, fluxo_id, posicao);

-- passagens permitidas; só vale quando o fluxo tem "restringir_movimento"
CREATE TABLE IF NOT EXISTS fluxo_transicoes (
  conta_id  integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id  integer NOT NULL,
  fase_de   integer NOT NULL,
  fase_para integer NOT NULL,
  PRIMARY KEY (fase_de, fase_para),
  FOREIGN KEY (conta_id, fluxo_id, fase_de) REFERENCES fluxo_fases (conta_id, fluxo_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, fluxo_id, fase_para) REFERENCES fluxo_fases (conta_id, fluxo_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fluxo_campos (
  id         serial PRIMARY KEY,
  conta_id   integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  chave      text NOT NULL CHECK (chave ~ '^[a-z][a-z0-9_]{0,59}$'),
  rotulo     text NOT NULL,
  tipo       text NOT NULL CHECK (tipo IN ('texto_curto', 'texto_longo', 'email', 'telefone', 'selecao', 'lista_verificacao',
               'checklist_horizontal', 'opcoes', 'data', 'mes_ano', 'data_hora', 'vencimento', 'numero', 'moeda', 'arquivo',
               'cpf', 'cnpj', 'cpf_cnpj', 'link', 'responsavel', 'tag', 'declaracao', 'vinculo_cliente', 'vinculo_processo',
               'vinculo_caso')),
  opcoes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ajuda      text,
  ativo      boolean NOT NULL DEFAULT true,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, chave)
);

-- fase_id nulo = formulário inicial do fluxo (o que se preenche para abrir o cartão)
CREATE TABLE IF NOT EXISTS fluxo_formularios (
  id        serial PRIMARY KEY,
  conta_id  integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id  integer NOT NULL,
  fase_id   integer,
  itens     jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, fluxo_id) REFERENCES fluxos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, fluxo_id, fase_id) REFERENCES fluxo_fases (conta_id, fluxo_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS fluxo_formularios_um ON fluxo_formularios (conta_id, fluxo_id, (coalesce(fase_id, 0)));

-- (sem ON DELETE CASCADE para fluxo/fase: fluxo ou fase com cartão não pode ser apagado)
CREATE TABLE IF NOT EXISTS cards (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fluxo_id          integer NOT NULL,
  fase_id           integer NOT NULL,
  titulo            text NOT NULL,
  valores           jsonb NOT NULL DEFAULT '{}'::jsonb,
  cliente_id        integer,
  caso_id           integer,
  processo_id       integer,
  lead_id           integer,
  conversa_id       integer,
  responsavel_id    integer,
  tags              text[] NOT NULL DEFAULT '{}',
  prazo             date,
  motivo_perda      text,
  arquivado         boolean NOT NULL DEFAULT false,
  entrou_na_fase_em timestamptz NOT NULL DEFAULT now(),
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, fluxo_id) REFERENCES fluxos (conta_id, id),
  FOREIGN KEY (conta_id, fluxo_id, fase_id) REFERENCES fluxo_fases (conta_id, fluxo_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE SET NULL (caso_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE SET NULL (conversa_id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS cards_por_fase ON cards (conta_id, fluxo_id, fase_id);
CREATE INDEX IF NOT EXISTS cards_por_cliente ON cards (conta_id, cliente_id) WHERE cliente_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cards_por_processo ON cards (conta_id, processo_id) WHERE processo_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS card_eventos (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id      integer NOT NULL,
  tipo         text NOT NULL CHECK (tipo IN ('criado', 'moveu', 'campo', 'comentario', 'tarefa', 'fluxo', 'arquivo', 'arquivado', 'desarquivado')),
  de           text,
  para         text,
  dados        jsonb,
  usuario_id   integer,           -- nulo = automação
  automacao_id integer,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX IF NOT EXISTS card_eventos_por_card ON card_eventos (conta_id, card_id, id);

CREATE TABLE IF NOT EXISTS card_comentarios (
  id         serial PRIMARY KEY,
  conta_id   integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id    integer NOT NULL,
  usuario_id integer,
  texto      text NOT NULL,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX IF NOT EXISTS card_comentarios_por_card ON card_comentarios (conta_id, card_id, id);

-- tarefas e anexos são os que já existem, agora podendo ficar ligados a um cartão
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS card_id integer;
ALTER TABLE tarefas DROP CONSTRAINT IF EXISTS tarefas_card_fk;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_card_fk
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE SET NULL (card_id);
CREATE INDEX IF NOT EXISTS tarefas_por_card ON tarefas (conta_id, card_id) WHERE card_id IS NOT NULL;

ALTER TABLE documentos_arquivos ADD COLUMN IF NOT EXISTS card_id integer;
ALTER TABLE documentos_arquivos DROP CONSTRAINT IF EXISTS documentos_arquivos_card_fk;
ALTER TABLE documentos_arquivos ADD CONSTRAINT documentos_arquivos_card_fk
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE SET NULL (card_id);
CREATE INDEX IF NOT EXISTS documentos_arquivos_por_card ON documentos_arquivos (conta_id, card_id) WHERE card_id IS NOT NULL;

-- isolamento entre escritórios
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fluxos', 'fluxo_fases', 'fluxo_transicoes', 'fluxo_campos', 'fluxo_formularios'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;

  -- cartão ligado a processo segue a visibilidade do processo; a secretaria (só a lista de processos, 046) não vê o
  -- conteúdo de cartão ligado a processo
  ALTER TABLE cards ENABLE ROW LEVEL SECURITY;
  ALTER TABLE cards FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'cards' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON cards
      USING (conta_id = conta_atual() AND (processo_id IS NULL OR (NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = cards.processo_id))))
      WITH CHECK (conta_id = conta_atual() AND (processo_id IS NULL OR (NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = cards.processo_id))));
  END IF;

  -- histórico e comentários seguem o cartão
  FOREACH t IN ARRAY ARRAY['card_eventos', 'card_comentarios'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = %I.card_id)) WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM cards c WHERE c.id = %I.card_id))', t, t, t);
    END IF;
  END LOOP;
END $$;
