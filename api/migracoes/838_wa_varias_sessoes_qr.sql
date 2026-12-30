-- WhatsApp, etapa 5: mais de um número por QR Code no mesmo escritório.
--  • wa_numeros aceita o provedor 'baileys' (QR Code), por enquanto só em número PESSOAL. A Organização não muda: continua com o
--    provedor 'conexao', a conexão em wa_conexoes e a pasta conta-<id>. A pasta dos outros é conta-<id>-n<numero> (src/whatsapp.js).
--  • situacao, ultimo_erro (o motivo da última queda) e conectado_em: só dos números por QR; nos outros ficam vazios.
--  • telefone_conectado: o telefone do primeiro celular que leu o QR. O pessoal não troca de telefone, porque as conversas são dele.
--  • wa_conexoes.max_pessoais_qr: quantos pessoais por QR o escritório pode ter ativos. Só o dono muda.
-- Nada é movido, e nenhuma credencial fica no banco. Para voltar atrás basta trocar o código (api/README.md).

ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_provedor_check;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_provedor_check
  CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi', 'conexao', 'baileys')
    AND (provedor = 'conexao') = principal AND (provedor <> 'baileys' OR funcao = 'pessoal'));

ALTER TABLE wa_numeros ADD COLUMN situacao text CHECK (situacao IN ('desconectado', 'aguardando_qr', 'conectando', 'conectado'));
ALTER TABLE wa_numeros ADD COLUMN ultimo_erro text;
ALTER TABLE wa_numeros ADD COLUMN conectado_em timestamptz;
ALTER TABLE wa_numeros ADD COLUMN telefone_conectado text CHECK (telefone_conectado ~ '^[0-9]{8,15}$');

ALTER TABLE wa_conexoes ADD COLUMN max_pessoais_qr smallint NOT NULL DEFAULT 3 CHECK (max_pessoais_qr BETWEEN 0 AND 30);
