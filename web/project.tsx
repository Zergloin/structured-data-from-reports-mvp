import { AliasBook } from "./matching";
import { formatPeriod, PeriodInput } from "./period";
import { RoleList } from "./roles";
import { useState, useRef, useEffect } from "react";
import { Autocomplete, TextField } from "@mui/material";
import {
  B,
  Row,
  Tag,
  Table,
  useApi,
  LoadState,
  useData,
  useGuard,
  short,
  labels,
  flash,
} from "./core";

const paths: Record<string, string> = {
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  works: "M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 12v2h4v-2",
  people:
    "M15 20v-2a6 5 0 0 0-12 0v2 M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4q6 3 0 7 M17 14q5 1 4 6",
  schema: "M3 4h18v16H3z M3 9h18 M3 14h18 M11 9v11",
  documents: "M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4",
  review: "M20 12v8H4V4h12 M9 11l3 3 9-10",
  records: "M4 5h16M4 12h16M4 19h16 M4 3v4 M4 10v4 M4 17v4",
  exports: "M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5",
  admin: "M3 6h6m4 0h8M3 17h11m4 0h3 M9 4h4v4H9z M14 15h4v4h-4z",
};
export function Icon({ name }: { name: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}
function title(rows: Row[], id: string) {
  return rows.find((r) => r.id === id)?.name || id;
}
export function Name({ rows, id }: { rows: Row[]; id: string }) {
  const row = rows.find((x) => x.id === id);
  return (
    <>
      <b>{row?.name || id}</b>
      <div className="muted">
        {row && id}
        {row?.active === false ? " · архив" : ""}
      </div>
    </>
  );
}
export function useCatalog() {
  const { project, sections } = useApi();
  const base = "/projects/" + project + "/work-items";
  const [works, reloadWorks, , worksState] = useData(
    sections.includes("works") ? base : "",
  );
  const [people, reloadPeople, , peopleState] = useData(
    sections.includes("people") ? "/performers" : "",
  );
  return {
    base,
    works,
    people,
    reloadPeople,
    reloadWorks,
    worksState,
    peopleState,
  };
}
export function CatalogErrors({
  catalog,
}: {
  catalog: ReturnType<typeof useCatalog>;
}) {
  const { worksState, reloadWorks, peopleState, reloadPeople } = catalog;
  return (
    <>
      {worksState.error && (
        <>
          <b>Работы</b>
          <LoadState state={worksState} retry={reloadWorks} />
        </>
      )}
      {peopleState.error && (
        <>
          <b>Исполнители</b>
          <LoadState state={peopleState} retry={reloadPeople} />
        </>
      )}
    </>
  );
}
function selectLabel(row: Row) {
  return row.name + " · " + row.id + (row.active === false ? " · архив" : "");
}
function Pick({
  items,
  value,
  set,
  label,
}: {
  items: Row[];
  value: string;
  set: (v: string) => void;
  label: string;
}) {
  return (
    <Autocomplete
      className="grow"
      size="small"
      options={items}
      getOptionLabel={selectLabel}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      noOptionsText="Нет совпадений"
      value={items.find((x) => x.id === value) || null}
      onChange={(_, item) => set(item?.id || "")}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  );
}
export function Filters({ works, people }: { works: Row[]; people: Row[] }) {
  const { q, go, page } = useApi();
  function filter(key: string, val: string) {
    const next = new URLSearchParams(q);
    next.delete("offset");
    next.delete("history");
    next.delete("version");
    val ? next.set(key, val) : next.delete(key);
    go(page + "?" + next);
  }
  return (
    <div className="row filters" role="group" aria-label="Фильтры">
      <Pick
        label="Работа"
        items={works}
        value={q.get("work") || ""}
        set={(v) => filter("work", v)}
      />
      <Pick
        label="Исполнитель"
        items={people.filter((r) => r.active != null)}
        value={q.get("performer") || ""}
        set={(v) => filter("performer", v)}
      />
      <PeriodInput
        optional
        value={q.get("period") || ""}
        change={(v) => filter("period", v)}
      />
      <button type="button" className="link" onClick={() => go(page)}>
        Сбросить фильтры
      </button>
    </div>
  );
}

export function Overview() {
  const { roles, go } = useApi();
  const [expanded, setExpanded] = useState(false);
  const { works, people, worksState, reloadWorks, peopleState, reloadPeople } =
    useCatalog();
  const [data, retry, , state] = useData<Row | null>("/overview", null, true);
  if (!data) return <LoadState state={state} retry={retry} />;
  const metrics: [string, string, string][] = [];
  const actions: [string, string, string][] = [];
  const lists: {
    name: string;
    empty: string;
    rows: Row[];
    render: (r: Row) => [string, string, string, string?];
  }[] = [];
  const has = (role: string) => roles.includes(role);
  const result = (r: Row): [string, string, string] => [
    title(works, r.work_item_id),
    formatPeriod(r.period) + " · " + title(people, r.performer_id),
    "records?work=" + r.work_item_id + "&history=" + r.id,
  ];
  if (has("analyst")) {
    metrics.push(
      ["Доступные работы", "works", "works?active=yes"],
      ["Исполнители проекта", "people", "people"],
      ["Принятые записи", "records", "records"],
    );
    actions.push(
      [
        data.published ? "Изменить схему" : "Подготовить схему",
        data.published
          ? "Опубликована версия " +
            data.published +
            ". Изменения вносятся в черновик."
          : "Для запуска извлечения опубликуйте первую версию.",
        "schema",
      ],
      [
        "Добавить работу",
        "Определите, по каким работам собирать показатели.",
        "works?new=1",
      ],
      [
        "Добавить исполнителя",
        "Разрешите участие человека или команды в проекте.",
        "people?new=1",
      ],
    );
  }
  if (has("operator")) {
    metrics.push(
      ["Версии без запуска", "pending", "documents?filter=pending"],
      ...(!has("admin")
        ? [
            ["В обработке", "processing", "documents?filter=processing"] as [
              string,
              string,
              string,
            ],
          ]
        : []),
      ...(!has("admin")
        ? [
            ["Ошибки обработки", "failed", "documents?filter=failed"] as [
              string,
              string,
              string,
            ],
          ]
        : []),
    );
    actions.push(
      [
        "Зарегистрировать отчёт",
        data.published
          ? "Доступна схема версии " +
            data.published +
            ". После загрузки запустите извлечение."
          : "Опубликованной схемы пока нет. Можно сохранить оригинал и запросить публикацию у аналитика.",
        "documents",
      ],
      [
        "Сверить коды работ",
        "Проверьте работу и исполнителя до загрузки файла.",
        "works",
      ],
    );
    lists.push({
      name: "Ожидают запуска",
      empty: "Нет версий без задания. Загрузите следующий отчёт в документах.",
      rows: data.waiting,
      render: (r) => [
        r.title,
        "Версия " + r.version_no,
        "documents?doc=" + r.id,
      ],
    });
  }
  if (has("expert")) {
    metrics.push([
      "Требуют сверки",
      "waiting_review",
      "review?state=awaiting_review",
    ]);
    actions.push(
      [
        "Перейти к проверке",
        data.waiting_review
          ? "Сверьте значения с источниками. Для каждого поля требуется решение."
          : "Черновики появятся после обработки документов оператором.",
        "review?state=awaiting_review",
      ],
      [
        "Открыть справочники",
        "Проверьте названия или коды работы и исполнителя в отчёте.",
        "works",
      ],
    );
    lists.push({
      name: "Очередь проверки",
      empty: "Нет черновиков, требующих решения.",
      rows: data.queue,
      render: (r) => [
        title(works, r.entity_key.work_item_id),
        formatPeriod(r.entity_key.period) +
          " · " +
          title(people, r.entity_key.performer_id) +
          " · " +
          r.title,
        "review/" + r.id,
        "awaiting_review",
      ],
    });
  }
  if (has("consumer")) {
    if (!has("analyst"))
      metrics.push(["Принятые записи", "records", "records"]);
    metrics.push(
      ["Отчётные периоды", "periods", "records"],
      ["Выгрузки", "exports", "exports"],
      [
        "Доставки без подтверждения",
        "uncertain",
        "exports" + (data.unknown_id ? "/" + data.unknown_id : ""),
      ],
    );
    actions.push([
      "Открыть реестр",
      data.records
        ? "Отберите и сравните принятые версии для выгрузки."
        : "После принятия экспертом здесь появятся первые результаты.",
      "records",
    ]);
    if (data.uncertain)
      actions.unshift([
        "Проверить доставку",
        "До сверки повторная отправка недоступна.",
        "exports/" + data.unknown_id,
      ]);
    lists.push({
      name: "Последние выгрузки",
      empty: "Подготовьте первую выгрузку из реестра.",
      rows: data.snapshots,
      render: (r) => [
        "EXP-" + short(r.id),
        new Date(r.created_at).toLocaleString("ru"),
        "exports/" + r.id,
        r.outcome || r.status,
      ],
    });
  }
  if (has("consumer") || has("analyst"))
    lists.push({
      name: "Последние принятые результаты",
      empty:
        "Принятых результатов пока нет. Они появятся после сверки экспертом.",
      rows: data.recent,
      render: result,
    });
  if (has("admin")) {
    metrics.push(
      ["Задания в работе", "processing", "admin?filter=processing"],
      ["Ошибки заданий", "failed", "admin?filter=failed"],
      ["Пользователи с доступом", "members", "admin?tab=roles"],
    );
    actions.push(
      [
        "Проверить подключения",
        "Проверьте доступность базы, очереди и хранилища.",
        "admin?tab=probes",
      ],
      [
        "Управлять доступом",
        "Проверьте роли сотрудников в проекте.",
        "admin?tab=roles",
      ],
      [
        "Журнал аудита",
        "Найдите события по сотруднику, операции и дате.",
        "admin?tab=audit",
      ],
    );
  }
  if (data.jobs)
    lists.push({
      name: "Последние задания",
      empty: "Заданий пока нет.",
      rows: data.jobs,
      render: (r) => [
        r.title || labels[r.kind],
        new Date(r.created_at).toLocaleString("ru"),
        (has("admin") ? "admin" : "documents") +
          "?origin=overview&task=" +
          r.id,
        r.status,
      ],
    });
  if (data.failed)
    actions.unshift([
      "Разобрать ошибки заданий",
      "Заданий с ошибкой · " + data.failed,
      (has("admin") ? "admin" : "documents") + "?filter=failed",
    ]);
  if (has("operator") && data.pending)
    actions.unshift([
      "Открыть отчёты без запуска",
      "Ожидают запуска · " + data.pending,
      "documents?filter=pending",
    ]);
  if (data.manual_pending)
    actions.unshift([
      "Разобрать доставки",
      "Нужна ручная сверка · " + data.manual_pending,
      "admin",
    ]);
  const combined = roles.length > 1;

  const priority = (list: (typeof lists)[number]) =>
    list.name === "Очередь проверки" && list.rows.length
      ? 0
      : list.name === "Ожидают запуска" && list.rows.length
        ? 1
        : list.name === "Последние выгрузки" && data.uncertain
          ? 2
          : list.name === "Последние принятые результаты"
            ? 3
            : 4;
  lists.sort((a, b) => priority(a) - priority(b));
  if (combined) {
    const recent = lists.findIndex(
      (l) => l.name === "Последние принятые результаты",
    );
    if (recent > 1) lists.splice(1, 0, ...lists.splice(recent, 1));
  }
  const quick = actions.filter(
    ([, , route], index) =>
      actions.findIndex(([, , to]) => route === to) === index,
  );
  if (combined && data.waiting_review) {
    const i = quick.findIndex(
      ([, , to]) => to === "review?state=awaiting_review",
    );
    if (i > 0)
      quick.splice(
        data.manual_pending || data.failed ? 1 : 0,
        0,
        ...quick.splice(i, 1),
      );
  }
  const primary = quick.slice(0, 3);
  const more = quick.slice(3);
  return (
    <>
      <h1>Обзор проекта</h1>
      <div className="current-roles">
        <span>
          {roles.length === 1 ? "Ваша роль в проекте" : "Ваши роли в проекте"}
        </span>
        <RoleList roles={roles} />
      </div>
      <div className={roles.length > 1 ? "metrics compact" : "metrics"}>
        {metrics.map(([label, key, to]) => (
          <button data-metric={key} key={to + label} onClick={() => go(to)}>
            <div className="row">
              <Icon name={to.split(/[/?]/)[0]} />
              {label}
            </div>
            <b>{data[key]}</b>
            <span>↗</span>
          </button>
        ))}
      </div>
      {worksState.error && <LoadState state={worksState} retry={reloadWorks} />}
      {peopleState.error && (
        <LoadState state={peopleState} retry={reloadPeople} />
      )}
      {combined && (
        <section className="quick">
          <div className="row">
            <h2>Быстрые действия</h2>
            {primary.map(([label, , to], i) => (
              <B key={to} tour={to} main={!i} on={() => go(to)}>
                {label}
              </B>
            ))}
            {!!more.length && (
              <button
                type="button"
                className="link"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Свернуть" : "Ещё · " + more.length}
              </button>
            )}
          </div>
          {expanded && (
            <div className="more-actions">
              {more.map(([label, note, to]) => (
                <div key={to}>
                  <button
                    data-tour={to}
                    className="link"
                    onClick={() => go(to)}
                  >
                    {label}
                  </button>
                  <p>{note}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <div className={combined ? "summary combined" : "summary"}>
        <div>
          {lists.map((list) => (
            <section key={list.name}>
              <h2>{list.name}</h2>
              {!list.rows.length && <p className="empty">{list.empty}</p>}
              {list.rows.map((r) => {
                const [name, note, to, status] = list.render(r);
                return (
                  <button
                    key={r.id}
                    className="activity"
                    onClick={() => go(to)}
                  >
                    <div>
                      <strong>{name}</strong>
                      <p>{note}</p>
                      {r.preview && (
                        <div className="preview-values">
                          {r.preview.map((f: Row) => (
                            <span key={f.title + f.id}>
                              {f.title}{" "}
                              <b>
                                {f.value == null
                                  ? "Нет данных"
                                  : typeof f.value === "boolean"
                                    ? f.value
                                      ? "Да"
                                      : "Нет"
                                    : String(f.value)}
                              </b>
                              {f.value != null && f.unit
                                ? " " +
                                  (f.unit === "задача"
                                    ? "шт."
                                    : f.unit === "час"
                                      ? "ч"
                                      : f.unit)
                                : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {status && <Tag s={status} />}
                    <span>→</span>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
        {!combined && (
          <section>
            <h2>Быстрые действия</h2>
            {actions.map(([label, note, to]) => (
              <div key={label} className="step">
                <B tour={to} on={() => go(to)} main={actions[0][0] === label}>
                  {label}
                </B>
                <p>{note}</p>
              </div>
            ))}
          </section>
        )}
      </div>
    </>
  );
}

function Errors({ error, field }: { error?: Row; field?: string }) {
  if (!error) return null;
  const message = field
    ? error.field_errors?.[field] || error.field_errors?.["body." + field]
    : error.message;
  return message ? (
    <div role="alert" className={field ? "fieldError" : "danger"}>
      {message}
      {!field && error.trace_id && <small> · Обращение {error.trace_id}</small>}
    </div>
  ) : null;
}
function EntryForm({
  members,
  existing,
  suggestion,
  done,
}: {
  members?: boolean;
  existing?: Row[];
  suggestion?: string;
  done: (id: string) => void;
}) {
  const { project, api, go } = useApi();
  const [create, mode] = useState(!members || !existing?.length);
  const [name, set] = useState(""),
    [id, code] = useState(""),
    [person, choose] = useState(""),
    [error, show] = useState<Row>();
  const key = useRef({ data: "", id: "" });
  const base = members ? "people" : "works";
  async function save(leaving = false) {
    const body = create
      ? { name: name.trim(), id: id.trim() || undefined }
      : { id: person || undefined };
    const data = JSON.stringify(body);
    if (key.current.data !== data)
      key.current = { data, id: crypto.randomUUID() };
    try {
      const r = await api(
        "/projects/" + project + (members ? "/performers" : "/work-items"),
        body,
        "POST",
        undefined,
        key.current.id,
      );
      if (!leaving) done(r.id);
      flash(
        members
          ? r.created
            ? "Исполнитель создан и добавлен в проект"
            : "Исполнитель добавлен в проект"
          : "Работа добавлена",
      );
      return true;
    } catch (e) {
      show(e as Row);
      return false;
    }
  }
  useGuard(!!(name || id || person), () => save(true));
  return (
    <section>
      <h2>{members ? "Добавить исполнителя в проект" : "Новая работа"}</h2>
      {members && (
        <>
          <div
            className="actions tabs"
            role="group"
            aria-label="Способ добавления"
          >
            <B
              selected={!create}
              disabled={!existing?.length}
              on={() => {
                show(undefined);
                mode(false);
              }}
            >
              Выбрать существующего
            </B>
            <B
              selected={create}
              on={() => {
                show(undefined);
                mode(true);
              }}
            >
              Создать нового
            </B>
          </div>
        </>
      )}
      <Errors error={error} />
      <div className="actions entry-fields">
        {create ? (
          <>
            <label className="grow">
              {members ? "Имя или название команды" : "Название работы"}
              <input
                autoFocus
                value={name}
                onChange={(e) => set(e.target.value)}
                maxLength={200}
                required
              />
              <Errors field="name" error={error} />
            </label>
            <label className="grow">
              Код
              <input
                value={id}
                placeholder={
                  suggestion
                    ? suggestion + " · автоматически"
                    : "Присвоить автоматически"
                }
                aria-label="Код"
                onChange={(e) => code(e.target.value)}
              />
              <Errors error={error} field="id" />
            </label>
          </>
        ) : (
          <>
            <Pick
              items={existing || []}
              label="Исполнитель из справочника"
              value={person}
              set={choose}
            />
            <Errors error={error} field="id" />
            <small className="person-tip">
              Выберите человека или команду из общего справочника.
            </small>
          </>
        )}
      </div>
      <div className="actions entry-actions">
        <B main on={() => save()}>
          {members
            ? create
              ? "Создать и назначить"
              : "Назначить в проект"
            : "Создать работу"}
        </B>
        <B on={() => go(base)}>Отмена</B>
      </div>
      {create && (
        <p>
          Оставьте код пустым для автоматического назначения или укажите до 64
          знаков. Первый знак — латинская буква. Далее допустимы латинские
          буквы, цифры, дефис и подчёркивание.
        </p>
      )}
    </section>
  );
}
export function Works() {
  const { roles, go, q, id } = useApi();
  const catalog = useCatalog();
  const { works, people, base, worksState, reloadWorks } = catalog;
  const analyst = roles.includes("analyst"),
    history = analyst || roles.includes("consumer"),
    review = analyst || roles.includes("expert");
  if (worksState.loading || worksState.error)
    return <LoadState state={worksState} retry={reloadWorks} />;
  if (id)
    return (
      <>
        <CatalogErrors catalog={catalog} />
        <Card base={base} people={people} />
      </>
    );
  const search = q.get("q") || "",
    active = q.get("active") || "";
  function filter(k: string, v: string) {
    const next = new URLSearchParams(q);
    v ? next.set(k, v) : next.delete(k);
    go("works?" + next, k === "q");
  }
  const rows = works.filter(
    (w) =>
      (!active || w.active === (active === "yes")) &&
      (w.name + " " + w.id).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <div className="row">
        <h1>Работы</h1>
        <div className="end" />
        {analyst && !q.has("new") && (
          <B tour="work-create" main on={() => go("works?new=1")}>
            Добавить работу
          </B>
        )}
      </div>
      <p>
        Работа объединяет показатели за разные месяцы. Доступность определяет,
        можно ли использовать её в новых отчётах.
      </p>
      {analyst && !q.has("new") && <AliasBook kind="work" rows={works} />}
      {analyst && q.has("new") ? (
        <EntryForm
          suggestion={
            "WP-" +
            String(
              works.reduce(
                (max, w) =>
                  /^WP-\d{1,8}$/.test(w.id)
                    ? Math.max(max, Number(w.id.slice(3)))
                    : max,
                0,
              ) + 1,
            ).padStart(2, "0")
          }
          done={(i) => go("works/" + i, true, true)}
        />
      ) : (
        <section>
          <div className="row">
            <label className="grow">
              Поиск работы
              <input
                type="search"
                value={search}
                placeholder="Название или код"
                onChange={(e) => filter("q", e.target.value)}
              />
            </label>
            {(review || history) && (
              <label>
                Доступность
                <select
                  value={active}
                  onChange={(e) => filter("active", e.target.value)}
                >
                  <option value="">Все работы</option>
                  <option value="yes">Доступные</option>
                  <option value="no">Архивные</option>
                </select>
              </label>
            )}
            <B on={() => go("people")}>Исполнители проекта</B>
          </div>
          <div className="actions">
            <small>Найдено · {rows.length}</small>
          </div>
          <Table
            stacked
            cols={
              "Название работы|Код|Доступность" +
              (history ? "|Записей в реестре|Последний период" : "") +
              (review ? "|На сверке" : "") +
              "|"
            }
          >
            {rows.map((w) => (
              <tr key={w.id}>
                <td>
                  <button
                    className="link name"
                    onClick={() => go("works/" + w.id)}
                  >
                    {w.name}
                  </button>
                </td>
                <td>{w.id}</td>
                <td>
                  <Availability active={w.active} />
                </td>
                {history && <td>{w.records}</td>}
                {history && <td>{formatPeriod(w.last_period)}</td>}
                {review && <td>{w.waiting}</td>}
                <td>
                  <B on={() => go("works/" + w.id)}>Открыть</B>
                </td>
              </tr>
            ))}
          </Table>
          {!rows.length && (
            <p className="empty">
              {works.length
                ? "Измените строку поиска или фильтр."
                : analyst
                  ? "Добавьте первую работу для отчётности."
                  : "Работы пока не добавлены. Обратитесь к аналитику."}
            </p>
          )}
        </section>
      )}
      {roles.includes("operator") && <ReportHelp />}
    </>
  );
}
function Availability({ active }: { active: boolean }) {
  return (
    <span className={"tag " + (active ? "green" : "")}>
      {active ? "Доступна" : "В архиве"}
    </span>
  );
}
export function ReportHelp() {
  const { go } = useApi();
  return (
    <div className="note">
      Укажите в тексте отчёта названия или коды работы и исполнителя рядом с
      фактическими показателями за месяц. В одном документе может быть несколько
      работ. Каждый факт проверяет эксперт.
      <div>
        <button className="link" onClick={() => go("works")}>
          Коды работ
        </button>
        <button className="link" onClick={() => go("people")}>
          Коды исполнителей
        </button>
      </div>
    </div>
  );
}
function Card({ base, people }: { base: string; people: Row[] }) {
  const { id, roles, api, go } = useApi();
  const path = base + "/" + id;
  const [w, reload, set, cardState] = useData<Row | null>(path, null);
  const [name, edit] = useState<string | null>(null),
    [error, show] = useState<Row>(),
    [current, conflict] = useState<Row>();
  const analyst = roles.includes("analyst");
  async function change(active?: boolean) {
    if (!w) return false;
    if (
      active === false &&
      !confirm(
        "Отключить работу для новых операций? Извлечение и принятие по этому коду станут недоступны. Принятые версии и история сохранятся.",
      )
    )
      return false;
    try {
      const updated = await api(
        path,
        active == null ? { name } : { active },
        "PATCH",
        w.revision,
      );
      set({ ...w, ...updated });
      edit(null);
      conflict(undefined);
      show(undefined);
      reload();
      flash("Изменения работы сохранены");
      return true;
    } catch (e: any) {
      show(e);
      if (e.status === 409) conflict(await api(path));
      return false;
    }
  }
  useGuard(name !== null && name !== w?.name, () => change());
  if (!w) return <LoadState state={cardState} retry={reload} />;
  const participants = Array.from(
    new Set<string>(
      [...(w.results || []), ...(w.drafts || [])].map((r) => r.performer_id),
    ),
  );
  const drafts: Row[] = w.drafts || [];
  const linked = new Map(
    drafts
      .filter((d) => d.record_id)
      .map((d) => [d.record_id + "-" + d.version_no, d.id]),
  );
  const pending = drafts.filter((r) => r.review_status === "awaiting_review");
  const finished = drafts.filter(
    (r) => r.review_status !== "awaiting_review" && !r.record_id,
  );
  function reports(rows: Row[], accepted = false) {
    return (
      <Table
        stacked
        cols={
          "Период|Исполнитель|Документ-источник|" +
          (accepted ? "Версия" : "Состояние") +
          "|"
        }
      >
        {rows.map((r) => {
          const draft = accepted ? linked.get(r.id + "-" + r.version_no) : r.id;
          return (
            <tr key={accepted ? r.id + "-" + r.version_no : r.id}>
              <td>{formatPeriod(r.period)}</td>
              <td>
                <Name rows={people} id={r.performer_id} />
              </td>
              <td>
                {r.title}
                <div className="muted">
                  № {r.document_no} · {short(r.document_version_id)}
                </div>
              </td>
              <td>
                {accepted ? "№ " + r.version_no : <Tag s={r.review_status} />}
              </td>
              <td>
                {accepted && (
                  <button
                    className="link"
                    onClick={() =>
                      go(
                        "records?work=" +
                          id +
                          "&history=" +
                          r.id +
                          "&version=" +
                          r.record_version_id,
                      )
                    }
                  >
                    История
                  </button>
                )}
                {draft && (
                  <div className="muted">
                    {roles.includes("expert") ? (
                      <button
                        className="link"
                        onClick={() => go("review/" + draft + "?work=" + id)}
                      >
                        Открыть черновик
                      </button>
                    ) : (
                      "DR-" + short(draft)
                    )}
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
    );
  }
  return (
    <>
      <button className="link" onClick={() => go("works")}>
        ← Все работы
      </button>
      <div className="row">
        <h1>{w.name}</h1>
        <span className="muted">{w.id}</span>
        <Availability active={w.active} />
      </div>
      <p>Карточка работы · редакция {w.revision}</p>
      <Errors error={error} />
      {analyst &&
        (name === null ? (
          <div className="actions">
            <B on={() => edit(w.name)}>Изменить название</B>
            <B tour="work-toggle" on={() => change(!w.active)}>
              {w.active
                ? "Отключить для новых операций"
                : "Вернуть доступность"}
            </B>
          </div>
        ) : (
          <section>
            <label>
              Название работы
              <input
                autoFocus
                value={name}
                onChange={(e) => edit(e.target.value)}
              />
              <Errors error={error} field="name" />
            </label>
            <div className="actions">
              <B main disabled={!!current} on={() => change()}>
                Сохранить название
              </B>
              <B
                on={() => {
                  edit(null);
                  show(undefined);
                  conflict(undefined);
                  reload();
                }}
              >
                Отмена
              </B>
            </div>
          </section>
        ))}
      {current && (
        <div className="note">
          На сервере сохранено «{current.name}» · редакция {current.revision}.
          Сравните с вашим вводом.
          <B
            on={() => {
              set(current);
              conflict(undefined);
              show(undefined);
            }}
          >
            Обновить редакцию, оставить ввод
          </B>
        </div>
      )}
      {(w.results || w.drafts) && (
        <details className="participants">
          <summary>Участники по отчётам · {participants.length}</summary>
          <button className="link" onClick={() => go("people")}>
            Исполнители проекта →
          </button>
          <p>
            Участие определяется черновиками и принятыми версиями. Допуск
            действует на весь проект.
          </p>
          {participants.map((pid) => (
            <div key={pid} className="activity">
              <strong>
                {title(people, pid)} · {pid}
              </strong>
              <span>
                {people.find((x) => x.id === pid)?.active
                  ? "Допущен в проект"
                  : "Допуск отключён"}
              </span>
            </div>
          ))}
          {!participants.length && (
            <p className="empty">
              В отчётах пока нет сведений об участниках этой работы.
            </p>
          )}
        </details>
      )}
      {w.drafts && (
        <section className="work-section">
          <div className="row">
            <h2>Текущая проверка</h2>
            {roles.includes("expert") && (
              <button
                className="link end"
                data-tour="work-review"
                onClick={() =>
                  go("review?work=" + w.id + "&state=awaiting_review")
                }
              >
                Перейти к проверке
              </button>
            )}
          </div>
          {pending.length ? (
            reports(pending)
          ) : (
            <p>Нет черновиков, ожидающих проверки.</p>
          )}
        </section>
      )}
      {(w.results || finished.length > 0) && (
        <section className="work-section">
          <div className="row">
            <h2>Завершённая история</h2>
            {w.results && (
              <button
                className="link end"
                data-tour="work-results"
                onClick={() => go("records?work=" + w.id)}
              >
                Посмотреть результаты
              </button>
            )}
          </div>
          {w.results && (
            <>
              <h3>Принятые версии</h3>
              {w.results.length ? (
                reports(w.results, true)
              ) : (
                <p>Принятых версий пока нет.</p>
              )}
            </>
          )}
          {!!finished.length && (
            <>
              {w.results && <h3>Остальные решения эксперта</h3>}
              {reports(finished)}
            </>
          )}
        </section>
      )}
      {roles.includes("operator") && <ReportHelp />}
    </>
  );
}
export function People() {
  const { roles, project, q, go, api } = useApi();
  const { people, reloadPeople, peopleState } = useCatalog();
  const analyst = roles.includes("analyst");
  const rows = people.filter((x) => x.active != null);
  const [added, set] = useState("");
  useEffect(() => {
    if (!q.has("new")) reloadPeople();
  }, [q.has("new")]);
  if (peopleState.loading || peopleState.error)
    return <LoadState state={peopleState} retry={reloadPeople} />;
  return (
    <>
      <div className="row">
        <h1>Исполнители проекта</h1>
        <div className="end" />
        {analyst && !q.has("new") && (
          <B tour="person-create" main on={() => go("people?new=1")}>
            Добавить исполнителя в проект
          </B>
        )}
      </div>
      <p>
        Допуск к проекту позволяет указывать человека или команду в отчётах по
        любой его работе.
      </p>
      {analyst && !q.has("new") && <AliasBook kind="person" rows={people} />}
      {analyst && q.has("new") ? (
        <EntryForm
          members
          existing={people.filter((x) => x.available && !x.active)}
          done={(i) => {
            set(i);
            go("people", true, true);
            reloadPeople();
          }}
        />
      ) : (
        <section>
          <Table stacked cols="Имя или команда|Код|Допуск в проект|">
            {rows.map((x) => (
              <tr key={x.id} className={x.id === added ? "active" : ""}>
                <td>
                  <b>{x.name}</b>
                </td>
                <td>{x.id}</td>
                <td>
                  <span className={"tag " + (x.active ? "green" : "")}>
                    {x.active ? "Назначен" : "Отключён"}
                  </span>
                </td>
                <td>
                  {analyst && (
                    <B
                      tour="person-toggle"
                      disabled={!x.available}
                      on={async () => {
                        if (
                          x.active &&
                          !confirm(
                            "Отключить допуск к новым операциям проекта? История участия сохранится.",
                          )
                        )
                          return;
                        await api(
                          "/projects/" + project + "/performers/" + x.id,
                          { active: !x.active },
                          "PUT",
                        );
                        reloadPeople();
                        flash(
                          x.active ? "Допуск отключён" : "Допуск восстановлен",
                        );
                      }}
                    >
                      {x.active ? "Отключить допуск" : "Вернуть допуск"}
                    </B>
                  )}
                </td>
              </tr>
            ))}
          </Table>
          {!rows.length && (
            <p className="empty">
              Исполнители ещё не назначены. Назначение выполняет аналитик.
            </p>
          )}
        </section>
      )}
      {roles.includes("operator") && <ReportHelp />}
    </>
  );
}
