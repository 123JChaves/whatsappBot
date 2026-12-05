import { Between, In } from "typeorm";
import { AppDataSource } from "../../data-source";
import { SolicitacaoCorrida } from "../../models/SolicitaçãoCorrida";
import { Viagem } from "../../models/Viagem";
import { ErroDeCorrida } from "../corridas/CorridaService";
import { garantirViagens } from "../corridas/Viagens";

/**
 * Relatório das rotas realizadas pelo motorista (viagens), por dia, com o valor de cada viagem.
 * Rota dividida em duas viagens aparece duas vezes, cada uma com o seu valor.
 */
export interface PassageiroDaViagem {
  corridaId: number;
  nome: string;
  horarioEmbarque: string | null;
  naoCompareceu: boolean;
}

export interface ViagemDoRelatorio {
  id: number;
  numero: number;
  /** A rota teve mais de uma viagem no dia e turno. */
  dividida: boolean;
  tipoTurno: "IDA" | "VOLTA";
  rota: string | null;
  tipoDaRota: string | null;
  passageiros: PassageiroDaViagem[];
  valor: number | null;
}

export interface DiaDoRelatorio {
  data: string;
  viagens: ViagemDoRelatorio[];
  total: number;
}

export interface Relatorio {
  de: string;
  ate: string;
  dias: DiaDoRelatorio[];
  viagens: number;
  corridas: number;
  total: number;
  /** Viagens ainda sem valor registrado. */
  semValor: number;
}

const centavos = (v: number) => Math.round(v * 100) / 100;

/** Agrupa as viagens por dia (mais recente primeiro) e soma os valores. Puro, para os testes. */
export function montarRelatorio(de: string, ate: string, viagens: Viagem[], corridas: SolicitacaoCorrida[]): Relatorio {
  const itens = viagens
    .map((v): ViagemDoRelatorio & { data: string } => {
      const daViagem = corridas.filter(c => c.viagemId === v.id);
      const rota = daViagem[0]?.passageiro?.rota;
      // Viagem compilada: corridas de mais de uma rota.
      const ordens = [...new Set(daViagem.map(c => (c.passageiro?.rota?.ordem || "").trim()).filter(Boolean))].sort();
      const irmas = viagens.filter(o => o.rotaId === v.rotaId && String(o.dataViagem) === String(v.dataViagem) && o.tipoTurno === v.tipoTurno);
      return {
        data: String(v.dataViagem).slice(0, 10),
        id: v.id,
        numero: v.numero,
        dividida: irmas.length > 1,
        tipoTurno: v.tipoTurno,
        rota: ordens.length ? ordens.join(" + ") : null,
        tipoDaRota: rota?.tipo_rota ?? null,
        passageiros: daViagem
          .map(c => ({ corridaId: c.id, nome: c.passageiro?.nome ?? "—", horarioEmbarque: c.horarioEmbarque, naoCompareceu: !!c.naoCompareceu }))
          .sort((a, b) => (a.horarioEmbarque || "99").localeCompare(b.horarioEmbarque || "99") || a.nome.localeCompare(b.nome)),
        valor: v.valor === null || v.valor === undefined ? null : Number(v.valor),
      };
    })
    .filter(v => v.passageiros.length > 0);

  const porDia = new Map<string, ViagemDoRelatorio[]>();
  for (const { data, ...viagem } of itens) porDia.set(data, [...(porDia.get(data) || []), viagem]);
  const dias = [...porDia.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([data, lista]) => ({
      data,
      viagens: lista.sort((a, b) => a.tipoTurno.localeCompare(b.tipoTurno) || (a.rota || "").localeCompare(b.rota || "") || a.numero - b.numero),
      total: centavos(lista.reduce((soma, v) => soma + (v.valor ?? 0), 0)),
    }));
  const todas = dias.flatMap(d => d.viagens);
  return {
    de, ate, dias,
    viagens: todas.length,
    corridas: todas.reduce((soma, v) => soma + v.passageiros.length, 0),
    total: centavos(dias.reduce((soma, d) => soma + d.total, 0)),
    semValor: todas.filter(v => v.valor === null).length,
  };
}

export async function relatorioDoMotorista(motoristaId: number, de: string, ate: string): Promise<Relatorio> {
  if (de > ate) throw new ErroDeCorrida("O início do período é depois do fim.");
  const repositorio = AppDataSource.getRepository(SolicitacaoCorrida);
  const relacoes = ["passageiro", "passageiro.rota"];
  let corridas = await repositorio.find({ where: { confirmadaPorId: motoristaId, dataViagem: Between(de, ate) }, relations: relacoes });
  // Corridas confirmadas antes das viagens existirem entram na viagem 1 da rota.
  if (corridas.some(c => !c.viagemId)) {
    await garantirViagens(motoristaId, corridas);
    corridas = await repositorio.find({ where: { confirmadaPorId: motoristaId, dataViagem: Between(de, ate) }, relations: relacoes });
  }
  const ids = [...new Set(corridas.map(c => c.viagemId).filter((id): id is number => !!id))];
  const viagens = ids.length ? await AppDataSource.getRepository(Viagem).find({ where: { id: In(ids), motoristaId } }) : [];
  return montarRelatorio(de, ate, viagens, corridas);
}

/** O motorista registra (ou apaga, com null) o valor de uma viagem dele. */
export async function registrarValorDaViagem(motoristaId: number, viagemId: number, valor: number | null): Promise<void> {
  if (valor !== null && (!Number.isFinite(valor) || valor < 0 || valor > 100000)) throw new ErroDeCorrida("Valor inválido.");
  const repositorio = AppDataSource.getRepository(Viagem);
  const viagem = await repositorio.findOneBy({ id: viagemId });
  if (!viagem || viagem.motoristaId !== motoristaId) throw new ErroDeCorrida("Essa viagem não é sua.");
  await repositorio.update({ id: viagemId }, { valor: valor === null ? null : centavos(valor).toFixed(2) });
}

/** "12,50", "12.5", "R$ 1.234,56" → número; vazio → null. */
export function lerValor(entrada: unknown): number | null {
  if (entrada === null || entrada === undefined || entrada === "") return null;
  if (typeof entrada === "number") return entrada;
  let texto = String(entrada).replace(/[R$\s]/g, "");
  if (texto.includes(",")) texto = texto.replace(/\./g, "").replace(",", ".");
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : NaN;
}
