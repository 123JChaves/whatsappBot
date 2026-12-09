import { dataDaConsulta, lerConsulta } from "../service/appMotorista/ConsultaPeloWhatsApp";

describe("Consulta do motorista no privado (@ida_madrugada 8...)", () => {
  it("lê turno, período e dia (opcional)", () => {
    expect(lerConsulta("@ida_madrugada 8")).toEqual({ tipoTurno: "IDA", periodo: "ROTA_MADRUGADA", dia: 8 });
    expect(lerConsulta("@VOLTA_madrugada 8")).toEqual({ tipoTurno: "VOLTA", periodo: "ROTA_MADRUGADA", dia: 8 });
    expect(lerConsulta("@ida_tarde")).toEqual({ tipoTurno: "IDA", periodo: "ROTA_TARDE", dia: null });
    expect(lerConsulta("@volta_tarde 32")).toBeNull();
    expect(lerConsulta("@ida_noite 8")).toBeNull();
    expect(lerConsulta("@solicitacao ida 8")).toBeNull();
  });

  it("sem dia: tarde = hoje, madrugada = amanhã; com dia que já passou, mês seguinte", () => {
    const hoje = new Date(2026, 11, 9);
    expect(dataDaConsulta({ tipoTurno: "IDA", periodo: "ROTA_TARDE", dia: null }, hoje)).toEqual(new Date(2026, 11, 9));
    expect(dataDaConsulta({ tipoTurno: "IDA", periodo: "ROTA_MADRUGADA", dia: null }, hoje)).toEqual(new Date(2026, 11, 10));
    expect(dataDaConsulta({ tipoTurno: "IDA", periodo: "ROTA_MADRUGADA", dia: 12 }, hoje)).toEqual(new Date(2026, 11, 12));
    expect(dataDaConsulta({ tipoTurno: "IDA", periodo: "ROTA_MADRUGADA", dia: 8 }, hoje)).toEqual(new Date(2027, 0, 8));
  });
});
