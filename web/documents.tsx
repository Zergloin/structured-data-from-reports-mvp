import { useSubject } from "./assistant";
import { Timeline } from "./trail";
import { CatalogErrors } from "./project";
import { B, LoadState, Row, Tag, Table, short, useApi, useData } from "./core";
import { Name, useCatalog } from "./project";
import { formatPeriod } from "./period";
import { Indicators } from "./registry";

function Decisions({ doc }: { doc: Row }) {
  return doc.waiting + doc.confirmed + doc.rejected === 0 ? (
    <span className="muted">Нет черновиков</span>
  ) : (
    <div className="doc-counts">
      <span>
        Ждут <b>{doc.waiting}</b>
      </span>
      <span>
        Приняты <b>{doc.confirmed}</b>
      </span>
      <span>
        Отклонены <b>{doc.rejected}</b>
      </span>
    </div>
  );
}
export function ReportList({
  docs,
  filtered,
}: {
  docs: Row[];
  filtered: boolean;
}) {
  const { go, q } = useApi();
  const term = q.get("search") || "";
  const list = docs.filter((d) =>
    d.title.toLowerCase().includes(term.trim().toLowerCase()),
  );
  const pending = q.get("filter") === "pending";
  function search(value: string) {
    const next = new URLSearchParams(q);
    value ? next.set("search", value) : next.delete("search");
    go("documents?" + next, true);
  }
  return (
    <section className="report-list">
      <div className="row">
        <h2>Оригиналы отчётов · {list.length}</h2>
        <input
          type="search"
          className="end"
          aria-label="Поиск по названию"
          placeholder="Поиск по названию"
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        <button
          className="link"
          onClick={() =>
            go(
              pending || filtered || term
                ? "documents"
                : "documents?filter=pending",
            )
          }
        >
          {pending || filtered || term ? "Все документы" : "Без запуска"}
        </button>
      </div>
      <p>
        Показано последнее извлечение и решения по всем запускам каждой версии.
      </p>
      {list.length ? (
        <Table
          stacked
          cols="Документ|Период|Версия|Извлечение|Решения эксперта"
        >
          {list.map((d) => (
            <tr key={d.id}>
              <td>
                <button
                  className="link name"
                  onClick={() => {
                    const params = new URLSearchParams(q);
                    params.set("doc", d.id);
                    params.delete("job");
                    go("documents?" + params);
                  }}
                >
                  {d.title}
                </button>
              </td>
              <td className="period">
                {formatPeriod(d.metadata.reported_period)}
              </td>
              <td>№ {d.version_no}</td>
              <td>
                <Tag s={d.status || "Без запуска"} />
              </td>
              <td>
                <Decisions doc={d} />
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <p className="empty">
          {filtered || term
            ? "Совпадений нет. Измените условия или откройте все документы."
            : "Отчётов пока нет. Зарегистрируйте первый оригинал выше."}
        </p>
      )}
    </section>
  );
}

export function ReportCard({
  item,
  versions,
  children,
  runId,
}: {
  item: Row;
  versions: Row[];
  children: React.ReactNode;
  runId: string;
}) {
  useSubject({
    document_id: item.id,
    title: item.title,
    version: item.version_no,
  });
  const { q, go, download, sections, openJob } = useApi();
  const catalog = useCatalog();
  const { works, people } = catalog;
  const [data, retry, , state] = useData<Row | null>(
    "/documents/" + item.id + "/flow",
    null,
    true,
  );
  const job = runId;
  const runs: Row[] = data?.runs || [];
  const drafts: Row[] = (data?.drafts || []).filter(
    (d: Row) => !job || d.job_id === job,
  );
  const back = new URLSearchParams(q);
  back.delete("doc");
  back.delete("job");
  return (
    <>
      <div className="row report-top">
        <button className="link" onClick={() => go("documents?" + back)}>
          ← К списку документов
        </button>
        <B on={() => download("/documents/" + item.id + "/file", item.title)}>
          Открыть оригинал
        </B>
      </div>
      <div className="row">
        <h1>{item.title}</h1>
        <span>
          {formatPeriod(item.metadata.reported_period)} · № {item.version_no}
        </span>
      </div>
      <div className="row doc-meta">
        <span>
          {item.format.toUpperCase()} ·{" "}
          {item.metadata.source === "upload" ? "Загружен вручную" : "Из архива"}{" "}
          · {new Date(item.created_at).toLocaleString("ru")}
        </span>
        <details>
          <summary>Реквизиты оригинала</summary>
          {item.metadata.external_id && (
            <p>
              Номер в архиве · {item.metadata.external_id} · версия{" "}
              {item.metadata.external_version}
            </p>
          )}
          <p>Версия · {item.id}</p>
          <p>SHA-256 · {item.checksum}</p>
        </details>
      </div>
      <div className="row versions">
        Версии оригинала{" "}
        {versions.map((v) => (
          <button
            key={v.id}
            className="link"
            aria-pressed={v.id === item.id}
            onClick={() => go("documents?" + back + "&doc=" + v.id)}
          >
            № {v.version_no} · {formatPeriod(v.metadata.reported_period)}
          </button>
        ))}
      </div>
      <CatalogErrors catalog={catalog} />
      <section className="flow-panel">
        <LoadState state={state} retry={retry} />
        {data && (
          <>
            <Timeline key={item.id} item={item} data={data} />
            {runs.length === 0 ? (
              <p>
                Оригинал зарегистрирован. Выберите условия и запустите
                извлечение.
              </p>
            ) : (
              <>
                <div className="row run-list">
                  {runs.map((r) => (
                    <div
                      className="run-link"
                      key={r.id}
                      data-selected={job === r.id}
                    >
                      <button className="link" onClick={() => openJob(r.id)}>
                        Задание {short(r.id)} →
                      </button>{" "}
                      · {new Date(r.created_at).toLocaleString("ru")} ·{" "}
                      <Tag s={r.status} />
                      <p>
                        Схема № {r.schema_no} ·{" "}
                        {r.mode === "demo" ? "Синтетическая модель" : r.model} ·
                        Порций {r.portions} · Попытка {r.attempt_no}
                      </p>
                      {!!r.unresolved && <p>Без привязки · {r.unresolved}</p>}
                      {runs.length > 1 && (
                        <button
                          className="link"
                          aria-pressed={job === r.id}
                          onClick={() => {
                            const next = new URLSearchParams(q);
                            if (job === r.id) next.delete("job");
                            else next.set("job", r.id);
                            go("documents?" + next);
                          }}
                        >
                          {job === r.id
                            ? "Снять фильтр"
                            : "Только результаты запуска"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {job && (
                  <button
                    className="link"
                    onClick={() => go("documents?" + back + "&doc=" + item.id)}
                  >
                    Показать все запуски
                  </button>
                )}
                {job && !runs.some((r) => r.id === job) ? (
                  <p className="note">
                    Задание не найдено среди запусков этой версии.
                  </p>
                ) : (
                  <>
                    <div className="row">
                      <h3>
                        Результаты проверки
                        {job ? " по заданию " + short(job) : ""} ·{" "}
                        {drafts.length}
                      </h3>
                      {sections.includes("review") &&
                        drafts.some(
                          (d) => d.review_status === "awaiting_review",
                        ) && (
                          <B
                            main
                            on={() =>
                              go(
                                "review?state=awaiting_review&doc=" +
                                  item.id +
                                  (job ? "&job=" + job : ""),
                              )
                            }
                          >
                            Проверить отчёт
                          </B>
                        )}
                    </div>
                    {!drafts.length && (
                      <p>
                        {runs.some(
                          (r) =>
                            (!job || job === r.id) &&
                            ["queued", "running"].includes(r.status),
                        )
                          ? "Идёт обработка. Черновики появятся после извлечения."
                          : "Для этого запуска черновиков нет. Проверьте результат задания."}
                      </p>
                    )}
                    {drafts.map((d) => {
                      const v = data.accepted?.find(
                        (r: Row) => r.draft_id === d.id,
                      );
                      const key = d.entity_key || v;
                      return (
                        <div key={d.id} className="flow-result">
                          <div>
                            <b>DR-{short(d.id)}</b>
                            <p>Задание {short(d.job_id)}</p>
                          </div>
                          <div>
                            <Tag s={d.review_status} />
                            {key && <p>{formatPeriod(key.period)}</p>}
                          </div>
                          {key && (
                            <div>
                              <Name rows={works} id={key.work_item_id} />
                              <Name rows={people} id={key.performer_id} />
                            </div>
                          )}
                          {v && <Indicators row={v} />}
                          <div className="flow-links">
                            {sections.includes("review") && (
                              <button
                                className="link"
                                onClick={() =>
                                  go(
                                    "review/" +
                                      d.id +
                                      "?doc=" +
                                      item.id +
                                      "&state=" +
                                      d.review_status +
                                      (job ? "&job=" + job : ""),
                                  )
                                }
                              >
                                Открыть черновик
                              </button>
                            )}
                            {v && (
                              <button
                                className="link"
                                onClick={() =>
                                  go(
                                    "records?history=" +
                                      v.record_id +
                                      "&version=" +
                                      v.id,
                                  )
                                }
                              >
                                Принятая версия № {v.version_no}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {!sections.includes("review") && item.waiting > 0 && (
                      <p>
                        Следующий шаг выполняет эксперт. Он сверяет каждый
                        черновик и принимает или отклоняет его отдельно.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </section>
      {children}
    </>
  );
}
