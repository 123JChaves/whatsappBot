import { passageirosDoBloco } from "../service/appMotorista/Bloquinho";
import { posicoesNaOrdem } from "../service/corridas/AtribuicaoDePassageiros";
import { Passageiro } from "../models/Passageiro";

const p = (id: number, ordem = 0) => Object.assign(new Passageiro(), { id, nome: `P${id}`, ordem_na_rota: ordem }) as Passageiro;

describe("Atribuição de passageiro destacado (compilar na rota do motorista)", () => {
  it("insere o compilado na posição escolhida e renumera o bloco", () => {
    const bloco = passageirosDoBloco([p(1, 1), p(2, 2), p(3, 3)], [{ passageiro: p(9), posicao: 2 }]);
    expect(bloco.map(x => x.id)).toEqual([1, 9, 2, 3]);
    expect(bloco.map(x => x.ordem_na_rota)).toEqual([1, 2, 3, 4]);
  });

  it("sem posição vai para o fim; posição grande demais também; quem saiu da rota some", () => {
    expect(passageirosDoBloco([p(1, 1), p(2, 2)], [{ passageiro: p(8), posicao: null }]).map(x => x.id)).toEqual([1, 2, 8]);
    expect(passageirosDoBloco([p(1, 1), p(2, 2)], [{ passageiro: p(8), posicao: 40 }]).map(x => x.id)).toEqual([1, 2, 8]);
    expect(passageirosDoBloco([p(1, 1), p(2, 2), p(3, 3)], [{ passageiro: p(8), posicao: 1 }], new Set([2])).map(x => x.id)).toEqual([8, 1, 3]);
  });

  it("posição de cada novo passageiro vem da ordem do arraste; sem ordem, vão para o fim", () => {
    expect([...posicoesNaOrdem([1, 9, 2, 7, 3], [9, 7], 3).entries()]).toEqual([[9, 2], [7, 4]]);
    expect([...posicoesNaOrdem(undefined, [9, 7], 3).entries()]).toEqual([[9, 4], [7, 5]]);
  });
});

import { montarMeuDia } from "../service/appMotorista/PainelDoMotorista";
import { montarPassageiros } from "../service/appMotorista/Bloquinho";

describe("Compilada e criada pelo admin no app do motorista", () => {
  const rota = (id: number) => ({ id, ordem: `ROTA ${id}`, nome: "R", horario: "18h00", tipo: "ROTA_TARDE" });
  const corrida = (id: number, rotaId: number, compiladaNaRotaId: number | null = null) =>
    ({ id, tipoTurno: "IDA", dataViagem: "2026-12-09", rota: { id: rotaId, tipo: "ROTA_TARDE" }, motorista: { id: 9, nome: "M" }, passageiro: { id: id * 10 }, compiladaNaRotaId }) as any;

  it("compilada na rota dele vai para o cartão da rota; a avulsa continua avulsa", () => {
    const dia = montarMeuDia(9, "2026-12-09", [{ rota: rota(1), responsavel: { id: 9 } }], [],
      [corrida(10, 1), corrida(11, 7, 1), corrida(12, 7)]);
    expect(dia.rotas[0].corridas.map(c => c.id)).toEqual([10, 11]);
    expect(dia.avulsas.map(c => c.id)).toEqual([12]);
  });

  it("corrida criada pelo admin (sem pedido) sai sem ✅", () => {
    const lista = montarPassageiros([p(1, 1), p(2, 2)], [{ id: 5, passageiroId: 1, naoCompareceu: false, criadaPeloAdmin: true }, { id: 6, passageiroId: 2, naoCompareceu: false }]);
    expect(lista.map(x => x.marcado)).toEqual([false, true]);
  });
});

import { situacaoNoDia } from "../service/corridas/EstadoDaRota";

describe("Estado da rota (com quem está o passageiro)", () => {
  const c = (situacao: string, atribuidaPeloAdmin = false) => ({ situacao, atribuidaPeloAdmin }) as any;
  it("classifica pelas corridas do dia", () => {
    expect(situacaoNoDia([])).toBe("SEM_PEDIDO");
    expect(situacaoNoDia([c("NORMAL"), c("NORMAL")])).toBe("RESPONSAVEL");
    expect(situacaoNoDia([c("ASSUMIDA", true), c("ASSUMIDA", true)])).toBe("ATRIBUIDA");
    expect(situacaoNoDia([c("ASSUMIDA")])).toBe("ASSUMIDA");
    expect(situacaoNoDia([c("DISPONIVEL"), c("DISPONIVEL")])).toBe("DISPONIVEL");
    expect(situacaoNoDia([c("ATENDIDA_CENTRAL"), c("NAO_ATENDIDA")])).toBe("ENCERRADA");
    expect(situacaoNoDia([c("ATENDIDA_CENTRAL"), c("NORMAL")])).toBe("RESPONSAVEL");
  });
});
