import { Component, computed, inject, input, output, signal, type OnInit } from "@angular/core";
import { AtSign, Camera, ImagePlus, Lock, Trash2, X } from "lucide-angular";
import { DIAS_TROCA_USERNAME } from "@/lib/auth";
import { lerImagem, linkHttp } from "@/lib/perfil";
import { AuthService, type PerfilEditavel } from "@/services/auth.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { IconDirective } from "@/shared/icon.directive";

interface Formulario {
  nome: string;
  /** Sem o @. */
  username: string;
  telefone: string;
  faves: string;
  wishlistUrl: string;
  avatarUrl: string | null;
  capaUrl: string | null;
}

const INPUT_CLS =
  "w-full rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20 placeholder:text-muted-foreground/60 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm";

/** Edição do próprio perfil, sobre a página de perfil. Tela cheia no celular. */
@Component({
  selector: "app-editar-perfil",
  imports: [AvatarComponent, DialogComponent, IconDirective],
  templateUrl: "./editar-perfil.component.html",
  styleUrl: "./editar-perfil.component.scss",
  host: { "(window:beforeunload)": "aoFecharAba($event)" },
})
export class EditarPerfilComponent implements OnInit {
  readonly capaAtual = input.required<string | null>();
  readonly salvo = output<void>();
  readonly fechado = output<void>();

  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);

  protected readonly icons = { AtSign, Camera, ImagePlus, Lock, Trash2, X };
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly val = inputValue;
  protected readonly dias = DIAS_TROCA_USERNAME;

  private inicial!: Formulario;
  protected readonly form = signal<Formulario>(this.lerConta());
  protected readonly salvando = signal(false);
  protected readonly erro = signal("");

  protected readonly email = this.auth.user()?.email ?? "";
  /** Data em que o @ poderá ser trocado de novo; null se já pode. */
  protected readonly liberadoEm = computed(() => {
    const iso = this.auth.user()?.usernameLiberadoEm;
    return iso ? new Date(iso).toLocaleDateString("pt-BR") : null;
  });
  protected readonly usernameErro = computed(() =>
    /^[a-z0-9_.]{3,30}$/i.test(this.form().username) ? "" : "de 3 a 30 letras, números, _ ou .",
  );
  protected readonly wishlistErro = computed(() => {
    const v = this.form().wishlistUrl.trim();
    return !v || linkHttp(v) ? "" : "use um link que começa com https://";
  });
  protected readonly podeSalvar = computed(
    () =>
      !!this.form().nome.trim() && !this.usernameErro() && !this.wishlistErro() && !this.salvando(),
  );

  ngOnInit(): void {
    this.inicial = { ...this.lerConta(), capaUrl: this.capaAtual() };
    this.form.set(this.inicial);
  }

  protected mudar(campo: Partial<Formulario>): void {
    this.form.update((f) => ({ ...f, ...campo }));
  }

  protected onUsername(e: Event): void {
    const el = e.target as HTMLInputElement;
    const username = el.value.replace(/^@/, "").trim();
    this.mudar({ username });
    if (el.value !== username) el.value = username;
  }

  protected async escolher(e: Event, campo: "avatarUrl" | "capaUrl"): Promise<void> {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = ""; // permite escolher o mesmo arquivo de novo
    if (!file) return;
    this.erro.set("");
    try {
      this.mudar({ [campo]: await lerImagem(file) });
    } catch (err) {
      this.erro.set((err as Error).message);
    }
  }

  protected async salvar(): Promise<void> {
    if (!this.podeSalvar()) return;
    const mudancas = this.mudancas();
    if (Object.keys(mudancas).length === 0) {
      this.fechado.emit();
      return;
    }
    const de = this.inicial.username;
    const para = this.form().username;
    if (de.toLowerCase() !== para.toLowerCase()) {
      const ok = await this.confirm.confirmar({
        titulo: `trocar para @${para}?`,
        mensagem: `você só poderá trocar de novo daqui a ${DIAS_TROCA_USERNAME} dias. @${de} continua reservado para você.`,
        confirmar: "trocar",
        icone: AtSign,
      });
      if (!ok) return;
    }

    this.salvando.set(true);
    this.erro.set("");
    try {
      await this.auth.salvarPerfil(mudancas);
      this.inicial = this.form(); // nada mais a descartar: a página já pode trocar de endereço
      this.salvo.emit();
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "erro ao salvar o perfil.");
    } finally {
      this.salvando.set(false);
    }
  }

  protected async fechar(): Promise<void> {
    if (await this.podeDescartar()) this.fechado.emit();
  }

  /** True se não há alterações ou se a pessoa confirmou que quer perdê-las. */
  podeDescartar(): boolean | Promise<boolean> {
    if (this.salvando()) return false;
    if (Object.keys(this.mudancas()).length === 0) return true;
    return this.confirm.confirmar({
      titulo: "descartar alterações?",
      mensagem: "o que você mudou no perfil ainda não foi salvo.",
      confirmar: "descartar",
      cancelar: "continuar editando",
    });
  }

  protected aoFecharAba(e: BeforeUnloadEvent): void {
    if (Object.keys(this.mudancas()).length > 0) e.preventDefault();
  }

  private mudancas(): PerfilEditavel {
    const f = this.form();
    const i = this.inicial;
    return {
      ...(f.nome.trim() !== i.nome ? { nome: f.nome.trim() } : {}),
      ...(f.username !== i.username ? { username: `@${f.username}` } : {}),
      ...(f.telefone.trim() !== i.telefone ? { telefone: f.telefone.trim() } : {}),
      ...(f.faves.trim() !== i.faves ? { faves: f.faves.trim() } : {}),
      ...(f.wishlistUrl.trim() !== i.wishlistUrl ? { wishlistUrl: f.wishlistUrl.trim() } : {}),
      ...(f.avatarUrl !== i.avatarUrl ? { avatarUrl: f.avatarUrl } : {}),
      ...(f.capaUrl !== i.capaUrl ? { capaUrl: f.capaUrl } : {}),
    };
  }

  private lerConta(): Formulario {
    const u = this.auth.user();
    return {
      nome: u?.nome ?? "",
      username: (u?.username ?? "").replace(/^@/, ""),
      telefone: u?.telefone ?? "",
      faves: u?.faves ?? "",
      wishlistUrl: u?.wishlistUrl ?? "",
      avatarUrl: u?.avatarUrl ?? null,
      capaUrl: null,
    };
  }
}
