import { listaDoJoinha, ordemDeConsulta, publicacaoDaRotativa } from "../service/whatsapp/responsavel/RegrasResponsavel";

describe("Motorista responsável do dia", () => {
  it("a troca manual vem sempre primeiro; a rotativa tem prioridade sobre o joinha", () => {
    expect(ordemDeConsulta({ JOINHA: true, ROTATIVA: true })).toEqual(["MANUAL", "ROTATIVA", "JOINHA"]);
    expect(ordemDeConsulta({ JOINHA: true, ROTATIVA: false })).toEqual(["MANUAL", "JOINHA"]);
    expect(ordemDeConsulta({ JOINHA: false, ROTATIVA: true })).toEqual(["MANUAL", "ROTATIVA"]);
    expect(ordemDeConsulta({ JOINHA: false, ROTATIVA: false })).toEqual(["MANUAL"]);
  });

  it("rotativa: tarde de D vem da escala de D; madrugada de D vem da escala de D-1", () => {
    const execucao = new Date(2026, 11, 4);
    expect(publicacaoDaRotativa("ROTA_TARDE", execucao)).toEqual(new Date(2026, 11, 4));
    expect(publicacaoDaRotativa("ROTA_MADRUGADA", execucao)).toEqual(new Date(2026, 11, 3));
  });

  it("joinha: tarde de D vem da lista de D-1; madrugada de D vem da lista de D-2", () => {
    const execucao = new Date(2027, 0, 1);
    expect(listaDoJoinha("ROTA_TARDE", execucao)).toEqual(new Date(2026, 11, 31));
    expect(listaDoJoinha("ROTA_MADRUGADA", execucao)).toEqual(new Date(2026, 11, 30));
  });
});
