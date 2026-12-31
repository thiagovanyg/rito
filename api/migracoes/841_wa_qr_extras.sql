-- WhatsApp: QR Code também nos números extras da Organização (até aqui, só no pessoal).
-- A Organização (principal) continua em Integrações; campanhas continuam na API oficial da Meta.
-- Número extra por QR Code nunca envia nada sozinho: a API recusa (src/atendimento.js), e o banco não deixa liberar.
UPDATE wa_numeros SET envia_automacao = false WHERE provedor = 'baileys' AND envia_automacao;

ALTER TABLE wa_numeros DROP CONSTRAINT wa_numeros_provedor_check;
ALTER TABLE wa_numeros ADD CONSTRAINT wa_numeros_provedor_check
  CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi', 'conexao', 'baileys')
    AND (provedor = 'conexao') = principal AND (provedor <> 'baileys' OR (funcao <> 'campanhas' AND NOT envia_automacao)));
