import { juntarNomes, plural, quantidade } from "../utils/texto/Plural";
import { adicionarDias, dataDeTextoBr, dataIso, diaMes, diaMesAno, ehFimDeSemana, nomeDoDiaDaSemana } from "../service/whatsapp/calendario/CalendarioOperacional";
import { outroTurno, rotuloDosTurnos, textoCorridaDisponivel } from "../service/corridas/CorridaService";
import { chaveDoEndereco, contarEnderecos, MAXIMO_DE_ENDERECOS } from "../service/corridas/Viagens";
import { execucaoDaRota, escalaDaCorrida, viagensDasCorridas } from "../service/appMotorista/PainelDoMotorista";
import { passageirosDoBloco, textoDoBloquinhoCompilado } from "../service/appMotorista/Bloquinho";
import { autorSemDominio, ehGrupo, jidDoTelefone, semPortaDoAparelho } from "../utils/whatsapp/IdentificadoresWhatsApp";
import { Passageiro } from "../models/Passageiro";
import { Motorista } from "../models/Motorista";

describe("Plural e nomes", () => {
  it("singular só com 1", () => {
    expect(plural(1, "pedido", "pedidos")).toBe("pedido");
    expect(plural(0, "pedido", "pedidos")).toBe("pedidos");
    expect(quantidade(3, "passageiro", "passageiros")).toBe("3 passageiros");
  });
  it("junta nomes com vírgula e 'e'", () => {
    expect(juntarNomes([])).toBe("");
    expect(juntarNomes(["Ana"])).toBe("Ana");
    expect(juntarNomes(["Ana", "Bia"])).toBe("Ana e Bia");
    expect(juntarNomes(["Ana", "Bia", "Caio"])).toBe("Ana, Bia e Caio");
  });
});

describe("Calendário operacional", () => {
  it("formata datas sem fuso", () => {
    const d = new Date(2026, 11, 9);
    expect(dataIso(d)).toBe("2026-12-09");
    expect(diaMes(d)).toBe("09/12");
    expect(diaMesAno(d)).toBe("09/12/2026");
    expect(dataIso(dataDeTextoBr("31/01/2027"))).toBe("2027-01-31");
  });
  it("soma dias atravessando mês e ano", () => {
    expect(dataIso(adicionarDias(new Date(2026, 11, 31), 1))).toBe("2027-01-01");
    expect(dataIso(adicionarDias(new Date(2027, 2, 1), -1))).toBe("2027-02-28");
  });
  it("fim de semana e nome do dia", () => {
    expect(ehFimDeSemana(new Date(2026, 11, 12))).toBe(true);  // sábado
    expect(ehFimDeSemana(new Date(2026, 11, 9))).toBe(false);  // quarta
    expect(nomeDoDiaDaSemana(new Date(2026, 11, 9))).toMatch(/quarta/i);
  });
});

describe("Turnos", () => {
  it("ida ↔ volta e rótulo", () => {
    expect(outroTurno("IDA")).toBe("VOLTA");
    expect(outroTurno("VOLTA")).toBe("IDA");
    expect(rotuloDosTurnos(["VOLTA", "IDA"])).toBe("IDA e VOLTA");
    expect(rotuloDosTurnos(["VOLTA"])).toBe("VOLTA");
    expect(rotuloDosTurnos([])).toBe("IDA");
  });
});

describe("Execução e escala das rotas", () => {
  it("madrugada roda no dia seguinte à escala", () => {
    expect(execucaoDaRota("ROTA_TARDE", "2026-12-31")).toBe("2026-12-31");
    expect(execucaoDaRota("ROTA_MADRUGADA", "2026-12-31")).toBe("2027-01-01");
  });
  it("corrida da madrugada pertence à escala da véspera", () => {
    expect(escalaDaCorrida({ dataViagem: "2027-01-01", rota: { tipo: "ROTA_MADRUGADA" } })).toBe("2026-12-31");
    expect(escalaDaCorrida({ dataViagem: "2027-01-01", rota: { tipo: "ROTA_TARDE" } })).toBe("2027-01-01");
    expect(escalaDaCorrida({ dataViagem: "2027-01-01", rota: null })).toBe("2027-01-01");
  });
});

