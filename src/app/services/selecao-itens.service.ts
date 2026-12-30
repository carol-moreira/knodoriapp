import { Injectable, signal } from "@angular/core";

/**
 * Seleção de itens para as ações em massa (ids do banco). Uma lista por vez: começar em uma CEG
 * encerra a que estava aberta em outra, porque a barra de ações é uma só.
 */
@Injectable({ providedIn: "root" })
export class SelecaoItensService {
  /** Id da CEG ou "banco"; null = ninguém está selecionando. */
  readonly onde = signal<string | null>(null);
  readonly ids = signal<ReadonlySet<string>>(new Set());

  abrir(onde: string): void {
    this.ids.set(new Set());
    this.onde.set(onde);
  }

  /** Só encerra a própria: outra lista pode já ter começado a dela. */
  fechar(onde: string): void {
    if (this.onde() !== onde) return;
    this.onde.set(null);
    this.ids.set(new Set());
  }

  alternar(id: string): void {
    this.ids.update((prev) => {
      const ids = new Set(prev);
      if (!ids.delete(id)) ids.add(id);
      return ids;
    });
  }

  /** Marca todos os `ids`, ou desmarca se já estavam todos marcados. */
  alternarTodos(ids: string[]): void {
    const todos = ids.every((id) => this.ids().has(id));
    this.ids.update((prev) => {
      const novo = new Set(prev);
      for (const id of ids)
        if (todos) novo.delete(id);
        else novo.add(id);
      return novo;
    });
  }
}
