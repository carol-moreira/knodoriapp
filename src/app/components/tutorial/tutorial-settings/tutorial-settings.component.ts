import { Component, inject } from "@angular/core";
import { TutorialService } from "@/services/tutorial.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Preferências › tutorial: ver de novo, inteiro ou por assunto, ou continuar de onde parou. */
@Component({
  selector: "app-tutorial-settings",
  imports: [IconeSolidoDirective],
  templateUrl: "./tutorial-settings.component.html",
  styleUrl: "./tutorial-settings.component.scss",
})
export class TutorialSettingsComponent {
  protected readonly tutorial = inject(TutorialService);
}
