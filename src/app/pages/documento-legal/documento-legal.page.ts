import { Component, computed, inject, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ArrowLeft } from "lucide-angular";
import { RASCUNHO, VERSOES } from "@/lib/legal";
import { DOCUMENTOS, type PaginaLegal } from "@/lib/legal-textos";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";

/** Rotas públicas "/termos", "/privacidade" e "/termo-gom". */
@Component({
  selector: "app-documento-legal-page",
  imports: [IconDirective, RouterLink],
  templateUrl: "./documento-legal.page.html",
  styleUrl: "./documento-legal.page.scss",
})
export class DocumentoLegalPage {
  /** Vem de `data` da rota. */
  readonly pagina = input.required<PaginaLegal>();

  private readonly auth = inject(AuthService);

  protected readonly icons = { ArrowLeft };
  protected readonly rascunho = RASCUNHO;
  protected readonly doc = computed(() => DOCUMENTOS[this.pagina()]);
  protected readonly versao = computed(() =>
    VERSOES[this.pagina() === "termo-gom" ? "GOM" : "TERMOS"].split("-").reverse().join("/"),
  );
  protected readonly voltar = computed(() => (this.auth.user() ? "/preferencias" : "/login"));
  protected readonly outros = computed(() =>
    (Object.keys(DOCUMENTOS) as PaginaLegal[])
      .filter((p) => p !== this.pagina())
      .map((p) => ({ rota: `/${p}`, titulo: DOCUMENTOS[p].titulo })),
  );

  protected ehLista(b: string | string[]): b is string[] {
    return Array.isArray(b);
  }
}
