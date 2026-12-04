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

  it("anuncia a confirmação no grupo dos passageiros", () => {
    const texto = textoDeConfirmacao([corrida(1, "Ana"), corrida(2, "Bia", { horarioDesejado: "03:30" })], "Carlos");
    expect(texto.startsWith("*SOLICITAÇÃO*")).toBe(true);
    expect(texto).toContain("O motorista *Carlos* confirmou a viagem de *IDA do dia 04/12*");
    expect(texto).toContain("✅ *Ana* — chegada 04h00");
    expect(texto).toContain("✅ *Bia* — chegada 03h30");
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
    expect(texto).toContain("Pedidos esperando motorista (1):");
    expect(texto).toContain("#5 👤 Ana");
  });

  it("rota liberada antes de qualquer pedido", () => {
    const texto = textoRotaDisponivel(rota, new Date(2026, 11, 4), "IDA", "Carlos", []);
    expect(texto).toContain("Nenhum pedido ainda. Os próximos ficam esperando quem assumir.");
  });
});
