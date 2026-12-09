import { WASocket } from "@whiskeysockets/baileys";

/**
 * Fila de mensagens automáticas do bot com intervalo mínimo entre envios
 * (evita rajadas de mensagens, que levam o WhatsApp a banir o número).
 */
export const INTERVALO_ENTRE_MENSAGENS_MS = 20_000;

/**
 * Devolutivas aos comandos do grupo (@cadastro, @cadastrar, @solicitação, @cancelar):
 * o registro no banco é imediato; a resposta sai 5 s depois do registro e com 5 s
 * entre uma devolutiva e outra (todas na mesma fila).
 */
export const INTERVALO_DAS_DEVOLUTIVAS_MS = 5_000;

interface MensagemNaFila {
  destino: string;
  texto: string;
  mencoes?: string[];
  /** Momento a partir do qual pode sair (enfileirada + atraso inicial). */
  prontaEm: number;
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
    /** Espera mínima entre entrar na fila e sair (0 = pode sair na hora, se o intervalo deixar). */
    private readonly atrasoInicialMs = 0,
  ) {}

  /** Põe a mensagem na fila; ela sai respeitando o intervalo. */
  enfileirar(destino: string, texto: string, mencoes?: string[]): void {
    if (!destino) return;
    this.fila.push({ destino, texto, mencoes, prontaEm: this.agora() + this.atrasoInicialMs });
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
        const espera = Math.max(this.ultimoEnvio + this.intervaloMs, this.fila[0].prontaEm) - this.agora();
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
