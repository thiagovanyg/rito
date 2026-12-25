// Carregado antes dos testes (npm test): quem não monta um DJEN de mentira não pode consultar o de verdade. Além de não
// incomodar o serviço público com números fictícios, evita a espera de 3,5 s entre consultas no fim de cada arquivo.
process.env.DJEN_URL ??= 'http://127.0.0.1:1';
process.env.DJEN_INTERVALO_MS ??= '0';
