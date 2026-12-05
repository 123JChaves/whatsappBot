import { telefonesParaBusca } from "../service/appMotorista/AcessoDoMotorista";
import { horarioValido } from "../service/appMotorista/Embarques";
import { escalaDaCorrida, montarMeuDia } from "../service/appMotorista/PainelDoMotorista";
import { mensagensDePush } from "../service/corridas/PushDosMotoristas";

describe("Login do app dos motoristas", () => {
  it("acha o telefone com ou sem o 55 e com máscara", () => {
    expect(telefonesParaBusca("(11) 98888-7777")).toEqual(["11988887777", "5511988887777"]);
    expect(telefonesParaBusca("5511988887777")).toEqual(["5511988887777", "11988887777"]);
    expect(telefonesParaBusca("")).toEqual([]);
  });
});

describe("Push", () => {
  it("toca som no canal de corridas e diz qual tela abrir", () => {
    expect(mensagensDePush(["ExponentPushToken[a]"], { titulo: "T", corpo: "C", tela: "disponiveis" })).toEqual([
      { to: "ExponentPushToken[a]", title: "T", body: "C", sound: "default", priority: "high", channelId: "corridas", data: { tela: "disponiveis" } },
    ]);
  });
});

describe("Embarques da ida", () => {
  it("aceita 03h10, 3:10 e 3h", () => {
    expect(horarioValido("03h10")).toBe("03:10");
    expect(horarioValido("3:10")).toBe("03:10");
    expect(horarioValido("3h")).toBe("03:00");
    expect(horarioValido("25:00")).toBeNull();
    expect(horarioValido("amanhã")).toBeNull();
  });

});

describe("Meu dia no app (pela escala do dia)", () => {
  const rota = (id: number, tipo = "ROTA_TARDE") => ({ id, ordem: `ROTA ${id}`, nome: "X", horario: "04:00", tipo });
  const corrida = (id: number, rotaId: number, motoristaId: number | null, dataViagem: string, tipo = "ROTA_TARDE", turno = "IDA") =>
    ({ id, tipoTurno: turno, dataViagem, rota: { id: rotaId, tipo }, motorista: motoristaId ? { id: motoristaId, nome: "M" } : null }) as any;

  it("escala do dia 2: tarde executa no dia 2 e madrugada no dia 3", () => {
    const dia = montarMeuDia(9, "2026-12-02",
      [{ rota: rota(1), responsavel: { id: 9 } }, { rota: rota(2, "ROTA_MADRUGADA"), responsavel: { id: 9 } }, { rota: rota(3), responsavel: { id: 5 } }],
      [{ rota: rota(3), tipoTurno: "IDA", dataViagem: "2026-12-02", situacao: "ASSUMIDA", assumidaPor: { id: 9, nome: "M" } } as any],
      [
        corrida(10, 1, 9, "2026-12-02"),                       // tarde de hoje
        corrida(11, 2, 9, "2026-12-03", "ROTA_MADRUGADA"),    // madrugada de amanhã
        corrida(12, 2, 9, "2026-12-02", "ROTA_MADRUGADA"),    // madrugada de hoje: é da escala de ontem
        corrida(13, 3, 9, "2026-12-02"),                       // rota assumida
        corrida(14, 1, 9, "2026-12-02", "ROTA_TARDE", "VOLTA"), // outro turno
        corrida(15, 7, 9, "2026-12-03", "ROTA_MADRUGADA"),    // avulsa da madrugada de amanhã
      ],
    );
    expect(dia.execucaoMadrugada).toBe("2026-12-03");
    expect(dia.rotas.map(r => [r.rota.id, r.dataViagem, r.situacao, r.corridas.map(c => c.id)])).toEqual([
      [1, "2026-12-02", "RESPONSAVEL", [10]],
      [3, "2026-12-02", "ASSUMIDA", [13]],
      [2, "2026-12-03", "RESPONSAVEL", [11]],
    ]);
    expect(dia.avulsas.map(c => c.id)).toEqual([15]);
  });

  it("corrida da madrugada pertence à escala da véspera", () => {
    expect(escalaDaCorrida({ dataViagem: "2026-12-03", rota: { tipo: "ROTA_MADRUGADA" } })).toBe("2026-12-02");
    expect(escalaDaCorrida({ dataViagem: "2026-12-03", rota: { tipo: "ROTA_TARDE" } })).toBe("2026-12-03");
  });
});

