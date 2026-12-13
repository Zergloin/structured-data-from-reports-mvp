import { Advisor, ExampleApproval, PastProposals } from "./proposals";
import { useSubject } from "./assistant";
import { Missing } from "./matching";
import { CatalogErrors } from "./project";
import "./review.css";
import { formatPeriod, PeriodInput } from "./period";
import { Name, Filters, useCatalog } from "./project";
import { useEffect, useRef, useState } from "react";
import {
  LoadState,
  useApi,
  useGuard,
  B,
  Row,
  Tag,
  Table,
  short,
  ModelSelect,
  useData,
  flash,
} from "./core";
const WAIT = "awaiting_review";
function matching(rows: Row[], q: URLSearchParams) {
  return rows.filter(
    (d) =>
      (!q.has("work") || d.entity_key.work_item_id === q.get("work")) &&
      (!q.has("performer") ||
        d.entity_key.performer_id === q.get("performer")) &&
      (!q.has("period") || d.entity_key.period === q.get("period")) &&
      (!q.has("doc") || d.document_version_id === q.get("doc")) &&
      (!q.has("job") || d.job_id === q.get("job")),
  );
}

function switchState(q: URLSearchParams, status: string) {
  const next = new URLSearchParams(q);
  next.set("state", status);
  return "review?" + next;
}

