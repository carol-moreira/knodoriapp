import { Component, inject } from "@angular/core";
import { X } from "lucide-angular";
import { IconDirective } from "../icon.directive";
import { AvisosService } from "./avisos.service";

@Component({
  selector: "app-avisos",
  imports: [IconDirective],
  templateUrl: "./avisos.component.html",
  styleUrl: "./avisos.component.scss",
})
export class AvisosComponent {
  protected readonly avisos = inject(AvisosService);
  protected readonly icons = { X };
}
