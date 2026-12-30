import { DatePipe } from "@angular/common";
import { Component, computed, input, linkedSignal, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AnuncioCardComponent } from "@/components/shopping/anuncio-card/anuncio-card.component";
import { brl, telefoneWhatsApp } from "@/lib/financeiro-types";
import type { AtividadePerfil, PerfilNaComunidade } from "@/lib/perfil";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";

const POR_VEZ = 10;

const ICONE: Record<AtividadePerfil["tipo"], IconeNome> = {
  ENTRADA: "home",
  CLAIM: "five-five",
  MERCARI: "shopping-bag",
  FEEDBACK: "star",
  PAGAMENTO: "wallet",
  REPASSE: "transfer",
  ENVIO: "transporter",
};

/** Itens e atividades da pessoa na comunidade aberta. O servidor já manda só o que se pode ver. */
@Component({
  selector: "app-perfil-comunidade",
  imports: [AnuncioCardComponent, DatePipe, FotoItemComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./perfil-comunidade.component.html",
  styleUrl: "./perfil-comunidade.component.scss",
})
export class PerfilComunidadeComponent {
  readonly dados = input.required<PerfilNaComunidade>();
  readonly meu = input(false);

  protected readonly ICONE = ICONE;
  protected readonly ABAS = [
    { id: "itens", nome: "itens" },
    { id: "anuncios", nome: "à venda" },
    { id: "atividades", nome: "atividades" },
  ] as const;
  protected readonly aba = signal<"itens" | "anuncios" | "atividades">("itens");
  /** Volta ao começo quando a aba ou o perfil muda. */
  protected readonly limite = linkedSignal({
    source: () => [this.aba(), this.dados()],
    computation: () => POR_VEZ,
  });
  protected readonly itens = computed(() => this.dados().itens.slice(0, this.limite()));
  protected readonly atividades = computed(() => this.dados().atividades.slice(0, this.limite()));
  protected readonly anuncios = computed(() => this.dados().anuncios.slice(0, this.limite()));
  protected readonly temMais = computed(() => {
    return this.dados()[this.aba()].length > this.limite();
  });
  /** O que a equipe recebe ou o que a pessoa deixou visível. */
  protected readonly telefone = computed(
    () => this.dados().contato?.telefone ?? this.dados().telefone,
  );
  protected readonly whatsapp = computed(() => {
    const numero = telefoneWhatsApp(this.telefone() ?? "");
    return numero ? `https://wa.me/${numero}` : null;
  });

  protected readonly valor = (cents: number) => brl(cents / 100);
  protected quantos(aba: "itens" | "anuncios" | "atividades"): string {
    const { totalItens, anuncios } = this.dados();
    if (aba === "atividades") return "";
    return ` (${aba === "itens" ? totalItens : anuncios.length})`;
  }
  protected verMais(): void {
    this.limite.update((n) => n + POR_VEZ);
  }
}
