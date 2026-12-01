/** Utilitários de CPF do App Motorista. */
export const somenteDigitos = (v?: string | null) => (v || '').replace(/\D/g, '');

/** Valida os dígitos verificadores do CPF (rejeita sequências repetidas). */
export function cpfValido(valor?: string | null): boolean {
  const cpf = somenteDigitos(valor);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digito = (base: string, pesoInicial: number) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (pesoInicial - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(cpf.slice(0, 9), 10) === Number(cpf[9]) && digito(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

/** CPF mascarado para exibição e logs: ***.456.789-** */
export function mascararCpf(valor?: string | null): string {
  const cpf = somenteDigitos(valor);
  if (cpf.length !== 11) return '***';
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}
