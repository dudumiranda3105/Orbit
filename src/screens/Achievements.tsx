import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getStats,
  unlockTimeline,
  type AchievementView,
  type Origin,
} from "../lib/api";
import { capitalize, formatCount, relativeDay } from "../lib/format";
import { AchievementRow } from "../components/AchievementRow";
import { SourceIcon } from "../components/SourceIcon";
import { Tabs } from "../components/Tabs";

type OriginTab = "all" | Origin;

const tabLabels: Record<OriginTab, string> = {
  all: "Todas",
  steam: "Steam",
  gog: "GOG",
  emu: "Emulador",
};

const originOptions = (Object.keys(tabLabels) as OriginTab[]).map((value) => ({
  value,
  label: (
    <>
      {value !== "all" && <SourceIcon kind={value} />}
      {tabLabels[value]}
    </>
  ),
}));

export function groupAchievementsByDay(list: AchievementView[]) {
  const groups: { key: string; title: string; items: AchievementView[] }[] = [];
  const byKey = new Map<
    string,
    { key: string; title: string; items: AchievementView[] }
  >();
  for (const a of list) {
    if (a.unlockedAt === null) continue;
    const d = new Date(a.unlockedAt * 1000);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        title: capitalize(relativeDay(a.unlockedAt)),
        items: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(a);
  }
  return groups;
}

export function AchievementTimelineList({
  items,
  emptyText = "Nenhuma conquista desbloqueada ainda.",
}: {
  items: AchievementView[];
  emptyText?: string;
}) {
  const groups = useMemo(() => groupAchievementsByDay(items), [items]);
  if (!groups.length) {
    return <p className="empty-list">{emptyText}</p>;
  }
  return (
    <div id="timeline">
      {groups.map((g) => (
        <section key={g.key} className="day-group">
          <h3 className="day-title">{g.title}</h3>
          <div className="card timeline-group">
            {g.items.map((a) => (
              <AchievementRow key={a.id} ach={a} showWhen={false} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export function Achievements() {
  const [tab, setTab] = useState<OriginTab>("all");
  const origin = tab === "all" ? undefined : tab;

  const {
    data: filtered,
    error,
    isPending,
    refetch,
  } = useQuery({
    queryKey: ["timeline", origin ?? "all"],
    queryFn: () => unlockTimeline(origin),
  });

  const { data: allUnlocks } = useQuery({
    queryKey: ["timeline", "all"],
    queryFn: () => unlockTimeline(undefined),
  });

  const { data: stats } = useQuery({
    queryKey: ["stats"],
    queryFn: getStats,
  });

  const { monthCount, rareCount } = useMemo(() => {
    const base = allUnlocks ?? filtered ?? [];
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    let month = 0;
    let rare = 0;
    for (const a of base) {
      if (a.unlockedAt !== null) {
        const d = new Date(a.unlockedAt * 1000);
        if (d.getFullYear() === y && d.getMonth() === m) month++;
      }
      if (a.origin !== "emu" && a.globalPct !== null && a.globalPct <= 20) {
        rare++;
      }
    }
    return { monthCount: month, rareCount: rare };
  }, [allUnlocks, filtered]);

  const totalUnlocked = stats?.achievements ?? allUnlocks?.length ?? filtered?.length ?? 0;

  return (
    <main className="wrap" id="conquistas">
      <div className="title">
        <h1>Conquistas</h1>
        <span>{formatCount(totalUnlocked)} desbloqueadas</span>
      </div>
      <div className="toolbar">
        <Tabs options={originOptions} value={tab} onChange={setTab} />
      </div>

      <div className="side2">
        <div>
          {isPending ? (
            <p className="empty-list">Carregando conquistas…</p>
          ) : error ? (
            <div role="alert">
              {String(error)}{" "}
              <button className="btn soft sm" onClick={() => refetch()}>
                Tentar de novo
              </button>
            </div>
          ) : (
            <AchievementTimelineList
              items={filtered ?? []}
              emptyText={
                tab === "all"
                  ? "Nenhuma conquista desbloqueada ainda."
                  : "Nenhuma conquista desbloqueada nesta origem."
              }
            />
          )}
        </div>

        <aside className="ach-side">
          <div className="card">
            <div className="nums" style={{ marginBottom: 0 }}>
              <div>
                <span className="num">{formatCount(monthCount)}</span>
                <span>este mês</span>
              </div>
              <div>
                <span className="num">{formatCount(rareCount)}</span>
                <span>raras</span>
              </div>
              <div>
                <span className="num">{formatCount(stats?.complete ?? 0)}</span>
                <span>jogos 100%</span>
              </div>
            </div>
          </div>

          <div className="card">
            <h2 style={{ fontSize: 18 }}>Mais raras</h2>
            {stats?.rarest.length ? (
              <div id="rarest">
                {stats.rarest.slice(0, 5).map((a) => (
                  <AchievementRow key={a.id} ach={a} compact />
                ))}
              </div>
            ) : (
              <p className="empty-list">Nenhuma conquista rara ainda.</p>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
