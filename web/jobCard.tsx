import { Metrics } from "./assistant";
import { Matches } from "./matching";
import { useState } from "react";
import {
  B,
  LoadState,
  Row,
  Table,
  Tag,
  labels,
  short,
  useApi,
  useData,
  flash,
} from "./core";
import { Identifier } from "./registry";
import { DeliveryTasks } from "./delivery";
import { formatPeriod } from "./period";
import "./jobCard.css";

export function ExtractionStatus({ result }: { result: Row }) {
  const count = result.draft_count ?? result.draft_ids?.length ?? 0;
  const unknown = result.unresolved_count ?? result.unresolved?.length ?? 0;
  return (
    <>
      <div>
        {count
          ? "Черновиков · " + count
          : unknown
            ? "Не удалось связать данные"
            : "Показатели не найдены"}
      </div>
      {unknown > 0 && (
        <small>
          Без привязки при извлечении · {unknown}. Текущие решения — в карточке
          задания.
        </small>
      )}
    </>
  );
}
export function failure(result: Row) {
  return (
    (
      {
        artifact:
          "Проверьте доступность и целостность исходного файла в хранилище",
        lease_expired:
          "Исполнитель перестал отвечать. Проверьте службу обработки",
        limit: "Исчерпан лимит обращений для порции",
        model_auth: "Проверьте ключ и доступ к модели",
        model_unavailable: "Адрес или ключ модели не задан",
        model_request: "Проверьте адрес и параметры модели",
        model_busy: "Сервис моделей временно недоступен",
        tokenizer: "Проверьте словарь токенизатора",
        candidate: "Проверьте значения и цитаты в ответе модели",
        context: "Превышено окно модели",
        format: "Модель вернула ответ неверной структуры",
        schema: "Предложение не соответствует схеме",
        citation: "Не удалось подтвердить цитату в документе",
        unavailable: "Нет соединения с моделью",
        timeout: "Истекло время ожидания модели",
        model_incomplete: "Ответ модели оборвался",
      } as Row
    )[result?.code] ||
    result?.message ||
    "Проверьте подключение и входные данные"
  );
}
function time(value?: string) {
  return value ? new Date(value).toLocaleString("ru-RU") : "—";
}
function elapsed(a: Row) {
  if (!a.started_at || !a.finished_at) return "—";
  const seconds = (Date.parse(a.finished_at) - Date.parse(a.started_at)) / 1000;
  if (seconds < 0) return "—";
  if (seconds < 1) return "Менее 1 с";
  return (
    (seconds >= 60 ? Math.floor(seconds / 60) + " мин " : "") +
    Math.floor(seconds % 60) +
    " с"
  );
}
function Attempts({ job }: { job: Row }) {
  return (
    <section className="task-attempts">
      <h2>История попыток</h2>
      {!job.attempts?.length ? (
        <p>Исполнитель ещё не начал обработку.</p>
      ) : (
        <Table stacked cols="Попытка|Начало|Завершение|Длительность|Результат">
          {job.attempts.map((a: Row) => (
            <tr key={a.attempt_no}>
              <td>№ {a.attempt_no}</td>
              <td>{time(a.started_at)}</td>
              <td>{time(a.finished_at)}</td>
              <td>{elapsed(a)}</td>
              <td>
                <Tag s={a.status} />
                {a.error && (
                  <div>
                    <code>{a.error.code}</code> · {failure(a.error)}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </section>
  );
}

function Processing({ job: j }: { job: Row }) {
  const { go, sections } = useApi();
  const review = sections.includes("review");
  const doc = j.document_version_id;
  const waiting = j.drafts?.filter(
    (d: Row) => d.review_status === "awaiting_review",
  ).length;
  return (
    <>
      {j.title && (
        <div className="task-source">
          <strong>{j.title}</strong>
          <span>
            {formatPeriod(j.original?.period)} · Оригинал №{" "}
            {j.original?.version_no}
          </span>
          {sections.includes("documents") && (
            <button
              className="link"
              onClick={() =>
                go(
                  "documents?doc=" +
                    doc +
                    (j.kind === "extraction" ? "&job=" + j.id : ""),
                )
              }
            >
              Открыть документ
            </button>
          )}
        </div>
      )}
      {!!j.metrics?.length && (
        <details className="ai-tools">
          <summary>
            Запросы к модели ·{" "}
            {j.metrics.reduce(
              (n: number, m: Row) => n + (m.metrics.calls || 0),
              0,
            )}
          </summary>
          {j.metrics.map((m: Row) => (
            <div key={m.attempt + "-" + m.position}>
              <b>
                Попытка {m.attempt} · порция {m.position + 1}
              </b>
              <Metrics out={{ model: j.model, metrics: m.metrics }} />
            </div>
          ))}
          {!!j.examples?.length && (
            <p>
              Примеры ·{" "}
              {j.examples
                .map((e: Row) => e.title + " · " + short(e.id))
                .join(", ")}
            </p>
          )}
        </details>
      )}
      {j.total > 0 && (
        <div className="task-progress">
          <div className="row">
            <b>Обработано порций</b>
            <span>
              {j.done} из {j.total}
            </span>
            <span className="end">
              {Math.floor((100 * j.done) / j.total)} %
            </span>
          </div>
          <progress
            aria-label="Обработано порций"
            value={j.done}
            max={j.total}
          />
          <details>
            <summary>Обработка по порциям</summary>
            <ol className="task-units">
              {j.units.map((unit: Row) => (
                <li key={unit.n}>
                  <b>№ {unit.n}</b> <span>Запусков · {unit.tries}</span>
                  <Tag
                    s={
                      unit.done
                        ? "succeeded"
                        : unit.tries
                          ? "Нет результата"
                          : "Не начато"
                    }
                  />
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
      {j.status === "succeeded" && j.kind === "import" && (
        <p>
          Оригинал зарегистрирован. Извлечение запускает оператор в карточке
          документа.
        </p>
      )}
      {j.status === "succeeded" && j.kind === "extraction" && (
        <div className="task-result">
          <div className="row">
            <ExtractionStatus result={j.result} />
            {waiting > 0 && review && (
              <B
                main
                on={() =>
                  go("review?state=awaiting_review&doc=" + doc + "&job=" + j.id)
                }
              >
                Перейти к проверке
              </B>
            )}
          </div>
          {j.drafts?.length > 0 && (
            <div className="task-drafts">
              {j.drafts.map((d: Row) => (
                <div className="row" key={d.id}>
                  {review ? (
                    <button
                      className="link"
                      onClick={() =>
                        go(
                          "review/" +
                            d.id +
                            "?doc=" +
                            doc +
                            "&state=" +
                            d.review_status +
                            "&job=" +
                            j.id,
                        )
                      }
                    >
                      Открыть DR-{short(d.id)}
                    </button>
                  ) : (
                    <span>DR-{short(d.id)}</span>
                  )}
                  <Tag s={d.review_status} />
                </div>
              ))}
            </div>
          )}
          {waiting > 0 && !review && <p>Ждут решения эксперта · {waiting}</p>}
          {j.result.unresolved?.length > 0 && <Matches job={j} />}
        </div>
      )}
    </>
  );
}
function Snapshot({ job: j }: { job: Row }) {
  const { go, sections } = useApi();
  const e = j.snapshot;
  return (
    <div className="task-snapshot">
      <div className="row">
        <strong>Выгрузка EXP-{short(e.id)}</strong>
        {sections.includes("exports") && (
          <B on={() => go("exports/" + e.id)}>Открыть выгрузку</B>
        )}
      </div>
      {j.result?.outcome && (
        <div>
          Исход этого задания <Tag s={j.result.outcome} />
        </div>
      )}
      <div>
        Файл сейчас <Tag s={e.status} />
      </div>
      <div>
        Доставка сейчас{" "}
        {e.outcome ? <Tag s={e.outcome} /> : "Ещё не отправляли"}
      </div>
      {e.outcome === "unknown" && (
        <p className="delivery-warning">
          Повторная отправка запрещена до сверки с получателем.
        </p>
      )}
    </div>
  );
}
function Retry({ job: j, reload }: { job: Row; reload: () => void }) {
  const { api, roles } = useApi();
  const [confirm, ask] = useState(false);
  const delivery = ["delivery", "reconcile"].includes(j.kind);
  return (
    <div className="task-failure" role="alert">
      <strong>{failure(j.result)}</strong> · <code>{j.result?.code}</code>
      {j.can_retry ? (
        confirm ? (
          <div>
            <p>
              Задание вернётся в очередь с прежними параметрами.
              {j.kind === "extraction" ? " Готовые порции сохранятся." : ""}
            </p>
            <div className="row">
              <B
                main
                on={async () => {
                  try {
                    await api("/jobs/" + j.id + "/retry", {});
                    flash("Задание возвращено в очередь");
                  } finally {
                    ask(false);
                    reload();
                  }
                }}
              >
                Вернуть в очередь
              </B>
              <B on={() => ask(false)}>Отмена</B>
            </div>
          </div>
        ) : (
          <div>
            <B tour="retry" on={() => ask(true)}>
              Повторить задание
            </B>
          </div>
        )
      ) : (
        <p>
          {delivery
            ? "Повтор из задания недоступен. Проверьте текущий исход передачи."
            : !roles.includes("admin")
              ? "Передайте код обращения системному администратору."
              : "Для одной из порций исчерпан лимит попыток. После устранения причины оператор может запустить новое извлечение."}
        </p>
      )}
    </div>
  );
}
export function JobCard({ task }: { task: string }) {
  const { page, go, q, id, roles, openJob } = useApi();
  const [j, reload, , state] = useData<Row | null>(
    "/jobs/" + encodeURIComponent(task),
    null,
    true,
  );
  const back = new URLSearchParams(q);
  back.delete("task");
  if (page === "admin") back.delete("job");
  const overview = back.get("origin") === "overview";
  const audit = page === "admin" && back.get("tab") === "audit";
  const target = overview
    ? "overview"
    : page + (id ? "/" + id : "") + (back.size ? "?" + back : "");
  const backText = overview
    ? "К обзору проекта"
    : audit
      ? "К журналу аудита"
      : page === "review"
        ? id
          ? "К черновику"
          : "К проверке"
        : page === "documents" && q.has("doc")
          ? "К документу"
          : "К заданиям";
  return (
    <div className="task-card">
      <div className="row task-nav">
        <button className="link" onClick={() => go(target)}>
          ← {backText}
        </button>
        <div className="end" />
        {j && roles.includes("admin") && (
          <button
            className="link"
            onClick={() => go("admin?tab=audit&job_id=" + j.id)}
          >
            События задания
          </button>
        )}
        <B on={reload} disabled={state.loading}>
          Обновить
        </B>
      </div>
      <LoadState state={state} retry={reload} />
      {j && (
        <>
          <section className="task-summary">
            <div className="row">
              <h1>
                {labels[j.kind]} · {short(j.id)}
              </h1>
              <Tag s={j.status} />
            </div>
            <div className="task-facts">
              <div>
                Создано<b>{time(j.created_at)}</b>
              </div>
              {j.initiator && (
                <div>
                  Инициатор<b>{j.initiator}</b>
                </div>
              )}
              {j.kind === "extraction" && (
                <div>
                  Модель
                  <b>
                    {j.mode === "demo"
                      ? "Синтетическая модель"
                      : j.model || "—"}
                  </b>
                </div>
              )}
              {j.schema_no && (
                <div>
                  Версия схемы<b>№ {j.schema_no}</b>
                </div>
              )}
              {j.prompt_version && (
                <div>
                  Версия инструкции<b>№ {j.prompt_version}</b>
                </div>
              )}
              <div>
                Попыток<b>{j.attempt_no}</b>
              </div>
            </div>
            {["running", "queued"].includes(j.status) && (
              <p role="status">
                {j.status === "queued" ? "Ожидает запуска." : "Идёт обработка."}{" "}
                Статус обновляется автоматически.
              </p>
            )}
            {j.status === "failed" && <Retry job={j} reload={reload} />}
            {j.snapshot ? <Snapshot job={j} /> : <Processing job={j} />}
          </section>
          {j.snapshot?.outcome === "unknown" && (
            <DeliveryTasks snapshot={j.snapshot.id} />
          )}
          <Attempts job={j} />
          {!!j.related?.length && (
            <section>
              <h2>Связанные задания</h2>
              {j.related.map((r: Row) => (
                <div className="row task-related" key={r.id}>
                  <button className="link" onClick={() => openJob(r.id)}>
                    {r.kind
                      ? labels[r.kind]
                      : r.is_parent
                        ? "Исходное извлечение"
                        : "Повторное извлечение"}{" "}
                    · {short(r.id)}
                  </button>
                  <span>{time(r.created_at)}</span>
                  <Tag s={r.status} />
                </div>
              ))}
            </section>
          )}
          <section className="task-codes">
            <details>
              <summary>Идентификаторы для диагностики</summary>
              <Identifier name="Задание" id={j.id} />
              <Identifier name="Обращение" id={j.trace_id} />
              {j.snapshot && <Identifier name="Выгрузка" id={j.snapshot.id} />}
            </details>
          </section>
        </>
      )}
    </div>
  );
}