function Queue({ works, people }: { works: Row[]; people: Row[] }) {
  const { q, go, sections } = useApi();
  const [rows, reload, , state] = useData<Row[]>("/drafts", [], true);
  const filtered = matching(rows, q);
  const status = q.get("state") ?? WAIT;
  const awaiting = filtered.filter((d) => d.review_status === WAIT);
  const done = filtered.filter((d) => d.review_status !== WAIT);
  const list =
    status === WAIT
      ? awaiting
      : status === "completed"
        ? done
        : !status || status === "all"
          ? [...awaiting, ...done]
          : filtered.filter((d) => d.review_status === status);
  const context = rows.find((d) =>
    q.has("job")
      ? d.job_id === q.get("job")
      : d.document_version_id === q.get("doc"),
  );
  const tabs = [
    [WAIT, "Требуют проверки", awaiting.length],
    ["completed", "Завершённые", done.length],
    ["all", "Все", filtered.length],
  ] as const;
  const complete = ["completed", "confirmed", "rejected"].includes(status);
  return (
    <>
      <h1>Проверка черновиков</h1>
      <Missing />
      <section className="queue">
        <div className="row review-tabs" role="group" aria-label="Очередь">
          {tabs.map(([k, label, count]) => (
            <B
              key={k}
              selected={k === "completed" ? complete : (status || "all") === k}
              on={() => go(switchState(q, k))}
            >
              {label}
              {!state.loading && !state.error ? " · " + count : ""}
            </B>
          ))}
          {complete && (
            <label className="end">
              Решение
              <select
                value={status}
                onChange={(e) => go(switchState(q, e.target.value))}
              >
                <option value="completed">Все решения</option>
                <option value="confirmed">Принято</option>
                <option value="rejected">Отклонено</option>
              </select>
            </label>
          )}
        </div>
        {(q.has("doc") || q.has("job")) && (
          <div className="row review-context">
            {q.has("job") ? "Задание " + short(q.get("job") || "") : "Документ"}{" "}
            ·{" "}
            {context
              ? context.title + " · версия " + context.document_no
              : short(q.get("doc") || "")}
            {context && sections.includes("documents") && (
              <button
                className="link"
                onClick={() =>
                  go(
                    "documents?doc=" +
                      context.document_version_id +
                      (q.has("job") ? "&job=" + context.job_id : ""),
                  )
                }
              >
                К документу
              </button>
            )}
            <button
              className="link end"
              onClick={() => {
                const params = new URLSearchParams(q);
                params.delete("doc");
                params.delete("job");
                go("review?" + params);
              }}
            >
              Все документы
            </button>
          </div>
        )}
        <Filters works={works} people={people} />
        <LoadState
          state={state}
          retry={reload}
          empty={!list.length}
          filtered={["doc", "job", "work", "performer", "period"].some((k) =>
            q.has(k),
          )}
          message={
            status === WAIT
              ? "Нет черновиков, требующих проверки."
              : complete
                ? "Нет завершённых решений по этим условиям."
                : "Черновиков пока нет."
          }
        />
        {!state.loading && !state.error && !!list.length && (
          <Table
            stacked
            cols="Документ и черновик|Месяц|Работа|Исполнитель|Проверено полей|Состояние|"
          >
            {list.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.title}</b>
                  <div className="muted">
                    Версия {d.document_no} · Схема {d.schema_no}
                  </div>
                  <div className="muted">
                    DR-{short(d.id)} · ред. {d.revision} ·{" "}
                    {d.mode === "demo" ? "Демо" : d.model}
                  </div>
                </td>
                <td>{formatPeriod(d.entity_key.period)}</td>
                <td>
                  <Name rows={works} id={d.entity_key.work_item_id} />
                </td>
                <td>
                  <Name rows={people} id={d.entity_key.performer_id} />
                </td>
                <td>
                  <div className="review-progress">
                    {d.checked} из {d.total}
                    <progress
                      aria-label="Проверено полей"
                      value={d.checked}
                      max={d.total}
                    />
                  </div>
                </td>
                <td>
                  <Tag s={d.review_status} />
                </td>
                <td>
                  <button
                    className="link"
                    onClick={() => go("review/" + d.id + "?" + q)}
                  >
                    Открыть черновик
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}

export function Review({ models }: { models: string[] }) {
  const { id, go, q } = useApi();
  const catalog = useCatalog();
  const { works, people } = catalog;
  return (
    <>
      <CatalogErrors catalog={catalog} />
      {id ? (
        <Editor
          key={id}
          id={id}
          works={works}
          people={people}
          models={models}
          close={() => go("review?" + q)}
        />
      ) : (
        <Queue works={works} people={people} />
      )}
    </>
  );
}

function Completion({ id }: { id: string }) {
  const { go, q, sections } = useApi();
  const [rows, reload, , state] = useData<Row[]>("/drafts", [], true);
  const current = rows.find((d) => d.id === id);
  const candidates = matching(rows, q);
  const offset = candidates.findIndex((d) => d.id === id) + 1;
  const next = [
    ...candidates.slice(offset),
    ...candidates.slice(0, offset),
  ].find((d) => d.id !== id && d.review_status === WAIT);
  return (
    <div className="review-end row">
      <LoadState state={state} retry={reload} />
      {current?.version_no && (
        <p>
          Версия № {current.version_no} · {current.accepted_login} ·{" "}
          {new Date(current.accepted_at).toLocaleString("ru")}
        </p>
      )}
      {sections.includes("records") && current?.record_id && (
        <button
          className="link"
          onClick={() =>
            go(
              "records?history=" +
                current.record_id +
                "&version=" +
                current.record_version_id,
            )
          }
        >
          История результата
        </button>
      )}
      <div className="end" />
      {!state.loading &&
        !state.error &&
        (next ? (
          <B
            main
            on={() => {
              const params = new URLSearchParams(q);
              if (
                ["completed", "confirmed", "rejected"].includes(
                  params.get("state") || "",
                )
              )
                params.set("state", WAIT);
              go("review/" + next.id + "?" + params);
            }}
          >
            Следующий черновик
          </B>
        ) : (
          <p>В этой выборке больше нет черновиков для проверки.</p>
        ))}
    </div>
  );
}

function display(v: unknown) {
  return v == null
    ? "нет данных"
    : typeof v === "boolean"
      ? v
        ? "да"
        : "нет"
      : String(v);
}

function invalid(f: Row, v: string) {
  if (v === "") return "";
  if (f.datatype === "date") {
    const dt = new Date(v);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      !Number.isFinite(dt.valueOf()) ||
      dt.toISOString().slice(0, 10) !== v
    )
      return "Укажите существующую дату в формате ГГГГ-ММ-ДД.";
  }
  if (f.datatype === "string" && !v.trim())
    return "Введите текст или очистите поле.";
  if (["number", "integer"].includes(f.datatype)) {
    const n = Number(v.replace(",", "."));
    if (
      !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(v.trim()) ||
      !Number.isFinite(n)
    )
      return "Введите число. Для дробной части используйте точку или запятую.";
    if (f.datatype === "integer" && !Number.isInteger(n))
      return "Введите целое число.";
    if (f.minimum != null && n < f.minimum)
      return "Укажите число не меньше " + f.minimum + ".";
    const [base, exp = "0"] = String(n).split("e");
    if (
      f.precision != null &&
      (base.split(".")[1] || "").length - Number(exp) > f.precision
    )
      return "Допустимо знаков после запятой — " + f.precision + ".";
  }
  return "";
}
function Editor({
  works,
  people,
  id,
  close,
  models,
}: {
  works: Row[];
  people: Row[];
  id: string;
  close: () => void;
  models: string[];
}) {
  const { api, download, project, sections, go, openJob } = useApi();
  const paper = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLElement>(null);
  const [lastAnswer, answered] = useState("");
  const [model, choose] = useState(models[0]);
  const path = "/drafts/" + id;
  const [sending, sendState] = useState(false);
  const [errors, show] = useState<Row>({});
  const [saved, reload, setSaved, draftState] = useData<Row | null>(path, null);
  const [local, set] = useState<Row>(),
    [field, pick] = useState(""),
    [reason, explain] = useState(""),
    [newer, conflict] = useState<Row>(),
    [fid, select] = useState(""),
    [texts, change] = useState<Row>({});
  const [schemes, refreshSchemes, , schemeState] = useData("/schemas"),
    [sid, scheme] = useState("");
  useSubject(
    saved
      ? {
          document_id: saved.document_version_id,
          title: saved.title,
          version: saved.document_no,
          draft_id: id,
          field_id: field,
          field: saved.definition.fields.find((f: Row) => f.field_id === field)
            ?.title,
        }
      : {},
  );
  function apply(next: Row) {
    const k = field || next.definition.fields[0].field_id;
    set(next);
    show({});
    pick(k);
    select(next.sources[k]?.fragment_id || fid || next.fragments[0].id);
    change(
      Object.fromEntries(
        Object.entries(next.values).map(([k, v]) => [k, String(v ?? "")]),
      ),
    );
    conflict(undefined);
    explain("");
  }
  useEffect(() => {
    if (saved && !local) apply(saved);
  }, [saved, local]);
  const doc = "/documents/" + saved?.document_version_id;
  const [fr, refreshFragment, , fragmentState] = useData<Row | null>(
    fid && saved ? doc + "/fragments/" + fid : "",
    null,
  );
  useGuard(!!saved && !!local && (saved !== local || !!reason), async () => {
    if (!reason.trim() || saved === local || newer) {
      flash("Укажите основание и завершите правку перед сохранением", true);
      return false;
    }
    return save();
  });
  useEffect(() => {
    const el = paper.current;
    if (!el) return;
    const mark = el.querySelector("mark");
    el.scrollTop = mark ? Math.max(0, mark.offsetTop - el.clientHeight / 3) : 0;
  }, [field, fr, fid, local?.sources[field]?.quote]);
  if (!saved) return <LoadState state={draftState} retry={reload} />;
  if (!local) return <p>Открытие черновика…</p>;
  const d = local,
    fields: Row[] = saved.definition.fields;
  const locked = saved.review_status !== "awaiting_review";
  const dirty = local !== saved;
  const key = d.entity_key;
  const work = works.find((w) => w.id === key.work_item_id);
  const person = people.find((p) => p.id === key.performer_id);
  const keyChanged = Object.keys(key).some(
    (k) => key[k] !== saved.entity_key[k],
  );
  const edited = (k: string) =>
    keyChanged ||
    texts[k] !== String(saved.values[k] ?? "") ||
    JSON.stringify(d.sources[k]) !== JSON.stringify(saved.sources[k]);
  function issue(f: Row) {
    const k = f.field_id;
    const decision = edited(k) ? null : d.decisions[k]?.decision;
    if (texts[k] === "") {
      if (d.candidates.some((c: Row) => c.field_id === k))
        return "разрешите конфликт кандидатов";
      if (f.required) return "заполните обязательное поле";
      if (decision === "missing_verified") return "";
      return "подтвердите отсутствие или укажите значение";
    }
    if (!d.sources[k]?.quote) return "укажите основание";
    if (decision === "unsupported")
      return "значение отклонено, нужна повторная сверка";
    return decision === "supported" ? "" : "подтвердите значение";
  }
  const pending = fields.filter((f) => issue(f));
  const long = fields.length > 2;
  const keyError =
    errors.entity_key ||
    (works.length && !work?.active
      ? "Выберите действующую работу из справочника проекта."
      : "") ||
    (people.length && !person?.active
      ? "Укажите код допущенного исполнителя проекта."
      : "");
  const blockers = [
    ...(newer ? ["Разрешите конфликт редакций."] : []),
    ...(dirty
      ? [
          reason.trim()
            ? "Сохраните изменения."
            : "Укажите причину и сохраните изменения.",
        ]
      : []),
    ...(key.project_id !== project ? ["Проект не совпадает."] : []),
    ...(works.length && !work?.active ? ["Выберите действующую работу."] : []),
    ...(people.length && !person?.active
      ? ["Проверьте допуск исполнителя."]
      : []),
    ...pending
      .slice(0, long ? 1 : 2)
      .map((f) => f.title + " — " + issue(f) + "."),
    ...(long && pending.length > 1
      ? ["Ещё полей — " + (pending.length - 1) + "."]
      : []),
  ];
  const src = d.sources[field],
    text = fr?.id === fid ? fr?.text || "" : "",
    quote = src?.fragment_id === fid ? src.quote || "" : "",
    pos = quote ? text.indexOf(quote) : -1,
    whole = !!quote && text.trim() === quote.trim(),
    precise = pos >= 0 && !whole && pos === text.lastIndexOf(quote),
    hint = !src?.fragment_id
      ? "Основание не указано"
      : src.fragment_id !== fid
        ? "Открыт другой фрагмент"
        : !text
          ? fragmentState.error
            ? "Фрагмент недоступен"
            : "Загрузка…"
          : whole
            ? "Основание — весь фрагмент"
            : precise
              ? "Точная цитата"
              : pos >= 0
                ? "Цитата встречается несколько раз"
                : "Без точной цитаты";
  function focus(k: string) {
    pick(k);
    select(d.sources[k]?.fragment_id || fid);
  }
  function update(k: string, value: string, evidence?: Row) {
    show({});
    change({ ...texts, [k]: value });
    const source =
      value === ""
        ? null
        : evidence ||
          d.sources[k] ||
          (fr?.id === fid ? { fragment_id: fid, quote: text } : null);
    set({ ...d, sources: { ...d.sources, [k]: source } });
  }
  async function send(suffix: string, body: Row) {
    sendState(true);
    show({});
    try {
      const result = await api(
        path + suffix,
        body,
        suffix ? "POST" : "PATCH",
        saved!.revision,
      );
      const next = await api(path);
      setSaved(next);
      apply(next);
      flash(
        !suffix
          ? "Черновик сохранён · редакция " + result.revision
          : suffix === "/confirm"
            ? "Запись принята в реестр"
            : suffix === "/reject"
              ? "Черновик отклонён"
              : "Решение сохранено",
      );
    } catch (e: any) {
      if (e.status === 409) {
        conflict(await api(path));
        return false;
      }
      if (e.status === 422) {
        const messages: Row = {};
        for (const [path, msg] of Object.entries(e.field_errors || {})) {
          let [key, field] = path.replace(/^body\./, "").split(".");
          if ((key === "sources" || key === "values") && field) key = field;
          messages[key] = path.includes(".quote")
            ? "Выберите точную цитату не длиннее 2000 символов."
            : msg;
        }
        show(messages);
        const bad = fields.find((f) => messages[f.field_id]);
        if (bad) setTimeout(() => jump(bad.field_id), 0);
      }
      throw e;
    } finally {
      sendState(false);
    }
  }
  function jump(k: string) {
    const target = document.getElementById("indicator-" + k);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    focus(k);
  }
  function save() {
    const values: Row = {};
    for (const f of fields) {
      const v = texts[f.field_id];
      if (invalid(f, v)) {
        jump(f.field_id);
        return false;
      }
      if (v === "") values[f.field_id] = null;
      else if (["integer", "number"].includes(f.datatype)) {
        values[f.field_id] = Number(v.replace(",", "."));
      } else values[f.field_id] = f.datatype === "boolean" ? v === "true" : v;
    }
    return send("", {
      values,
      sources: d.sources,
      entity_key: d.entity_key,
      reason,
    });
  }
  function merge() {
    const next = {
      ...newer!,
      entity_key: { ...newer!.entity_key },
      sources: { ...newer!.sources },
    };
    const t: Row = {};
    for (const k of Object.keys(saved!.values)) {
      const changed =
        texts[k] !== String(saved!.values[k] ?? "") ||
        JSON.stringify(d.sources[k]) !== JSON.stringify(saved!.sources[k]);
      t[k] = changed ? texts[k] : String(newer!.values[k] ?? "");
      if (changed) next.sources[k] = d.sources[k];
    }
    for (const k of Object.keys(d.entity_key))
      if (d.entity_key[k] !== saved!.entity_key[k])
        next.entity_key[k] = d.entity_key[k];
    setSaved(newer!);
    set(next);
    change(t);
    conflict(undefined);
  }
  return (
    <div
      className={"review-editor" + (long ? " long-review" : "")}
      aria-busy={sending}
      inert={sending}
    >
      <div className="row">
        <h1>
          Проверка черновика <span className="draft-code">DR-{short(id)}</span>
        </h1>
        <Tag s={dirty ? "Не сохранено" : saved.review_status} />
        <button className="link end" onClick={close}>
          К списку черновиков
        </button>
      </div>
      <p>
        {work?.name || key.work_item_id} · {person?.name || key.performer_id} ·{" "}
        {formatPeriod(key.period)} · {key.project_id}　/　Редакция{" "}
        {saved.revision} · {saved.mode === "demo" ? "Демо" : saved.model}
      </p>
      {locked && <Completion id={id} />}
      {newer && (
        <div className="danger">
          <b>Конфликт редакций · ввод сохранён</b>
          <p>
            На сервере редакция {newer.revision} ·{" "}
            {Object.entries(newer.values)
              .map(([k, v]) => k + " = " + (v ?? "нет"))
              .join(", ")}
          </p>
          <div className="actions">
            <B
              on={() => {
                setSaved(newer);
                apply(newer);
              }}
            >
              Загрузить актуальную
            </B>
            <B
              main
              disabled={newer.review_status !== "awaiting_review"}
              on={merge}
            >
              Перенести мою правку
            </B>
          </div>
        </div>
      )}
      <div className="split">
        <section className="source" ref={source} tabIndex={-1}>
          <h2>Фрагмент первоисточника</h2>
          <p>
            {saved.title} · версия {saved.document_no} ·{" "}
            {short(saved.document_version_id)}{" "}
            <button className="link" onClick={() => openJob(saved.job_id)}>
              К заданию
            </button>
            {sections.includes("documents") && (
              <button
                className="link"
                onClick={() =>
                  go(
                    "documents?doc=" +
                      saved.document_version_id +
                      "&job=" +
                      saved.job_id,
                  )
                }
              >
                К документу
              </button>
            )}
          </p>
          <label>
            Место в документе
            <select value={fid} onChange={(e) => select(e.target.value)}>
              {saved.fragments.map((f: Row) => (
                <option key={f.id} value={f.id}>
                  Фрагмент {f.ordinal + 1} ·{" "}
                  {f.locator.path || "стр. " + f.locator.page}
                </option>
              ))}
            </select>
          </label>
          <div className="source-caption" aria-live="polite">
            <b>{fields.find((f) => f.field_id === field)?.title}</b>
            <span>{hint}</span>
            {src?.fragment_id && src.fragment_id !== fid && (
              <button className="link" onClick={() => focus(field)}>
                К основанию
              </button>
            )}
          </div>
          <LoadState state={fragmentState} retry={refreshFragment} />
          <div className="paper" ref={paper} tabIndex={0}>
            {!precise ? (
              text
            ) : (
              <>
                {text.slice(0, pos)}
                <mark>{quote}</mark>
                {text.slice(pos + quote.length)}
              </>
            )}
          </div>
          <div className="row">
            <B on={() => download(doc + "/file", saved.title)}>
              Открыть оригинал
            </B>
            <B
              disabled={locked || !text || !texts[field]}
              on={() =>
                update(field, texts[field], { fragment_id: fid, quote: text })
              }
            >
              Использовать фрагмент
            </B>
          </div>
          {keyError && (
            <p role="alert" className="fieldError">
              {keyError} Проверьте предметный ключ.
            </p>
          )}
          {saved.candidates.some(
            (c: Row) => c.field_id === field && c.matching,
          ) && (
            <details className="ai-tools">
              <summary>Как определены работа и исполнитель</summary>
              {saved.candidates
                .filter((c: Row) => c.field_id === field && c.matching)
                .map((c: Row, i: number) => (
                  <div className="ai-source" key={i}>
                    {["work", "person"].map((k) => {
                      const m = c.matching[k],
                        id =
                          c.entity_key[
                            k === "work" ? "work_item_id" : "performer_id"
                          ];
                      const name = m.options.find(
                        (t: Row) => t.id === id,
                      )?.name;
                      return (
                        <div key={k}>
                          <b className="match-name">
                            {k === "work" ? "Работа" : "Исполнитель"}
                          </b>
                          {m.mention
                            ? "«" + m.mention + "»"
                            : "Нет точного упоминания"}{" "}
                          → {name && name + " · "}
                          {id}
                          {c.original_key && " · выбрал эксперт"}
                          {m.context && <blockquote>{m.context}</blockquote>}
                        </div>
                      );
                    })}
                  </div>
                ))}
            </details>
          )}
          <details>
            <summary>Предметный ключ</summary>
            {Object.entries({
              period: "Месяц",
              work_item_id: "Работа",
              performer_id: "Исполнитель",
            }).map(([k, label]) =>
              k === "period" ? (
                locked ? (
                  <p key={k}>{formatPeriod(key.period)}</p>
                ) : (
                  <PeriodInput
                    key={k}
                    value={key.period}
                    change={(period) =>
                      set({ ...d, entity_key: { ...key, period } })
                    }
                  />
                )
              ) : (
                <label key={k}>
                  {label}
                  <input
                    disabled={locked}
                    value={d.entity_key[k]}
                    onChange={(e) => {
                      show({});
                      set({
                        ...d,
                        entity_key: { ...key, [k]: e.target.value },
                      });
                    }}
                  />
                </label>
              ),
            )}
          </details>
        </section>
        <section>
          <div className="row review-count">
            <h2>Решения по полям</h2>
            <span className="end" aria-live="polite">
              Проверено {fields.length - pending.length} из {fields.length}
            </span>
            <progress
              aria-label="Прогресс проверки"
              max={fields.length}
              value={fields.length - pending.length}
            />
          </div>
          {!locked && field && (
            <Advisor
              key={field}
              answered={answered}
              d={saved}
              field={fields.find((f) => f.field_id === field)!}
              fragment={fid}
              dirty={dirty || !!newer}
              apply={(v) => {
                select(v.basis.fragment_id);
                update(field, String(v.value), {
                  fragment_id: v.basis.fragment_id,
                  quote: v.quote,
                });
              }}
            />
          )}
          <ExampleApproval
            key={field + saved.revision}
            d={saved}
            k={field}
            disabled={dirty || !!newer}
          />
          <PastProposals
            id={saved.id}
            refreshKey={saved.revision + "-" + lastAnswer}
          />
          {long && !locked && (
            <div className="row review-jump">
              <select
                aria-label="Непроверенные поля"
                value=""
                disabled={!pending.length}
                onChange={(e) => jump(e.target.value)}
              >
                <option value="" disabled>
                  {pending.length
                    ? "Непроверенные поля · " + pending.length
                    : "Все поля проверены"}
                </option>
                {pending.map((f) => (
                  <option key={f.field_id} value={f.field_id}>
                    {f.title}
                  </option>
                ))}
              </select>
              <button
                className="link"
                disabled={!pending.length}
                onClick={() => {
                  const later = fields.slice(
                    fields.findIndex((f) => f.field_id === field) + 1,
                  );
                  jump((later.find((f) => issue(f)) || pending[0]).field_id);
                }}
              >
                К следующему полю
              </button>
            </div>
          )}
          <div className="review-fields">
            {fields.map((f) => {
              const k = f.field_id,
                v = texts[k],
                missing = v === "",
                cs = d.candidates.filter((x: Row) => x.field_id === k),
                error =
                  errors[k] ||
                  invalid(f, v) ||
                  (v !== "" && !d.sources[k]?.quote
                    ? "Выберите место в документе и нажмите «Использовать фрагмент»."
                    : missing && f.required
                      ? "Укажите обязательное значение перед принятием."
                      : "");
              const inputProps = {
                id: "indicator-" + k,
                "aria-label": f.title,
                "aria-invalid": !!error,
                "aria-describedby": error ? "error-" + k : undefined,
              };
              return (
                <div
                  key={k}
                  className={"field" + (field === k ? " selected-field" : "")}
                >
                  <label>
                    {f.title}
                    {f.unit ? " · " + f.unit : ""}
                    {f.required ? " *" : ""}
                    {f.datatype === "boolean" ? (
                      <select
                        {...inputProps}
                        disabled={locked}
                        value={v}
                        onFocus={() => focus(k)}
                        onChange={(e) => update(k, e.target.value)}
                      >
                        <option value="">Не указано</option>
                        <option value="true">Да</option>
                        <option value="false">Нет</option>
                      </select>
                    ) : (
                      <input
                        {...inputProps}
                        disabled={locked}
                        placeholder={
                          f.datatype === "date" ? "ГГГГ-ММ-ДД" : "Не указано"
                        }
                        value={v}
                        onFocus={() => focus(k)}
                        onChange={(e) => update(k, e.target.value)}
                      />
                    )}
                  </label>
                  {error && (
                    <div role="alert" id={"error-" + k} className="fieldError">
                      {error}
                    </div>
                  )}
                  <div className="review-origin">
                    <span>
                      {cs.length === 0
                        ? "Нет предложенного значения"
                        : cs.length > 1
                          ? "Предложено значений · " + cs.length
                          : "Извлечение · " + display(cs[0].value)}
                    </span>
                    {edited(k) && (
                      <span>Сохранено · {display(saved.values[k])}</span>
                    )}
                    {!edited(k) &&
                      saved.revision > 1 &&
                      (cs.length !== 1 || cs[0].value !== saved.values[k]) &&
                      saved.values[k] != null && (
                        <span>Сохранено · {display(saved.values[k])}</span>
                      )}
                  </div>
                  {cs.length > 1 && (
                    <div className="row">
                      <Tag
                        s={
                          cs.some((x: Row) => x.issue === "conflict")
                            ? "Конкурирующие значения"
                            : "Варианты источника"
                        }
                      />
                      {cs.map((x: Row, i: number) => (
                        <B
                          key={i}
                          disabled={locked}
                          on={() => {
                            pick(k);
                            select(x.evidence.fragment_id);
                            update(k, String(x.value), x.evidence);
                          }}
                        >
                          {display(x.value)}
                        </B>
                      ))}
                    </div>
                  )}
                  <div className="row">
                    <Tag
                      s={
                        edited(k)
                          ? "Не сохранено"
                          : saved.decisions[k]?.decision || "awaiting_review"
                      }
                    />
                    <button
                      className="link"
                      aria-pressed={field === k}
                      onClick={() => {
                        focus(k);
                        source.current?.focus({ preventScroll: true });
                        source.current?.scrollIntoView({ block: "nearest" });
                      }}
                    >
                      Сверить основание
                    </button>
                  </div>
                  {!locked && (
                    <div className="row decisions">
                      <B
                        disabled={
                          dirty ||
                          !!newer ||
                          (missing
                            ? f.required || cs.length > 0
                            : !d.sources[k]?.quote)
                        }
                        on={() => {
                          focus(k);
                          return send("/decisions", {
                            field_id: k,
                            decision: missing
                              ? "missing_verified"
                              : "supported",
                          });
                        }}
                      >
                        {missing
                          ? "Подтвердить отсутствие"
                          : "Подтвердить значение"}
                      </B>
                      <B
                        disabled={dirty || !!newer}
                        on={() =>
                          send("/decisions", {
                            field_id: k,
                            decision: "unsupported",
                          })
                        }
                      >
                        Не подтверждается
                      </B>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {!locked && (
            <div className="review-reason">
              <label>
                Причина правки или отклонения
                <input
                  maxLength={2000}
                  value={reason}
                  onChange={(e) => {
                    explain(e.target.value);
                    show({});
                  }}
                />
              </label>
              {!!errors.reason && (
                <div className="fieldError">{errors.reason}</div>
              )}
            </div>
          )}
        </section>
      </div>
      {!locked && (
        <>
          <div className="actions review-actions">
            <B
              danger
              disabled={!reason.trim() || !!newer}
              on={() => send("/reject", { reason })}
            >
              Отклонить
            </B>
            <div className="end" />
            <B disabled={!dirty || !reason.trim() || !!newer} on={save}>
              Сохранить черновик
            </B>
            <B
              main
              disabled={blockers.length > 0}
              on={() => send("/confirm", {})}
            >
              Принять в реестр
            </B>
          </div>
          <div className="blockers" role="status">
            {blockers.length ? (
              <>
                <b>До принятия</b> {blockers.join(" ")}
              </>
            ) : (
              "Проверка завершена. Можно принять запись."
            )}
          </div>
          <details>
            <summary>Уточнить условия извлечения</summary>
            <LoadState state={schemeState} retry={refreshSchemes} />
            <ModelSelect models={models} value={model} change={choose} />
            <select
              value={sid || saved.schema_version_id}
              onChange={(e) => scheme(e.target.value)}
            >
              {schemes
                .filter((s) => s.status === "published")
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    Версия схемы {s.version_no}
                  </option>
                ))}
            </select>{" "}
            <B
              disabled={schemeState.loading || !!schemeState.error}
              on={async () => {
                const created = await api("/jobs", {
                  document_version_id: saved.document_version_id,
                  schema_version_id: sid || saved.schema_version_id,
                  parent_job_id: saved.job_id,
                  model,
                });
                openJob(created.job_id);
              }}
            >
              Назначить новое извлечение
            </B>
          </details>
        </>
      )}
    </div>
  );
}
