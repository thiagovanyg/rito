-- E11 do plano: agentes de IA (Claude) + jurisprudência pelo Jusratio.
--  • agentes: três tipos (peticionamento, atendimento, análise). Cada edição cria uma VERSÃO nova (agentes_versoes);
--    cada execução guarda a versão usada (agentes_execucoes);
--  • Jusratio: chave cifrada, teto de consultas por peça e os julgados pesquisados (pecas_jurisprudencia);
--  • a IA só gera RASCUNHO: a peça nasce "rascunho" e carrega a origem (agente e execução) para a auditoria.

-- ---------- agentes ----------
CREATE TABLE IF NOT EXISTS agentes (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo           text NOT NULL CHECK (tipo IN ('peticionamento', 'atendimento', 'analise')),
  nome           text NOT NULL,
  ativo          boolean NOT NULL DEFAULT false,          -- nasce desligado: só liga depois do teste
  arquivado      boolean NOT NULL DEFAULT false,
  versao_atual   integer NOT NULL DEFAULT 1,
  criado_por     integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS agentes_lista ON agentes (conta_id, arquivado, nome);

-- cada versão é imutável: editar o agente grava uma linha nova
CREATE TABLE IF NOT EXISTS agentes_versoes (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  agente_id   integer NOT NULL,
  versao      integer NOT NULL,
  config      jsonb NOT NULL,                              -- nome do módulo, instruções, prompt, ações, modelo de IA...
  criado_por  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, agente_id, versao),
  FOREIGN KEY (conta_id, agente_id) REFERENCES agentes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);

-- uma linha por execução (teste, automação, cartão, WhatsApp). Sem texto de cliente aqui: só o resumo do que rodou.
CREATE TABLE IF NOT EXISTS agentes_execucoes (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  agente_id    integer NOT NULL,
  versao       integer NOT NULL,
  origem       text NOT NULL CHECK (origem IN ('teste', 'automacao', 'manual', 'whatsapp')),
  usuario_id   integer,
  card_id      integer,
  peca_id      integer,
  situacao     text NOT NULL DEFAULT 'rodando' CHECK (situacao IN ('rodando', 'ok', 'erro', 'recusada')),
  saida_tipo   text,                                       -- campo | comentario | peca | resposta | analise
  detalhes     jsonb NOT NULL DEFAULT '{}'::jsonb,         -- modelo usado, dados trocados por marcador (contagem), consultas ao Jusratio...
  erro         text,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, agente_id) REFERENCES agentes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE SET NULL (card_id)
);
CREATE INDEX IF NOT EXISTS agentes_execucoes_lista ON agentes_execucoes (conta_id, agente_id, id DESC);

-- a peça gerada guarda de onde veio (a aprovação continua sendo do advogado, pelo fluxo da E08)
ALTER TABLE pecas ADD COLUMN IF NOT EXISTS agente_execucao_id integer;

-- ---------- Jusratio ----------
CREATE TABLE IF NOT EXISTS jusratio_config (
  conta_id          integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  ativo             boolean NOT NULL DEFAULT false,
  token_cifrado     text,
  token_fim         text,
  teto_por_peca     integer NOT NULL DEFAULT 5 CHECK (teto_por_peca BETWEEN 1 AND 30),   -- consultas (1 crédito cada) por peça
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);

-- julgados que o agente pode citar (só o que veio do Jusratio): tribunal, número, data, ementa e link
CREATE TABLE IF NOT EXISTS pecas_jurisprudencia (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  execucao_id    integer NOT NULL,
  ident          text NOT NULL,                            -- J1, J2... é o que o agente cita
  tribunal       text,
  numero         text,
  data_julgamento text,
  ementa         text,
  link           text,
  fonte_id       text,                                     -- identificador do documento no Jusratio
  superado       boolean,                                  -- null = não conferido; true = precedente superado (overruling)
  criado_em      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, execucao_id, ident),
  FOREIGN KEY (conta_id, execucao_id) REFERENCES agentes_execucoes (conta_id, id) ON DELETE CASCADE
);

-- ---------- isolamento entre escritórios ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agentes', 'agentes_versoes', 'agentes_execucoes', 'jusratio_config', 'pecas_jurisprudencia'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
