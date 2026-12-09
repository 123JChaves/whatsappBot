import { horarioParaTexto, lerPedido } from "../service/corridas/LeituraDoPedido";
import { FilaDeEnvio } from "../service/corridas/FilaDeEnvio";
import { dataDaViagem } from "../service/whatsapp/solicitacao/SolicitacaoPorWhatsApp";

describe("Leitura do pedido do passageiro", () => {
  it("lê turno, dia e horário em vários formatos (com ou sem acento)", () => {
    expect(lerPedido("@solicitação ida 25 04h00")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 25, tipoTurno: "IDA", horario: "04:00" } });
    expect(lerPedido("@solicitacao volta 3 18:30")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 3, tipoTurno: "VOLTA", horario: "18:30" } });
    expect(lerPedido("@Solicitação IDA 7 4h")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 7, tipoTurno: "IDA", horario: "04:00" } });
    expect(lerPedido("@solicitacao 04h30 ida 9")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 9, tipoTurno: "IDA", horario: "04:30" } });
  });

  it("horário é opcional e o cancelamento não precisa dele", () => {
    expect(lerPedido("@solicitacao ida 17")).toEqual({ tipo: "pedido", pedido: { operacao: "CONFIRMAR", dia: 17, tipoTurno: "IDA", horario: null } });
    expect(lerPedido("@cancelar volta 27")).toEqual({ tipo: "pedido", pedido: { operacao: "CANCELAR", dia: 27, tipoTurno: "VOLTA", horario: null } });
  });

  it("aponta o que falta e ignora mensagens comuns", () => {
    expect(lerPedido("@solicitação 25")).toMatchObject({ tipo: "formatoInvalido", motivo: "Informe se é ida ou volta." });
    expect(lerPedido("@cancelar ida")).toMatchObject({ tipo: "formatoInvalido", comando: "@cancelar" });
    expect(lerPedido("@solicitação ida 25 25h00")).toMatchObject({ tipo: "formatoInvalido", motivo: "Horário inválido." });
    expect(lerPedido("bom dia")).toBeNull();
    expect(lerPedido("@solicitacoes")).toBeNull();
  });

  it("mostra o horário no formato das mensagens", () => {
    expect(horarioParaTexto("04:00")).toBe("04h00");
    expect(horarioParaTexto(null)).toBe("");
  });
});

describe("Data da viagem (corrige SCRUM-72)", () => {
  const hoje = new Date(2026, 11, 3);
  it("dia que ainda vem fica no mês atual; dia que já passou vai para o mês seguinte", () => {
    expect(dataDaViagem(25, hoje)).toEqual(new Date(2026, 11, 25));
    expect(dataDaViagem(3, hoje)).toEqual(new Date(2026, 11, 3));
    expect(dataDaViagem(1, hoje)).toEqual(new Date(2027, 0, 1));
  });
});

describe("Fila de envio com intervalo", () => {
  it("espera 20 s entre uma mensagem e outra e não perde mensagens", async () => {
    let relogio = 0;
    const esperas: number[] = [];
    const enviadas: string[] = [];
    const sock = { sendMessage: async (destino: string, conteudo: { text: string }) => { enviadas.push(`${destino}:${conteudo.text}@${relogio}`); } } as any;
    const fila = new FilaDeEnvio(() => sock, 20_000, async ms => { esperas.push(ms); relogio += ms; }, () => relogio);

    fila.enfileirar("a", "1");
    fila.enfileirar("b", "2");
    fila.enfileirar("c", "3");
    for (let i = 0; i < 10 && fila.pendentes > 0; i++) await new Promise(r => setImmediate(r));

    expect(enviadas).toEqual(["a:1@0", "b:2@20000", "c:3@40000"]);
    expect(esperas).toEqual([20_000, 20_000]);
  });

  it("devolutivas de cadastro: 5 s depois do registro e 5 s entre uma e outra", async () => {
    const enviadas: string[] = [];
    let relogio = 0;
    const sock = { sendMessage: async (destino: string, { text }: any) => { enviadas.push(`${destino}:${text}@${relogio}`); } } as any;
    const fila = new FilaDeEnvio(() => sock, 5_000, async ms => { relogio += ms; }, () => relogio, 5_000);
    const esvaziar = async () => { for (let i = 0; i < 20 && fila.pendentes > 0; i++) await new Promise(r => setImmediate(r)); };

    // três cadastros no mesmo instante: registrados na hora, devolutivas em 5, 10 e 15 s
    fila.enfileirar("g", "Ana"); fila.enfileirar("g", "Bia"); fila.enfileirar("g", "Caio");
    await esvaziar();
    expect(enviadas).toEqual(["g:Ana@5000", "g:Bia@10000", "g:Caio@15000"]);

    // um cadastro bem depois: a devolutiva ainda espera 5 s a partir do registro
    relogio = 100_000;
    fila.enfileirar("g", "Duda");
    await esvaziar();
    expect(enviadas[3]).toBe("g:Duda@105000");
  });
});

