import { nomeComecandoCom, termoDaBusca } from "../utils/helpers/BuscaPorNome";

describe("Barra de busca por nome", () => {
  it("sem ?nome= não é busca; com menos de 3 letras recusa", () => {
    expect(termoDaBusca(undefined)).toBeNull();
    expect(termoDaBusca("")).toBeNull();
    expect(() => termoDaBusca("ju")).toThrow("Digite pelo menos 3 letras para buscar.");
    expect(termoDaBusca(" Jul ")).toBe("Jul");
  });

  it("procura nomes que COMEÇAM com o termo e escapa os curingas do LIKE", () => {
    expect((nomeComecandoCom("Jul") as any).value).toBe("Jul%");
    expect((nomeComecandoCom("50%_a") as any).value).toBe("50\\%\\_a%");
  });
});
