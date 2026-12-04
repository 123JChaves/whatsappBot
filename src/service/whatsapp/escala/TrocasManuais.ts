import { AppDataSource } from "../../../data-source";
import { Motorista } from "../../../models/Motorista";
import { ResponsavelRotaDia } from "../../../models/ResponsavelRotaDia";
import { dataIso } from "../calendario/CalendarioOperacional";

/** Trocas manuais de motorista do dia de execução (rotaId → motorista). */
export async function trocasManuaisDoDia(execucao: Date): Promise<Map<number, Motorista>> {
  const trocas = await AppDataSource.getRepository(ResponsavelRotaDia).find({
    where: { dataExecucao: dataIso(execucao) },
    relations: ["motorista"],
  });
  return new Map(trocas.map(t => [t.rotaId, t.motorista]));
}
