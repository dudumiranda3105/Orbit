import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("src/ui só importa do React e de arquivos da própria pasta", () => {
  const files = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  );
  const forbidden = files.flatMap((file) => {
    const code = readFileSync(resolve(__dirname, file), "utf8");
    // `from "x"`, `import "x"` e `import("x")`
    const imports = code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g);
    return [...imports]
      .map((match) => match[1])
      .filter((path) => path !== "react" && !path.startsWith("./"))
      .map((path) => `${file}: ${path}`);
  });
  expect(files.length).toBeGreaterThan(0);
  expect(forbidden).toEqual([]);
});
