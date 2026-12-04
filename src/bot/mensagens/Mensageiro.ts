import { WASocket } from "@whiskeysockets/baileys";

/**
 * Envio de mensagens pelo socket atual (o socket muda a cada reconexão).
 */
export class Mensageiro {
  constructor(private readonly socket: () => WASocket | null) {}

  /** "TÍTULO\n\nconteúdo". Sem destino ou sem conexão, não envia nada. */
  async enviarComTitulo(destino: string | undefined, titulo: string, conteudo: string): Promise<void> {
    const sock = this.socket();
    if (!destino || !sock) return;
    await sock.sendMessage(destino, { text: `${titulo}\n\n${conteudo}` });
  }

  /** Texto livre, com menções opcionais. Falha se o WhatsApp não estiver conectado. */
  async enviarTexto(destino: string, texto: string, mencoes?: string[]): Promise<void> {
    const sock = this.socket();
    if (!sock) throw new Error("WhatsApp desconectado: não foi possível enviar a mensagem.");
    await sock.sendMessage(destino, mencoes ? { text: texto, mentions: mencoes } : { text: texto });
  }
}
