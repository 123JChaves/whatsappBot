import cron, { ScheduledTask } from "node-cron";
import { ContextoDoBot } from "../ContextoDoBot";
import { SistemaDeEscala, sistemaAtivo } from "../../service/sistemas/SistemasDeEscala";
import { escalaRotativaService } from "../../service/whatsapp/rotativa/EscalaRotativaService";
import { hojeEmSaoPaulo } from "../../service/whatsapp/calendario/CalendarioOperacional";
import { execucaoPadrao, listasGerais, PeriodoDaLista } from "../../service/whatsapp/lista/ListaGeralDeRotas";
import { buscarFilaDaLista, buscarListaPorDataIso } from "../../service/whatsapp/escala/ConsultasEscala";
import { avisos } from "../../service/corridas/AvisosDeCorrida";

const FUSO = { timezone: "America/Sao_Paulo" };

/** Horários dos avisos automáticos no grupo da escala. */
export const AGENDA = {
  largadaQueimada: "5 20 * * *",   // 20:05
  escalaDoDia: "25 20 * * *",      // 20:25
  rotasDaMadrugada: "00 16 * * *", // 16:00
  escalaRotativa: "0 9 * * *",           // 09:00 — escala do dia (tarde de hoje, madrugada de amanhã)
  listaDaTarde: "0 10 * * *",            // 10:00 — lista geral das rotas da tarde de hoje (ida e volta)
  listaDaMadrugada: "0 16 * * *",        // 16:00 — lista geral das rotas da madrugada de amanhã (ida e volta)
} as const;

/**
 * Tarefas automáticas do bot. São ligadas quando o WhatsApp conecta
 * e desligadas quando a conexão cai, para não duplicar avisos.
 */
export class TarefasAgendadas {
  private ativas: ScheduledTask[] = [];

  constructor(private readonly ctx: ContextoDoBot) {}

  iniciar(): void {
    if (!this.ctx.grupos.principal) return;
    this.parar();
    this.ativas = [
      cron.schedule(AGENDA.escalaDoDia, () => this.executar("20h25", "JOINHA", () => this.publicarEscalaDoDia()), FUSO),
      cron.schedule(AGENDA.largadaQueimada, () => this.executar("20h04", "JOINHA", () => this.publicarLargadaQueimada()), FUSO),
      cron.schedule(AGENDA.rotasDaMadrugada, () => this.executar("16:00", "JOINHA", () => this.publicarRotasDaMadrugada()), FUSO),
      cron.schedule(AGENDA.escalaRotativa, () => this.executar("09h00 rotativa", "ROTATIVA", () => this.publicarEscalaRotativa()), FUSO),
      cron.schedule(AGENDA.listaDaTarde, () => this.executar("10h00 lista da tarde", "ROTATIVA", () => this.publicarListas("ROTA_TARDE")), FUSO),
      cron.schedule(AGENDA.listaDaMadrugada, () => this.executar("16h00 lista da madrugada", "ROTATIVA", () => this.publicarListas("ROTA_MADRUGADA")), FUSO),
    ];
  }

  parar(): void {
    if (this.ativas.length === 0) return;
    console.log(`[CRON] Parando ${this.ativas.length} tarefas agendadas...`);
    this.ativas.forEach(tarefa => tarefa.stop());
    this.ativas = [];
  }

  /** Só roda a tarefa se o sistema dela estiver ligado. */
  private async executar(rotulo: string, sistema: SistemaDeEscala, tarefa: () => Promise<void>): Promise<void> {
    try {
      if (!(await sistemaAtivo(sistema))) return;
      await tarefa();
    } catch (error: unknown) {
      console.error(`[ERRO CRON ${rotulo}]: ${(error as Error).message}`);
    }
  }

  private async publicarEscalaDoDia(): Promise<void> {
    const lista = await this.ctx.registroService.buscarOuCriarListaDoDia();
    const relatorio = await this.ctx.escalaService.gerarEscalaCompleta(lista.id);
    await this.ctx.mensageiro.enviarComTitulo(this.ctx.grupos.principal, "📋 ESCALA DO DIA", relatorio);
  }

  private async publicarLargadaQueimada(): Promise<void> {
    const lista = await this.ctx.registroService.buscarOuCriarListaDoDia();
    const penalizados = await this.ctx.registroService.buscarMotoristasPenalizados(lista.id);
    if (!penalizados || penalizados.length === 0) return;

    const nomes = penalizados.map((m, i) => `${i + 1}. *${m.nome}*`).join("\n");
    await this.ctx.mensageiro.enviarComTitulo(
      this.ctx.grupos.principal, penalizados.length === 1 ? "⚠️ QUEIMOU A LARGADA" : "⚠️ QUEIMARAM A LARGADA",
      `${penalizados.length === 1 ? "O seguinte motorista queimou a largada" : "Os seguintes motoristas queimaram a largada"}:\n\n${nomes}`,
    );
  }

  /** 09h00: escala rotativa de hoje (tarde de hoje e madrugada de amanhã). */
  private async publicarEscalaRotativa(): Promise<void> {
    const texto = await escalaRotativaService.texto(hojeEmSaoPaulo());
    await this.ctx.mensageiro.enviarTexto(this.ctx.grupos.principal, texto);
  }

  /** 10h00 (tarde de hoje) e 16h00 (madrugada de amanhã): lista geral (✅ = pediu a ida); só se houver rotas. */
  private async publicarListas(periodo: PeriodoDaLista): Promise<void> {
    const listas = await listasGerais(periodo, execucaoPadrao(periodo, hojeEmSaoPaulo()));
    for (const lista of listas) avisos.noChat(this.ctx.grupos.principal, lista.texto, lista.mencoes);
  }

  /** Espelho da madrugada da lista de ontem, com menções aos motoristas. */
  private async publicarRotasDaMadrugada(): Promise<void> {
    const lista = await this.ctx.registroService.buscarOuCriarListaDoDia();
    const diaDaListaDeOntem = new Date(lista.dia).getDate() - 1;
    // Só dispara se houver joinha na lista de ontem.
    const ontem = new Date(lista.dia);
    ontem.setDate(ontem.getDate() - 1);
    const listaDeOntem = await buscarListaPorDataIso(ontem);
    if (!listaDeOntem || (await buscarFilaDaLista(listaDeOntem.id)).length === 0) return;
    const { texto, mencoes } = await this.ctx.escalaService.obterTextoPeriodoMadrugada(diaDaListaDeOntem);
    if (texto.startsWith("📭")) return; // sem rotas da madrugada: não avisa nada
    if (this.ctx.socket()) await this.ctx.mensageiro.enviarTexto(this.ctx.grupos.principal, texto, mencoes);
  }
}
