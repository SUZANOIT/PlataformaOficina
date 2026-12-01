import { somenteDigitos } from './cpf';

/** Regras da senha pessoal (o backend aplica as mesmas e é quem decide). */
export function erroNovaSenha(senha: string, confirmacao: string, cpf?: string): string | null {
  if (senha.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
  if (senha.length > 72) return 'A senha deve ter no máximo 72 caracteres.';
  if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return 'Use letras e números na senha.';
  const digitosCpf = somenteDigitos(cpf);
  if (digitosCpf.length === 11 && somenteDigitos(senha).includes(digitosCpf)) return 'A senha não pode conter o seu CPF.';
  if (senha !== confirmacao) return 'As senhas não conferem.';
  return null;
}
