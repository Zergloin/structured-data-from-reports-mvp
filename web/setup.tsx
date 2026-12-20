import { Design } from "./proposals";
import { AssistantSettings } from "./assistant";
import { ExtractionStatus, failure } from "./jobCard";
import { Journal } from "./trail";
import { JobFilters, jobQuery } from "./jobFilters";
import { ReportCard, ReportList } from "./documents";
import { DeliveryTasks } from "./delivery";
import { LoadState } from "./core";
import "./flow.css";
import { PeriodInput } from "./period";
import { AccessPanel } from "./roles";
import { ReportHelp } from "./project";
import { useState, useEffect, useRef } from "react";
import {
  B,
  useApi,
  useGuard,
  Row,
  Tag,
  Table,
  useData,
  labels,
  flash,
  short,
  ModelSelect,
  fail,
} from "./core";
const types: Row = {
  integer: "Целое",
  number: "Число",
  string: "Текст",
  boolean: "Да / нет",
  date: "Дата",
};
const attributes: Record<string, string> = {
  title: "название",
  description: "определение",
  datatype: "тип",
  unit: "единица",
  precision: "точность",
  minimum: "минимум",
  required: "обязательность",
  field_version: "версия смысла",
};
function SchemaChanges({
  fields,
  previous,
}: {
  fields: Row[];
  previous?: Row;
}) {
  const old: Row[] = previous?.definition.fields || [];
  const added = fields.filter(
    (f) => !old.some((o) => o.field_id === f.field_id),
  );
  const removed = old.filter(
    (o) => !fields.some((f) => f.field_id === o.field_id),
  );
  const modified = fields.flatMap((f) => {
    const prior = old.find((o) => o.field_id === f.field_id);
    if (!prior) return [];
    const keys = Object.keys(attributes).filter(
      (k) => (prior[k] ?? null) !== (f[k] ?? null),
    );
    return keys.length ? [{ f, prior, keys }] : [];
  });
  const display = (k: string, v: any) =>
    k === "datatype"
      ? types[v]
      : typeof v === "boolean"
        ? v
          ? "да"
          : "нет"
        : (v ?? "—");
  return (
    <div className="schema-changes">
      <h3>
        {previous
          ? "Изменения относительно схемы № " + previous.version_no
          : "Первая публикация"}{" "}
        · Полей {fields.length} из 50
      </h3>
      <div className="row">
        <span>
          Добавлены <b>{added.length}</b>
        </span>
        <span>
          Изменены <b>{modified.length}</b>
        </span>
        <span>
          Удалены <b>{removed.length}</b>
        </span>
      </div>
      {added.length > 0 && (
        <p>
          Добавлены · {added.map((f) => f.title || "Без названия").join(", ")}
        </p>
      )}
      {removed.length > 0 && (
        <p>Удалены · {removed.map((f) => f.title).join(", ")}</p>
      )}
      {modified.map(({ f, prior, keys }, i) => (
        <details key={i}>
          <summary>
            {f.title} · {keys.map((k) => attributes[k]).join(", ")}
          </summary>
          {keys.map((k) => (
            <p key={k}>
              {attributes[k]} · {display(k, prior[k])} → {display(k, f[k])}
            </p>
          ))}
        </details>
      ))}
      <p>
        Версия смысла связывает одинаковые определения показателя. При изменении
        типа, единицы, определения, точности или минимума увеличьте её. Старые
        записи сохранятся, но сравнение значений разных версий смысла будет
        недоступно.
      </p>
    </div>
  );
}
export function Schema() {
  const { api } = useApi();
  const [problem, report] = useState<Row>({});
  const [list, reload, , state] = useData<Row[] | null>("/schemas", null),
    [fields, edit] = useState<Row[]>([]),
    [index, pick] = useState(-1),
    [changed, dirty] = useState(false);
  const s = list?.[0];
  useEffect(() => {
    if (s) {
      edit(s.definition.fields);
      dirty(false);
    }
  }, [s]);
  useGuard(changed, save);
  if (!list) return <LoadState state={state} retry={reload} />;
  if (!s)
    return (
      <>
        <h1>Схема результатов работ</h1>
        <section>
          <h2>Схемы пока нет</h2>
          <p>
            Создайте черновик, добавьте показатели и опубликуйте версию для
            обработки.
          </p>
          <B
            tour="schema-create"
            main
            on={async () => {
              await api("/schemas", {});
              reload();
            }}
          >
            Создать черновик схемы
          </B>
        </section>
      </>
    );
  const path = "/schemas/" + s.id;
  function update(i: number, k: string, v: any) {
    report({});
    edit(fields.map((f, j) => (i === j ? { ...f, [k]: v } : f)));
    dirty(true);
  }
  const f = fields[index];
  function validate(publish: boolean) {
    for (let i = 0; i < fields.length; i++) {
      const row = fields[i],
        errors: Row = {};
      const code = row.field_id.trim();
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(code))
        errors.field_id =
          "Начните с латинской буквы. Допускаются цифры, дефис и подчёркивание, всего до 64 знаков.";
      else if (fields.slice(0, i).some((f) => f.field_id.trim() === code))
        errors.field_id = "Этот код уже занят. Задайте уникальный код.";
      if (!row.title.trim() || row.title.trim().length > 200)
        errors.title = "Введите название до 200 знаков.";
      if (!row.description.trim() || row.description.trim().length > 2000)
        errors.description =
          "Опишите, что учитывает показатель, до 2000 знаков.";
      if (!Number.isInteger(row.field_version) || row.field_version < 1)
        errors.field_version = "Укажите целое число от 1.";
      if (
        row.precision != null &&
        (!Number.isInteger(row.precision) ||
          row.precision < 0 ||
          row.precision > 9)
      )
        errors.precision = "Введите число знаков от 0 до 9.";
      if (publish) {
        const prior = list
          ?.slice(1)
          .flatMap((s) => s.definition.fields)
          .find((f) => f.field_id === code);
        if (prior) {
          const changed = [
            "description",
            "datatype",
            "unit",
            "precision",
            "minimum",
          ].some((k) => (prior[k] ?? null) !== (row[k] ?? null));
          const min = prior.field_version + Number(changed);
          if (row.field_version < min)
            errors.field_version = "Укажите версию смысла не ниже " + min + ".";
        }
        if (["integer", "number"].includes(row.datatype)) {
          if (!row.unit?.trim()) errors.unit = "Укажите единицу измерения.";
          if (
            row.precision == null ||
            (row.datatype === "integer" && row.precision !== 0)
          )
            errors.precision =
              row.datatype === "integer"
                ? "Для целого укажите 0."
                : "Укажите точность от 0 до 9.";
        } else
          for (const k of ["unit", "precision", "minimum"])
            if (row[k] != null && row[k] !== "")
              errors[k] = "Очистите это поле для выбранного типа.";
      }
      if (Object.keys(errors).length) {
        show(i, errors);
        return false;
      }
    }
    return true;
  }
  function show(i: number, errors: Row) {
    pick(i);
    report(errors);
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(".editor [aria-invalid=true]")
        ?.focus(),
    );
  }
  async function submit(publish: boolean) {
    if (!validate(publish)) return false;
    try {
      await api(
        path + (publish ? "/publish" : ""),
        publish ? {} : { fields },
        publish ? "POST" : "PATCH",
        s!.revision,
      );
      report({});
      dirty(false);
      reload();
      pick(-1);
      flash(
        publish
          ? "Версия опубликована и доступна оператору"
          : "Черновик схемы сохранён",
      );
      return true;
    } catch (error: any) {
      const k = Object.keys(error.field_errors || {})[0] || "";
      const i = fields.findIndex((f) => f.field_id === k);
      if (i >= 0) show(i, { field_id: error.message });
      else report({ general: error.message });
      throw error;
    }
  }
  function save() {
    return submit(false);
  }
  return (
    <>
      <h1>Схема результатов работ</h1>
      <p>Настройте показатели и правила проверки для отчётов этого проекта.</p>
      <Design
        fields={fields}
        apply={(values) => {
          report({});
          edit(values);
          pick(0);
          dirty(true);
        }}
      />
      <section>
        <div className="row">
          <h2>Черновик схемы S-01 / {s.version_no}</h2>
          <div className="end">
            <Tag s="draft" />
          </div>
        </div>
        <Table
          stacked
          cols="Показатель|Тип|Единица|Обязательность|Версия смысла|"
        >
          {fields.map((f, i) => (
            <tr key={i} className={i === index ? "active" : ""}>
              <td>
                <b>{f.title}</b>
                <br />
                <small>{f.field_id}</small>
              </td>
              <td>{types[f.datatype]}</td>
              <td>{f.unit || "—"}</td>
              <td>{f.required ? "Обязательно" : "Необязательно"}</td>
              <td>{f.field_version}</td>
              <td>
                <button
                  className="link"
                  onClick={() => {
                    report({});
                    pick(i);
                  }}
                >
                  Изменить
                </button>
              </td>
            </tr>
          ))}
        </Table>
        {f && (
          <div className="editor">
            {Object.entries({
              field_id: "Код",
              title: "Показатель",
              description: "Определение",
              field_version: "Версия смысла",
              unit: "Единица",
              precision: "Точность",
              minimum: "Минимум",
            }).map(([k, label]) => {
              const num = ["field_version", "precision", "minimum"].includes(k);
              return (
                <label key={k}>
                  {label}
                  <input
                    type={num ? "number" : "text"}
                    aria-invalid={!!problem[k]}
                    value={f[k] ?? ""}
                    onChange={(e) =>
                      update(
                        index,
                        k,
                        num
                          ? e.target.value === ""
                            ? null
                            : +e.target.value
                          : e.target.value,
                      )
                    }
                  />
                  {problem[k] && (
                    <span className="fieldError" role="alert">
                      {problem[k]}
                    </span>
                  )}
                </label>
              );
            })}
            <label>
              Тип
              <select
                value={f.datatype}
                onChange={(e) => update(index, "datatype", e.target.value)}
              >
                {Object.entries(types).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Обязательное
              <input
                type="checkbox"
                checked={f.required}
                onChange={() => update(index, "required", !f.required)}
              />
            </label>
            <B
              danger
              on={() => {
                edit(fields.filter((_, i) => i !== index));
                pick(-1);
                dirty(true);
              }}
            >
              Убрать поле
            </B>
            <B on={() => pick(-1)}>Готово</B>
          </div>
        )}
        <SchemaChanges fields={fields} previous={list[1]} />
        {problem.general && (
          <p role="alert" className="fieldError">
            {problem.general}
          </p>
        )}
        <div className="actions">
          <B
            tour="schema-add"
            disabled={fields.length >= 50}
            on={() => {
              pick(fields.length);
              dirty(true);
              edit([
                ...fields,
                {
                  field_id: "",
                  title: "",
                  description: "",
                  field_version: 1,
                  datatype: "string",
                  required: false,
                },
              ]);
            }}
          >
            Добавить показатель
          </B>
          <div className="end" />
          <B tour="schema-save" on={save} disabled={!changed}>
            Сохранить черновик схемы
          </B>
          <B
            tour="schema-publish"
            main
            disabled={changed || !fields.length}
            on={() => submit(true)}
          >
            Опубликовать версию
          </B>
        </div>
      </section>
      <div className="note">
        {changed
          ? "Сохраните изменения перед публикацией."
          : "Публикация закрепит определения. Для следующих изменений будет создан новый черновик схемы."}
      </div>
      {list.length > 1 && (
        <section>
          <h2>Опубликованные версии</h2>
          {list.slice(1).map((s) => (
            <details key={s.id}>
              <summary>
                S-01 / {s.version_no} ·{" "}
                {new Date(s.published_at).toLocaleString("ru")}
              </summary>
              {s.definition.fields.map((f: Row) => (
                <p key={f.field_id}>
                  {f.title} · {f.description}
                </p>
              ))}
            </details>
          ))}
        </section>
      )}
    </>
  );
}
function Jobs({ admin = false }: { admin?: boolean }) {
  const { api, q, go, page, sections, openJob } = useApi();
  const filter = q.get("filter") || "",
    job = q.get("job");
  const query = jobQuery(q);
  const [data, refresh, , state] = useData<Row[] | Row | null>(
    admin
      ? query.path
      : "/jobs?" +
          new URLSearchParams({
            filter: ["failed", "processing"].includes(filter) ? filter : "",
            ...(!admin && q.get("doc") ? { document: q.get("doc")! } : {}),
            ...(job ? { job } : {}),
          }),
    null,
    true,
  );
  const result = data && !Array.isArray(data) ? data : null;
  const rows: Row[] = Array.isArray(data) ? data : result?.items || [];
  return (
    <>
      <section className={admin ? "admin-jobs" : undefined}>
        <div className="row">
          <h2>Задания обработки</h2>
          {!admin && <small>Последние 100 по заданным условиям</small>}
          {!admin && (filter || job) && <B on={() => go(page)}>Все задания</B>}
        </div>
        {admin && <JobFilters data={result} error={query.error} />}
        <LoadState
          state={state}
          retry={refresh}
          empty={!rows.length && !(admin && query.error)}
          filtered={admin ? query.filtered : !!filter || !!job}
          message="Заданий пока нет."
        />
        <Table
          stacked
          cols="Задание|Операция|Попытка|Порции|Состояние|Подробности"
        >
          {rows.map((j) => (
            <tr key={j.id}>
              <td>
                {j.title && sections.includes("documents") ? (
                  <button
                    className="link"
                    onClick={() =>
                      go(
                        "documents?doc=" +
                          j.document_version_id +
                          (j.kind === "extraction" ? "&job=" + j.id : ""),
                      )
                    }
                  >
                    {j.title}
                  </button>
                ) : (
                  j.title
                )}
                <div>
                  <button
                    className="link task-open"
                    aria-label={"Открыть задание " + short(j.id)}
                    onClick={() => openJob(j.id)}
                  >
                    Открыть {short(j.id)} →
                  </button>
                </div>
                {admin && (
                  <time dateTime={j.created_at}>
                    {new Date(j.created_at).toLocaleString("ru-RU")}
                  </time>
                )}
              </td>
              <td>
                {labels[j.kind]}
                {j.kind === "extraction" && (
                  <div className="muted">
                    {j.mode === "demo" ? "Демо" : j.model}
                  </div>
                )}
              </td>
              <td>{j.attempt_no}</td>
              <td>{j.total ? j.done + " / " + j.total : "—"}</td>
              <td>
                <Tag s={j.status} />
              </td>
              <td>
                {j.kind === "extraction" && j.status === "succeeded" && (
                  <ExtractionStatus result={j.result} />
                )}
                {j.status === "failed" && <div>{failure(j.result)}</div>}
                <details>
                  <summary>{j.result?.code || "История попыток"}</summary>
                  {admin && (
                    <div>
                      Задание · <code>{j.id}</code>
                    </div>
                  )}
                  <small>Обращение · {j.trace_id}</small>
                  {j.attempts?.map((a: Row) => (
                    <p key={a.attempt_no}>
                      {a.attempt_no} · {labels[a.status]} {a.error?.code}
                    </p>
                  ))}
                  {j.result?.unresolved?.length > 0 && (
                    <pre>{JSON.stringify(j.result.unresolved, null, 2)}</pre>
                  )}
                </details>
                {admin && j.can_retry && (
                  <B
                    on={async () => {
                      await api("/jobs/" + j.id + "/retry", {});
                      refresh();
                    }}
                  >
                    Повторить задание
                  </B>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  );
}
export function Documents({ models }: { models: string[] }) {
  const { api, q, go } = useApi();
  const [model, choose] = useState(models[0]);
  const [examples, withExamples] = useState(true);
  const [all, refresh, , docState] = useData<Row[]>("/documents", [], true),
    [schemas, retrySchema, , schemaState] = useData<Row[] | null>(
      "/schemas",
      null,
    ),
    [sid, scheme] = useState(""),
    [arch, toggle] = useState(false),
    [filename, setFilename] = useState(""),
    [month, period] = useState("2026-09"),
    [changed, dirty] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<Row>({});
  const [card, selectCard] = useState("");
  const [newDoc, remember] = useState("");
  const jobsFirst =
    !q.has("doc") &&
    (q.has("job") || ["failed", "processing"].includes(q.get("filter") || ""));
  function inline(k: string) {
    return (
      error[k] && (
        <span role="alert" className="fieldError">
          {error[k]}
        </span>
      )
    );
  }
  const docs =
    q.get("filter") === "pending" ? all.filter((d) => d.pending) : all;
  const item = all.find((d) => d.id === q.get("doc")),
    published = (schemas || []).filter((s) => s.status === "published");
  const cardUnavailable =
    !arch &&
    (!!docState.error ||
      docState.loading ||
      (!!card && !all.some((v) => v.document_id === card)));
  async function register(leaving = false) {
    if (cardUnavailable) return false;
    setError({});
    if (!form.current?.checkValidity()) {
      const invalid: Row = {};
      const el = form.current;
      if (el?.querySelector("[name=file]:invalid"))
        invalid.file = "Выберите оригинал DOCX или PDF до 25 МиБ.";
      if (el?.querySelector("[name=external_id]:invalid"))
        invalid.external_id = "Укажите номер в архиве.";
      if (el?.querySelector("[name=external_version]:invalid"))
        invalid.external_version = "Укажите версию в архиве.";
      if (el?.querySelector("[aria-label=Год]:invalid"))
        invalid.period = "Введите четырёхзначный год.";
      setError(invalid);
      el?.querySelector<HTMLElement>("input:invalid, select:invalid")?.focus();
      return false;
    }
    const fd = new FormData(form.current);
    const file = fd.get("file");
    if (
      file instanceof File &&
      (!/\.(docx|pdf)$/i.test(file.name) ||
        !file.size ||
        file.size > 25 * 1024 * 1024)
    ) {
      setError({ file: "Выберите непустой DOCX или PDF размером до 25 МиБ." });
      return false;
    }
    if (!fd.get("document_id")) fd.delete("document_id");
    try {
      if (arch) {
        const task = await api("/imports", Object.fromEntries(fd));
        if (!leaving) go("documents?task=" + task.job_id, false, true);
        flash("Задание импорта создано");
      } else {
        const r = await api("/documents", fd);
        if (!leaving) {
          remember(r.document_version_id);
          go("documents?doc=" + r.document_version_id, false, true);
        }
        flash("Файл зарегистрирован. Извлечение ещё не запущено.");
      }
    } catch (err: any) {
      const issues: Row = {};
      for (const [key, value] of Object.entries(err.field_errors || {})) {
        const k = key.split(".").pop()!;
        issues[k] = ["external_id", "external_version"].includes(k)
          ? "До 64 знаков. Используйте латинские буквы, цифры, дефис или подчёркивание. Номер начинайте с буквы."
          : value;
      }
      if (!Object.keys(issues).length)
        issues[arch ? "external_id" : "file"] = err.message;
      setError(issues);
      throw err;
    }
    dirty(false);
    form.current?.reset();
    refresh();
    return true;
  }
  useGuard(changed, () => register(true));
  return (
    <>
      {!q.has("doc") && (
        <>
          <h1>Документы</h1>
          <p>
            Сохраните оригинал, выберите версию схемы и запустите извлечение.
          </p>
          <section>
            <h2>{arch ? "Импорт из архива" : "Регистрация отчёта"}</h2>
            <form
              className="upload-form"
              noValidate
              ref={form}
              onReset={() => {
                setFilename("");
                selectCard("");
                setError({});
              }}
              onChange={(event) => {
                setError({});
                const target = event.target;
                if (
                  target instanceof HTMLInputElement &&
                  target.type === "file" &&
                  !target.files?.length &&
                  !filename
                )
                  return;
                dirty(true);
              }}
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await register();
                } catch (e) {
                  fail(e as Error);
                }
              }}
            >
              <div className="upload-fields" key={arch ? "archive" : "file"}>
                {arch ? (
                  <>
                    <label>
                      Номер в архиве
                      <input name="external_id" required />
                      {inline("external_id")}
                    </label>
                    <label>
                      Версия
                      <input name="external_version" required />
                      {inline("external_version")}
                    </label>
                  </>
                ) : (
                  <>
                    <label className="grow">
                      Файл DOCX или PDF до 25 МиБ
                      <span className="file-picker">
                        <span>Выбрать файл</span>
                        <span aria-live="polite" title={filename}>
                          {filename || "Файл не выбран"}
                        </span>
                        <input
                          required
                          name="file"
                          type="file"
                          title={filename || "Выбрать файл"}
                          accept=".docx,.pdf"
                          aria-label="Выбрать файл DOCX или PDF до 25 МиБ"
                          onChange={(e) =>
                            setFilename(e.target.files?.[0]?.name || "")
                          }
                        />
                      </span>
                      {inline("file")}
                    </label>
                    <label className="grow">
                      Карточка
                      <select
                        name="document_id"
                        disabled={docState.loading || !!docState.error}
                        value={card}
                        onChange={(event) => selectCard(event.target.value)}
                      >
                        {card && cardUnavailable && (
                          <option value={card}>
                            Выбранная карточка недоступна
                          </option>
                        )}
                        <option value="">Новый документ</option>
                        {all
                          .filter((d) => d.version_no === 1)
                          .map((d) => (
                            <option key={d.id} value={d.document_id}>
                              {d.title} · {short(d.document_id)}
                            </option>
                          ))}
                      </select>
                      {inline("document_id")}
                      {card && cardUnavailable && (
                        <span className="fieldError">
                          Проверьте доступность выбранной карточки.
                        </span>
                      )}
                    </label>
                  </>
                )}
                <div>
                  <PeriodInput value={month} change={period} />
                  {inline("period")}
                </div>
              </div>
              <div className="upload-actions">
                <button className="submit" disabled={cardUnavailable}>
                  {arch ? "Создать импорт" : "Зарегистрировать файл"}
                </button>
                <B disabled={changed} on={() => toggle(!arch)}>
                  {arch ? "Вернуться к загрузке" : "Получить из архива"}
                </B>
                {changed && (
                  <B
                    on={() => {
                      form.current?.reset();
                      dirty(false);
                    }}
                  >
                    Очистить форму
                  </B>
                )}
              </div>
            </form>
          </section>
        </>
      )}
      {jobsFirst && <Jobs />}
      <LoadState state={docState} retry={refresh} />
      <LoadState state={schemaState} retry={retrySchema} />
      {schemas && !published.length && (
        <div className="note">
          Опубликованной схемы нет. Попросите аналитика опубликовать её.
          Регистрация отчёта доступна уже сейчас.
        </div>
      )}
      {!docState.error &&
        !docState.loading &&
        (!q.has("doc") ? (
          <ReportList docs={docs} filtered={q.get("filter") === "pending"} />
        ) : item ? (
          <ReportCard
            key={item.id + q.get("job")}
            item={item}
            versions={all.filter((d) => d.document_id === item.document_id)}
            runId={q.get("job") || ""}
          >
            <section className="launch">
              <div className="row launch-heading">
                <h2>
                  Условия извлечения{" "}
                  {models.length > 0 && <span className="tag">LiteLLM</span>}
                </h2>
                {models.length > 0 && (
                  <label className="example-option">
                    <input
                      type="checkbox"
                      checked={examples}
                      onChange={(e) => withExamples(e.target.checked)}
                    />
                    Использовать одобренные примеры
                  </label>
                )}
              </div>
              <div className="extraction-fields">
                <label className="grow">
                  Опубликованная схема
                  <select
                    value={sid || published[0]?.id || ""}
                    onChange={(e) => scheme(e.target.value)}
                  >
                    {published.map((s) => (
                      <option key={s.id} value={s.id}>
                        S-01 / версия {s.version_no}
                      </option>
                    ))}
                  </select>
                </label>
                <ModelSelect models={models} value={model} change={choose} />
              </div>
              {models.length > 0 && (
                <p>
                  При запуске текст отчёта и описание полей получит выбранная
                  модель через LiteLLM. Можно использовать названия или коды
                  работы и исполнителя из справочника проекта.
                </p>
              )}
              <div className="actions">
                <span>
                  {item.title} · № {item.version_no}
                </span>
                <div className="end" />
                <B
                  main
                  disabled={!item || !published.length}
                  on={async () => {
                    const job = await api("/jobs", {
                      document_version_id: item!.id,
                      examples,
                      model,
                      schema_version_id: sid || published[0].id,
                    });
                    refresh();
                    const next = new URLSearchParams(q);
                    next.set("job", job.job_id);
                    next.delete("filter");
                    go("documents?" + next);
                    flash("Задание извлечения создано");
                  }}
                >
                  Запустить извлечение
                </B>
              </div>
            </section>
          </ReportCard>
        ) : newDoc === q.get("doc") ? (
          <p role="status">Открываем зарегистрированную версию…</p>
        ) : (
          <div className="note">
            Версия не найдена в проекте.{" "}
            <B on={() => go("documents")}>Все документы</B>
          </div>
        ))}
      {!jobsFirst && <Jobs />}
      <ReportHelp />
    </>
  );
}
export function Admin({
  userId,
  projectName,
}: {
  userId: string;
  projectName: string;
}) {
  const { api, go, q } = useApi();
  const tabs = ["Задания", "Роли", "Подключения", "Аудит"],
    keys = ["jobs", "roles", "probes", "audit"];
  const tab = tabs[keys.indexOf(q.get("tab") || "jobs")] || tabs[0],
    [result, save] = useState<Row>({});
  return (
    <>
      <h1>Управление системой</h1>
      <p>Задания, доступ сотрудников, подключения и журнал событий проекта.</p>
      <div
        className="actions tabs admin-tabs"
        role="group"
        aria-label="Раздел управления"
      >
        {tabs.map((x) => (
          <B
            key={x}
            tour={"tab-" + keys[tabs.indexOf(x)]}
            selected={tab === x}
            on={() => go("admin?tab=" + keys[tabs.indexOf(x)])}
          >
            {x}
          </B>
        ))}
      </div>
      {tab === "Задания" ? (
        <>
          <DeliveryTasks />
          <Jobs admin />
        </>
      ) : tab === "Аудит" ? (
        <Journal />
      ) : tab === "Роли" ? (
        <AccessPanel userId={userId} projectName={projectName} />
      ) : (
        <>
          <AssistantSettings />
          <section>
            <h2>Подключения стенда</h2>
            {Object.entries({
              database: "PostgreSQL",
              rabbit: "RabbitMQ",
              files: "Garage",
            }).map(([k, v]) => (
              <div className="probe field" key={k}>
                <strong>{v}</strong>
                <span role="status">
                  {result[k] && "Доступно · " + result[k].ms + " мс"}
                </span>
                <B
                  on={async () => {
                    const response = await api(
                      "/integrations/" + k + "/test",
                      {},
                    );
                    save((prev) => ({ ...prev, [k]: response }));
                  }}
                >
                  Проверить
                </B>
              </div>
            ))}
          </section>
        </>
      )}
    </>
  );
}