import { montarPassageiros, textoDoBloquinho } from "../service/appMotorista/Bloquinho";

describe("Bloquinho de atendimento", () => {
  const passageiros = [
    { id: 2, nome: "Rayssa Analia de Oliveira", ordem_na_rota: 2, endereco: { nome: "Rua Santa Cruz", numero: "1959" } },
    { id: 1, nome: "Lorena José Marchan Navas", ordem_na_rota: 1, endereco: { nome: "Rua da Soja", numero: "201" } },
    { id: 3, nome: "Agda Oliveira de Jesus", ordem_na_rota: 3, endereco: { nome: "Travessa Brazilizio Pereira de Lima", numero: "120" } },
    { id: 4, nome: "Marcy Oliveira da Silva", ordem_na_rota: 4, endereco: { nome: "Avenida Jorge Walter", numero: "1169" } },
  ] as any;

  it("✅ para quem pediu; ❌ para quem não pediu ou não estava no local", () => {
    const lista = montarPassageiros(passageiros, [
      { id: 10, passageiroId: 1, naoCompareceu: false }, { id: 11, passageiroId: 3, naoCompareceu: false }, { id: 12, passageiroId: 4, naoCompareceu: true },
    ] as any);
    expect(lista.map(p => [p.nome.split(" ")[0], p.corridaId, p.marcado])).toEqual([
      ["Lorena", 10, true], ["Rayssa", null, false], ["Agda", 11, true], ["Marcy", 12, false],
    ]);
  });

  it("sai no formato do atendimento do turno, separado por ida/volta", () => {
    const rota = { ordem: "ROTA 11", nome: "Aeroporto/Centro/Guarujá", horario: "04h00", tipo_rota: "ROTA_MADRUGADA", empresas: [{ nome: "Employer", icone: "🔹" }], passageiros } as any;
    const mencoes: string[] = [];
    const texto = textoDoBloquinho(rota, new Date(2026, 11, 2), "IDA", { nome: "Juliano Chaves Baptista", whatsAppLid: "999" } as any, new Set([1, 3]), mencoes);
    expect(textoDoBloquinho(rota, new Date(2026, 11, 2), "IDA", { nome: "J", whatsAppLid: "999" } as any, new Set([1]), [], 2).split("\n")[0])
      .toBe("🌌 *Atendimento do turno da madrugada — Ida · Viagem 2:*");
    expect(texto.split("\n")).toEqual([
      "🌌 *Atendimento do turno da madrugada — Ida:*",
      "📅 *Execução:* Quarta-feira (02/12/2026)",
      "",
      "🔹EMPLOYER - ROTA 11 - Aeroporto/Centro/Guarujá: 04h00/@999",
      "",
      "1️⃣ Lorena José Marchan Navas - Rua da Soja, 201✅",
      "2️⃣ Rayssa Analia de Oliveira - Rua Santa Cruz, 1959❌",
      "3️⃣ Agda Oliveira de Jesus - Travessa Brazilizio Pereira de Lima, 120✅",
      "4️⃣ Marcy Oliveira da Silva - Avenida Jorge Walter, 1169❌",
    ]);
    expect(mencoes).toEqual(["999@lid"]);
  });
});

import { lerValor, montarRelatorio } from "../service/appMotorista/RelatorioDoMotorista";

