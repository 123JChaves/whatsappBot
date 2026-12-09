import "dotenv/config";
import makeWASocket, {
  AuthenticationState, Browsers, DisconnectReason, fetchLatestWaWebVersion, useMultiFileAuthState, WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import qrcode from "qrcode-terminal";
import { RegistroService } from "../service/whatsapp/RegistroService";
import { EscalaService } from "../service/whatsapp/EscalaService";
import { ContextoDoBot, EstadoDoBot } from "./ContextoDoBot";
import { GruposWhatsApp, lerGruposDoAmbiente } from "./configuracao/GruposWhatsApp";
import { Mensageiro } from "./mensagens/Mensageiro";
import { criarLoggerBaileys } from "./conexao/LoggerBaileys";
import { TarefasAgendadas } from "./agendamentos/TarefasAgendadas";
import { processarMensagens } from "./ProcessadorDeMensagens";
import { definirIdentidadeDoBot } from "../utils/whatsapp/IdentidadeDoBot";
import { FilaDeEnvio, INTERVALO_DAS_DEVOLUTIVAS_MS } from "../service/corridas/FilaDeEnvio";
import { configurarAvisosDeCorrida } from "../service/corridas/AvisosDeCorrida";

const PASTA_DA_SESSAO = "sessao_whatsapp_socket";
const ESPERA_PARA_RECONECTAR_MS = 7000;
/** Códigos de desconexão em que não adianta reconectar: a sessão precisa de novo QR Code. */
const CODIGO_SESSAO_EXPIRADA = 419;

/**
 * Bot do WhatsApp: conexão, reconexão e roteamento das mensagens.
 * As regras ficam em ./fluxos (mensagens de motoristas e passageiros)
 * e ./comandos (comandos do administrador).
 */
export class WhatsAppController {
  public sock: WASocket | null = null;
  /** Usado pelo /health/ready. */
  public conectado = false;

  private reconectando = false;
  private readonly grupos: GruposWhatsApp = lerGruposDoAmbiente();
  private readonly estado: EstadoDoBot = { cadastroMotoristaAberto: false, cadastroPassageiroAberto: false };
  private readonly mensageiro = new Mensageiro(() => this.sock);
  private readonly contexto: ContextoDoBot;
  private readonly tarefas: TarefasAgendadas;

  constructor(public registroService: RegistroService, public escalaService: EscalaService) {
    this.contexto = {
      socket: () => this.sock,
      mensageiro: this.mensageiro,
      registroService,
      escalaService,
      grupos: this.grupos,
      estado: this.estado,
    };
    this.tarefas = new TarefasAgendadas(this.contexto);
    // Avisos automáticos das corridas: saem pela fila, com 20 s entre mensagens.
    configurarAvisosDeCorrida({
      fila: new FilaDeEnvio(() => this.sock),
      grupoDosMotoristas: this.grupos.principal,
      filaDeDevolutivas: new FilaDeEnvio(() => this.sock, INTERVALO_DAS_DEVOLUTIVAS_MS, undefined, undefined, INTERVALO_DAS_DEVOLUTIVAS_MS),
    });
  }

  // ---------------- conexão ----------------
  public async inicializar(): Promise<void> {
    if (this.reconectando) return;

    const { state, saveCreds } = await useMultiFileAuthState(PASTA_DA_SESSAO);
    this.sock = await this.criarSocket(state);
    this.sock.ev.on("creds.update", saveCreds);
    this.sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) this.mostrarQrCode(qr);
      if (connection === "open") this.aoConectar();
      if (connection === "close") this.aoDesconectar(lastDisconnect?.error);
    });
  }

  /** Usa a versão atual do protocolo do WhatsApp; se a consulta falhar, usa a padrão. */
  private async criarSocket(auth: AuthenticationState): Promise<WASocket> {
    const logger = criarLoggerBaileys(() => this.grupos.escala);
    const opcoesComuns = { auth, logger, syncFullHistory: false, markOnlineOnConnect: true };
    try {
      console.log("🌐 [WHATSAPP] Consultando versão atual do protocolo com o servidor...");
      const { version } = await fetchLatestWaWebVersion({});
      return makeWASocket({ ...opcoesComuns, version, defaultQueryTimeoutMs: undefined, browser: Browsers.ubuntu("Chrome") });
    } catch {
      console.error("❌ [ERRO] Falha ao obter a versão online. Usando contingência interna...");
      return makeWASocket({ ...opcoesComuns, browser: Browsers.appropriate("Chrome") });
    }
  }

  private mostrarQrCode(qr: string): void {
    console.log("\n📷 [WHATSAPP] Novo QR Code gerado! Escaneie para conectar:");
    qrcode.generate(qr, { small: true });
  }

  private aoConectar(): void {
    this.reconectando = false;
    this.conectado = true;
    console.log("✅ WhatsApp conectado e pronto para uso via Socket Puro!");
    definirIdentidadeDoBot(this.sock?.user as { id?: string; lid?: string } | undefined);
    this.sock?.ev.on("messages.upsert", ({ messages }) => processarMensagens(this.contexto, messages));
    this.tarefas.iniciar();
  }

  private aoDesconectar(erro: unknown): void {
    this.conectado = false;
    const codigo = (erro as Boom)?.output?.statusCode || (erro as any)?.statusCode;
    this.destruirCronjobs();

    const sessaoInvalida = codigo === CODIGO_SESSAO_EXPIRADA || codigo === DisconnectReason.loggedOut;
    if (sessaoInvalida) {
      console.log(`🚫 Conexão encerrada permanentemente (Código: ${codigo}). Sessão inválida: apague/renomeie a pasta ${PASTA_DA_SESSAO} e leia o novo QR Code.`);
      this.reconectando = false;
      return;
    }

    if (this.reconectando) return;
    this.reconectando = true;
    console.log(`🔄 Conexão perdida (Código: ${codigo}). Tentando restabelecer Socket em 7 segundos...`);
    try { this.sock?.end(undefined); } catch { /* socket já fechado */ }

    setTimeout(() => {
      this.reconectando = false;
      this.inicializar();
    }, ESPERA_PARA_RECONECTAR_MS);
  }

  public destruirCronjobs(): void {
    this.tarefas.parar();
  }

  // ---------------- API usada pelas rotas HTTP do app ----------------
  public setCadastroStatus(aberto: boolean): void {
    this.estado.cadastroMotoristaAberto = aberto;
  }

  /** Mensagem com título no grupo principal da escala. */
  public async enviarMensagemExterna(titulo: string, conteudo: string): Promise<void> {
    if (!this.grupos.principal || !this.sock) return;
    await this.mensageiro.enviarComTitulo(this.grupos.principal, titulo, conteudo);
  }

  /** Texto livre (com formatação do WhatsApp) no grupo principal da escala. */
  public async enviarTextoNoGrupo(texto: string, mencoes?: string[]): Promise<void> {
    if (!this.grupos.principal || !this.sock) return;
    await this.mensageiro.enviarTexto(this.grupos.principal, texto, mencoes);
  }

  public async dispararEscalaManual(): Promise<string> {
    const lista = await this.registroService.buscarOuCriarListaDoDia();
    const relatorio = await this.escalaService.gerarEscalaCompleta(lista.id);
    await this.enviarMensagemExterna("📋 ESCALA (VIA APP)", relatorio);
    return relatorio;
  }

  public async resetarFilaDoDia(): Promise<void> {
    const lista = await this.registroService.buscarOuCriarListaDoDia();
    await this.registroService.limparLista(lista.id);
    await this.enviarMensagemExterna("🧹 SISTEMA", "Fila limpa.");
  }
}
