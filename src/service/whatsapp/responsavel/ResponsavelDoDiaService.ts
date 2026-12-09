import { AppDataSource } from "../../../data-source";
import { Motorista } from "../../../models/Motorista";
import { ResponsavelRotaDia } from "../../../models/ResponsavelRotaDia";
import { Rota } from "../../../models/Rota";
import { CanaisEventos, eventBus } from "../../../infra/eventos/EventBus";
import { estadoDosSistemas } from "../../sistemas/SistemasDeEscala";
import { dataIso } from "../calendario/CalendarioOperacional";
import { buscarListaPorIntervaloDoDia } from "../escala/ConsultasEscala";
import { motoristaResponsavelPelaRota } from "../escala/MotoristaResponsavel";
import { compararRotasParaEspelho } from "../escala/RegrasEscala";
import { escalaRotativaService } from "../rotativa/EscalaRotativaService";
import { listaDoJoinha, OrigemDoResponsavel, ordemDeConsulta, publicacaoDaRotativa } from "./RegrasResponsavel";

export interface Responsavel {
  motorista: Motorista;
  origem: OrigemDoResponsavel;
  motivo?: string | null;
}

export interface ResponsavelDaRota {
  rota: { id: number; ordem: string; nome: string; horario: string; tipo: Rota["tipo_rota"] };
  responsavel: { id: number; nome: string; whatsAppLid?: string | null } | null;
  origem: OrigemDoResponsavel | null;
  /** Quem a escala colocaria, quando há troca manual. */
  daEscala: { id: number; nome: string; origem: OrigemDoResponsavel } | null;
  motivo: string | null;
}

/**
 * Motorista responsável por cada rota em cada dia de execução.
 * É ele quem recebe as solicitações dos passageiros e responde no app.
 */
export class ResponsavelDoDiaService {
  private readonly manuais = AppDataSource.getRepository(ResponsavelRotaDia);
  private readonly rotas = AppDataSource.getRepository(Rota);
  private readonly motoristas = AppDataSource.getRepository(Motorista);

  /** Responsável pela rota no dia de execução, ou null se nenhuma escala define. */
  async daRota(rotaId: number, execucao: Date): Promise<Responsavel | null> {
    const rota = await this.rotas.findOneBy({ id: rotaId });
    if (!rota) return null;
    for (const origem of ordemDeConsulta(await estadoDosSistemas())) {
      const encontrado = await this.consultar(origem, rota, execucao);
      if (encontrado) return encontrado;
    }
    return null;
  }

  /** Todas as rotas (tarde e madrugada) com o responsável do dia de execução. */
  async doDia(execucao: Date): Promise<ResponsavelDaRota[]> {
    const rotas = (await this.rotas.find()).sort((a, b) =>
      a.tipo_rota === b.tipo_rota ? compararRotasParaEspelho(a, b) : a.tipo_rota === "ROTA_TARDE" ? -1 : 1);
    const sistemas = await estadoDosSistemas();

    const resultado: ResponsavelDaRota[] = [];
    for (const rota of rotas) {
      const manual = await this.consultar("MANUAL", rota, execucao);
      let daEscala: Responsavel | null = null;
      for (const origem of ordemDeConsulta(sistemas).filter(o => o !== "MANUAL")) {
        daEscala = await this.consultar(origem, rota, execucao);
        if (daEscala) break;
      }
      const efetivo = manual ?? daEscala;
      resultado.push({
        rota: { id: rota.id, ordem: rota.ordem, nome: rota.nome, horario: rota.horario, tipo: rota.tipo_rota },
        responsavel: efetivo ? resumo(efetivo.motorista) : null,
        origem: efetivo?.origem ?? null,
        daEscala: manual && daEscala ? { ...resumo(daEscala.motorista), origem: daEscala.origem } : null,
        motivo: manual?.motivo ?? null,
      });
    }
    return resultado;
  }

  async definir(rotaId: number, execucao: Date, motoristaId: number, motivo: string | null, origem: string): Promise<void> {
    const [rota, motorista] = await Promise.all([this.rotas.findOneBy({ id: rotaId }), this.motoristas.findOneBy({ id: motoristaId })]);
    if (!rota) throw new Error("Rota não encontrada.");
    if (!motorista || !motorista.ativo) throw new Error("Motorista não encontrado ou inativo.");

    await this.manuais.upsert(
      { rotaId, dataExecucao: dataIso(execucao), motoristaId, motivo },
      ["rotaId", "dataExecucao"],
    );
    await eventBus.publicar(CanaisEventos.RESPONSAVEL_ALTERADO, {
      rotaId, dataExecucao: dataIso(execucao), motoristaId, acao: "DEFINIDO", origem,
    });
    // Troca feita pelo admin: o motorista recebe no privado a lista da ida da rota (5 s).
    const { avisarRotaAtribuida } = await import("../../appMotorista/AvisoDeRotaAtribuida");
    await avisarRotaAtribuida(motoristaId, rotaId, execucao).catch(erro => console.error("❌ [ROTA ATRIBUÍDA]", erro.message));
  }

  /** Desfaz a troca: a rota volta a seguir a escala. */
  async remover(rotaId: number, execucao: Date, origem: string): Promise<boolean> {
    const resultado = await this.manuais.delete({ rotaId, dataExecucao: dataIso(execucao) });
    if (!resultado.affected) return false;
    await eventBus.publicar(CanaisEventos.RESPONSAVEL_ALTERADO, { rotaId, dataExecucao: dataIso(execucao), acao: "REMOVIDO", origem });
    return true;
  }

  private async consultar(origem: OrigemDoResponsavel, rota: Rota, execucao: Date): Promise<Responsavel | null> {
    if (origem === "MANUAL") {
      const troca = await this.manuais.findOne({ where: { rotaId: rota.id, dataExecucao: dataIso(execucao) }, relations: ["motorista"] });
      return troca ? { motorista: troca.motorista, origem, motivo: troca.motivo } : null;
    }

    if (origem === "ROTATIVA") {
      const escala = await escalaRotativaService.obter(publicacaoDaRotativa(rota.tipo_rota, execucao));
      const item = escala.itens.find(i => (rota.tipo_rota === "ROTA_MADRUGADA" ? i.rotaMadrugada : i.rotaTarde)?.id === rota.id);
      if (!item) return null;
      const motorista = await this.motoristas.findOneBy({ id: item.motorista.id });
      return motorista ? { motorista, origem } : null;
    }

    const lista = await buscarListaPorIntervaloDoDia(listaDoJoinha(rota.tipo_rota, execucao));
    if (!lista) return null;
    const motorista = await motoristaResponsavelPelaRota(rota.id, lista.id, execucao);
    return motorista ? { motorista, origem } : null;
  }
}

function resumo(m: Motorista) {
  return { id: m.id, nome: m.nome, whatsAppLid: m.whatsAppLid ?? null };
}

export const responsavelDoDiaService = new ResponsavelDoDiaService();