import { agruparParaOGrupo, ehARotaToda, textoCorridasDisponiveis, textoDeConfirmacao } from "../service/corridas/CorridaService";

describe("Split e confirmação pelo app", () => {
  const rota7 = { id: 7, ordem: "ROTA 07", nome: "Centro", tipo_rota: "ROTA_MADRUGADA" };
  const corrida = (id: number, nome: string, extra: any = {}) => ({
    id, tipoTurno: "IDA", dataViagem: "2026-12-04", grupoWhatsApp: "g1", horarioDesejado: "04:00",
    passageiro: { id, nome, rota: rota7, endereco: null }, ...extra,
  }) as any;
  const resumo = (id: number, extra: any = {}) => ({ id, tipoTurno: "IDA", rota: { id: 7 }, ...extra }) as any;
  const doDia = [resumo(1), resumo(2), resumo(3), resumo(4), resumo(9, { tipoTurno: "VOLTA" })];

  it("liberar todos os passageiros do motorista na rota = rota toda", () => {
    expect(ehARotaToda([1, 2, 3, 4].map(id => corrida(id, `P${id}`)), doDia)).toBe(true);
  });

  it("liberar 1, 2 ou 3 passageiros não é a rota toda", () => {
    expect(ehARotaToda([corrida(1, "P1")], doDia)).toBe(false);
    expect(ehARotaToda([1, 2, 3].map(id => corrida(id, `P${id}`)), doDia)).toBe(false);
  });

  it("agrupa os anúncios por grupo, dia e turno", () => {
    const grupos = agruparParaOGrupo([corrida(1, "A"), corrida(2, "B"), corrida(3, "C", { grupoWhatsApp: "g2" })]);
    expect(grupos.map(g => g.map(c => c.id))).toEqual([[1, 2], [3]]);
  });

  it("confirmação no grupo com os embarques, no formato combinado", () => {
    const mencoes: string[] = [];
    const p = (id: number, nome: string, lid: string, embarque: string) =>
      corrida(id, nome, { horarioEmbarque: embarque, passageiro: { id, nome, whatsAppLid: lid } });
    const texto = textoDeConfirmacao(
      [p(2, "Brenda Alves", "222", "03:25"), p(1, "Juliano Chaves Baptista", "111", "03:20"), p(3, "Carla Almeida", "333", "03:30"), p(4, "Laine", "444", "03:35")],
      { nome: "Felipe Pacheco", whatsAppLid: "999" } as any, mencoes);
    expect(texto.split("\n")).toEqual([
      "*SOLICITAÇÃO*",
      "",
      "Olá Juliano Chaves Baptista, Brenda Alves, Carla Almeida e Laine, a viagem de *IDA*, dia *04/12*, de vocês foi confirmada!",
      "Motorista: @999",
      "",
      "🚨*Embarques:*",
      "@111: 03h20",
      "@222: 03h25",
      "@333: 03h30",
      "@444: 03h35",
    ]);
    expect(mencoes).toEqual(["999@lid", "111@lid", "222@lid", "333@lid", "444@lid"]);
  });

  it("um passageiro só: Embarque no singular", () => {
    const texto = textoDeConfirmacao(
      [corrida(1, "Juliano", { horarioEmbarque: "03:50", passageiro: { id: 1, nome: "Juliano", whatsAppLid: "111" } })],
      { nome: "Felipe", whatsAppLid: "999" } as any, []);
    expect(texto).toContain("🚨*Embarque:*\n@111: 03h50");
    expect(texto).not.toContain("Embarques");
  });

  it("um passageiro só: sem 'de vocês'", () => {
    const texto = textoDeConfirmacao([corrida(1, "Ana", { horarioEmbarque: "03:10", passageiro: { id: 1, nome: "Ana", whatsAppLid: "111" } })],
      { nome: "Felipe", whatsAppLid: "999" } as any, []);
    expect(texto).toContain("Olá Ana, a viagem de *IDA*, dia *04/12*, foi confirmada!");
  });

  it("várias corridas liberadas saem numa mensagem só", () => {
    const texto = textoCorridasDisponiveis([corrida(1, "Ana"), corrida(2, "Bia")], "rota toda liberada por Carlos");
    expect(texto.split("\n")[0]).toBe("🆓 *2 CORRIDAS DISPONÍVEIS*");
    expect(texto).toContain("#1 👤 Ana — ROTA 07 - Centro");
    expect(texto).toContain("Para assumir: app dos motoristas.");
  });
});

