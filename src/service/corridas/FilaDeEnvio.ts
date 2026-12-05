import { WASocket } from "@whiskeysockets/baileys";

/**
 * Fila de mensagens automáticas do bot com intervalo mínimo entre envios
 * (evita rajadas de mensagens, que levam o WhatsApp a banir o número).
 */
export const INTERVALO_ENTRE_MENSAGENS_MS = 20_000;

interface MensagemNaFila {
  destino: string;
  texto: string;
  mencoes?: string[];
}

export class FilaDeEnvio {
  private readonly fila: MensagemNaFila[] = [];
  private processando = false;
  private ultimoEnvio = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly socket: () => WASocket | null,
    private readonly intervaloMs = INTERVALO_ENTRE_MENSAGENS_MS,
    private readonly esperar = (ms: number) => new Promise<void>(r => setTimeout(r, ms)),
    private readonly agora = () => Date.now(),
  ) {}

  /** Põe a mensagem na fila; ela sai respeitando o intervalo. */
  enfileirar(destino: string, texto: string, mencoes?: string[]): void {
    if (!destino) return;
    this.fila.push({ destino, texto, mencoes });
    void this.processar();
  }

  get pendentes(): number {
    return this.fila.length;
  }

  private async processar(): Promise<void> {
    if (this.processando) return;
    this.processando = true;
    try {
      while (this.fila.length > 0) {
        const espera = this.ultimoEnvio + this.intervaloMs - this.agora();
        if (espera > 0) await this.esperar(espera);

        const sock = this.socket();
        if (!sock) {
          // Sem conexão: tenta de novo depois do intervalo, sem perder a mensagem.
          this.ultimoEnvio = this.agora();
          continue;
        }
        const mensagem = this.fila.shift()!;
        try {
          await sock.sendMessage(mensagem.destino, mensagem.mencoes ? { text: mensagem.texto, mentions: mensagem.mencoes } : { text: mensagem.texto });
          console.log(`📤 [FILA DE ENVIO] ${mensagem.destino}: ${mensagem.texto.split("\n").find(l => l.trim()) ?? ""}`.slice(0, 160));
        } catch (erro) {
          console.error(`❌ [FILA DE ENVIO] Falha ao enviar para ${mensagem.destino}:`, (erro as Error).message);
        }
        this.ultimoEnvio = this.agora();
      }
    } finally {
      this.processando = false;
    }
  }
}
