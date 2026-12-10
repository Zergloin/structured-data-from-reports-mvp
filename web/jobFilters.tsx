import { B, labels, Row, useApi } from "./core";

// URL stores local calendar days. API uses a half-open interval of instants,
// including on days where local midnight and UTC midnight differ.
export function boundary(value: string, next: boolean) {
  const date = new Date(value + "T00:00:00");
  if (isNaN(date.getTime())) return "";
  if (next) date.setDate(date.getDate() + 1);
  return date.toISOString();
}
export function jobQuery(q: URLSearchParams) {
  const params = new URLSearchParams();
  for (const key of [
    "filter",
    "kind",
    "model",
    "sort",
    "page",
    "size",
    "search",
  ]) {
    const value = q.get(key);
    if (value) params.set(key, value);
  }
  if (q.has("job") && !params.has("search"))
    params.set("search", q.get("job")!);
  const from = q.get("from"),
    to = q.get("to"),
    search = params.get("search");
  let error = "";
  if (from) params.set("start", boundary(from, false));
  if (to) params.set("end", boundary(to, true));
  if (
    (from && !params.get("start")) ||
    (to && !params.get("end")) ||
    (from && to && from > to)
  )
    error = "Дата окончания должна быть не раньше начала периода.";
  if (
    search &&
    (!/^[a-f0-9-]{1,36}$/i.test(search) || !/[a-f0-9]/i.test(search))
  )
    error =
      "Введите код задания или часть UUID. Допустимы цифры, буквы A–F и дефисы.";
  return {
    path: error ? "" : "/admin/jobs?" + params,
    error,
    filtered: ["filter", "kind", "model", "from", "to", "search", "job"].some(
      (k) => !!q.get(k),
    ),
  };
}

export function JobFilters({
  data,
  error,
}: {
  data: Row | null;
  error: string;
}) {
  const { go, q } = useApi();
  const value = (key: string) => q.get(key) || "";
  const model = value("model"),
    kind = value("kind");
  const models: string[] = data?.models || [];
  const page = Number(value("page")) || 1,
    size = Number(value("size")) || 20;
  const last = Math.max(1, Math.ceil((data?.total || 0) / size));
  function change(key: string, v: string, replace = false) {
    const next = new URLSearchParams(q);
    if (key !== "page") next.delete("page");
    if (key === "search") next.delete("job");
    if (key === "kind" && v !== "extraction") next.delete("model");
    if (key === "model" && v) next.set("kind", "extraction");
    if (v) next.set(key, v);
    else next.delete(key);
    go("admin?" + next, replace);
  }
  return (
    <>
      <div className="job-filters" role="group" aria-label="Фильтры заданий">
        <label>
          Состояние
          <select
            value={value("filter")}
            onChange={(e) => change("filter", e.target.value)}
          >
            <option value="">Все состояния</option>
            <option value="processing">В очереди и в работе</option>
            {["queued", "running", "succeeded", "failed"].map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Операция
          <select value={kind} onChange={(e) => change("kind", e.target.value)}>
            <option value="">Все операции</option>
            {["import", "extraction", "export", "delivery", "reconcile"].map(
              (k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ),
            )}
          </select>
        </label>
        <label>
          Модель извлечения
          <select
            value={model}
            onChange={(e) => change("model", e.target.value)}
          >
            <option value="">Все модели</option>
            {[...new Set([...models, ...(model ? [model] : [])])].map((m) => (
              <option key={m} value={m}>
                {m === "demo" ? "Демо" : m.slice(5)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Код задания
          <input
            type="search"
            maxLength={36}
            placeholder="Код или часть UUID"
            value={value("search") || value("job")}
            onChange={(e) => change("search", e.target.value.trim(), true)}
          />
        </label>
        <label>
          Запуск с
          <input
            type="date"
            value={value("from")}
            onChange={(e) => change("from", e.target.value, true)}
          />
        </label>
        <label>
          Запуск по включительно
          <input
            type="date"
            value={value("to")}
            onChange={(e) => change("to", e.target.value, true)}
          />
        </label>
        <label>
          Порядок запуска
          <select
            value={value("sort") || "newest"}
            onChange={(e) => change("sort", e.target.value)}
          >
            <option value="newest">Сначала новые</option>
            <option value="oldest">Сначала старые</option>
          </select>
        </label>
        <B on={() => go("admin")}>Сбросить фильтры</B>
      </div>
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      <div className="row job-pages">
        <span role="status">{data ? "Найдено " + data.total : ""}</span>
        <label className="end">
          На странице
          <select value={size} onChange={(e) => change("size", e.target.value)}>
            {[10, 20, 50, 100].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="row">
          <B
            disabled={page <= 1}
            on={() => change("page", String(Math.min(page - 1, last)))}
          >
            Назад
          </B>
          <span>
            {page} {data ? "из " + last : ""}
          </span>
          <B
            disabled={!data || page >= last}
            on={() => change("page", String(page + 1))}
          >
            Далее
          </B>
        </div>
      </div>
    </>
  );
}
