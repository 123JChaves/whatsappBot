import { OrdemJoinha } from "../../models/OrdemJoinha";
import { Motorista } from "../../models/Motorista";
import { TipoDia } from "../../interfaces/ITipos";
import { AjustesManuaisEscala } from "./escala/AjustesManuaisEscala";
import { buscarFilaDaLista } from "./escala/ConsultasEscala";
import { ResultadoEspelho } from "./escala/EspelhoTurno";
import { escalaDaTardeParaPainel, espelhoDaMadrugada, espelhoDaTarde } from "./escala/EspelhosDosTurnos";
import { GeracaoEscala } from "./escala/GeracaoEscala";
import { motoristaDoApoioNaEscalaMae, motoristaResponsavelPelaRota } from "./escala/MotoristaResponsavel";

/**
 * Fachada da escala de motoristas (sistema de joinhas).
 *
 * Mantém a mesma API usada pelo bot e pelas rotas HTTP; cada responsabilidade
 * fica num módulo em ./escala:
 *  - GeracaoEscala ........... gera a escala e grava as atribuições
 *  - EspelhosDosTurnos ....... textos da tarde e da madrugada + painel do app
 *  - MotoristaResponsavel .... quem atende uma rota num dia (inclui o apoio)
 *  - AjustesManuaisEscala .... ajustes do admin na fila, no apoio e no calendário
 */
export class EscalaService {
  private readonly geracao = new GeracaoEscala();
  private readonly ajustes = new AjustesManuaisEscala(this.geracao);

  // ---------------- geração ----------------
  gerarEscalaCompleta(listaId: number): Promise<string> {
    return this.geracao.gerar(listaId);
  }

  obterMotoristasOrdenados(listaId: number): Promise<OrdemJoinha[]> {
    return buscarFilaDaLista(listaId);
  }

  // ---------------- espelhos dos turnos ----------------
  obterTextoPeriodoTarde(diaDoJoinha: number): Promise<ResultadoEspelho> {
    return espelhoDaTarde(diaDoJoinha);
  }

  obterTextoPeriodoMadrugada(diaDoJoinha: number): Promise<ResultadoEspelho> {
    return espelhoDaMadrugada(diaDoJoinha);
  }

  obterEscalaTardeParaWhatsapp(dataParam: string): Promise<any> {
    return escalaDaTardeParaPainel(dataParam);
  }

  // ---------------- motorista responsável ----------------
  static obterMotoristaApoioEscalaMae(ano: number, mes: number, dia: number): Promise<Motorista | null> {
    return motoristaDoApoioNaEscalaMae(ano, mes, dia);
  }

  encontrarMotoristaResponsavel(rotaId: number, listaOrigemId: number, dataOperacional: Date): Promise<Motorista | null> {
    return motoristaResponsavelPelaRota(rotaId, listaOrigemId, dataOperacional);
  }

  // ---------------- ajustes manuais da fila ----------------
  removerMotoristaDaListaPorId(whatsappId: string, listaId: number): Promise<void> {
    return this.ajustes.removerDaFila(whatsappId, listaId);
  }

  inserirEmPosicaoEspecifica(whatsappId: string, listaId: number, posicaoAlvo: number): Promise<void> {
    return this.ajustes.inserirNaPosicao(whatsappId, listaId, posicaoAlvo);
  }

  moverMotoristaNaLista(whatsappId: string, listaId: number, novaPosicaoAlvo: number): Promise<void> {
    return this.ajustes.moverNaFila(whatsappId, listaId, novaPosicaoAlvo);
  }

  forcarMotoristaNaEscalaApoioManual(whatsappId: string, listaId: number): Promise<void> {
    return this.ajustes.fixarNoApoio(whatsappId, listaId);
  }

  forcarMotoristaNaRotaApoioManual(whatsappId: string, listaId: number, rotaId: number): Promise<void> {
    return this.ajustes.fixarNaRotaDoApoio(whatsappId, listaId, rotaId);
  }

  // ---------------- calendário (dias livres/comuns) ----------------
  definirTipoDiaManual(dataBr: string, tipo: TipoDia): Promise<void> {
    return this.ajustes.definirTipoDia(dataBr, tipo);
  }

  removerTipoDiaManual(dataBr: string): Promise<void> {
    return this.ajustes.removerTipoDia(dataBr);
  }

  listarDiasManuais(): Promise<string> {
    return this.ajustes.listarDiasManuais();
  }
}
