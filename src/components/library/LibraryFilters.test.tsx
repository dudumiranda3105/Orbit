// @vitest-environment jsdom
import { useState } from "react";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LibraryFilters, type Tab } from "./LibraryFilters";

afterEach(cleanup);

function Harness({
  onOrigin = () => {},
  onAchievements = () => {},
}: {
  onOrigin?: (origin: unknown) => void;
  onAchievements?: (value: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>("all");
  return (
    <LibraryFilters
      tab={tab}
      onTab={setTab}
      steamOrigin={undefined}
      onOrigin={onOrigin}
      progress="all"
      onProgress={() => {}}
      query=""
      onQuery={() => {}}
      sort="recent"
      onSort={() => {}}
      compact={false}
      onCompact={() => {}}
      installedOnly={false}
      onInstalledOnly={() => {}}
      withAchievements={false}
      onWithAchievements={onAchievements}
      includeHidden={false}
      onIncludeHidden={() => {}}
    />
  );
}

it("dá nome e título a todas as lojas e aos chips", () => {
  const onAchievements = vi.fn();
  render(<Harness onAchievements={onAchievements} />);
  const stores = within(screen.getByRole("group", { name: "Loja" }));
  for (const name of ["Todas", "Steam", "Emulador", "Sem loja"]) {
    expect(stores.getByRole("button", { name }).getAttribute("title")).toBe(name);
  }
  for (const name of ["Instalados", "Com conquistas", "Escondidos"]) {
    const chip = screen.getByRole("button", { name });
    expect(chip.getAttribute("title")).toBe(name);
    expect(chip.getAttribute("aria-pressed")).toBe("false");
  }
  fireEvent.click(screen.getByRole("button", { name: "Com conquistas" }));
  expect(onAchievements).toHaveBeenCalledWith(true);
});

it("abre a origem só com a Steam ativa", () => {
  const onOrigin = vi.fn();
  render(<Harness onOrigin={onOrigin} />);
  expect(screen.queryByRole("group", { name: "Origem na Steam" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Steam" }));
  const origins = within(screen.getByRole("group", { name: "Origem na Steam" }));
  fireEvent.click(origins.getByRole("button", { name: "Família" }));
  expect(onOrigin).toHaveBeenLastCalledWith("family");
  fireEvent.click(origins.getByRole("button", { name: "Toda a Steam" }));
  expect(onOrigin).toHaveBeenLastCalledWith(undefined);
});

it("busca com texto curto e nome acessível, e desenha o anel de cada lua em SVG", () => {
  render(<Harness />);
  const search = screen.getByRole("searchbox", { name: "Filtrar jogos por nome" });
  expect(search.getAttribute("placeholder")).toBe("Buscar jogo");
  expect(document.querySelectorAll(".lf-moons i > svg.lf-ring circle")).toHaveLength(4);
});
