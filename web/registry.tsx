import { useSubject } from "./assistant";
import { CatalogErrors } from "./project";
import { Delivery } from "./delivery";
import "./records.css";
import { Name, Filters, useCatalog } from "./project";
import { formatPeriod } from "./period";
import { useState } from "react";
import {
  useApi,
  B,
  Row,
  Tag,
  Table,
  short,
  useData,
  LoadState,
  flash,
} from "./core";

import { Value } from "./measurement";
export function Indicators({ row }: { row: Row }) {
  return (
    <dl className="indicators">
      {row.definition.fields.map((f: Row) => (
        <div key={f.field_id}>
          <dt>{f.title}</dt>
          <dd>
            <Value value={row.values[f.field_id]} unit={f.unit} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function Identifier({ name, id }: { name: string; id: string }) {
  return (
    <div className="identifier">
      <div>
        {name}
        <code>{id}</code>
      </div>
      <button
        className="link"
        aria-label={"Копировать · " + name}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(id);
            flash("Скопировано");
          } catch {
            flash("Выделите идентификатор и скопируйте вручную", true);
          }
        }}
      >
        Копировать
      </button>
    </div>
  );
}
function Details({ row }: { row: Row }) {
  return (
    <details>
      <summary>Идентификаторы</summary>
      <Identifier name="Запись" id={row.record_id} />
      <Identifier name="Версия записи" id={row.id} />
      <Identifier name="Версия документа" id={row.document_version_id} />
      <Identifier name="Версия схемы" id={row.schema_version_id} />
    </details>
  );
}
type Catalog = ReturnType<typeof useCatalog>;
type Selection = {
  chosen: Row[];
  toggle: (r: Row) => void;
  history: (id: string) => void;
};
function RecordsTable({
  rows,
  catalog,
  selection,
}: {
  rows: Row[];
  catalog: Catalog;
  selection?: Selection;
}) {
  const { works, people } = catalog;
  return (
    <div className="records-table">
      <Table
        cols={
          (selection ? "Выбор|" : "") +
          "Работа|Исполнитель|Период|Показатели|Версия"
        }
      >
        {rows.map((r) => {
          const checked = selection?.chosen.some((c) => c.id === r.id);
          return (
            <tr key={r.id} className={checked ? "active" : ""}>
              {selection && (
                <td className="check">
                  <input
                    aria-label={[
                      "Выбрать",
                      works.find((w) => w.id === r.work_item_id)?.name ||
                        r.work_item_id,
                      people.find((p) => p.id === r.performer_id)?.name ||
                        r.performer_id,
                      formatPeriod(r.period),
                      "№ " + r.version_no,
                    ].join(" · ")}
                    type="checkbox"
                    checked={checked}
                    onChange={() => selection.toggle(r)}
                  />
                </td>
              )}
              <td className="work">
                <Name rows={works} id={r.work_item_id} />
              </td>
              <td className="performer">
                <Name rows={people} id={r.performer_id} />
              </td>
              <td className="period">{formatPeriod(r.period)}</td>
              <td className="numbers">
                <Indicators row={r} />
              </td>
              <td className="version">
                № {r.version_no}
                {selection && (
                  <>
                    <span className="muted"> · REC-{short(r.record_id)}</span>
                    <div>
                      <button
                        className="link"
                        onClick={() => selection.history(r.record_id)}
                      >
                        История версии
                      </button>
                    </div>
                  </>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
    </div>
  );
}
function ReviewTrail({ v, open }: { v: Row; open: boolean }) {
  const fields: Row[] = v.definition.fields;
  const find = (k: string) => fields.find((f) => f.field_id === k);
  return (
    <details className="review-trail" open={open}>
      <summary>История проверки</summary>
      <p>
        {v.extraction_mode === "demo"
          ? "Синтетическое извлечение"
          : "Извлечение из отчёта"}{" "}
        · принята редакция черновика {v.draft_revision}
      </p>
      <Table stacked cols="Показатель|При извлечении|Принято|Решение по полю">
        {fields.map((f) => {
          const k = f.field_id,
            proposals = v.proposals[k],
            review = v.decisions[k];
          return (
            <tr key={k}>
              <td>{f.title}</td>
              <td>
                {proposals?.length ? (
                  proposals.map((value: unknown, i: number) => (
                    <div key={i}>
                      <Value unit={f.unit} value={value} />
                    </div>
                  ))
                ) : (
                  <span className="muted">Нет кандидата</span>
                )}
              </td>
              <td>
                <Value unit={f.unit} value={v.values[k]} />
              </td>
              <td>
                {review ? (
                  <>
                    <Tag s={review.decision} />
                    <p>
                      {review.login} ·{" "}
                      {new Date(review.created_at).toLocaleString("ru")}
                    </p>
                  </>
                ) : (
                  "Нет сведений"
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      <h3>Сохранённые правки</h3>
      {!v.edits.length && <p>В журнале нет сохранённых правок.</p>}
      {v.edits.map((edit: Row, i: number) => (
        <div className="edit-event" key={i}>
          <b>
            Редакция {edit.revision} · {edit.login || "Автор не указан"}
          </b>{" "}
          · {new Date(edit.created_at).toLocaleString("ru")}
          {edit.values ? (
            Object.keys(edit.values).map((k) => {
              const f = find(k);
              return (
                <div key={k}>
                  {f?.title || k}　
                  <Value value={edit.values[k].before} unit={f?.unit} /> →{" "}
                  <Value value={edit.values[k].after} unit={f?.unit} />
                </div>
              );
            })
          ) : (
            <p>
              Значения до и после правки не записаны.
              {edit.changed?.length
                ? " Затронутые поля — " +
                  edit.changed
                    .map((k: string) => find(k)?.title || k)
                    .join(", ")
                : ""}
            </p>
          )}
          {edit.key_changed && <p>Изменён предметный ключ.</p>}
          {!!edit.sources_changed?.length && (
            <p>
              Изменено основание —{" "}
              {edit.sources_changed
                .map((k: string) => find(k)?.title || k)
                .join(", ")}
            </p>
          )}
          {edit.reason && <p>Причина — {edit.reason}</p>}
        </div>
      ))}
      <h3>Основания принятой версии</h3>
      {v.evidence.map((e: Row) => (
        <p key={e.id}>
          <b>{find(e.field_id)?.title || e.field_id}</b> ·{" "}
          {e.quote ||
            (e.evidence_status === "missing"
              ? "Отсутствие подтверждено"
              : "Цитата не сохранена")}
        </p>
      ))}
    </details>
  );
}
function Difference({ item, unit }: { item: Row; unit?: string }) {
  if (item.delta == null) return <>{item.status}</>;
  const percent = Number(item.percent);
  const signed = (n: number, digits: number) =>
    n.toLocaleString("ru", {
      maximumFractionDigits: digits,
      signDisplay: "exceptZero",
    });
  return (
    <div className="difference">
      <b>
        {signed(Number(item.delta), 9)}{" "}
        {unit === "час" ? "ч" : unit === "задача" ? "шт." : unit}
      </b>
      {item.percent != null ? (
        <span>
          {percent !== 0 && Math.abs(percent) < 0.01
            ? (percent < 0 ? "−" : "+") + "<0,01"
            : signed(percent, 2)}{" "}
          %
        </span>
      ) : (
        <span>
          Без процента · база{" "}
          {item.values[0] === 0 ? "равна нулю" : "отрицательная"}
        </span>
      )}
      <small>{item.status}</small>
    </div>
  );
}
function SelectionList({
  chosen,
  toggle,
  catalog,
  rows,
  ready,
}: {
  chosen: Row[];
  toggle: (r: Row) => void;
  catalog: Catalog;
  rows: Row[];
  ready: boolean;
}) {
  return (
    <div id="chosen-versions" className="chosen-list">
      <p>Порядок выбора задаёт порядок сравнения и строк выгрузки.</p>
      {chosen.map((r, i) => {
        const visible = rows.find((v) => v.record_id === r.record_id);
        return (
          <div className="chosen-version" key={r.id}>
            <span>{i + 1}.</span>
            <div>
              <b>
                {catalog.works.find((w) => w.id === r.work_item_id)?.name ||
                  r.work_item_id}
              </b>
              <p>
                {catalog.people.find((p) => p.id === r.performer_id)?.name ||
                  r.performer_id}
              </p>
            </div>
            <div>
              {formatPeriod(r.period)} · № {r.version_no}
              {ready && visible?.id !== r.id && (
                <p>
                  {visible ? "Историческая версия" : "Вне текущей страницы"}
                </p>
              )}
            </div>
            <button
              className="link"
              aria-label={"Убрать из выбора " + (i + 1)}
              onClick={() => toggle(r)}
            >
              Убрать
            </button>
          </div>
        );
      })}
    </div>
  );
}
export function Registry({
  consumer,
  show,
}: {
  consumer: boolean;
  show: (id: string) => void;
}) {
  const { q, api, go, sections } = useApi();
  const catalog = useCatalog();
  const offset = Number(q.get("offset") || 0),
    id = q.get("history") || "";
  function change(k: string, v: string) {
    const params = new URLSearchParams(q);
    if (k === "history") params.delete("version");
    if (v) params.set(k, v);
    else params.delete(k);
    go("records?" + params);
  }
  const [chosen, pick] = useState<Row[]>([]),
    [comparison, result] = useState<{ rows: Row[]; selection: Row[] }>();
  useSubject({ versions: chosen.map((r) => r.id) });
  const diff = comparison?.selection === chosen ? comparison.rows : [];
  const [expanded, expand] = useState(false);
  const version = q.get("version");
  const query = new URLSearchParams(q);
  query.delete("history");
  query.delete("version");
  const [rows, retry, , state] = useData("/records?" + query),
    [versions, retryVersions, , historyState] = useData(
      id ? "/records/" + encodeURIComponent(id) + "/versions" : "",
    );
  const ready = !state.loading && !state.error;
  const historyReady = !historyState.loading && !historyState.error;
  const filtered = ["period", "work", "performer", "offset"].some((k) =>
    q.has(k),
  );
  const ordered = version
    ? [...versions].sort(
        (a, b) => Number(b.id === version) - Number(a.id === version),
      )
    : versions;
  function toggle(row: Row) {
    pick((prev) =>
      prev.some((r) => r.id === row.id)
        ? prev.filter((r) => r.id !== row.id)
        : prev.concat(row),
    );
    result(undefined);
  }
  const body = { record_version_ids: chosen.map((r) => r.id) };
  return (
    <>
      <div className="row registry-heading">
        <h1>Реестр принятых записей</h1>
        {ready && (
          <p className="end">
            На странице · Записей <b>{rows.length}</b> · Периодов{" "}
            <b>{new Set(rows.map((r) => r.period)).size}</b>
          </p>
        )}
      </div>
      <CatalogErrors catalog={catalog} />
      <section className="register">
        <Filters works={catalog.works} people={catalog.people} />
        <div className="row selection">
          <button
            type="button"
            className="link chosen-toggle"
            disabled={!chosen.length}
            aria-live="polite"
            aria-expanded={expanded && !!chosen.length}
            onClick={() => expand(!expanded)}
          >
            Выбрано версий <b>{chosen.length}</b>
          </button>
          <button
            className="link"
            disabled={!chosen.length}
            onClick={() => {
              expand(false);
              pick([]);
              result(undefined);
            }}
          >
            Снять выбор
          </button>
          <div className="end" />
          <B
            tour="compare"
            disabled={chosen.length < 2}
            on={async () =>
              result({
                selection: chosen,
                rows: await api("/comparisons", body),
              })
            }
          >
            Сравнить версии
          </B>
          {consumer && (
            <B
              tour="export"
              main
              disabled={!chosen.length}
              on={async () => show((await api("/exports", body)).export_id)}
            >
              Подготовить выгрузку
            </B>
          )}
        </div>
        {expanded && !!chosen.length && (
          <SelectionList
            chosen={chosen}
            toggle={toggle}
            catalog={catalog}
            rows={rows}
            ready={ready}
          />
        )}
        {!!diff.length && (
          <div className="inline-panel">
            <div className="row">
              <h2>Сравнение версий</h2>
              <button className="link end" onClick={() => result(undefined)}>
                Закрыть сравнение
              </button>
            </div>
            <Table
              stacked
              cols={[
                "Показатель",
                ...chosen.map(
                  (r, i) =>
                    (chosen.length === 2 ? (i ? "2. " : "1. ") : "") +
                    formatPeriod(r.period) +
                    " · № " +
                    r.version_no,
                ),
                chosen.length === 2 ? "Изменение 1 → 2" : "Результат",
              ].join("|")}
            >
              <tr>
                <td>Работа и исполнитель</td>
                {chosen.map((r) => (
                  <td key={r.id}>
                    <b>
                      {catalog.works.find((w) => w.id === r.work_item_id)
                        ?.name || r.work_item_id}
                    </b>
                    <p>
                      {catalog.people.find((p) => p.id === r.performer_id)
                        ?.name || r.performer_id}
                    </p>
                  </td>
                ))}
                <td />
              </tr>
              {diff.map((d) => {
                const fields = chosen.map((r) =>
                  r.definition.fields.find(
                    (f: Row) => f.field_id === d.field_id,
                  ),
                );
                return (
                  <tr key={d.field_id}>
                    <td>{fields.find(Boolean)?.title || d.field_id}</td>
                    {d.values.map((v: unknown, i: number) => (
                      <td key={chosen[i].id}>
                        {fields[i] ? (
                          <Value value={v} unit={fields[i].unit} />
                        ) : (
                          "Нет определения"
                        )}
                      </td>
                    ))}
                    <td>
                      <Difference item={d} unit={fields[0]?.unit} />
                    </td>
                  </tr>
                );
              })}
            </Table>
          </div>
        )}
        {id && (
          <div className="inline-panel">
            <div className="row">
              <h2>История REC-{short(id)}</h2>
              <button
                className="link end"
                onClick={() => change("history", "")}
              >
                Закрыть историю
              </button>
            </div>
            <LoadState
              state={historyState}
              retry={retryVersions}
              empty={!versions.length}
              message="Нет доступных версий этой записи."
            />
            {historyReady &&
              version &&
              versions.length > 0 &&
              !versions.some((v) => v.id === version) && (
                <p role="status">Запрошенная версия отсутствует в истории.</p>
              )}
            {historyReady &&
              ordered.map((v) => (
                <div key={v.id} className="version-info">
                  <div>
                    <div className="row">
                      <input
                        aria-label={"Версия " + v.version_no}
                        type="checkbox"
                        checked={chosen.some((c) => c.id === v.id)}
                        onChange={() => toggle(v)}
                      />
                      <b>
                        № {v.version_no} · {formatPeriod(v.period)}
                      </b>
                      <span>
                        {new Date(v.accepted_at).toLocaleString("ru")}
                      </span>
                    </div>
                    <p>
                      Принял эксперт <b>{v.accepted_login}</b> · Схема №{" "}
                      {v.schema_no}
                    </p>
                    <p>
                      {v.document_title} · версия документа № {v.document_no}
                    </p>
                    <div className="row">
                      {sections.includes("documents") && (
                        <button
                          className="link"
                          onClick={() =>
                            go("documents?doc=" + v.document_version_id)
                          }
                        >
                          К документу
                        </button>
                      )}
                      {sections.includes("review") && (
                        <button
                          className="link"
                          onClick={() =>
                            go(
                              "review/" +
                                v.draft_id +
                                "?doc=" +
                                v.document_version_id,
                            )
                          }
                        >
                          К решению эксперта
                        </button>
                      )}
                    </div>
                    <p className="muted">
                      {catalog.works.find((w) => w.id === v.work_item_id)
                        ?.name || v.work_item_id}{" "}
                      ·{" "}
                      {catalog.people.find(
                        (person) => person.id === v.performer_id,
                      )?.name || v.performer_id}
                    </p>
                    <Details row={v} />
                  </div>
                  <div>
                    <Indicators row={v} />
                  </div>
                  <ReviewTrail v={v} open={v.id === version} />
                </div>
              ))}
          </div>
        )}
        <LoadState
          state={state}
          retry={retry}
          empty={!rows.length}
          filtered={filtered}
        />
        {ready && rows.length > 0 && (
          <RecordsTable
            rows={rows}
            catalog={catalog}
            selection={{ chosen, toggle, history: (v) => change("history", v) }}
          />
        )}
        {ready && (offset > 0 || rows.length === 50) && (
          <div className="actions">
            {offset > 0 && (
              <B on={() => change("offset", String(offset - 50))}>Назад</B>
            )}
            {rows.length === 50 && (
              <B on={() => change("offset", String(offset + 50))}>Далее</B>
            )}
          </div>
        )}
      </section>
    </>
  );
}
export function Exports({
  id,
  choose,
  back,
  mode,
}: {
  id: string;
  choose: (id: string) => void;
  back: () => void;
  mode: string;
}) {
  const catalog = useCatalog();
  const { api, download } = useApi();
  const [list, reloadList, , listState] = useData("/exports"),
    [csv, view] = useState("");
  const current = id || list[0]?.id,
    path = "/exports/" + current;
  const [e, refresh, , snapshotState] = useData<Row | null>(
    current ? path : "",
    null,
    true,
  );
  async function command(name: string) {
    await api(path + "/" + name, {});
    refresh();
    flash("Задание создано");
  }
  return (
    <>
      <div className="row">
        <h1>Выгрузки</h1>
        <div className="end" />
        <B tour="registry-back" on={back}>
          Вернуться в реестр
        </B>
      </div>
      <CatalogErrors catalog={catalog} />
      <LoadState
        state={listState}
        retry={reloadList}
        empty={!current && !list.length}
        message="Выберите записи в реестре для подготовки выгрузки."
      />
      {!!list.length && (
        <div className="row snapshot-choice">
          <select
            aria-label="Снимок"
            value={current || ""}
            onChange={(e) => {
              choose(e.target.value);
              view("");
            }}
          >
            {list.map((r) => (
              <option key={r.id} value={r.id}>
                {new Date(r.created_at).toLocaleString("ru")} · EXP-
                {short(r.id)}
              </option>
            ))}
          </select>
          <p>
            Состав зафиксирован при создании. Доставка запускается отдельно.
          </p>
        </div>
      )}
      {e && e.id === current ? (
        <>
          <section className="snapshot">
            <div className="row">
              <h2>Состав выгрузки EXP-{short(e.id)}</h2>
              <div className="end">
                Файл · <Tag s={e.status} />
              </div>
            </div>
            <RecordsTable rows={e.records} catalog={catalog} />
            <details className="export-ids" key={current}>
              <summary>Технические сведения и идентификаторы</summary>
              <Identifier name="Выгрузка" id={e.id} />
              {e.records.map((r: Row, i: number) => (
                <div key={r.id} className="row">
                  <b>
                    Строка {i + 1} · {formatPeriod(r.period)} · № {r.version_no}
                  </b>
                  <Details row={r} />
                </div>
              ))}
            </details>
            {e.status === "ready" && (
              <div className="actions csv-actions">
                <B
                  on={async () =>
                    view(csv ? "" : await (await api(path + "/file")).text())
                  }
                >
                  {csv ? "К снимку выгрузки" : "Просмотреть CSV"}
                </B>
                {["csv", "json"].map((f) => (
                  <B
                    key={f}
                    on={() =>
                      download(path + "/file?format=" + f, e.id + "." + f)
                    }
                  >
                    Скачать {f.toUpperCase()}
                  </B>
                ))}
              </div>
            )}
            {csv && <pre>{csv}</pre>}
          </section>
          <Delivery key={e.id} e={e} mode={mode} command={command} />
        </>
      ) : (
        <LoadState state={snapshotState} retry={refresh} />
      )}
    </>
  );
}