describe("Endereços da viagem", () => {
  const c = (id: number, nome: string | null, numero: string | null = null) =>
    ({ passageiroId: id, passageiro: { endereco: nome ? { nome, numero } : null } }) as any;
  it("mesmo endereço (sem diferenciar maiúsculas) conta uma vez; sem endereço conta por passageiro", () => {
    expect(chaveDoEndereco(c(1, "Rua A", "10"))).toBe(chaveDoEndereco(c(2, " rua a ", "10")));
    expect(contarEnderecos([c(1, "Rua A", "10"), c(2, "RUA A", "10"), c(3, null), c(4, null)])).toBe(3);
    expect(MAXIMO_DE_ENDERECOS).toBe(4);
  });
});

describe("Viagens no app do motorista", () => {
  const r = (id: number, viagem: number, ordem: string, compiladaNaRotaId: number | null = null) =>
    ({ id, dataViagem: "2026-12-09", viagem: { id: viagem, numero: 1 }, rota: { ordem }, passageiro: { id, endereco: `E${id}` }, compiladaNaRotaId }) as any;
  it("corrida de outra rota movida pelo motorista deixa a viagem compilada", () => {
    const [v] = viagensDasCorridas([r(1, 5, "ROTA 3"), r(2, 5, "ROTA 7")]);
    expect(v.rotas).toEqual(["ROTA 3", "ROTA 7"]);
    expect(v.compilada).toBe(true);
  });
  it("corrida compilada pelo admin não vira viagem compilada (fica no bloco da rota)", () => {
    const [v] = viagensDasCorridas([r(1, 5, "ROTA 3"), r(2, 5, "ROTA 7", 3)]);
    expect(v.rotas).toEqual(["ROTA 3"]);
    expect(v.compilada).toBe(false);
    expect(v.passageiros).toBe(2);
  });
  it("sem viagem não entra na lista", () => {
    expect(viagensDasCorridas([{ ...r(1, 5, "ROTA 3"), viagem: null }])).toEqual([]);
  });
});

describe("Bloco com compilados", () => {
  const p = (id: number, ordem: number) => Object.assign(new Passageiro(), { id, nome: `P${id}`, ordem_na_rota: ordem }) as Passageiro;
  it("não mexe nos passageiros originais", () => {
    const originais = [p(1, 1), p(2, 2)];
    passageirosDoBloco(originais, [{ passageiro: p(9, 0), posicao: 1 }]);
    expect(originais.map(x => x.ordem_na_rota)).toEqual([1, 2]);
  });
  it("vários compilados seguem as posições escolhidas", () => {
    const bloco = passageirosDoBloco([p(1, 1), p(2, 2), p(3, 3)], [{ passageiro: p(8, 0), posicao: 4 }, { passageiro: p(9, 0), posicao: 1 }]);
    expect(bloco.map(x => x.id)).toEqual([9, 1, 2, 8, 3]);
  });
  it("respeita a ordem de embarque da rota, mesmo vindo desordenada", () => {
    expect(passageirosDoBloco([p(3, 3), p(1, 1), p(2, 2)], []).map(x => x.id)).toEqual([1, 2, 3]);
  });
  it("passageiro que já está na rota não é duplicado", () => {
    expect(passageirosDoBloco([p(1, 1), p(2, 2)], [{ passageiro: p(2, 0), posicao: 1 }]).map(x => x.id)).toEqual([1, 2]);
  });
});

