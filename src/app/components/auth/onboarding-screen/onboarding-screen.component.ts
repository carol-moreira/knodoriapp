import { Component, computed, inject, signal } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  DIAS_TROCA_USERNAME,
  erroNascimento,
  telefoneValido,
  type OnboardingData,
} from "@/lib/auth";
import { AVATAR_PRESETS, type AvatarPreset } from "@/lib/avatar";
import { VERSOES, type DocumentoAceite } from "@/lib/legal";
import { lerImagem } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { inputValue } from "@/shared/dom";
import { inputCls, labelCls } from "../auth-form.styles";
import { AceiteCamposComponent } from "../aceite-campos/aceite-campos.component";
import { NascimentoCampoComponent } from "../nascimento-campo/nascimento-campo.component";

@Component({
  selector: "app-onboarding-screen",
  imports: [IconeSolidoDirective, AceiteCamposComponent, NascimentoCampoComponent],
  templateUrl: "./onboarding-screen.component.html",
  styleUrl: "./onboarding-screen.component.scss",
})
export class OnboardingScreenComponent {
  private readonly auth = inject(AuthService);
  protected readonly labelCls = labelCls;
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;
  protected readonly presets = AVATAR_PRESETS;
  protected readonly diasTroca = DIAS_TROCA_USERNAME;

  protected readonly nome = signal(this.auth.user()?.nome ?? "");
  protected readonly username = signal("");
  protected readonly telefone = signal("");
  protected readonly nascimento = signal("");
  protected readonly selectedPreset = signal<string | null>(null);
  protected readonly uploadedAvatar = signal<string | null>(null);
  /** GOM pede o cadastro da comunidade já aqui; a conta só muda depois da aprovação. */
  protected readonly ehGom = signal(false);
  protected readonly comunidade = signal("");
  protected readonly instagram = signal("");
  protected readonly mensagem = signal("");
  protected readonly perfis = [
    { gom: false, titulo: "sou joiner", texto: "quero participar de CEGs" },
    { gom: true, titulo: "sou GOM", texto: "quero cadastrar minha comunidade" },
  ];
  protected readonly documentos = computed<DocumentoAceite[]>(() =>
    this.ehGom() ? ["TERMOS", "GOM"] : ["TERMOS"],
  );
  protected readonly aceito = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal("");
  /** Erro da imagem escolhida: aparece junto dos avatares, longe do erro de salvar. */
  protected readonly erroImagem = signal("");
  protected readonly touched = signal({ nome: false, username: false, telefone: false });

  // Validações
  protected readonly nomeError = computed(() =>
    this.touched().nome && this.nome().trim().length < 2 ? "mínimo de 2 caracteres." : "",
  );
  protected readonly telefoneError = computed(() =>
    this.touched().telefone && !telefoneValido(this.telefone()) ? "informe o número com DDD." : "",
  );
  protected readonly rawUsername = computed(() => this.username().replace(/^@/, ""));
  protected readonly usernameError = computed(() => {
    const raw = this.rawUsername();
    if (this.touched().username && raw.length < 3) return "mínimo de 3 caracteres.";
    if (this.touched().username && /[^a-z0-9_.]/i.test(raw))
      return "use apenas letras, números, _ e .";
    return "";
  });

  protected readonly canSubmit = computed(
    () =>
      this.nome().trim().length >= 2 &&
      this.rawUsername().length >= 3 &&
      !this.usernameError() &&
      telefoneValido(this.telefone()) &&
      !erroNascimento(this.nascimento()) &&
      (!this.ehGom() || this.comunidade().trim().length >= 3) &&
      this.aceito() &&
      !this.loading(),
  );

  // Avatar efetivo (upload tem prioridade sobre preset)
  protected readonly effectiveAvatar = computed(
    () => this.uploadedAvatar() ?? this.selectedPreset(),
  );
  protected readonly previewPreset = computed(() =>
    AVATAR_PRESETS.find((p) => p.id === this.effectiveAvatar()),
  );
  protected readonly initials = computed(
    () => this.nome().trim().slice(0, 2).toUpperCase() || "??",
  );

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  protected touch(field: "nome" | "username" | "telefone"): void {
    this.touched.update((t) => ({ ...t, [field]: true }));
  }

  protected onUsernameInput(e: Event): void {
    const input = e.target as HTMLInputElement;
    const next = input.value.replace(/^@/, "").toLowerCase();
    this.username.set(next);
    // Input controlado: reflete o valor normalizado mesmo quando o estado não muda
    if (input.value !== next) input.value = next;
  }

  protected selectPreset(id: string): void {
    this.selectedPreset.set(id);
    this.erroImagem.set("");
    this.uploadedAvatar.set(null);
  }

  protected isSelected(preset: AvatarPreset): boolean {
    return !this.uploadedAvatar() && this.selectedPreset() === preset.id;
  }

  protected presetClass(preset: AvatarPreset): string {
    return `group flex h-11 w-full flex-col items-center justify-center rounded-2xl transition-all ${
      preset.bg
    } ${this.isSelected(preset) ? `ring-2 ${preset.ring} scale-110 shadow-sm` : "ring-1 ring-border hover:scale-105"}`;
  }

  protected async handleFileChange(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    // Sem isto, escolher o mesmo arquivo de novo não dispara o evento
    input.value = "";
    if (!file) return;
    try {
      this.uploadedAvatar.set(await lerImagem(file));
      this.selectedPreset.set(null);
      this.erroImagem.set("");
    } catch (err) {
      this.erroImagem.set((err as Error).message);
    }
  }

  protected async handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    this.touched.set({ nome: true, username: true, telefone: true });
    if (!this.canSubmit()) return;

    this.loading.set(true);
    this.error.set("");

    const data: OnboardingData = {
      nome: this.nome().trim(),
      username: `@${this.rawUsername()}`,
      telefone: this.telefone().trim(),
      // PENDENTE: upload real: await uploadToStorage(uploadedAvatar) → URL
      avatarUrl: this.uploadedAvatar() ?? this.selectedPreset() ?? undefined,
      aceiteTermos: VERSOES.TERMOS,
      nascimento: this.nascimento(),
      ...(this.ehGom()
        ? {
            comunidade: {
              nome: this.comunidade().trim(),
              instagram: this.instagram().trim(),
              mensagem: this.mensagem().trim(),
              aceite: VERSOES.GOM,
            },
          }
        : {}),
    };

    try {
      await this.auth.completeOnboarding(data);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : "erro ao salvar perfil.");
    } finally {
      this.loading.set(false);
    }
  }
}
