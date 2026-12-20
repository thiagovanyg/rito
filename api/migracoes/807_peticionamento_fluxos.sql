-- E08: peças ligadas aos cartões, aprovação por advogado, travas de fase, protocolo "por fora", cargo de assistente
-- jurídico e uso autorizado do certificado do responsável.

-- assistente jurídico: os acessos de um advogado, sem aprovar peça (não é inscrito na OAB)
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_papel_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_papel_check CHECK (papel IN ('dono', 'advogado', 'assistente', 'estagiario', 'secretaria'));
ALTER TABLE cargos DROP CONSTRAINT IF EXISTS cargos_papel_base_check;
ALTER TABLE cargos ADD CONSTRAINT cargos_papel_base_check CHECK (papel_base IN ('advogado', 'assistente', 'estagiario', 'secretaria'));

ALTER TABLE pecas ADD COLUMN IF NOT EXISTS card_id integer;
ALTER TABLE pecas ADD COLUMN IF NOT EXISTS aprovada_por integer;
ALTER TABLE pecas ADD COLUMN IF NOT EXISTS aprovada_em timestamptz;
ALTER TABLE pecas ADD COLUMN IF NOT EXISTS aprovada_versao integer;
ALTER TABLE pecas ADD COLUMN IF NOT EXISTS citacoes jsonb;
ALTER TABLE pecas DROP CONSTRAINT IF EXISTS pecas_card_fk;
ALTER TABLE pecas ADD CONSTRAINT pecas_card_fk FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE SET NULL (card_id);
CREATE INDEX IF NOT EXISTS pecas_por_card ON pecas (conta_id, card_id) WHERE card_id IS NOT NULL;

ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS peca_id integer;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS aprovada_por integer;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS aprovada_em timestamptz;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS aprovada_conferencia text;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS certificado_de integer;
ALTER TABLE peticoes DROP CONSTRAINT IF EXISTS peticoes_peca_fk;
ALTER TABLE peticoes ADD CONSTRAINT peticoes_peca_fk FOREIGN KEY (conta_id, peca_id) REFERENCES pecas (conta_id, id) ON DELETE SET NULL (peca_id);

ALTER TABLE mni_acessos ADD COLUMN IF NOT EXISTS certificado_de integer;

ALTER TABLE processos ADD COLUMN IF NOT EXISTS area text;
ALTER TABLE processos ADD COLUMN IF NOT EXISTS tipo_acao text;

-- o que a fase exige para o cartão entrar nela
ALTER TABLE fluxo_fases ADD COLUMN IF NOT EXISTS exige text;
ALTER TABLE fluxo_fases DROP CONSTRAINT IF EXISTS fluxo_fases_exige_check;
ALTER TABLE fluxo_fases ADD CONSTRAINT fluxo_fases_exige_check CHECK (exige IN ('peca', 'peca_aprovada', 'protocolo'));

ALTER TABLE card_eventos DROP CONSTRAINT IF EXISTS card_eventos_tipo_check;
ALTER TABLE card_eventos ADD CONSTRAINT card_eventos_tipo_check
  CHECK (tipo IN ('criado', 'moveu', 'campo', 'comentario', 'tarefa', 'fluxo', 'arquivo', 'arquivado', 'desarquivado', 'peca', 'protocolo'));

CREATE TABLE IF NOT EXISTS card_protocolos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  card_id     integer NOT NULL,
  origem      text NOT NULL CHECK (origem IN ('rito', 'fora')),
  numero      text NOT NULL,
  peticao_id  integer,
  anexo_id    integer,
  usuario_id  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, card_id) REFERENCES cards (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS card_protocolos_por_card ON card_protocolos (conta_id, card_id);

CREATE TABLE IF NOT EXISTS certificado_autorizacoes (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL,
  consultar     boolean NOT NULL DEFAULT false,
  protocolar    boolean NOT NULL DEFAULT false,
  concedido_por integer,
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, usuario_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['card_protocolos', 'certificado_autorizacoes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

-- quem foi autorizado pode LER (nunca alterar) a credencial do responsável, para a API usá-la no clique dele
DROP POLICY IF EXISTS delegada ON credenciais_mni;
CREATE POLICY delegada ON credenciais_mni FOR SELECT USING (
  conta_id = conta_atual()
  AND EXISTS (SELECT 1 FROM certificado_autorizacoes a WHERE a.usuario_id = usuario_atual() AND (a.consultar OR a.protocolar))
  AND EXISTS (SELECT 1 FROM usuarios d WHERE d.id = credenciais_mni.usuario_id AND d.papel = 'dono'));