describe("Bloquinho compilado (viagem com rotas diferentes)", () => {
  const motorista = Object.assign(new Motorista(), { nome: "Carlos", whatsAppLid: null, telefoneWhatsApp: null }) as Motorista;
  const corrida = (nome: string, embarque: string | null, extra: object = {}) => ({
    passageiro: { nome, endereco: { nome: "Rua X", numero: "1" }, rota: { ordem: "ROTA 7 " } },
    horarioEmbarque: embarque, horarioDesejado: null, naoCompareceu: false, criadaPeloAdmin: false, ...extra,
  }) as any;
  it("separa por horário e marca ✅ / ❌ (não compareceu ou sem pedido)", () => {
    const texto = textoDoBloquinhoCompilado(true, new Date(2026, 11, 10), "IDA", 1, motorista, [
      corrida("Bia", "04:00"), corrida("Ana", "03:30"), corrida("Caio", "03:30", { naoCompareceu: true }), corrida("Dani", "04:00", { criadaPeloAdmin: true }),
    ], []);
    expect(texto).toContain("🌌");
    expect(texto).toContain("Viagem 1 (compilada)");
    expect(texto.indexOf("Ana")).toBeLessThan(texto.indexOf("Bia"));
    expect(texto).toMatch(/Ana - Rua X, 1✅ · ROTA 7/);
    expect(texto).toMatch(/Caio - Rua X, 1❌/);
    expect(texto).toMatch(/Dani - Rua X, 1❌/);
  });
});

describe("Corrida disponível (texto do grupo dos motoristas)", () => {
  it("mostra passageiro, rota, turno, dia, chegada e endereço", () => {
    const texto = textoCorridaDisponivel({
      id: 7, tipoTurno: "IDA", dataViagem: "2026-12-10", horarioDesejado: "04:00",
      passageiro: { nome: "Ana", rota: { ordem: "ROTA 3", nome: "Centro" }, endereco: { nome: "Rua A", numero: "5" } },
    } as any);
    expect(texto).toContain("#7 👤 Ana — ROTA 3 - Centro");
    expect(texto).toContain("IDA · 📅 10/12");
    expect(texto).toContain("chegada 04h00");
    expect(texto).toContain("📍 Rua A, 5");
  });
  it("sem rota e sem endereço", () => {
    const texto = textoCorridaDisponivel({ id: 1, tipoTurno: "VOLTA", dataViagem: "2026-12-10", horarioDesejado: null, passageiro: { nome: "Bia", rota: null, endereco: null } } as any);
    expect(texto).toContain("sem rota");
    expect(texto).toContain("endereço não cadastrado");
    expect(texto).not.toContain("chegada");
  });
});

describe("Identificadores do WhatsApp", () => {
  it("tira porta e domínio; reconhece grupo; monta JID do telefone", () => {
    expect(semPortaDoAparelho("5511999:12@s.whatsapp.net")).toBe("5511999@s.whatsapp.net");
    expect(autorSemDominio("123:4@lid")).toBe("123");
    expect(ehGrupo("123-456@g.us")).toBe(true);
    expect(ehGrupo("123@lid")).toBe(false);
    expect(jidDoTelefone("+55 (11) 99999-0000")).toBe("5511999990000@s.whatsapp.net");
  });
});

import { marcaDaCorrida } from "../service/whatsapp/lista/ListaGeralDeRotas";

describe("Lista geral das rotas: ✅ só para quem pediu", () => {
  const c = (extra: object) => ({ situacao: "NORMAL", naoCompareceu: false, criadaPeloAdmin: false, motorista: null, ...extra }) as any;
  it("pediu → ✅; corrida criada pelo admin sem pedido → ❌ (mostra com quem está)", () => {
    expect(marcaDaCorrida(c({}))).toEqual({ pediu: true, observacao: "" });
    expect(marcaDaCorrida(c({ situacao: "ASSUMIDA", criadaPeloAdmin: true, motorista: { nome: "Roberto" } }))).toEqual({ pediu: false, observacao: "🔁 Roberto" });
    expect(marcaDaCorrida(c({ naoCompareceu: true })).pediu).toBe(false);
    expect(marcaDaCorrida(c({ situacao: "NAO_ATENDIDA" }))).toEqual({ pediu: false, observacao: "🚫 não atendida" });
    expect(marcaDaCorrida(c({ situacao: "DISPONIVEL" }))).toEqual({ pediu: true, observacao: "🆓" });
  });
});
