import { Motorista } from "../../models/Motorista";
import { corridaService, ResumoDaCorrida, ResumoDaRotaLiberada, Turno } from "../corridas/CorridaService";
import { adicionarDias, dataIso } from "../whatsapp/calendario/CalendarioOperacional";
import { responsavelDoDiaService } from "../whatsapp/responsavel/ResponsavelDoDiaService";

/**
 * O que o app dos motoristas mostra, pela ESCALA do dia D (como o motorista pensa):
 * rotas da tarde executadas em D e rotas da madrugada executadas em D+1.
 * Ida e volta têm marcações separadas.
 *  - "Meu dia": rotas que o motorista atende e as corridas dele;
 *  - "Disponíveis": corridas e rotas liberadas que ele pode assumir.
 */
export interface MinhaRota {
  rota: { id: number; ordem: string; nome: string; horario: string; tipo: string };
  /** Dia em que a rota roda: D (tarde) ou D+1 (madrugada). */
  dataViagem: string;
  /** RESPONSAVEL: é dele pela escala/troca; ASSUMIDA: assumiu a rota liberada; LIBERADA: ele liberou. */
  situacao: "RESPONSAVEL" | "ASSUMIDA" | "LIBERADA";
  corridas: ResumoDaCorrida[];
}

/** Viagem do motorista na escala (para bloquinho e para compilar corridas). */
export interface MinhaViagem {
  id: number;
  numero: number;
  dataViagem: string;
  /** Rotas das corridas da viagem ("ROTA 7", "ROTA 9"). */
  rotas: string[];
  /** Corridas de mais de uma rota na mesma viagem. */
  compilada: boolean;
  passageiros: number;
  enderecos: number;
}

export interface MeuDia {
  /** Dia da escala (D). */
  data: string;
  /** Execução da tarde (D) e da madrugada (D+1). */
  execucaoTarde: string;
  execucaoMadrugada: string;
  tipoTurno: Turno;
  rotas: MinhaRota[];
  /** Corridas dele fora dessas rotas (assumidas uma a uma). */
  avulsas: ResumoDaCorrida[];
  /** Viagens dele nesta escala e turno. */
  viagens: MinhaViagem[];
}

/** Agrupa as corridas confirmadas por viagem. Puro, para os testes. */
export function viagensDasCorridas(corridas: ResumoDaCorrida[]): MinhaViagem[] {
  const porViagem = new Map<number, ResumoDaCorrida[]>();
  for (const c of corridas) if (c.viagem) porViagem.set(c.viagem.id, [...(porViagem.get(c.viagem.id) || []), c]);
  return [...porViagem.entries()].map(([id, lista]) => {
    // Compilada pelo admin não conta como outra rota: ela está no bloco da rota de destino.
    const proprias = lista.filter(c => !c.compiladaNaRotaId);
    const rotas = [...new Set((proprias.length ? proprias : lista).map(c => (c.rota?.ordem || "sem rota").trim()))].sort();
    return {
      id,
      numero: lista[0].viagem!.numero,
      dataViagem: lista[0].dataViagem,
      rotas,
      compilada: rotas.length > 1,
      passageiros: lista.length,
      enderecos: new Set(lista.map(c => c.passageiro.endereco || `p${c.passageiro.id}`)).size,
    };
  }).sort((a, b) => a.dataViagem.localeCompare(b.dataViagem) || a.rotas[0].localeCompare(b.rotas[0]) || a.numero - b.numero);
}

type ResponsavelDaRota = { rota: MinhaRota["rota"]; responsavel: { id: number } | null };

/** Dia de execução de uma rota na escala do dia D. */
export function execucaoDaRota(tipoDaRota: string, escalaIso: string): string {
  const [ano, mes, dia] = escalaIso.split("-").map(Number);
  return tipoDaRota === "ROTA_MADRUGADA" ? dataIso(adicionarDias(new Date(ano, mes - 1, dia), 1)) : escalaIso;
}

/** Dia da escala a que pertence uma corrida (madrugada = véspera). */
export function escalaDaCorrida(corrida: { dataViagem: string; rota: { tipo: string } | null }): string {
  const iso = String(corrida.dataViagem).slice(0, 10);
  const [ano, mes, dia] = iso.split("-").map(Number);
  return corrida.rota?.tipo === "ROTA_MADRUGADA" ? dataIso(adicionarDias(new Date(ano, mes - 1, dia), -1)) : iso;
}

/** A corrida entra na escala do dia D? (tarde em D; madrugada em D+1) */
const daEscala = (c: ResumoDaCorrida, escalaIso: string) => escalaDaCorrida(c) === escalaIso;

