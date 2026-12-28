import { CdkTrapFocus } from "@angular/cdk/a11y";
import { DomPortalOutlet, TemplatePortal } from "@angular/cdk/portal";
import { DOCUMENT } from "@angular/common";
import {
  Component,
  DestroyRef,
  Injector,
  TemplateRef,
  ViewContainerRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  untracked,
  viewChild,
} from "@angular/core";

/** Pilha de diálogos abertos — Esc fecha apenas o mais recente. */
const openStack: DialogComponent[] = [];

/**
 * Diálogo modal controlado (substitui @radix-ui/react-dialog).
 *
 *   <app-dialog [open]="aberto()" (openChange)="!$event && fechar()"
 *               contentClass="fixed left-1/2 top-1/2 z-50 ...">
 *     ...conteúdo...
 *   </app-dialog>
 *
 * Comportamento equivalente ao Radix:
 *  - renderiza em portal no <body> (escapa de containing blocks como backdrop-blur);
 *  - Esc e clique no overlay emitem openChange(false);
 *  - o foco entra no diálogo ao abrir (senão o teclado não rola o conteúdo), fica preso nele e
 *    volta ao elemento anterior ao fechar. Se quem rola é um elemento interno, marque-o com
 *    `tabindex="-1" data-foco-inicial`;
 *  - scroll do <body> bloqueado enquanto aberto.
 */
@Component({
  selector: "app-dialog",
  imports: [CdkTrapFocus],
  templateUrl: "./dialog.component.html",
})
export class DialogComponent {
  readonly open = input.required<boolean>();
  readonly overlayClass = input(
    "fixed inset-0 z-40 bg-black/40 backdrop-blur-sm animate-in fade-in duration-150",
  );
  readonly contentClass = input.required<string>();
  readonly openChange = output<boolean>();

  private readonly tpl = viewChild.required<TemplateRef<unknown>>("tpl");
  private readonly vcr = inject(ViewContainerRef);
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  private outlet: DomPortalOutlet | null = null;
  private host: HTMLElement | null = null;
  private previousFocus: Element | null = null;
  private previousOverflow = "";

  private readonly onKeydown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && openStack[openStack.length - 1] === this) {
      e.preventDefault();
      this.requestClose();
    }
  };

  constructor() {
    effect(() => {
      const isOpen = this.open();
      const tpl = this.tpl();
      untracked(() => (isOpen ? this.attach(tpl) : this.detach()));
    });
    inject(DestroyRef).onDestroy(() => this.detach());
  }

  requestClose(): void {
    this.openChange.emit(false);
  }

  private attach(tpl: TemplateRef<unknown>): void {
    if (this.outlet) return;
    this.previousFocus = this.document.activeElement;
    this.host = this.document.createElement("div");
    this.document.body.appendChild(this.host);
    this.outlet = new DomPortalOutlet(this.host);
    this.outlet.attach(new TemplatePortal(tpl, this.vcr));

    if (openStack.length === 0) {
      this.previousOverflow = this.document.body.style.overflow;
      this.document.body.style.overflow = "hidden";
    }
    openStack.push(this);
    this.document.addEventListener("keydown", this.onKeydown);
    afterNextRender({ write: () => this.focarConteudo() }, { injector: this.injector });
  }

  /** Leva o foco para dentro, a menos que algum campo do conteúdo já o tenha pedido. */
  private focarConteudo(): void {
    if (!this.host || this.host.contains(this.document.activeElement)) return;
    const alvo =
      this.host.querySelector<HTMLElement>("[data-foco-inicial]") ??
      this.host.querySelector<HTMLElement>("[role=dialog]");
    alvo?.focus({ preventScroll: true });
  }

  private detach(): void {
    if (!this.outlet) return;
    this.outlet.dispose();
    this.host?.remove();
    this.outlet = null;
    this.host = null;

    const idx = openStack.indexOf(this);
    if (idx >= 0) openStack.splice(idx, 1);
    if (openStack.length === 0) this.document.body.style.overflow = this.previousOverflow;
    this.document.removeEventListener("keydown", this.onKeydown);

    const prev = this.previousFocus as HTMLElement | null;
    if (prev && typeof prev.focus === "function" && this.document.contains(prev)) prev.focus();
    this.previousFocus = null;
  }
}
