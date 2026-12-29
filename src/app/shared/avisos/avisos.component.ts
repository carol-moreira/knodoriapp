import { Component, computed, inject } from "@angular/core";
import { IconeAnimadoComponent } from "../icone-animado/icone-animado.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { AvisosService } from "./avisos.service";

@Component({
  selector: "app-avisos",
  imports: [IconeSolidoDirective, IconeAnimadoComponent],
  templateUrl: "./avisos.component.html",
  styleUrl: "./avisos.component.scss",
})
export class AvisosComponent {
  protected readonly avisos = inject(AvisosService);
  /** Lista de zero ou um: o `track` recria o pop-up (e a animação) a cada sucesso novo. */
  protected readonly sucessos = computed(() => {
    const s = this.avisos.sucessoAtual();
    return s ? [s] : [];
  });
}
