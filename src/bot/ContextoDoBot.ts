import { WASocket } from "@whiskeysockets/baileys";
import { RegistroService } from "../service/whatsapp/RegistroService";
import { EscalaService } from "../service/whatsapp/EscalaService";
import { Mensageiro } from "./mensagens/Mensageiro";
import { GruposWhatsApp } from "./configuracao/GruposWhatsApp";

/** Janelas de cadastro abertas pelo administrador (valem até o bot reiniciar). */
export interface EstadoDoBot {
  cadastroMotoristaAberto: boolean;
  cadastroPassageiroAberto: boolean;
}

/** Dependências compartilhadas pelos fluxos e comandos do bot. */
export interface ContextoDoBot {
  socket(): WASocket | null;
  mensageiro: Mensageiro;
  registroService: RegistroService;
  escalaService: EscalaService;
  grupos: GruposWhatsApp;
  estado: EstadoDoBot;
}
