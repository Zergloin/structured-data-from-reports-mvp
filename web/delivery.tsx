import { useState } from "react";
import {
  B,
  Row,
  Tag,
  short,
  flash,
  useGuard,
  useApi,
  useData,
  LoadState,
} from "./core";
import "./delivery.css";

function time(value: string) {
  return value ? new Date(value).toLocaleString("ru-RU") : "Время не указано";
}

function Receipt({ attempt }: { attempt: Row }) {
  const r = attempt.receipt;
  return (
    <details className="delivery-receipt">
      <summary>
        {r.demo ? "Подтверждение имитатора" : "Подтверждение получателя"} ·
        попытка № {attempt.attempt_no}
      </summary>
      {r.external_operation_id != null && (
        <p>
          Операция получателя · <code>{String(r.external_operation_id)}</code>
        </p>
      )}
      {r.received_at && <p>Получено · {String(r.received_at)}</p>}
      {r.payload_hash && (
        <p>
          SHA-256 · <code>{String(r.payload_hash)}</code>
        </p>
      )}
    </details>
  );
}

const stages: Record<string, string> = {
  delivery: "Отправка",
  reconcile: "Сетевая сверка",
  manual: "Ручная сверка",
};
const outcomes: Record<string, string> = {
  accepted: "Получение подтверждено",
  rejected: "Не применено",
  unknown: "Исход неизвестен",
  queued: "В очереди",
  running: "Выполняется",
  failed: "Ошибка операции",
};

export function Delivery({
  e,
  mode,
  command,
}: {
  e: Row;
  mode: string;
  command: (name: string) => Promise<void>;
}) {
  const [pending, setPending] = useState<{ kind: string; previous?: string }>();
  const events: Row[] = e.timeline;
  const latest = events[0]?.id;
  const active = events.find((event) =>
    ["queued", "running"].includes(event.status),
  );
  // Bridge the gap between POST returning 202 and the refreshed snapshot.
  const operation =
    pending && pending.previous === latest ? pending.kind : active?.kind;
  const busy = e.busy || !!operation;
  const unknown = e.outcome === "unknown";
  const message =
    operation === "reconcile"
      ? "Проверяем доставку…"
      : operation === "delivery" || e.outcome === "sending"
        ? "Отправляем в аналитику…"
        : "";
  async function run(kind: string) {
    setPending({ kind, previous: latest });
    try {
      await command(kind === "delivery" ? "deliveries" : "reconcile");
    } catch (error) {
      setPending(undefined);
      throw error;
    }
  }
  return (
    <section className="delivery-panel">
      <div className="row">
        <h2>Внешняя доставка</h2>
        <span role="status">
          <Tag s={message || e.outcome || "Передача не запускалась"} />
        </span>
        {mode !== "real" && <small>Имитация аналитики</small>}
        <div className="end" />
        <B
          main
          disabled={
            e.status !== "ready" ||
            busy ||
            (!!e.outcome && e.outcome !== "rejected")
          }
          on={() => run("delivery")}
        >
          Передать в аналитику
        </B>
        {unknown && e.can_reconcile && (
          <B disabled={busy} on={() => run("reconcile")}>
            Проверить доставку
          </B>
        )}
      </div>
      {unknown && (
        <p className="delivery-warning">
          Повтор запрещён до сверки с получателем.{" "}
          {!e.can_reconcile &&
            "Ручная сверка доступна системному администратору в разделе «Управление → Задания»."}
        </p>
      )}
      {events.length > 0 && (
        <div className="delivery-log">
          <h3>История передачи</h3>
          {events.map((event) => (
            <div key={event.id} className="delivery-event">
              <strong>
                {stages[event.kind] || "Операция"} · № {event.attempt_no}
              </strong>
              <span className="muted">
                {time(event.created_at)}
                {event.finished_at && (
                  <small>Завершено {time(event.finished_at)}</small>
                )}
              </span>
              <span>
                {outcomes[event.outcome || event.status] ||
                  "Нет сведений об исходе"}
              </span>
              {event.reason && <p>Основание · {event.reason}</p>}
            </div>
          ))}
        </div>
      )}
      {e.attempts
        .filter((a: Row) => a.receipt)
        .map((a: Row) => (
          <Receipt key={a.attempt_no} attempt={a} />
        ))}
    </section>
  );
}