describe("Relatório do motorista (por viagem)", () => {
  const rota = { ordem: "ROTA 7 ", tipo_rota: "ROTA_MADRUGADA" };
  const viagem = (id: number, numero: number, dataViagem: string, valor: string | null, rotaId = 7) => ({ id, numero, dataViagem, tipoTurno: "IDA", rotaId, valor }) as any;
  const corrida = (id: number, viagemId: number, nome: string, embarque: string | null = null) =>
    ({ id, viagemId, passageiro: { nome, rota }, horarioEmbarque: embarque, naoCompareceu: false }) as any;

  it("cada viagem tem o seu valor; rota dividida aparece duas vezes", () => {
    const r = montarRelatorio("2026-12-01", "2026-12-31",
      [viagem(1, 1, "2026-12-05", "80.00"), viagem(2, 2, "2026-12-05", "45.50"), viagem(3, 1, "2026-12-06", null)],
      [corrida(10, 1, "Ana", "03:20"), corrida(11, 1, "Bia", "03:10"), corrida(12, 2, "Caio", "05:40"), corrida(13, 3, "Dani")]);
    expect(r.dias.map(d => [d.data, d.total, d.viagens.map(v => [v.numero, v.dividida, v.valor, v.passageiros.map(p => p.nome)])])).toEqual([
      ["2026-12-06", 0, [[1, false, null, ["Dani"]]]],
      ["2026-12-05", 125.5, [[1, true, 80, ["Bia", "Ana"]], [2, true, 45.5, ["Caio"]]]],
    ]);
    expect([r.viagens, r.corridas, r.total, r.semValor]).toEqual([3, 4, 125.5, 1]);
    expect(r.dias[1].viagens[0].rota).toBe("ROTA 7");
  });

  it("viagem sem passageiros não entra", () => {
    expect(montarRelatorio("2026-12-01", "2026-12-31", [viagem(9, 1, "2026-12-05", "10.00")], []).viagens).toBe(0);
  });

  it("entende o valor digitado", () => {
    expect(lerValor("25,50")).toBe(25.5);
    expect(lerValor("R$ 1.234,56")).toBe(1234.56);
    expect(lerValor("12.5")).toBe(12.5);
    expect(lerValor("")).toBeNull();
    expect(lerValor("abc")).toBeNaN();
  });
});

import { textoDoBloquinhoCompilado } from "../service/appMotorista/Bloquinho";
import { contarEnderecos } from "../service/corridas/Viagens";
import { viagensDasCorridas } from "../service/appMotorista/PainelDoMotorista";

describe("Viagem compilada (corridas de rotas diferentes)", () => {
  const corrida = (id: number, nome: string, rota: string, embarque: string | null, chegada: string | null, endereco: string) => ({
    id, passageiroId: id, horarioEmbarque: embarque, horarioDesejado: chegada, naoCompareceu: false,
    passageiro: { id, nome, rota: { id: rota === "ROTA 7" ? 7 : 9, ordem: rota, tipo_rota: "ROTA_MADRUGADA" }, endereco: { nome: endereco, numero: "1" } },
  }) as any;

  it("bloquinho separa por horário e mostra a rota de cada passageiro", () => {
    const mencoes: string[] = [];
    const texto = textoDoBloquinhoCompilado(true, new Date(2026, 11, 6), "IDA", 1, { nome: "Felipe", whatsAppLid: "999" } as any, [
      corrida(1, "Ana", "ROTA 7", "03:20", "04:00", "Rua A"),
      corrida(2, "Caio", "ROTA 9", "04:10", "05:00", "Rua C"),
      corrida(3, "Bia", "ROTA 9", "03:20", "04:00", "Rua B"),
    ], mencoes);
    expect(texto.split("\n")).toEqual([
      "🌌 *Atendimento do turno da madrugada — Ida · Viagem 1 (compilada):*",
      "📅 *Execução:* Domingo (06/12/2026)",
      "🚐 *Motorista:* @999",
      "",
      "⏰ *03h20*",
      "1️⃣ Ana - Rua A, 1✅ · ROTA 7",
      "2️⃣ Bia - Rua B, 1✅ · ROTA 9",
      "",
      "⏰ *04h10*",
      "3️⃣ Caio - Rua C, 1✅ · ROTA 9",
    ]);
  });

  it("conta endereços (no máximo 4 por viagem)", () => {
    expect(contarEnderecos([corrida(1, "A", "ROTA 7", null, null, "Rua A"), corrida(2, "B", "ROTA 9", null, null, "Rua A"), corrida(3, "C", "ROTA 9", null, null, "Rua C")])).toBe(2);
  });

  it("lista as viagens do motorista e marca as compiladas", () => {
    const r = (id: number, rota: string, viagem: number, endereco: string) =>
      ({ id, dataViagem: "2026-12-06", rota: { ordem: rota }, viagem: { id: viagem, numero: 1 }, passageiro: { id, endereco } }) as any;
    expect(viagensDasCorridas([r(1, "ROTA 7", 50, "Rua A"), r(2, "ROTA 9", 50, "Rua B"), r(3, "ROTA 9", 51, "Rua C")]).map(v => [v.id, v.rotas, v.compilada, v.enderecos]))
      .toEqual([[50, ["ROTA 7", "ROTA 9"], true, 2], [51, ["ROTA 9"], false, 1]]);
  });
});
