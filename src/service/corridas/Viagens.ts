import { EntityManager, In, IsNull } from "typeorm";
import { AppDataSource } from "../../data-source";
import { SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { Viagem } from "../../models/Viagem";

/**
 * Viagens do motorista: a rota realizada num dia e turno. Ao confirmar, a corrida entra na
 * viagem 1 da rota dela; o motorista pode separar passageiros em outra viagem (horários
 * diferentes), juntar de volta e COMPILAR corridas de rotas diferentes numa mesma viagem
 * (ex.: corrida assumida de outra rota), com no máximo MAXIMO_DE_ENDERECOS endereços.
 * Viagem que fica vazia é apagada.
 */
export class ErroDeViagem extends Error {}

export const MAXIMO_DE_ENDERECOS = 4;

/** Endereço do passageiro (para o limite de endereços da viagem). */
export function chaveDoEndereco(c: SolicitacaoCorrida): string {
  const e = c.passageiro?.endereco;
  if (!e) return `passageiro:${c.passageiroId}`;
  return `${(e.nome || "").trim().toLowerCase()}|${String(e.numero ?? "").trim().toLowerCase()}`;
}

/** Quantos endereços diferentes há num conjunto de corridas. */
export function contarEnderecos(corridas: SolicitacaoCorrida[]): number {
  return new Set(corridas.map(chaveDoEndereco)).size;
}

function validarEnderecos(corridas: SolicitacaoCorrida[]): void {
  const total = contarEnderecos(corridas);
  if (total > MAXIMO_DE_ENDERECOS) throw new ErroDeViagem(`Uma viagem pode ter no máximo ${MAXIMO_DE_ENDERECOS} endereços (ficaria com ${total}).`);
}

type Chave = { motoristaId: number; rotaId: number | null; dataViagem: string; tipoTurno: "IDA" | "VOLTA" };

const chaveDa = (motoristaId: number, c: SolicitacaoCorrida): Chave => ({
  motoristaId,
  // Corrida compilada pelo admin entra na viagem da rota em que foi compilada.
  rotaId: c.compiladaNaRotaId ?? c.passageiro?.rota?.id ?? null,
  dataViagem: String(c.dataViagem).slice(0, 10),
  tipoTurno: c.tipoTurno,
});

function onde(chave: Chave, numero?: number) {
  return {
    motoristaId: chave.motoristaId,
    rotaId: chave.rotaId === null ? IsNull() : chave.rotaId,
    dataViagem: chave.dataViagem,
    tipoTurno: chave.tipoTurno,
    ...(numero !== undefined ? { numero } : {}),
  };
}

async function viagemNumero(manager: EntityManager, chave: Chave, numero: number): Promise<Viagem> {
  const repositorio = manager.getRepository(Viagem);
  const existente = await repositorio.findOne({ where: onde(chave, numero) });
  if (existente) return existente;
  return repositorio.save(repositorio.create({ ...chave, numero }));
}

/** Coloca na viagem 1 as corridas confirmadas pelo motorista que ainda não têm viagem dele. */
export async function garantirViagens(motoristaId: number, corridas: SolicitacaoCorrida[], manager: EntityManager = AppDataSource.manager): Promise<void> {
  const sem = corridas.filter(c => c.confirmadaPorId === motoristaId && !c.viagemId);
  for (const corrida of sem) {
    const viagem = await viagemNumero(manager, chaveDa(motoristaId, corrida), 1);
    await manager.update(SolicitacaoCorrida, { id: corrida.id }, { viagemId: viagem.id });
    corrida.viagemId = viagem.id;
  }
}

/** Passageiros escolhidos vão para uma viagem nova da mesma rota (próximo número). */
export async function separarEmNovaViagem(motoristaId: number, corridas: SolicitacaoCorrida[]): Promise<Viagem> {
  validarMesmoDiaETurno(motoristaId, corridas);
  validarEnderecos(corridas);
  return AppDataSource.transaction(async manager => {
    await garantirViagens(motoristaId, corridas, manager);
    const chave = chaveDa(motoristaId, corridas[0]);
    const existentes = await manager.getRepository(Viagem).find({ where: onde(chave) });
    const numero = Math.max(0, ...existentes.map(v => v.numero)) + 1;
    const nova = await viagemNumero(manager, chave, numero);
    const anteriores = [...new Set(corridas.map(c => c.viagemId).filter((id): id is number => !!id))];
    await manager.update(SolicitacaoCorrida, { id: In(corridas.map(c => c.id)) }, { viagemId: nova.id });
    await apagarVazias(manager, anteriores);
    return nova;
  });
}

/**
 * Compila: os passageiros escolhidos (podem ser de outras rotas, como uma corrida assumida)
 * vão para uma viagem do motorista no mesmo dia e turno, com no máximo 4 endereços.
 */
export async function moverParaViagem(motoristaId: number, corridas: SolicitacaoCorrida[], viagemId: number): Promise<Viagem> {
  validarMesmoDiaETurno(motoristaId, corridas);
  return AppDataSource.transaction(async manager => {
    const destino = await manager.getRepository(Viagem).findOneBy({ id: viagemId });
    if (!destino || destino.motoristaId !== motoristaId) throw new ErroDeViagem("Essa viagem não é sua.");
    const { dataViagem, tipoTurno } = chaveDa(motoristaId, corridas[0]);
    if (String(destino.dataViagem).slice(0, 10) !== dataViagem || destino.tipoTurno !== tipoTurno) {
      throw new ErroDeViagem("A viagem escolhida é de outro dia ou turno.");
    }
    const jaNaViagem = await manager.getRepository(SolicitacaoCorrida).find({ where: { viagemId }, relations: ["passageiro", "passageiro.endereco"] });
    const movidas = new Set(corridas.map(c => c.id));
    validarEnderecos([...jaNaViagem.filter(c => !movidas.has(c.id)), ...corridas]);
    await garantirViagens(motoristaId, corridas, manager);
    const anteriores = [...new Set(corridas.map(c => c.viagemId).filter((id): id is number => !!id && id !== viagemId))];
    await manager.update(SolicitacaoCorrida, { id: In(corridas.map(c => c.id)) }, { viagemId });
    await apagarVazias(manager, anteriores);
    return destino;
  });
}

/** Passageiros escolhidos voltam para a viagem 1 da rota. */
export async function juntarNaPrimeira(motoristaId: number, corridas: SolicitacaoCorrida[]): Promise<void> {
  validarMesmaRota(motoristaId, corridas);
  await AppDataSource.transaction(async manager => {
    await garantirViagens(motoristaId, corridas, manager);
    const primeira = await viagemNumero(manager, chaveDa(motoristaId, corridas[0]), 1);
    const anteriores = [...new Set(corridas.map(c => c.viagemId).filter((id): id is number => !!id && id !== primeira.id))];
    await manager.update(SolicitacaoCorrida, { id: In(corridas.map(c => c.id)) }, { viagemId: primeira.id });
    await apagarVazias(manager, anteriores);
  });
}

/** A corrida saiu do motorista (liberada, assumida por outro, cancelada): sai da viagem. */
export async function tirarDasViagens(ids: number[], manager: EntityManager = AppDataSource.manager): Promise<void> {
  if (ids.length === 0) return;
  const corridas = await manager.getRepository(SolicitacaoCorrida).find({ where: { id: In(ids) } });
  const anteriores = [...new Set(corridas.map(c => c.viagemId).filter((id): id is number => !!id))];
  if (anteriores.length === 0) return;
  await manager.update(SolicitacaoCorrida, { id: In(ids) }, { viagemId: null });
  await apagarVazias(manager, anteriores);
}

async function apagarVazias(manager: EntityManager, viagemIds: number[]): Promise<void> {
  for (const id of viagemIds) {
    const restantes = await manager.getRepository(SolicitacaoCorrida).count({ where: { viagemId: id } });
    if (restantes === 0) await manager.delete(Viagem, { id });
  }
}

function validarMesmoDiaETurno(motoristaId: number, corridas: SolicitacaoCorrida[]): void {
  if (corridas.length === 0) throw new ErroDeViagem("Escolha ao menos um passageiro.");
  const naoConfirmada = corridas.find(c => c.confirmadaPorId !== motoristaId);
  if (naoConfirmada) throw new ErroDeViagem(`Confirme a corrida de ${naoConfirmada.passageiro.nome} antes de montar a viagem.`);
  const chaves = new Set(corridas.map(c => `${String(c.dataViagem).slice(0, 10)}|${c.tipoTurno}`));
  if (chaves.size > 1) throw new ErroDeViagem("Escolha passageiros do mesmo dia e turno.");
}

function validarMesmaRota(motoristaId: number, corridas: SolicitacaoCorrida[]): void {
  if (corridas.length === 0) throw new ErroDeViagem("Escolha ao menos um passageiro.");
  const naoConfirmada = corridas.find(c => c.confirmadaPorId !== motoristaId);
  if (naoConfirmada) throw new ErroDeViagem(`Confirme a corrida de ${naoConfirmada.passageiro.nome} antes de separar a viagem.`);
  const chaves = new Set(corridas.map(c => JSON.stringify(chaveDa(motoristaId, c))));
  if (chaves.size > 1) throw new ErroDeViagem("Escolha passageiros da mesma rota, dia e turno.");
}

/** Viagens do motorista num dia e turno (destinos possíveis para compilar). */
export async function viagensDoDia(motoristaId: number, dataViagem: string, tipoTurno: "IDA" | "VOLTA"): Promise<Viagem[]> {
  return AppDataSource.getRepository(Viagem).find({ where: { motoristaId, dataViagem, tipoTurno }, order: { rotaId: "ASC", numero: "ASC" } });
}

/** Viagens do motorista numa rota, dia e turno (para o app escolher o bloquinho). */
export async function viagensDaRota(motoristaId: number, rotaId: number, dataViagem: string, tipoTurno: "IDA" | "VOLTA"): Promise<Viagem[]> {
  return AppDataSource.getRepository(Viagem).find({ where: { motoristaId, rotaId, dataViagem, tipoTurno }, order: { numero: "ASC" } });
}
