import {
  B,
  labels,
  LoadState,
  Row,
  short,
  Table,
  Tag,
  useApi,
  useData,
} from "./core";
import { boundary } from "./jobFilters";
import "./trail.css";

const operations: Record<string, string> = {
  "ai.alias": "Подтверждение написания",
  "ai.example": "Одобрение примера",
  "ai.resolve": "Привязка упоминания",
  "ai.model": "Выбор модели помощника",
  "ai.request": "Обращение к модели",
  "ai.finish": "Завершение обращения",
  "role.bootstrap": "Начальное назначение роли",
  "role.assign": "Изменение ролей",
  "account.create": "Создание учётной записи",
  "account.delete": "Удаление учётной записи",
  "account.reset": "Сброс пароля",
  "account.block": "Блокировка учётной записи",
  "account.unblock": "Разблокировка учётной записи",
  "document.register": "Регистрация оригинала",
  "draft.save": "Сохранение черновика",
  "draft.decisions": "Проверка показателя",
  "draft.reject": "Отклонение черновика",
  "record.confirm": "Принятие записи",
  "export.create": "Создание выгрузки",
  "export.download": "Скачивание выгрузки",
  "delivery.delivery": "Запрос отправки",
  "delivery.reconcile": "Запрос сверки",
  "delivery.manual": "Ручная сверка",
  "delivery.result": "Результат передачи",
  "job.create": "Создание задания",
  "job.retry": "Повтор задания",
  "job.start": "Запуск задания",
  "job.finish": "Завершение попытки",
  "schema.create": "Создание схемы",
  "schema.save": "Сохранение схемы",
  "schema.publish": "Публикация схемы",
  "performer.create": "Создание исполнителя",
  "performer.assign": "Назначение исполнителя",
  "work.create": "Создание работы",
  "work.edit": "Изменение работы",
  "integration.test": "Проверка подключения",
  "project.archive": "Архивация проекта",
  "project.rename": "Переименование проекта",
};
function stamp(value: string) {
  return (
    <time dateTime={value}>{new Date(value).toLocaleString("ru-RU")}</time>
  );
}
function Outcome({ event: e }: { event: Row }) {
  if (e.decision) return <Tag s={e.decision} />;
  if (!e.outcome || e.outcome === "ok") return null;
  return (
    <Tag
      s={
        e.outcome === "error"
          ? "failed"
          : e.outcome === "denied"
            ? "Отказано"
            : e.outcome
      }
    />
  );
}
function delivery(e: Row) {
  if (e.pending === "reconcile") return "Идёт сверка";
  if (e.pending === "delivery") return "sending";
  if (e.outcome) return e.outcome;
  if (e.status === "failed") return "Ошибка выгрузки";
  return e.status === "ready" ? "Файл готов к отправке" : "Подготовка файла";
}