export function DeliveryTasks({ snapshot }: { snapshot?: string } = {}) {
  const { api, openJob } = useApi();
  const [all, reload, , state] = useData<Row[]>("/delivery-tasks", [], true);
  const items = snapshot ? all.filter((r) => r.id === snapshot) : all;
  const [selected, select] = useState(""),
    [reason, explain] = useState(""),
    [sending, send] = useState(false);
  const key = (r: Row) => r.id + "-" + r.attempt_no;
  const current = items.find((r) => key(r) === selected);
  useGuard(!!reason.trim(), async () => {
    flash("Завершите сверку в карточке передачи или отмените ввод.", true);
    return false;
  });
  function reset() {
    select("");
    explain("");
  }
  async function decide(r: Row, outcome: string) {
    send(true);
    try {
      await api("/exports/" + r.id + "/manual", {
        reason: reason.trim(),
        outcome,
        attempt_no: r.attempt_no,
      });
      reset();
      flash("Решение зарегистрировано");
    } finally {
      reload();
      send(false);
    }
  }
  return (
    <section className="delivery-tasks">
      <h2>Доставки без подтверждения</h2>
      <LoadState state={state} retry={reload} />
      {!state.loading && !state.error && !items.length && (
        <p>Нет передач с неизвестным исходом.</p>
      )}
      {selected && !current && !state.error && !state.loading && (
        <div className="row">
          <p>Попытка уже недоступна для сверки.</p>
          <B on={reset}>Закрыть</B>
        </div>
      )}
      {items.map((r) => (
        <details key={key(r)} open={snapshot ? true : undefined}>
          <summary>
            EXP-{short(r.id)} · Попытка № {r.attempt_no} · {time(r.created_at)}{" "}
            ·{" "}
            {r.busy
              ? "Идёт сверка"
              : r.can_reconcile
                ? "Проверка у потребителя"
                : "Нужна ручная сверка"}
          </summary>
          <div className="delivery-technical">
            <p>
              Выгрузка <code>{r.id}</code>
            </p>
            {r.job_id && (
              <p>
                Задание <code>{r.job_id}</code>{" "}
                {!snapshot && (
                  <button className="link" onClick={() => openJob(r.job_id)}>
                    Открыть задание
                  </button>
                )}
              </p>
            )}
            {r.trace_id && (
              <p>
                Обращение <code>{r.trace_id}</code>
              </p>
            )}
            {r.payload_hash && (
              <p>
                SHA-256 <code>{r.payload_hash}</code>
              </p>
            )}
          </div>
          {r.mode && r.mode !== "real" && <p>Имитация аналитики</p>}
          {r.can_reconcile ? (
            <p>Сетевую сверку запускает потребитель в разделе «Выгрузки».</p>
          ) : (
            <>
              <p>
                Сверьте с получателем идентификатор выгрузки и контрольную
                сумму. Если получатель подтвердил, что данные не применены,
                решение «Не применено» разрешит повторную отправку. При сомнении
                оставьте исход неизвестным.
              </p>
              {selected === key(r) ? (
                <div>
                  <label>
                    Основание решения
                    <input
                      autoFocus
                      maxLength={2000}
                      value={reason}
                      onChange={(event) => explain(event.target.value)}
                      placeholder="Дата и реквизиты ответа получателя"
                    />
                  </label>
                  <div className="actions">
                    <B
                      main
                      disabled={
                        sending || r.busy || !reason.trim() || !!state.error
                      }
                      on={() => decide(r, "accepted")}
                    >
                      Получено
                    </B>
                    <B
                      danger
                      disabled={
                        sending || r.busy || !reason.trim() || !!state.error
                      }
                      on={() => decide(r, "rejected")}
                    >
                      Не применено
                    </B>
                    <B disabled={sending} on={reset}>
                      Отмена
                    </B>
                  </div>
                </div>
              ) : (
                <B
                  disabled={r.busy || !!selected || sending || !!state.error}
                  on={() => select(key(r))}
                >
                  Начать сверку
                </B>
              )}
            </>
          )}
        </details>
      ))}
    </section>
  );
}
