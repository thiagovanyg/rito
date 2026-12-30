-- WhatsApp, etapa 2: cada conversa pertence a UM número do escritório.
--  • O número principal (o de Conexões) ganha uma linha em wa_numeros, a "Organização". Ela não tem provedor nem credencial
--    próprios: provedor 'conexao' quer dizer "o que está em wa_conexoes", e a sessão do QR continua na pasta conta-<id>.
--    Nada é movido, copiado nem aberto: não pede QR de novo.
--  • As conversas sem número passam a apontar para ela. Instagram não é número de WhatsApp: continua sem número.
--  • O mesmo contato em dois números são duas conversas, e uma mensagem entre dois números do escritório fica nos dois lados.
-- A versão anterior do Rito NÃO funciona com este banco (usa ON CONFLICT (conta_id, jid)). Para voltar atrás:
-- scripts/voltar-835.sql (explicado em api/README.md).

ALTER TABLE wa_numeros ADD COLUMN IF NOT EXISTS principal boolean NOT NULL DEFAULT false;
ALTER TABLE wa_numeros DROP CONSTRAINT IF EXISTS wa_numeros_provedor_check;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_provedor_check
  CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi', 'conexao') AND (provedor = 'conexao') = principal);
-- a Organização nunca é desativada nem vira número pessoal
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_principal_check CHECK (NOT principal OR (ativo AND funcao <> 'pessoal'));
CREATE UNIQUE INDEX wa_numeros_um_principal ON wa_numeros (conta_id) WHERE principal;

-- quem usa o número principal: tem conversa nele, já conectou ou escolheu um provedor. Os outros ganham a linha no
-- primeiro uso (src/wa-principal.js). Se já existe um número chamado "Organização", o nome ganha um complemento.
INSERT INTO wa_numeros (conta_id, nome, provedor, principal)
SELECT ct.id, (SELECT x.nome FROM (VALUES (1, 'Organização'), (2, 'Organização (principal)'), (3, 'Organização (principal) ' || ct.id)) x (ordem, nome)
    WHERE NOT EXISTS (SELECT 1 FROM wa_numeros n WHERE n.conta_id = ct.id AND lower(n.nome) = lower(x.nome)) ORDER BY x.ordem LIMIT 1), 'conexao', true
FROM contas ct
WHERE EXISTS (SELECT 1 FROM wa_conversas c WHERE c.conta_id = ct.id AND c.canal = 'whatsapp' AND c.numero_id IS NULL)
   OR EXISTS (SELECT 1 FROM wa_conexoes w WHERE w.conta_id = ct.id AND (w.conectado_em IS NOT NULL OR w.situacao <> 'desconectado' OR w.provedor_ativo IS NOT NULL));

UPDATE wa_conversas c SET numero_id = n.id FROM wa_numeros n
WHERE n.conta_id = c.conta_id AND n.principal AND c.canal = 'whatsapp' AND c.numero_id IS NULL;

-- conversa por escritório + número + contato
ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_conta_id_jid_key;
CREATE UNIQUE INDEX wa_conversas_contato ON wa_conversas (conta_id, jid, numero_id) NULLS NOT DISTINCT;
-- toda conversa de WhatsApp tem número (e, se alguma ficou para trás acima, a migração inteira é desfeita aqui)
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_com_numero CHECK (canal <> 'whatsapp' OR numero_id IS NOT NULL);
-- número com conversa não é apagado (antes, elas iam para o principal e se misturavam): o Rito só desativa
ALTER TABLE wa_conversas DROP CONSTRAINT wa_conversas_numero_fk;
ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_numero_fk FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id);

-- o id da mensagem no WhatsApp é o mesmo para quem manda e para quem recebe: única dentro da conversa, não do escritório
DROP INDEX wa_mensagens_wa_id;
CREATE UNIQUE INDEX wa_mensagens_wa_id ON wa_mensagens (conta_id, wa_id, conversa_id) WHERE wa_id IS NOT NULL;
