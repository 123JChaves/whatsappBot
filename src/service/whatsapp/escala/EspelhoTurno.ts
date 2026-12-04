import { Rota } from "../../../models/Rota";
import { Motorista } from "../../../models/Motorista";
import { Passageiro } from "../../../models/Passageiro";
import { jidDoLid } from "../../../utils/whatsapp/IdentificadoresWhatsApp";

/**
 * Formatação dos espelhos dos turnos ("🌅 Atendimento do turno da tarde" e
 * "🌌 Atendimento do turno da madrugada"). Funções puras.
 */

export const SEM_MOTORISTA = "_(Sem motorista escalado)_";
export const SEM_PASSAGEIROS = "_(Sem passageiros vinculados)_";
const PREFIXO_PADRAO = "📌 ";

export interface ResultadoEspelho {
  texto: string;
  mencoes: string[];
}

/** Nome do motorista na linha da rota: menção "@lid" quando houver LID. */
export function identificacaoDoMotorista(motorista: Motorista | null | undefined, mencoes: string[]): string {
  if (!motorista) return SEM_MOTORISTA;
  if (!motorista.whatsAppLid) return `*${motorista.nome}*`;
  mencoes.push(jidDoLid(motorista.whatsAppLid));
  return `@${motorista.whatsAppLid}`;
}

/** "🔸GI GROUP - ROTA 8 - Campelli/Novo Centro: 04h00/@lid" */
export function linhaDaRota(rota: Rota, horario: string, identificacaoMotorista: string, sufixo = ""): string {
  const empresas = rota.empresas || [];
  const nomesEmpresas = empresas.map(e => (e.nome || "").toUpperCase().trim()).join(" / ") || "EMPRESA";
  const prefixo = (empresas[0] as { icone?: string } | undefined)?.icone || PREFIXO_PADRAO;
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