import { textoRotaDisponivel } from "../service/corridas/CorridaService";

describe("Rota toda liberada", () => {
  const rota = { ordem: "ROTA 07 ", nome: "Centro" } as any;
  const pedido = { id: 5, tipoTurno: "IDA", dataViagem: "2026-12-04", horarioDesejado: "03:30", passageiro: { nome: "Ana", rota, endereco: null } } as any;

  it("anuncia a rota com os pedidos que já esperam", () => {
    const texto = textoRotaDisponivel(rota, new Date(2026, 11, 4), "IDA", "Carlos", [pedido]);
    expect(texto.split("\n")[0]).toBe("🆓 *ROTA DISPONÍVEL: ROTA 07 - Centro*");
    expect(texto).toContain("IDA · 📅 04/12 · liberada por Carlos");
    expect(texto).toContain("1 pedido esperando motorista:");
    expect(texto).toContain("#5 👤 Ana");
  });

  it("rota liberada antes de qualquer pedido", () => {
    const texto = textoRotaDisponivel(rota, new Date(2026, 11, 4), "IDA", "Carlos", []);
    expect(texto).toContain("Nenhum pedido ainda. Os próximos ficam esperando quem assumir.");
  });
});

import { plural, quantidade } from "../utils/texto/Plural";
import { juntarNomes, textoDeNovoMotorista } from "../service/corridas/CorridaService";

describe("Singular e plural nas mensagens", () => {
  it("concorda com a quantidade", () => {
    expect(quantidade(1, "pedido", "pedidos")).toBe("1 pedido");
    expect(quantidade(3, "pedido", "pedidos")).toBe("3 pedidos");
    expect(plural(0, "corrida", "corridas")).toBe("corridas");
    expect(juntarNomes(["Ana"])).toBe("Ana");
    expect(juntarNomes(["Ana", "Bia", "Caio"])).toBe("Ana, Bia e Caio");
  });

  it("aviso de novo motorista no singular e no plural", () => {
    const c = (nome: string) => ({ tipoTurno: "IDA", dataViagem: "2026-12-05", passageiro: { nome } }) as any;
    expect(textoDeNovoMotorista([c("Ana")], "Carlos")).toBe("*SOLICITAÇÃO*\n\nOlá *Ana*, a viagem de *IDA do dia 05/12* será feita pelo motorista *Carlos*.");
    expect(textoDeNovoMotorista([c("Ana"), c("Bia")], "Carlos")).toBe("*SOLICITAÇÃO*\n\nOlá *Ana* e *Bia*, a viagem de *IDA do dia 05/12* de vocês será feita pelo motorista *Carlos*.");
  });
});

import { ehDesfechoDoAdmin } from "../models/SolicitaçãoCorrida";

describe("Desfechos marcados pelo admin", () => {
  it("só Central e não atendida contam como desfecho (saem do motorista, das disponíveis e do bloquinho)", () => {
    expect(ehDesfechoDoAdmin("ATENDIDA_CENTRAL")).toBe(true);
    expect(ehDesfechoDoAdmin("NAO_ATENDIDA")).toBe(true);
    expect(ehDesfechoDoAdmin("DISPONIVEL")).toBe(false);
    expect(ehDesfechoDoAdmin("ASSUMIDA")).toBe(false);
    expect(ehDesfechoDoAdmin(undefined)).toBe(false);
  });
});

import { outroTurno, rotuloDosTurnos } from "../service/corridas/CorridaService";

describe("Ida e volta andam juntas", () => {
  it("o outro turno da corrida e o rótulo dos turnos liberados/assumidos", () => {
    expect(outroTurno("IDA")).toBe("VOLTA");
    expect(outroTurno("VOLTA")).toBe("IDA");
    expect(rotuloDosTurnos(["VOLTA", "IDA"])).toBe("IDA e VOLTA");
    expect(rotuloDosTurnos(["VOLTA"])).toBe("VOLTA");
  });

  it("o anúncio da rota liberada mostra ida e volta juntas", () => {
    const texto = textoRotaDisponivel({ ordem: "ROTA 2", nome: "Modelo" } as any, new Date(2026, 11, 7), rotuloDosTurnos(["IDA", "VOLTA"]), "Felipe", []);
    expect(texto).toContain("🧭 IDA e VOLTA · 📅 07/12 · liberada por Felipe");
  });
});

import { avisos, avisosDoMotorista, avisosNosGrupos } from "../service/corridas/AvisosDeCorrida";

describe("Mensagens nos grupos por quem causou", () => {
  it("ação do motorista sai pela fila de 5 s; do admin, pela de 20 s", () => {
    expect(avisosNosGrupos(true)).toBe(avisosDoMotorista);
    expect(avisosNosGrupos(false)).toBe(avisos);
  });
});
