import { Injectable, inject } from "@angular/core";
import type {
  Anuncio,
  DadosAnuncio,
  DadosInteresse,
  DadosRepasseAnunciado,
  StatusAnuncio,
} from "@/lib/anuncios";
import { ApiService } from "./api.service";

/** Joiner shop, da plataforma inteira. A administração recebe também os ocultos. */
@Injectable({ providedIn: "root" })
export class AnunciosService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<Anuncio[]>("/api/anuncios", [], {
    roles: ["ADMIN", "GOM", "JOINER"],
  });

  criar(dados: DadosAnuncio): Promise<{ id: string }> {
    return this.api.post<{ id: string }>("/api/anuncios", dados, [this.recurso]);
  }

  /** Anuncia um item de minhas compras. */
  criarRepasse(dados: DadosRepasseAnunciado): Promise<{ id: string }> {
    return this.api.post<{ id: string }>("/api/anuncios/repasse", dados, [this.recurso]);
  }

  editar(id: string, dados: DadosAnuncio): Promise<void> {
    return this.api.put(`/api/anuncios/${id}`, dados, [this.recurso]);
  }

  excluir(id: string): Promise<void> {
    return this.api.delete(`/api/anuncios/${id}`, [this.recurso]);
  }

  /** `itemId` só na venda por unidade: o set muda inteiro. */
  mudarStatus(id: string, status: StatusAnuncio, itemId?: string): Promise<void> {
    return this.api.post(`/api/anuncios/${id}/status`, { status, itemId }, [this.recurso]);
  }

  /** Avisa quem vende, com o contato de quem quer comprar. */
  mostrarInteresse(id: string, dados: DadosInteresse): Promise<void> {
    return this.api.post(`/api/anuncios/${id}/interesse`, dados, [this.recurso]);
  }

  /** Muda os itens e o contato do próprio interesse; quem vende é avisado se algo mudou. */
  editarInteresse(id: string, dados: DadosInteresse): Promise<void> {
    return this.api.patch(`/api/anuncios/${id}/interesse`, dados, [this.recurso]);
  }

  tirarInteresse(id: string): Promise<void> {
    return this.api.delete(`/api/anuncios/${id}/interesse`, [this.recurso]);
  }

  incluirFotos(id: string, fotos: File[]): Promise<void> {
    return this.api.enviarImagens(`/api/anuncios/${id}/fotos`, fotos);
  }

  excluirFoto(fotoId: string): Promise<void> {
    return this.api.delete(`/api/anuncio-fotos/${fotoId}`, [this.recurso]);
  }

  ocultar(id: string): Promise<void> {
    return this.api.post(`/api/anuncios/${id}/ocultar`, {}, [this.recurso]);
  }

  mostrar(id: string): Promise<void> {
    return this.api.post(`/api/anuncios/${id}/mostrar`, {}, [this.recurso]);
  }
}
