import { Component, inject } from "@angular/core";
import { Router } from "@angular/router";
import { LayoutComponent } from "./components/layout/layout.component";
import { TutorialComponent } from "./components/tutorial/tutorial.component";
import { ComprovanteDialogComponent } from "./shared/comprovante/comprovante-dialog.component";
import { AvisosComponent } from "./shared/avisos/avisos.component";
import { ConfirmDialogComponent } from "./shared/confirm-dialog/confirm-dialog.component";
import { AppErrorService } from "./services/app-error.service";
import { PushService } from "./services/push.service";
import { ThemeService } from "./services/theme.service";

@Component({
  selector: "app-root",
  imports: [
    LayoutComponent,
    ConfirmDialogComponent,
    ComprovanteDialogComponent,
    AvisosComponent,
    TutorialComponent,
  ],
  templateUrl: "./app.html",
  styleUrl: "./app.scss",
})
export class App {
  protected readonly errors = inject(AppErrorService);
  private readonly router = inject(Router);

  constructor() {
    // Instancia o tema na inicialização (aplica data-theme e .dark no <html>)
    inject(ThemeService);
    // Religa o push deste aparelho à sessão
    inject(PushService);
  }

  protected tryAgain(): void {
    this.errors.reset();
    void this.router.navigateByUrl(this.router.url, { onSameUrlNavigation: "reload" });
  }
}
