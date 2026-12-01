/**
 * Dados temporários entre as telas de login e de definição de senha.
 * Ficam só na memória (nunca em rota, disco ou log) e são descartados ao usar.
 */
let pendente: { tempToken: string; cpf: string } | null = null;

export const fluxoLogin = {
  guardar(tempToken: string, cpf: string) { pendente = { tempToken, cpf }; },
  ler() { return pendente; },
  limpar() { pendente = null; },
};
