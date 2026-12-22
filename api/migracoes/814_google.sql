-- E13 do plano: Google Drive e Google Agenda + registro das integrações.
--  • google_config: um registro por escritório (cliente OAuth e token CIFRADOS, estrutura de pastas, agenda, opções);
--  • google_estados: o "state" do OAuth (uso único, vale 10 minutos) para o retorno do Google só valer para quem pediu;
--  • drive_pastas: a pasta do Drive de cada cliente, caso, processo ou cartão (para não criar pasta repetida);
--  • drive_fila: documentos recebidos esperando uma pessoa confirmar o envio ao Drive (ou enviados sozinhos, se o dono ligar);
--  • agenda_envios: o que já foi para o Google Agenda (um sentido: Rito → Google);
--  • integracao_logs: o que cada integração fez e onde falhou, sem nenhum segredo, para a tela Integrações.

CREATE TABLE IF NOT EXISTS google_config (
  conta_id          integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  modo              text NOT NULL DEFAULT 'simulado' CHECK (modo IN ('simulado', 'real')),
  cliente_cifrado   text,                                  -- {"id":"...","segredo":"..."} cifrado (src/segredos.js)
  cliente_fim       text,                                  -- só o final do ID do cliente, para a tela reconhecer
  token_cifrado     text,                                  -- token de renovação cifrado (modo real)
  conta_google      text,                                  -- e-mail da conta Google conectada
  conectado_em      timestamptz,
  conectado_por     integer,
  raiz_nome         text NOT NULL DEFAULT 'Clientes',
  subpastas         text[] NOT NULL DEFAULT ARRAY['Documentos', 'Protocolo', 'Peças'],
  agenda_id         text,
  agenda_nome       text,
  agenda_ativa      boolean NOT NULL DEFAULT false,        -- manda compromissos e prazos para a agenda escolhida
  envio_automatico  boolean NOT NULL DEFAULT false,        -- documento recebido vai ao Drive sem confirmação (padrão: pessoa confirma)
  ia_classificar    boolean NOT NULL DEFAULT false,        -- IA ajuda a dizer o tipo do documento (só com o aceite do provedor)
  ia_provedor       text,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS google_estados (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  hash        text NOT NULL UNIQUE,
  usuario_id  integer NOT NULL,
  expira_em   timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS drive_pastas (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  entidade    text NOT NULL CHECK (entidade IN ('cliente', 'caso', 'processo', 'card')),
  entidade_id integer NOT NULL,
  pasta_id    text NOT NULL,
  link        text,
  subpastas   jsonb NOT NULL DEFAULT '{}'::jsonb,          -- nome → id da subpasta
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, entidade, entidade_id)
);

CREATE TABLE IF NOT EXISTS drive_fila (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fonte            text NOT NULL CHECK (fonte IN ('midia', 'arquivo')),   -- wa_midias (chegou no WhatsApp) ou documentos_arquivos (anexo do cartão)
  fonte_id         integer NOT NULL,
  card_id          integer,
  cliente_id       integer,
  conversa_id      integer,
  nome_original    text NOT NULL,
  mime             text,
  tamanho          integer,
  legenda          text,
  tipo_sugerido    text,                                   -- RG, Comprovante de residência...
  sugerido_por     text NOT NULL DEFAULT 'nome' CHECK (sugerido_por IN ('nome', 'ia')),
  tipo             text,                                   -- o que a pessoa confirmou
  nome_final       text,
  subpasta         text,
  numero_pessoal   boolean NOT NULL DEFAULT false,         -- chegou pelo número pessoal (exceção decidida pelo dono)
  situacao         text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviado', 'erro', 'descartado')),
  automatico       boolean NOT NULL DEFAULT false,
  erro             text,
  drive_arquivo_id text,
  drive_link       text,
  decidido_por     integer,
  decidido_em      timestamptz,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, fonte, fonte_id)
);
CREATE INDEX IF NOT EXISTS drive_fila_situacao ON drive_fila (conta_id, situacao, criado_em DESC);

CREATE TABLE IF NOT EXISTS agenda_envios (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  origem       text NOT NULL CHECK (origem IN ('compromisso', 'prazo')),
  origem_id    integer NOT NULL,
  agenda_id    text NOT NULL,
  evento_id    text NOT NULL,
  resumo       text NOT NULL,                              -- impressão do que foi enviado (para só reenviar o que mudou)
  enviado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, origem, origem_id)
);

CREATE TABLE IF NOT EXISTS integracao_logs (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  integracao  text NOT NULL,                               -- google_drive, google_agenda, google, zapsign, whatsapp, ia
  nivel       text NOT NULL CHECK (nivel IN ('info', 'aviso', 'erro')),
  etapa       text NOT NULL,                               -- onde aconteceu (ex.: "Enviar arquivo ao Drive")
  mensagem    text NOT NULL,                               -- o que houve, em português simples
  dica        text,                                        -- como resolver
  detalhe     jsonb NOT NULL DEFAULT '{}'::jsonb,          -- códigos e números; NUNCA chave, token nem conteúdo de documento
  usuario_id  integer,
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integracao_logs_recentes ON integracao_logs (conta_id, integracao, criado_em DESC);

-- ---------- isolamento entre escritórios ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['google_config', 'google_estados', 'drive_pastas', 'drive_fila', 'agenda_envios', 'integracao_logs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;
