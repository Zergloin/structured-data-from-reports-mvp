import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useState,
  ReactNode,
} from "react";
import { Button } from "@mui/material";
export type Row = Record<string, any>;
import { createContext, useContext, useLayoutEffect, useRef } from "react";
export type Save = () => Promise<unknown>;
export type Route = {
  project: string;
  models: string[];
  roles: string[];
  sections: string[];
  page: string;
  id: string;
  q: URLSearchParams;
  go: (path: string, replace?: boolean, committed?: boolean) => void;
  guard: (save: Save | null) => void;
  csrf: string;
  signal: AbortSignal;
};
export const Context = createContext<Route>(null!);
export function useRoute() {
  return useContext(Context);
}
export function useGuard(dirty: boolean, save: Save) {
  const { guard } = useRoute();
  const ref = useRef(save);
  ref.current = save;
  useLayoutEffect(() => {
    if (!dirty) return;
    guard(() => ref.current());
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      guard(null);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, guard]);
}
export function useApi() {
  const ctx = useRoute();
  const api = (
    path: string,
    body?: any,
    method?: string,
    n?: number,
    key?: string,
  ) => request(ctx, path, body, method, n, key);
  return {
    api,
    openJob: (id: string) => {
      const params = new URLSearchParams(ctx.q);
      params.set("task", id);
      ctx.go(ctx.page + (ctx.id ? "/" + ctx.id : "") + "?" + params);
    },
    download: (path: string, name: string) => download(ctx, path, name),
    ...ctx,
  };
}
export async function request(
  ctx: { project?: string; csrf?: string; signal?: AbortSignal },
  path: string,
  body?: any,
  method?: string,
  n?: number,
  key?: string,
) {
  const headers: Row = {
    ...(ctx.project ? { "X-Project": ctx.project } : {}),
    "X-CSRF-Token": ctx.csrf || "",
    "Idempotency-Key": key || crypto.randomUUID(),
  };
  if (n) headers["If-Match"] = String(n);
  const form = body instanceof FormData;
  if (!form) headers["Content-Type"] = "application/json";
  const r = await fetch("/api" + path, {
    method: method || (body === undefined ? "GET" : "POST"),
    signal: ctx.signal,
    headers,
    body: form ? body : JSON.stringify(body),
  });
  ctx.signal?.throwIfAborted();
  if (!r.ok) {
    const e = await r.json().catch(() => ({ message: "Нет ответа сервера" }));
    if (
      r.status === 401 &&
      path != "/auth/login" &&
      (path !== "/auth/me" || ctx.csrf)
    )
      window.dispatchEvent(new Event("expired"));
    if (r.status === 403 && e.code === "forbidden")
      window.dispatchEvent(new Event("accesschange"));
    throw Object.assign(new Error(e.message), {
      code: e.code,
      field_errors: e.field_errors || {},
      trace_id: e.trace_id,
      status: r.status,
    });
  }
  const result = /\/file(\?|$)/.test(path) ? await r.blob() : await r.json();
  ctx.signal?.throwIfAborted();
  return result;
}
export function flash(message: string, bad = false) {
  window.dispatchEvent(new CustomEvent("notice", { detail: { message, bad } }));
}
export function fail(e: Error) {
  if (e.name === "AbortError") return;
  const info = e as any;
  flash(
    [
      e.message,
      ...Object.entries(info.field_errors || {}).map(
        ([field, msg]) => field + " — " + msg,
      ),
      info.trace_id && "Обращение " + info.trace_id,
    ]
      .filter(Boolean)
      .join(" · "),
    true,
  );
}
export function useData<T = Row[]>(
  path: string,
  init: T = [] as T,
  poll = false,
) {
  const { api, project } = useApi();
  const key = project + "|" + path;
  const [data, set] = useState<T>(init),
    [v, bump] = useState(0);
  const [load, setLoad] = useState({
    key: "",
    loading: false,
    error: null as Error | null,
  });
  useEffect(() => {
    if (!path) return;
    let active = true,
      inFlight = false;
    const fetchData = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const next = await api(path);
        if (active) {
          set(next);
          setLoad({ key, loading: false, error: null });
        }
      } catch (err) {
        if (active && (err as Error).name !== "AbortError") {
          setLoad({ key, loading: false, error: err as Error });
        }
      } finally {
        inFlight = false;
      }
    };
    fetchData();
    const timer = poll ? setInterval(fetchData, 3500) : 0;
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [key, v, poll]);
  const state = load.key === key ? load : { loading: !!path, error: null };
  const reload = () => {
    if (state.error) setLoad({ key, loading: true, error: null });
    bump((i) => i + 1);
  };
  return [
    state.loading || state.error || !path ? init : data,
    reload,
    set,
    state,
  ] as const;
}
export function LoadState({
  state,
  retry,
  empty,
  filtered,
  message,
}: {
  state: { error: Error | null; loading: boolean };
  retry: () => void;
  empty?: boolean;
  filtered?: boolean;
  message?: string;
}) {
  if (state.error)
    return (
      <div role="alert" className="danger row">
        <span>
          Не удалось загрузить данные.{" "}
          {state.error instanceof TypeError
            ? "Проверьте соединение."
            : state.error.message}
        </span>
        <B tour="load-retry" on={retry}>
          Повторить загрузку
        </B>
      </div>
    );
  if (state.loading)
    return (
      <p role="status" className="loading">
        Загрузка данных…
      </p>
    );
  if (empty)
    return (
      <p role="status" className="empty">
        {filtered
          ? "По заданным условиям совпадений нет. Измените или сбросьте фильтры."
          : message || "Данных пока нет."}
      </p>
    );
  return null;
}
export function B({
  tour,
  children,
  on,
  main = false,
  disabled = false,
  danger = false,
  selected,
}: {
  children: ReactNode;
  tour?: string;
  on: () => any;
  main?: boolean;
  disabled?: boolean;
  danger?: boolean;
  selected?: boolean;
}) {
  const [busy, set] = useState(false);
  return (
    <Button
      data-tour={tour}
      aria-pressed={selected}
      aria-busy={busy || undefined}
      disabled={busy || disabled}
      color={danger ? "error" : "primary"}
      variant={main ? "contained" : "outlined"}
      disableElevation
      onClick={async () => {
        set(true);
        try {
          await on();
        } catch (e) {
          fail(e as Error);
        } finally {
          set(false);
        }
      }}
    >
      {children}
    </Button>
  );
}
export function Table({
  cols,
  stacked = false,
  children,
}: {
  cols: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  const headings = cols.split("|");
  // Carry each heading into its cell when the row wraps on a phone.
  const body = stacked
    ? Children.map(children, (row) => {
        if (!isValidElement<{ children: ReactNode }>(row) || row.type !== "tr")
          return row;
        return cloneElement(
          row,
          {},
          Children.map(Children.toArray(row.props.children), (cell, i) =>
            isValidElement<{ "data-label"?: string }>(cell)
              ? cloneElement(cell, { "data-label": headings[i] })
              : cell,
          ),
        );
      })
    : children;
  return (
    <div className={stacked ? "table stacked" : "table"}>
      <table>
        <thead>
          <tr>
            {headings.map((x, i) => (
              <th key={i}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>{body}</tbody>
      </table>
    </div>
  );
}
export const labels: Row = {
  operator: "Оператор",
  expert: "Эксперт",
  consumer: "Потребитель",
  analyst: "Аналитик",
  admin: "Системный администратор",
  draft: "Черновик",
  published: "Опубликована",
  succeeded: "Завершено",
  failed: "Ошибка",
  running: "В работе",
  queued: "В очереди",
  supported: "Подтверждено",
  unsupported: "Отклонено",
  missing_verified: "Отсутствие подтверждено",
  awaiting_review: "Нужна сверка",
  confirmed: "Принято",
  rejected: "Отклонено",
  accepted: "Доставлено",
  ready: "Готово",
  unknown: "Доставка не подтверждена",
  sending: "Передача",
  extraction: "Извлечение",
  export: "Выгрузка",
  import: "Импорт",
  delivery: "Доставка",
  reconcile: "Сверка",
  expired: "Аренда истекла",
};
export function Tag({ s }: { s: string }) {
  return (
    <span
      className={
        "tag " +
        ([
          "confirmed",
          "accepted",
          "ready",
          "published",
          "succeeded",
          "supported",
          "missing_verified",
        ].includes(s)
          ? "green"
          : ["unknown", "awaiting_review", "queued"].includes(s)
            ? "amber"
            : ["rejected", "failed", "unsupported"].includes(s)
              ? "red"
              : "")
      }
    >
      {labels[s] || s}
    </span>
  );
}
export const short = (id: string) => id.slice(0, 7).toUpperCase();
async function download(ctx: Route, path: string, name: string) {
  const url = URL.createObjectURL(await request(ctx, path));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function ModelSelect({
  models,
  value,
  change,
}: {
  models: string[];
  value: string;
  change: (name: string) => void;
}) {
  if (!models.length) return null;
  return (
    <label className="grow">
      Модель извлечения
      <select value={value} onChange={(e) => change(e.target.value)}>
        {models.map((name, i) => (
          <option key={name} value={name}>
            {name}
            {i === 0 ? " · по умолчанию" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
