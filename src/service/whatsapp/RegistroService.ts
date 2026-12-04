import { jidNormalizedUser, WASocket } from "@whiskeysockets/baileys";
import { AppDataSource } from "../../data-source";
import { Administrador } from "../../models/Administrador";
import { ListaJoia } from "../../models/ListaJoia";
import { Motorista } from "../../models/Motorista";
import { OrdemJoinha } from "../../models/OrdemJoinha";
import { Passageiro } from "../../models/Passageiro";
import { IdentificadorLista } from "../../interfaces/ITipos";
import { semPortaDoAparelho } from "../../utils/whatsapp/IdentificadoresWhatsApp";
import MotoristaService from "../MotoristaService";
import { hojeEmSaoPaulo } from "./calendario/CalendarioOperacional";
import { EscalaService } from "./EscalaService";
import { FilaDeJoinhas } from "./fila/FilaDeJoinhas";

/**
 * Fachada dos registros vindos do WhatsApp: fila de joinhas, cadastros,
 * identificação de administradores. (Solicitações: service/whatsapp/solicitacao.)
 *
 * Mantém a mesma API usada pelo bot e pelas rotas HTTP.
 */
export class RegistroService {
  /** Mudanças manuais na fila refazem a escala do dia (sem enviar mensagens). */
  private readonly fila = new FilaDeJoinhas(listaId => new EscalaService().gerarEscalaCompleta(listaId));

  // ---------------- fila de joinhas ----------------
  buscarOuCriarListaDoDia(identificador: IdentificadorLista = "CAPTURA_DIARIA", dataAlvo?: Date): Promise<ListaJoia> {
    return this.fila.buscarOuCriarListaDoDia(identificador, dataAlvo);
  }

  buscarMotoristasPenalizados(listaId: number): Promise<Motorista[]> {
    return this.fila.penalizados(listaId);
  }

  limparLista(listaId: number): Promise<void> {
    return this.fila.limpar(listaId);
  }

  adicionarJoinha(whatsappId: string, listaId: number, _client?: WASocket, _timestamp?: number): Promise<OrdemJoinha> {
    return this.fila.registrarJoinha(whatsappId, listaId, false);
  }

  adicionarJoinhaPenalizado(whatsappId: string, listaId: number, _client?: WASocket, _timestamp?: number): Promise<OrdemJoinha> {
    return this.fila.registrarJoinha(whatsappId, listaId, true);
  }

  /** Bane quem escreveu na janela proibida e avisa o próprio autor. */
  async registrarBanimentoAntecipado(whatsappId: string, client: WASocket): Promise<void> {
    const aviso = await this.fila.banirPorLargadaQueimada(whatsappId);
    if (aviso) await client.sendMessage(whatsappId, { text: aviso });
  }

  estaBanidoHoje(motorista: Motorista): Promise<boolean> {
    return this.fila.estaBanido(motorista);
  }

  adicionarMotoristaManualmente(whatsappId: string, dataLista: Date, _client?: WASocket): Promise<OrdemJoinha> {
    return this.fila.adicionarNoFim(whatsappId, dataLista);
  }

  inserirEmPosicaoEspecifica(whatsappId: string, dataLista: Date, posicaoAlvo: number): Promise<void> {
    return this.fila.inserirNaPosicao(whatsappId, dataLista, posicaoAlvo);
  }

  removerMotoristaDaLista(whatsappId: string, dataLista: Date): Promise<void> {
    return this.fila.remover(whatsappId, dataLista);
  }

  /** Data de hoje (São Paulo) à meia-noite. */
  obterDataHoje(): Date {
    return hojeEmSaoPaulo();
  }

  // ---------------- cadastros e identificação ----------------
  /** Cadastro pelo grupo (@cadastrar): guarda o LID e os dígitos como telefone. */
  cadastrarMotorista(nome: string, whatsAppId: string, _client?: WASocket): Promise<Motorista> {
    const lid = semPortaDoAparelho(whatsAppId);
    return MotoristaService.cadastrarMotorista({
      nome,
      telefoneWhatsApp: lid.split("@")[0].replace(/\D/g, ""),
      ativo: true,
      whatsAppLid: lid,
    });
  }

  /** Administrador = LID ou telefone cadastrado na tabela administrador. */
  async verificarSeEhAdmin(whatsappId: string, client?: WASocket): Promise<boolean> {
    if (!whatsappId) return false;
    const idNumerico = await this.obterNumeroReal(whatsappId, client);
    if (!idNumerico) return false;

    const administradores = AppDataSource.getRepository(Administrador);
    if (await administradores.findOneBy({ whatsappLid: idNumerico })) return true;
    return !!(await administradores.findOneBy({ telefoneWhatsApp: idNumerico }));
  }

  /** Parte numérica do identificador (LID ou telefone). */
  async obterNumeroReal(whatsappId: string, _client?: WASocket): Promise<string> {
    try {
      if (!whatsappId) return "";
      if (!whatsappId.includes("@")) return whatsappId.replace(/\D/g, "");
      return jidNormalizedUser(whatsappId).split("@")[0];
    } catch (error) {
      console.error("[ERRO OBTER NUMERO REAL]", error);
      return whatsappId.split("@")[0].replace(/\D/g, "");
    }
  }

  /**
   * Passageiro do grupo com contato na agenda: liga o telefone ao LID oculto
   * comparando os últimos 8 dígitos (com ou sem o nono dígito).
   */
  async atualizarLidPassageiroPorTelefone(telefoneDaAgenda: string, lidOculto: string): Promise<boolean> {
    const finalDoTelefone = telefoneDaAgenda.slice(-8);
    if (!finalDoTelefone || finalDoTelefone.length < 8) return false;

    const repositorio = AppDataSource.getRepository(Passageiro);
    const passageiro = await repositorio.createQueryBuilder("p")
      .where("p.telefoneWhatsApp LIKE :final", { final: `%${finalDoTelefone}` })
      .andWhere("p.ativo = true")
      .getOne();
    if (!passageiro || passageiro.whatsAppLid) return false;

    passageiro.whatsAppLid = lidOculto.trim();
    await repositorio.save(passageiro);
    console.log(`✅ [LID CAPTURADO NO GRUPO] ${passageiro.nome} (${passageiro.telefoneWhatsApp}) → LID ${lidOculto}`);
    return true;
  }
}