export function Timeline({ item, data }: { item: Row; data: Row }) {
  const { go, openJob } = useApi();
  const { runs, drafts, events } = data;
  const snapshots: Row[] | undefined = data.exports;
  const waiting = drafts.filter(
    (d: Row) => d.review_status === "awaiting_review",
  ).length;
  const accepted = drafts.filter(
    (d: Row) => d.review_status === "confirmed",
  ).length;
  const rejected = drafts.filter(
    (d: Row) => d.review_status === "rejected",
  ).length;
  const latest = runs[0]?.status;
  const delivered = snapshots?.filter((e) => delivery(e) === "accepted").length;
  const deliveredVersions = new Set(
    snapshots
      ?.filter((e) => delivery(e) === "accepted")
      .flatMap((e) => e.versions),
  ).size;
  const sent = snapshots?.length === 1 ? delivery(snapshots[0]) : "";
  const steps = [
    [
      "Регистрация",
      "Оригинал № " + item.version_no,
      new Date(item.created_at).toLocaleDateString("ru"),
      "ok",
    ],
    [
      "Извлечение",
      labels[latest] || "Без запуска",
      runs.length ? "Последний запуск · всего " + runs.length : "",
      latest === "failed"
        ? "bad"
        : latest === "succeeded"
          ? "ok"
          : latest
            ? "wait"
            : "",
    ],
    [
      "Проверка",
      drafts.length
        ? "Проверено " + (drafts.length - waiting) + " из " + drafts.length
        : "Нет черновиков",
      waiting ? "Ждут решения · " + waiting : "",
      waiting ? "wait" : drafts.length ? "ok" : "",
    ],
    [
      "Решения",
      "Принято · " + accepted,
      "Отклонено · " + rejected,
      accepted ? "ok" : rejected ? "bad" : "",
    ],
  ];
  if (snapshots)
    steps.push([
      "Передача",
      !snapshots.length
        ? "Нет выгрузок"
        : sent
          ? labels[sent] || sent
          : "Доставлено " + delivered + " из " + snapshots.length,
      snapshots.length
        ? "Версий доставлено · " +
          deliveredVersions +
          " из " +
          data.accepted.length
        : "",
      !snapshots.length
        ? ""
        : sent === "rejected" || sent === "Ошибка выгрузки"
          ? "bad"
          : delivered === snapshots.length &&
              deliveredVersions === data.accepted.length
            ? "ok"
            : "wait",
    ]);
  const versions = (ids: string[]) =>
    ids
      .map((id) => {
        const v = data.accepted.find((r: Row) => r.id === id);
        return v ? "№ " + v.version_no + " · " + short(v.id) : short(id);
      })
      .join(", ");
  return (
    <>
      <div className="row">
        <h2>Путь отчёта</h2>
        <small>Оригинал № {item.version_no} · все запуски</small>
      </div>
      <ol className="trail">
        {steps.map(([title, value, detail, tone], i) => (
          <li className={tone} key={title}>
            <span aria-hidden="true">{i + 1}</span>
            <div>
              <b>{title}</b>
              <strong>{value}</strong>
              {detail && <small>{detail}</small>}
            </div>
          </li>
        ))}
      </ol>
      <details className="trail-log">
        <summary>Хронология событий · {events.length}</summary>
        {!events.length && <p>Для этой версии нет сохранённых событий.</p>}
        <ol>
          {events.map((e: Row) => (
            <li key={e.id}>
              {stamp(e.created_at)}
              <div>
                <b>{operations[e.action]}</b>
                {e.field_title && " · " + e.field_title}{" "}
                {e.version_no && "№ " + e.version_no} <Outcome event={e} />
                <small>
                  {[
                    e.actor,

                    e.file_job && "Подготовка файла",
                    e.draft_id && "Черновик " + short(e.draft_id),
                    e.revision && "Редакция " + e.revision,
                    e.attempt && "Попытка " + e.attempt,
                    e.versions &&
                      "Версии отчёта в выгрузке " + versions(e.versions),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              {e.run_id && (
                <button className="link" onClick={() => openJob(e.run_id)}>
                  Задание {short(e.run_id)}
                </button>
              )}
              {e.export_id && (
                <button
                  className="link"
                  onClick={() => go("exports/" + e.export_id)}
                >
                  Выгрузка {short(e.export_id)}
                </button>
              )}
            </li>
          ))}
        </ol>
      </details>
      {snapshots?.map((e) => (
        <div key={e.id} className="row trail-export">
          <button className="link" onClick={() => go("exports/" + e.id)}>
            Выгрузка {short(e.id)}
          </button>
          <small>Версии отчёта {versions(e.versions)}</small>
          <Tag s={delivery(e)} />
        </div>
      ))}
    </>
  );
}

function AuditTarget({ event: e }: { event: Row }) {
  const { openJob } = useApi();
  if (e.subject) return <b>{e.subject}</b>;
  if (!e.object_id) return <>—</>;
  const uuid = e.object_id.length === 36;
  return (
    <>
      {uuid ? (
        <details>
          <summary>{short(e.object_id)}</summary>
          {e.object_id}
        </details>
      ) : (
        e.object_id
      )}
      {e.job_id && (
        <button className="link" onClick={() => openJob(e.job_id)}>
          К заданию
        </button>
      )}
    </>
  );
}
function AuditDetails({ event: e }: { event: Row }) {
  const roles = (list: string[]) =>
    list.map((r) => labels[r]).join(", ") || "Без ролей";
  if (e.roles)
    return (
      <>
        {roles(e.previous || [])} → {roles(e.roles)}
      </>
    );
  if (e.initial_role) return labels[e.initial_role];
  const info = [
    labels[e.kind],
    e.attempt && "Попытка " + e.attempt,
    e.revision && "Редакция " + e.revision,
    e.format?.toUpperCase(),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {info || (e.outcome === "ok" ? "Выполнено" : "")} <Outcome event={e} />
    </>
  );
}

export function Journal() {
  const { q, go } = useApi();
  const get = (k: string) => q.get(k) || "";
  const page = Number(get("page")) || 1;
  const start = boundary(get("from"), false),
    end = boundary(get("to"), true);
  const invalid =
    (get("from") && !start) ||
    (get("to") && !end) ||
    (start && end && start >= end);
  const params = new URLSearchParams({ page: String(page) });
  for (const k of ["employee", "action", "job_id"])
    if (get(k)) params.set(k, get(k));
  if (start) params.set("start", start);
  if (end) params.set("end", end);
  const [data, reload, , state] = useData<Row | null>(
    invalid ? "" : "/admin/audit?" + params,
    null,
  );
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 20));
  function change(k: string, v: string) {
    const next = new URLSearchParams(q);
    next.delete("page");
    if (v) next.set(k, v);
    else next.delete(k);
    go("admin?" + next);
  }
  function select(k: string, list: string[] = []) {
    const values = [...new Set([...list, get(k)].filter(Boolean))];
    const name = (v: string) => (k === "action" ? operations[v] || v : v);
    return (
      <select value={get(k)} onChange={(e) => change(k, e.target.value)}>
        <option value="">
          {k === "action" ? "Все операции" : "Все сотрудники"}
        </option>
        {values
          .sort((a, b) => name(a).localeCompare(name(b), "ru"))
          .map((v) => (
            <option key={v} value={v}>
              {name(v)}
            </option>
          ))}
      </select>
    );
  }
  return (
    <section className="journal">
      <div className="row">
        <h2>Журнал аудита</h2>
        <div className="end" />
        <B on={reload} disabled={!!invalid || state.loading}>
          Обновить
        </B>
      </div>
      <p>
        События текущего проекта по местному времени. Сотрудник может быть
        инициатором операции или владельцем изменённой учётной записи.
      </p>
      {get("job_id") && (
        <div className="row audit-selection">
          <b>Только задание {short(get("job_id"))}</b>
          <button className="link" onClick={() => change("job_id", "")}>
            Все задания
          </button>
        </div>
      )}
      <div className="job-filters" role="group" aria-label="Фильтры аудита">
        <label>Сотрудник{select("employee", data?.employees)}</label>
        <label>Операция{select("action", data?.actions)}</label>
        <label>
          С даты
          <input
            type="date"
            value={get("from")}
            onChange={(e) => change("from", e.target.value)}
          />
        </label>
        <label>
          По дату включительно
          <input
            type="date"
            aria-invalid={!!invalid}
            value={get("to")}
            onChange={(e) => change("to", e.target.value)}
          />
        </label>
      </div>
      <div className="row job-pages">
        <button className="link" onClick={() => go("admin?tab=audit")}>
          Сбросить фильтры
        </button>
        {data && (
          <>
            <span role="status">Найдено {data.total}</span>
            {(pages > 1 || page > 1) && (
              <div className="row end">
                <B
                  disabled={page <= 1}
                  on={() => change("page", String(Math.min(page - 1, pages)))}
                >
                  Назад
                </B>
                <span>
                  {page} из {pages}
                </span>
                <B
                  disabled={page >= pages}
                  on={() => change("page", String(page + 1))}
                >
                  Далее
                </B>
              </div>
            )}
          </>
        )}
      </div>
      {invalid ? (
        <p role="alert" className="danger">
          Укажите корректные даты. Конец периода должен быть не раньше начала.
        </p>
      ) : (
        <LoadState
          state={state}
          retry={reload}
          empty={data?.items.length === 0}
          filtered={
            !!(
              start ||
              end ||
              get("job_id") ||
              get("employee") ||
              get("action")
            )
          }
          message={
            page > 1
              ? "На этой странице событий нет."
              : "В проекте пока нет событий."
          }
        />
      )}
      {!!data?.items.length && (
        <Table
          stacked
          cols="Дата и время|Инициатор|Операция|Объект|Подробности"
        >
          {data.items.map((e: Row) => (
            <tr key={e.id}>
              <td>{stamp(e.created_at)}</td>
              <td>{e.actor || "Система"}</td>
              <td>{operations[e.action] || e.action}</td>
              <td>
                <AuditTarget event={e} />
              </td>
              <td>
                <AuditDetails event={e} />
              </td>
            </tr>
          ))}
        </Table>
      )}
    </section>
  );
}
