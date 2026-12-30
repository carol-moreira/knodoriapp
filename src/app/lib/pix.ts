/**
 * Pix "copia e cola" com valor (BR Code estático, manual do Banco Central). Só monta o texto: quem
 * confere o pagamento é a equipe, pelo comprovante.
 */

export type TipoChavePix = "CPF" | "CNPJ" | "CELULAR" | "EMAIL" | "ALEATORIA";

export const TIPOS_CHAVE_PIX: { value: TipoChavePix; label: string; exemplo: string }[] = [
  { value: "EMAIL", label: "e-mail", exemplo: "contato@exemplo.com" },
  { value: "CELULAR", label: "celular", exemplo: "(11) 98765-4321" },
  { value: "CPF", label: "CPF", exemplo: "000.000.000-00" },
  { value: "CNPJ", label: "CNPJ", exemplo: "00.000.000/0000-00" },
  { value: "ALEATORIA", label: "chave aleatória", exemplo: "123e4567-e89b-12d3-a456-426614174000" },
];

/** Limites do BR Code para quem recebe. */
export const PIX_NOME_MAX = 25;
export const PIX_CIDADE_MAX = 15;

/** Dígito verificador módulo 11. No CNPJ com letras, cada uma vale o código ASCII menos 48. */
function digito(base: string, pesoMax: number): number {
  let peso = 2;
  let soma = 0;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += (base.charCodeAt(i) - 48) * peso;
    peso = peso === pesoMax ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

function documentoValido(doc: string, tamanho: number, pesoMax: number): boolean {
  if (doc.length !== tamanho || /^(.)\1+$/.test(doc)) return false;
  const base = doc.slice(0, -2);
  const d1 = digito(base, pesoMax);
  return doc.endsWith(`${d1}${digito(base + d1, pesoMax)}`);
}

/** A chave no formato em que o Banco Central a guarda; null se ela não é válida para o tipo. */
export function normalizarChave(tipo: TipoChavePix, texto: string): string | null {
  const s = texto.trim();
  const digitos = s.replace(/\D/g, "");
  switch (tipo) {
    case "CPF":
      return documentoValido(digitos, 11, 11) ? digitos : null;
    case "CNPJ": {
      const cnpj = s.replace(/[\s./-]/g, "").toUpperCase();
      return /^[0-9A-Z]{12}\d{2}$/.test(cnpj) && documentoValido(cnpj, 14, 9) ? cnpj : null;
    }
    case "CELULAR": {
      const numero = digitos.length === 13 && digitos.startsWith("55") ? digitos.slice(2) : digitos;
      return /^[1-9]{2}9\d{8}$/.test(numero) ? `+55${numero}` : null;
    }
    case "EMAIL": {
      const email = s.toLowerCase();
      return email.length <= 77 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
    }
    case "ALEATORIA": {
      const chave = s.toLowerCase();
      return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(chave) ? chave : null;
    }
  }
}

/** Sem acentos nem símbolos: alguns bancos recusam o código com eles. */
export const textoPix = (s: string, max: number): string =>
  s
    .normalize("NFD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();

const campo = (id: string, valor: string) =>
  `${id}${String(valor.length).padStart(2, "0")}${valor}`;

/** CRC-16/CCITT-FALSE, em 4 dígitos hexadecimais. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export interface DadosPix {
  /** Já normalizada. */
  chave: string;
  nome: string;
  cidade: string;
  valorCents: number;
}

/** O código que a pessoa cola no aplicativo do banco. */
export function codigoPix({ chave, nome, cidade, valorCents }: DadosPix): string {
  const semCrc =
    campo("00", "01") +
    campo("26", campo("00", "br.gov.bcb.pix") + campo("01", chave)) +
    campo("52", "0000") +
    campo("53", "986") +
    campo("54", (valorCents / 100).toFixed(2)) +
    campo("58", "BR") +
    campo("59", textoPix(nome, PIX_NOME_MAX)) +
    campo("60", textoPix(cidade, PIX_CIDADE_MAX)) +
    campo("62", campo("05", "***")) +
    "6304";
  return semCrc + crc16(semCrc);
}
