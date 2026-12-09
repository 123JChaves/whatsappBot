import { Rota } from "../../../models/Rota";
import { mencionar } from "../../../utils/whatsapp/Mencoes";
import { Motorista } from "../../../models/Motorista";
import { Passageiro } from "../../../models/Passageiro";

/**
 * Formatação dos espelhos dos turnos ("🌅 Atendimento do turno da tarde" e
 * "🌌 Atendimento do turno da madrugada"). Funções puras.
 */

export const SEM_MOTORISTA = "_(Sem motorista escalado)_";
export const SEM_PASSAGEIROS = "_(Sem passageiros vinculados)_";
/** Ícones das empresas nas listas: alternam por empresa, na ordem em que aparecem. */
export const ICONES_DAS_EMPRESAS = ["🔸", "🔹"];
const PREFIXO_PADRAO = ICONES_DAS_EMPRESAS[0];

/**
 * Ícone de cada empresa numa lista: o cadastrado na empresa ou, sem ele, 🔸 / 🔹
 * alternando na ordem em que as empresas aparecem (a mesma empresa mantém o ícone).
 */
export function iconesDasEmpresas(rotas: Rota[]): Map<number, string> {
  const icones = new Map<number, string>();
  for (const rota of rotas) {
    const empresa = (rota.empresas || [])[0] as { id?: number; icone?: string } | undefined;
    if (!empresa?.id || icones.has(empresa.id)) continue;
    icones.set(empresa.id, empresa.icone || ICONES_DAS_EMPRESAS[icones.size % ICONES_DAS_EMPRESAS.length]);
  }
  return icones;
}

/** Ícone da linha da rota (empresa sem cadastro de ícone nem lista: 🔸). */
export function iconeDaRota(rota: Rota, icones?: Map<number, string>): string {
  const empresa = (rota.empresas || [])[0] as { id?: number; icone?: string } | undefined;
  return empresa?.icone || (empresa?.id ? icones?.get(empresa.id) : undefined) || PREFIXO_PADRAO;
}

export interface ResultadoEspelho {
  texto: string;
  mencoes: string[];
}

/**
 * Motorista na linha da rota: menção de verdade (LID, ou telefone para o próprio
 * número do bot); sem LID nem telefone, o nome em negrito.
 */
export function identificacaoDoMotorista(motorista: Motorista | null | undefined, mencoes: string[]): string {
  if (!motorista) return SEM_MOTORISTA;
  return mencionar(motorista, mencoes);
}

/** "🔸GI GROUP - ROTA 8 - Campelli/Novo Centro: 04h00/@lid" */
export function linhaDaRota(rota: Rota, horario: string, identificacaoMotorista: string, sufixo = "", prefixoPadrao = PREFIXO_PADRAO): string {
  const empresas = rota.empresas || [];
  const nomesEmpresas = empresas.map(e => (e.nome || "").toUpperCase().trim()).join(" / ") || "EMPRESA";
  const prefixo = (empresas[0] as { icone?: string } | undefined)?.icone || prefixoPadrao;
  const identificador = (rota.ordem || "").trim();
  const trajeto = (rota.nome || "").trim();
  return `${prefixo}${nomesEmpresas} - ${identificador} - ${trajeto}: ${horario}${sufixo}/${identificacaoMotorista}`;
}

/** Passageiros na ordem de embarque, com ✅ para quem confirmou e ❌ para quem não. */
export function linhasDosPassageiros(passageiros: Passageiro[], confirmados: Set<number>): string {
  if (passageiros.length === 0) return `${SEM_PASSAGEIROS}\n`;

  return ordenarPorEmbarque(passageiros)
    .map((p, i) => {
      const logradouro = p.endereco?.nome || "Endereço não cadastrado";
      const numero = p.endereco?.numero ? `, ${p.endereco.numero}` : "";
      const status = confirmados.has(p.id) ? "✅" : "❌";
      return `${i + 1}️⃣ ${p.nome} - ${logradouro}${numero}${status}\n`;
    })
    .join("");
}

export function ordenarPorEmbarque(passageiros: Passageiro[]): Passageiro[] {
  return [...passageiros].sort((a, b) => (a.ordem_na_rota || 0) - (b.ordem_na_rota || 0));
}

/** Bloco completo de uma rota: linha da rota + passageiros + linha em branco. */
export function blocoDaRota(linha: string, passageiros: Passageiro[], confirmados: Set<number>): string {
  return `${linha}\n\n${linhasDosPassageiros(passageiros, confirmados)}\n`;
}
