import { Injectable, signal } from "@angular/core";

const CHAVE = "knodori-sem-abertura";

/** A próxima carga da página é continuação desta (ida ao Google, troca de conta): sem abertura. */
export function pularProximaAbertura(): void {
  try {
    sessionStorage.setItem(CHAVE, "1");
  } catch {
    // Sem armazenamento, a abertura só aparece de novo
  }
}

function eraContinuacao(): boolean {
  try {
    const sim = sessionStorage.getItem(CHAVE) === "1";
    sessionStorage.removeItem(CHAVE);
    return sim;
  } catch {
    return false;
  }
}

/** A abertura (capa preta) aparece uma vez a cada vez que o app abre, antes de qualquer etapa. */
@Injectable({ providedIn: "root" })
export class AberturaService {
  readonly vista = signal(eraContinuacao());
}
