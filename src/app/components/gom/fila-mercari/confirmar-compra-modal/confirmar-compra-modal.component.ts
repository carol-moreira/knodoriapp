import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { CheckCircle2, ImagePlus, Package, X } from "lucide-angular";
import { DialogComponent } from "@/shared/dialog.component";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { COMPROVANTE_MAX_BYTES } from "@/lib/comprovante";
import { ITEM_META, type SolicitacaoGOM } from "@/lib/gom-types";
import { INPUT_CLS, type CegGOM } from "../../gerenciamento-cegs/cegs.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** "NOVA" = abrir a próxima caixa mercari ao confirmar. */
export interface ConfirmarCompra {
  id: string;
  proofs: File[];
  cegId: string | "NOVA";
}

const TIPOS_PROOF = ["image/jpeg", "image/png", "image/webp"];
const MAX_PROOFS = 10;

interface Proof {
  arquivo: File;
  url: string;
}

@Component({
  selector: "app-confirmar-compra-modal",
  imports: [LinkPerfilComponent, DialogComponent, IconDirective],
  templateUrl: "./confirmar-compra-modal.component.html",
  styleUrl: "./confirmar-compra-modal.component.scss",
})
export class ConfirmarCompraModalComponent {
  private readonly confirm = inject(ConfirmService);

  readonly open = input.required<boolean>();
  readonly solicitacao = input.required<SolicitacaoGOM | null>();
  /** Caixas mercari abertas (recebendo pedidos). */
  readonly caixas = input.required<CegGOM[]>();
  /** Nome que a próxima caixa receberá se nenhuma estiver aberta. */
  readonly proximaCaixa = input.required<string>();
  readonly enviando = input(false);
  readonly closed = output<void>();
  readonly confirmed = output<ConfirmarCompra>();

  protected readonly icons = { CheckCircle2, ImagePlus, Package, X };
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly val = inputValue;

  protected readonly proofs = signal<Proof[]>([]);
  protected readonly cegId = signal<string>("NOVA");
  protected readonly erro = signal("");

  protected readonly resumo = computed(() => {
    const s = this.solicitacao();
    if (!s) return "";
    return Object.entries(s.itens)
      .filter(([, q]) => q > 0)
      .map(([k, q]) => `${q}× ${ITEM_META[k as keyof typeof ITEM_META]?.label ?? k}`)
      .join(", ");
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.limpar());
      this.erro.set("");
      this.cegId.set(untracked(this.caixas)[0]?.id ?? "NOVA");
    });
    inject(DestroyRef).onDestroy(() => this.limpar());
  }

  private limpar(): void {
    for (const p of this.proofs()) URL.revokeObjectURL(p.url);
    this.proofs.set([]);
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.enviando()) this.closed.emit();
  }

  protected handleFiles(e: Event): void {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    this.erro.set("");
    for (const file of files) {
      if (!TIPOS_PROOF.includes(file.type)) {
        this.erro.set("selecione apenas imagens (JPG, PNG, WebP).");
        continue;
      }
      if (file.size > COMPROVANTE_MAX_BYTES) {
        this.erro.set(`${file.name} é muito grande. máximo 25 MB por imagem.`);
        continue;
      }
      if (this.proofs().length >= MAX_PROOFS) {
        this.erro.set(`no máximo ${MAX_PROOFS} imagens.`);
        break;
      }
      this.proofs.update((p) => [...p, { arquivo: file, url: URL.createObjectURL(file) }]);
    }
  }

  protected async remover(i: number): Promise<void> {
    const ok = await this.confirm.confirmar({ titulo: `excluir o proof ${i + 1}?` });
    if (!ok) return;
    URL.revokeObjectURL(this.proofs()[i].url);
    this.proofs.update((p) => p.filter((_, idx) => idx !== i));
  }

  protected handleConfirm(): void {
    const s = this.solicitacao();
    if (!s) return;
    if (this.proofs().length === 0) {
      this.erro.set("anexe ao menos uma imagem de proof da compra.");
      return;
    }
    this.confirmed.emit({
      id: s.id,
      proofs: this.proofs().map((p) => p.arquivo),
      cegId: this.cegId(),
    });
  }
}
