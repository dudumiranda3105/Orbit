import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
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
      .filter((specifier) => {
        if (specifier === "react") return false;
        if (!specifier.startsWith("./") && !specifier.startsWith("../")) return true;
        const target = relative(__dirname, resolve(__dirname, dirname(file), specifier));
        return isAbsolute(target) || target === ".." || target.startsWith(`..${sep}`);
      })
      .map((path) => `${file}: ${path}`);
  });
  expect(files.length).toBeGreaterThan(0);
  expect(forbidden).toEqual([]);
});
