import { Injectable, signal } from "@angular/core";
import type { Comprovante } from "@/lib/comprovante";

export interface PedidoComprovanteOpcoes {
  titulo: string;
  mensagem?: string;
  /** Valor do pagamento, mostrado em destaque. */
  valor?: number;
  /**
   * Comprovantes já anexados (ex.: o que a joiner enviou e a GOM está conferindo). Com eles,
   * anexar outro arquivo é opcional — confirmar sem arquivo vale como "conferi".
   */
  existentes?: Comprovante[];
  /** Texto do botão de confirmação (padrão: "enviar comprovante"). */
  confirmar?: string;
}

/** `arquivo` vem vazio quando a pessoa confirmou só com os `existentes`. */
export interface RespostaComprovante {
  arquivo?: File;
}

interface PedidoComprovante extends PedidoComprovanteOpcoes {
  resolver: (r: RespostaComprovante | null) => void;
}

/**
 * Pop-up global de comprovante de pagamento (renderizado por <app-comprovante-dialog> na raiz).
 * Todo pagamento registrado no app passa por aqui:
 *
 *   const r = await this.comprovantes.pedir({ titulo: "pagar frete", valor: 24.9 });
 *   if (r?.arquivo) await this.envios.pagarFrete(id, r.arquivo);
 */
@Injectable({ providedIn: "root" })
export class ComprovanteService {
  private readonly _pedido = signal<PedidoComprovante | null>(null);
  readonly pedido = this._pedido.asReadonly();

  pedir(opcoes: PedidoComprovanteOpcoes): Promise<RespostaComprovante | null> {
    // Um pedido novo cancela o anterior que ainda estiver aberto
    this._pedido()?.resolver(null);
    return new Promise((resolver) => this._pedido.set({ ...opcoes, resolver }));
  }

  responder(r: RespostaComprovante | null): void {
    const pedido = this._pedido();
    if (!pedido) return;
    this._pedido.set(null);
    pedido.resolver(r);
  }
}
