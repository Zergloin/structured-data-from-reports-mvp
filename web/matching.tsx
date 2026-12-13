import { useState } from "react";
import { B, Row, short, useApi, useData, LoadState, flash } from "./core";
import { useCatalog, CatalogErrors } from "./project";
export function AliasBook({ kind, rows }: { kind: string; rows: Row[] }) {
  const { api } = useApi();
  const [all, reload, , state] = useData("/aliases"),
    [spelling, spell] = useState(""),
    [target, pick] = useState("");
  return (
    <details className="ai-tools">
      <summary>Подтверждённые варианты написания</summary>
      <p>
        Новые запуски используют последнее назначение. Прежние результаты и
        история сохраняются.
      </p>
      <div className="row">
        <label>
          Вариант из отчёта
          <input
            value={spelling}
            maxLength={150}
            onChange={(e) => spell(e.target.value)}
          />
        </label>
        <Target
          rows={rows}
          value={target}
          change={pick}
          title={kind === "work" ? "Работа" : "Исполнитель"}
        />
        <B
          disabled={!target || spelling.trim().length < 2}
          on={async () => {
            await api("/aliases", { kind, spelling, target });
            spell("");
            reload();
            flash("Вариант сохранён");
          }}
        >
          Подтвердить вариант
        </B>
      </div>
      <LoadState state={state} retry={reload} />
      {all
        .filter((r) => r.kind === kind)
        .map((r) => (
          <p key={r.id}>
            {r.spelling} → {rows.find((t) => t.id === r.target)?.name} ·{" "}
            {r.target} · {r.login} ·{" "}
            {new Date(r.created_at).toLocaleString("ru")}
          </p>
        ))}
    </details>
  );
}
function Target({
  rows,
  title,
  value,
  change,
}: {
  rows: Row[];
  title: string;
  value: string;
  change: (s: string) => void;
}) {
  return (
    <label className="grow">
      {title}
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">Выберите из справочника</option>
        {rows
          .filter((t) => t.active)
          .map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} · {t.id}
            </option>
          ))}
      </select>
    </label>
  );
}
export function Missing() {
  const [items, reload, , state] = useData<Row[]>("/unresolved", [], true);
  const { openJob } = useApi();
  return (
    <>
      <LoadState state={state} retry={reload} />
      {!!items.length && (
        <details className="ai-tools">
          <summary>
            Нужно уточнить работу или исполнителя · {items.length}
          </summary>
          {items.map((j) => (
            <div key={j.id}>
              <button className="link" onClick={() => openJob(j.id)}>
                {j.title} · № {j.version_no} · {short(j.id)} · без привязки{" "}
                {j.missing}
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
export function Matches({ job: j }: { job: Row }) {
  const { api, project, roles, go } = useApi();
  const catalog = useCatalog();
  const [positions, select] = useState<number[]>([]),
    [work, w] = useState(""),
    [person, p] = useState(""),
    [period, month] = useState(j.original?.period || "");
  const expert = roles.includes("expert");
  const analyst = roles.includes("analyst");
  const rows: Row[] = j.result.unresolved
    .map((c: Row, n: number) => ({ ...c, n }))
    .filter((c: Row) => !j.resolved?.some((t: Row) => t.position === c.n));
  if (!rows.length) return <p>Все исходные упоминания разобраны.</p>;
  return (
    <details open className="ai-tools">
      <summary>Уточнение привязки · {rows.length}</summary>
      <p>
        Отметьте показатели одной работы, исполнителя и месяца.{" "}
        {expert
          ? "После привязки откроется черновик для проверки."
          : "Привязку подтверждает эксперт."}
      </p>
      <CatalogErrors catalog={catalog} />
      {rows.map((c) => (
        <div className="ai-source" key={c.n}>
          <label className="row">
            {expert && (
              <input
                type="checkbox"
                checked={positions.includes(c.n)}
                onChange={(e) =>
                  select(
                    e.target.checked
                      ? [...positions, c.n]
                      : positions.filter((k) => k !== c.n),
                  )
                }
              />
            )}{" "}
            {c.field_id} · {String(c.value)}
          </label>
          <blockquote>«{c.evidence.quote}»</blockquote>
          {["work", "person"].map((k) => {
            const m = c.matching?.[k];
            return (
              <p key={k}>
                {k === "work" ? "Работа" : "Исполнитель"} ·{" "}
                {m?.mention ||
                  c.entity_key[
                    k === "work" ? "work_item_id" : "performer_id"
                  ] ||
                  "Не указано"}{" "}
                ·{" "}
                {
                  (
                    {
                      ambiguous: "Уточните вариант",
                      matched: "Найдено",
                      missing: "Нет точного упоминания",
                      unknown: "Нет совпадения",
                    } as Row
                  )[m?.state]
                }
                {m?.context && <small>{m.context}</small>}
                {m?.options.map((r: Row) =>
                  expert ? (
                    <button
                      key={r.id}
                      className="link"
                      onClick={() => (k === "work" ? w(r.id) : p(r.id))}
                    >
                      {r.name} · {r.id}
                    </button>
                  ) : (
                    <span key={r.id}>
                      {" "}
                      · {r.name} {r.id}
                    </span>
                  ),
                )}
              </p>
            );
          })}
        </div>
      ))}
      {expert && (
        <>
          <div className="row">
            <Target
              rows={catalog.works}
              title="Работа"
              value={work}
              change={w}
            />
            <Target
              rows={catalog.people}
              title="Исполнитель"
              value={person}
              change={p}
            />
            <label>
              Период
              <input
                type="month"
                value={period}
                onChange={(e) => month(e.target.value)}
              />
            </label>
          </div>
          <B
            main
            disabled={!work || !person || !period || !positions.length}
            on={async () => {
              const r = await api("/jobs/" + j.id + "/resolve", {
                positions,
                entity_key: {
                  project_id: project,
                  work_item_id: work,
                  performer_id: person,
                  period,
                },
              });
              go("review/" + r.id + "?job=" + j.id);
            }}
          >
            Создать черновик по выбранным
          </B>
        </>
      )}
      {analyst && (
        <p>
          Для нового объекта или варианта написания откройте{" "}
          <button className="link" onClick={() => go("works")}>
            Работы
          </button>{" "}
          или{" "}
          <button className="link" onClick={() => go("people")}>
            Исполнители
          </button>
          .
        </p>
      )}
    </details>
  );
}