export function montarMeuDia(
  motoristaId: number,
  escalaIso: string,
  responsaveis: ResponsavelDaRota[],
  rotasLiberadas: ResumoDaRotaLiberada[],
  corridas: ResumoDaCorrida[],
  tipoTurno: Turno = "IDA",
): MeuDia {
  const minhas = corridas.filter(c => c.tipoTurno === tipoTurno && c.motorista?.id === motoristaId && daEscala(c, escalaIso));
  const liberadaDaRota = (rotaId: number, dataViagem: string) =>
    rotasLiberadas.find(r => r.rota.id === rotaId && r.tipoTurno === tipoTurno && r.dataViagem === dataViagem);

  const rotas: MinhaRota[] = [];
  for (const item of responsaveis) {
    const dataViagem = execucaoDaRota(item.rota.tipo, escalaIso);
    const liberada = liberadaDaRota(item.rota.id, dataViagem);
    // Compiladas pelo admin nesta rota entram no cartão dela (a ordem vem do bloco, em meuDia).
    const daRota = minhas.filter(c => c.dataViagem === dataViagem && (c.compiladaNaRotaId ? c.compiladaNaRotaId === item.rota.id : c.rota?.id === item.rota.id));
    if (item.responsavel?.id === motoristaId && !liberada) {
      rotas.push({ rota: item.rota, dataViagem, situacao: "RESPONSAVEL", corridas: daRota });
    } else if (item.responsavel?.id === motoristaId && liberada?.situacao === "LIBERADA") {
      rotas.push({ rota: item.rota, dataViagem, situacao: "LIBERADA", corridas: [] });
    } else if (liberada?.situacao === "ASSUMIDA" && liberada.assumidaPor?.id === motoristaId) {
      rotas.push({ rota: item.rota, dataViagem, situacao: "ASSUMIDA", corridas: daRota });
    }
  }
  // Tarde primeiro, depois madrugada.
  rotas.sort((a, b) => (a.rota.tipo === b.rota.tipo ? 0 : a.rota.tipo === "ROTA_TARDE" ? -1 : 1));
  const nasRotas = new Set(rotas.flatMap(r => r.corridas.map(c => c.id)));
  return {
    data: escalaIso,
    execucaoTarde: escalaIso,
    execucaoMadrugada: execucaoDaRota("ROTA_MADRUGADA", escalaIso),
    tipoTurno,
    rotas,
    avulsas: minhas.filter(c => !nasRotas.has(c.id)),
    viagens: viagensDasCorridas(minhas),
  };
}

/** Busca o que a escala do dia D envolve: D (tarde) e D+1 (madrugada). */
async function dadosDaEscala(escala: Date) {
  const amanha = adicionarDias(escala, 1);
  const [respHoje, respAmanha, libHoje, libAmanha, corHoje, corAmanha] = await Promise.all([
    responsavelDoDiaService.doDia(escala),
    responsavelDoDiaService.doDia(amanha),
    corridaService.rotasLiberadasDoDia(escala),
    corridaService.rotasLiberadasDoDia(amanha),
    corridaService.doDia(escala),
    corridaService.doDia(amanha),
  ]);
  return {
    responsaveis: [...respHoje.filter(r => r.rota.tipo === "ROTA_TARDE"), ...respAmanha.filter(r => r.rota.tipo === "ROTA_MADRUGADA")],
    rotasLiberadas: [...libHoje, ...libAmanha],
    corridas: [...corHoje, ...corAmanha],
  };
}

export async function meuDia(motorista: Motorista, escala: Date, escalaIso: string, tipoTurno: Turno = "IDA"): Promise<MeuDia> {
  const { responsaveis, rotasLiberadas, corridas } = await dadosDaEscala(escala);
  const dia = montarMeuDia(motorista.id, escalaIso, responsaveis, rotasLiberadas, corridas, tipoTurno);
  // Rota com passageiros compilados pelo admin: a lista segue a ordem do bloco (posição escolhida).
  for (const item of dia.rotas) {
    if (!item.corridas.some(c => c.compiladaNaRotaId)) continue;
    const { blocoDaRotaNoDia } = await import("./Bloquinho");
    const [ano, mes, d] = item.dataViagem.split("-").map(Number);
    const ordem = (await blocoDaRotaNoDia(motorista, item.rota.id, new Date(ano, mes - 1, d), tipoTurno)).passageiros.map(p => p.id);
    const posicao = (id: number) => { const i = ordem.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
    item.corridas.sort((a, b) => posicao(a.passageiro.id) - posicao(b.passageiro.id));
  }
  return dia;
}

/** Corridas e rotas do turno, na escala do dia D, que o motorista pode assumir. */
export async function disponiveis(motorista: Motorista, escala: Date, tipoTurno: Turno = "IDA"): Promise<{ corridas: ResumoDaCorrida[]; rotas: (ResumoDaRotaLiberada & { dataViagem: string })[] }> {
  const escalaIso = dataIso(escala);
  const amanha = adicionarDias(escala, 1);
  const [corHoje, corAmanha, libHoje, libAmanha] = await Promise.all([
    corridaService.disponiveisPara(motorista.id, escala),
    corridaService.disponiveisPara(motorista.id, amanha),
    corridaService.rotasLiberadasDoDia(escala),
    corridaService.rotasLiberadasDoDia(amanha),
  ]);
  const naEscala = (tipo: string, dataViagem: string) => execucaoDaRota(tipo, escalaIso) === dataViagem;
  return {
    corridas: [...corHoje, ...corAmanha].filter(c => c.tipoTurno === tipoTurno && daEscala(c, escalaIso)),
    rotas: [...libHoje, ...libAmanha].filter(r => r.tipoTurno === tipoTurno && r.situacao === "LIBERADA" && naEscala(r.rota.tipo, r.dataViagem)),
  };
}
