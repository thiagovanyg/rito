-- Áudio e vídeo que o CONTATO manda pelo WhatsApp (QR) passam a ser guardados em wa_midias (como foto e documento) e o áudio
-- pode ser transcrito em texto pela OpenAI (src/wa-transcricao.js). O texto fica junto da mídia, NUNCA em wa_mensagens.texto:
-- assim ele não chega ao assistente por engano (e, se um dia chegar, tem de passar por src/sigilo.js).
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_situacao text
  CHECK (transcricao_situacao IN ('pendente', 'pronta', 'falhou', 'indisponivel'));   -- NULL = não se aplica (foto, documento, vídeo, áudio da equipe)
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_texto text;
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_modelo text;
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_tentativas integer NOT NULL DEFAULT 0;
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_aviso text;                 -- motivo em português simples (sem dados sensíveis)
ALTER TABLE wa_midias ADD COLUMN IF NOT EXISTS transcricao_em timestamptz;

-- Liga/desliga por escritório (só o dono muda). A chave e o aceite de IA na nuvem vêm de ia_provedores ('openai').
CREATE TABLE IF NOT EXISTS wa_transcricao_config (
  conta_id       integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  ligada         boolean NOT NULL DEFAULT false,
  modelo         text,
  atualizado_por integer,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, atualizado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (atualizado_por)
);
ALTER TABLE wa_transcricao_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_transcricao_config FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'wa_transcricao_config' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON wa_transcricao_config USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;
