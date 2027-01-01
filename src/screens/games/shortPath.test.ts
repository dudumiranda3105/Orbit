import { expect, it } from "vitest";
import { shortPath } from "./GameDetail";
it("preserva o separador e a raiz de rede", () => {
  expect(shortPath("C:/jogos/diretorio muito extenso/bin/game")).toBe("C:/…/bin/game");
  expect(shortPath(String.raw`\\servidor\jogos\diretorio muito extenso\bin\game`)).toBe(String.raw`\\servidor\…\bin\game`);
});
