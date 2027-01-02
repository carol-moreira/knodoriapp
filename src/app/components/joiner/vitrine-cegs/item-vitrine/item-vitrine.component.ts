import { SeloGrupoComponent } from "@/shared/selo-grupo/selo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { Component, input, output } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { Imagem } from "@/lib/imagem-types";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ListaTagsComponent } from "@/shared/lista-tags/lista-tags.component";
import { PrecoComponent } from "@/shared/preco/preco.component";

/** O que a linha mostra, igual para item de CEG e avulso. */
export interface ItemNaVitrine {
  id: string;
  codigo: string;
  nome: string;
  valor: number;
  valorCheio?: number;
  tags?: string[];
  grupo?: Grupo;
  grupoKpop?: string;
  fotos?: Imagem[];
  /** De onde é (nome da CEG): só na parte de SALE, que mistura tudo. */
  origem: string;
  selos: { texto: string; cls: string }[];
  /** `COMPRA`: já é da pessoa. null: já tem claim dela ou não aceita. */
  acao: "CLAIM" | "COMPRA" | null;
  comFila: boolean;
  /** Reservado pela equipe ou para alguém. */
  indisponivel?: boolean;
  /** Por que o claim está desligado agora. */
  bloqueio?: string;
  darClaim: (chave?: string) => Promise<void>;
}

@Component({
  selector: "app-item-vitrine",
  imports: [
    SeloGrupoComponent,
    FotoItemComponent,
    IconeSolidoDirective,
    ListaTagsComponent,
    PrecoComponent,
    RouterLink,
  ],
  templateUrl: "./item-vitrine.component.html",
  styleUrl: "./item-vitrine.component.scss",
})
export class ItemVitrineComponent {
  readonly item = input.required<ItemNaVitrine>();
  readonly mostrarOrigem = input(false);
  readonly claim = output<void>();
}
