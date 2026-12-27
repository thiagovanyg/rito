-- Contratos e protocolos de antes do Rito (a planilha do escritório): só para o painel contar. Não cria cartão, cliente nem
-- processo. Uma linha por caso, com contrato, protocolo ou os dois. origem + origem_id: importar de novo não duplica.
CREATE TABLE IF NOT EXISTS contratos_historico (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  origem          text NOT NULL,
  origem_id       text NOT NULL,
  cliente         text NOT NULL,
  parte_contraria text,
  tipo            text,
  area            text,
  canal           text,
  responsavel     text,
  contrato_em     date,
  desistiu        boolean NOT NULL DEFAULT false,
  protocolo_em    date,
  acao_nova       boolean NOT NULL DEFAULT true,
  processo        text,
  tribunal        text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  CHECK (contrato_em IS NOT NULL OR protocolo_em IS NOT NULL),
  UNIQUE (conta_id, origem, origem_id)
);
-- o mesmo processo não conta duas vezes, venha de onde vier
CREATE UNIQUE INDEX IF NOT EXISTS contratos_historico_processo ON contratos_historico (conta_id, processo) WHERE processo IS NOT NULL;

ALTER TABLE contratos_historico ENABLE ROW LEVEL SECURITY;
ALTER TABLE contratos_historico FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS isolamento ON contratos_historico;
-- quem só vê os próprios processos não vê o histórico: ele não diz de quem é cada caso
CREATE POLICY isolamento ON contratos_historico USING (conta_id = conta_atual() AND ve_todos_processos()) WITH CHECK (conta_id = conta_atual());
