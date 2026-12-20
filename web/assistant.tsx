import { Puppy } from "./puppy";
import { Glyph } from "./appearance";
import {
  Component,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from "react";
import { B, Row, LoadState, useData, useApi, flash } from "./core";
import "./assistant.css";

export function AssistantSettings() {
  const { api } = useApi();
  const [data, reload, set, state] = useData<Row | null>(
    "/assistant/model",
    null,
  );
  const [selected, select] = useState("");
  return (
    <section>
      <h2>Модель помощника</h2>
      <LoadState state={state} retry={reload} />
      {data &&
        (data.models.length ? (
          <>
            <p>
              Для вопросов по приложению, отчётам и реестру в текущем проекте.
              Выбор модели извлечения остаётся отдельным.
            </p>
            <div className="row">
              <label className="grow">
                Алиас LiteLLM
                <select
                  data-tour="assistant-model"
                  value={selected || data.model}
                  onChange={(e) => select(e.target.value)}
                >
                  {!data.models.includes(data.model) && (
                    <option disabled value={data.model}>
                      Недоступна · {data.model}
                    </option>
                  )}
                  {data.models.map((m: string) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <B
                main
                disabled={!selected || selected === data.model}
                on={async () => {
                  set(
                    await api("/assistant/model", { model: selected }, "PUT"),
                  );
                  select("");
                  flash("Модель помощника изменена");
                }}
              >
                Сохранить модель
              </B>
            </div>
            <small>Действует для новых запросов · {data.model}</small>
          </>
        ) : (
          <p>На этом стенде нет доступных моделей LiteLLM.</p>
        ))}
    </section>
  );
}

export function useAsk() {
  const { api } = useApi();
  const [busy, mark] = useState(""),
    [error, fail] = useState(""),
    [result, set] = useState<Row>();
  const serial = useRef(0);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  async function ask(input: Row) {
    const n = ++serial.current;
    mark("Отправка запроса…");
    set(undefined);
    fail("");
    try {
      const { id } = await api("/assistant", input);
      for (let i = 0; i < 165 && serial.current === n; i++) {
        const r = await api("/assistant/" + id);
        if (serial.current !== n) return;
        if (["failed", "succeeded"].includes(r.status)) {
          if (r.result == null)
            throw Error("Время ожидания истекло. Повторите запрос.");
          if (
            !Array.isArray(r.result) ||
            !r.result.length ||
            r.operation !== input.operation ||
            r.result.some(
              (o: Row) =>
                !o || typeof o.model !== "string" || (!o.error && !o.answer),
            )
          )
            throw Error("Получен неполный ответ. Повторите запрос.");
          set(r);
          return r;
        }
        mark(r.status === "queued" ? "В очереди…" : "Модель готовит ответ…");
        await new Promise((resolve) => setTimeout(resolve, i < 8 ? 900 : 2000));
      }
      if (serial.current === n)
        throw Error("Проверьте доступность обработчика и повторите запрос.");
    } catch (e) {
      if (serial.current === n) fail((e as Error).message);
    } finally {
      if (serial.current === n) mark("");
    }
  }
  return {
    ask,
    result,
    busy,
    error,
    clear: () => {
      serial.current++;
      set(undefined);
      fail("");
      mark("");
    },
  };
}
export function AIState({
  request: r,
}: {
  request: ReturnType<typeof useAsk>;
}) {
  return (
    <>
      {r.busy && <p role="status">{r.busy}</p>}
      {r.error && (
        <p className="danger" role="alert">
          {r.error}
        </p>
      )}
    </>
  );
}
export function Metrics({ out }: { out: Row }) {
  const m = out.metrics || {};
  return (
    <>
      <small className="ai-meta">
        {out.model} · {m.ms ?? "—"} мс · токенов{" "}
        {m.total_tokens ?? "нет сведений"} ·{" "}
        {m.cost != null ? m.cost + " " + m.currency : "нет тарифа или данных"} ·{" "}
        {m.mode && (m.mode === "json_schema" ? "JSON Schema" : "JSON")}{" "}
        {m.repair} {m.fallback}
        {m.calls > 0 && (
          <span>
            {" "}
            · вызовов {m.calls} · лимит ответа {m.max_output}
          </span>
        )}
      </small>
      {out.error && (
        <p role="alert" className="danger">
          {out.message}
        </p>
      )}
    </>
  );
}
// A rendering failure in the floating tool must never unmount a report or unsaved form.
class AssistantBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="assistant-dock assistant-recovery" role="alert">
        <p>Не удалось показать ответ помощника.</p>
        <B on={() => this.setState({ failed: false })}>Открыть заново</B>
      </div>
    );
  }
}

const Subject = createContext<(r: Row) => void>(() => {});
export function useSubject(data: Row) {
  const publish = useContext(Subject);
  const key = JSON.stringify(data);
  useEffect(() => {
    publish(JSON.parse(key));
    return () => publish({});
  }, [key, publish]);
}
export function AssistShell({
  children,
  projectName,
  identity,
  task,
}: {
  children: ReactNode;
  projectName: string;
  identity: string;
  task?: string | null;
}) {
  const [subject, set] = useState<Row>({});
  const { page, roles, project } = useApi();
  return (
    <Subject.Provider value={set}>
      {children}
      <AssistantBoundary
        key={[
          identity,
          project,
          roles.join(),
          page,
          task,
          JSON.stringify(subject),
        ].join("/")}
      >
        <Assistant projectName={projectName} subject={subject} task={task} />
      </AssistantBoundary>
    </Subject.Provider>
  );
}
function Assistant({
  projectName,
  subject: s,
  task,
}: {
  projectName: string;
  subject: Row;
  task?: string | null;
}) {
  const { sections, go, page, models } = useApi();
  const [open, show] = useState(false),
    [mode, choose] = useState("help"),
    [q, edit] = useState("");
  const [history, save] = useState<Row[]>([]);
  const request = useAsk();
  const overLimit = mode === "data" && s.versions?.length > 30;
  const current = history.filter((r) => r.operation === mode);
  const dock = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  function close() {
    show(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!dock.current?.contains(e.target as Node)) show(false);
    };
    // A disabled submit button can move focus to body while the worker is busy.
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.isComposing &&
        !document.querySelector(".MuiModal-root")
      ) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", escape);
    const screen = window.visualViewport;
    function fit() {
      if (!screen || !dock.current) return;
      const style = dock.current.style;
      style.setProperty("--view-height", screen.height + "px");
      style.setProperty(
        "--keyboard",
        Math.max(0, innerHeight - screen.height - screen.offsetTop) + "px",
      );
    }
    fit();
    screen?.addEventListener("resize", fit);
    screen?.addEventListener("scroll", fit);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    return () => {
      document.removeEventListener("keydown", escape);
      screen?.removeEventListener("resize", fit);
      screen?.removeEventListener("scroll", fit);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
    };
  }, [open]);
  // Only scroll the conversation. Never return the browser's scroll result as React cleanup.
  useEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const last = box.querySelector<HTMLElement>(".ai-turn:last-of-type");
    box.scrollTop =
      request.busy || request.error ? box.scrollHeight : (last?.offsetTop ?? 0);
  }, [open, history, mode, request.busy, request.error]);
  const names: Row = {
    help: "По сайту",
    report: "По отчёту",
    data: "По реестру",
  };
  const modes = [
    "help",
    ...(s.document_id ? ["report"] : []),
    ...(sections.includes("records") ? ["data"] : []),
  ];
  const prompts: Row = {
    help: [
      "С чего начать работу?",
      "Почему не вижу нужный раздел?",
      task
        ? "Что означает статус задания и ошибка?"
        : "Где указать, какие сведения извлечь?",
    ],
    report: [
      "Что подтверждает отчёт за этот месяц?",
      "Где указаны факты и планы?",
    ],
    data: [
      "Покажи результаты за ноябрь без трудозатрат",
      "Составь сводку по выбранным записям с источниками",
    ],
  };
  const canSend =
    !!q.trim() && !request.busy && !overLimit && models.length > 0;
  async function send() {
    if (!canSend) return;
    const input =
      mode === "help"
        ? { page, job_id: task || undefined }
        : mode === "report"
          ? {
              document_id: s.document_id,
              field_id: s.field_id,
              draft_id: s.draft_id,
            }
          : { versions: s.versions || [] };
    inputRef.current?.focus({ preventScroll: true });
    const r = await request.ask({ operation: mode, question: q, ...input });
    if (r) {
      save((old) => [...old, r].slice(-12));
      if (r.status === "succeeded") edit("");
    }
  }
  function jump(route: string) {
    show(false);
    go(route);
  }
  return (
    <div className="assistant-dock" ref={dock} data-open={open}>
      <button
        className="assistant-open"
        data-modes={modes.join(" ")}
        type="button"
        ref={trigger}
        aria-label="Помощник"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? "assistant-chat" : undefined}
        title={open ? "Свернуть помощника" : "Разбудить помощника"}
        onClick={() => (open ? close() : show(true))}
      >
        <span className="assistant-caption">
          {open ? "Свернуть" : "Помощник"}
        </span>
        <Puppy />
        {!open && request.busy && (
          <span className="pup-working" aria-label="Ожидание ответа">
            …
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          id="assistant-chat"
          className="assistant-dialog"
          aria-labelledby="assistant-title"
        >
          <div className="ai-heading">
            <div>
              <h2 id="assistant-title">Помощник</h2>
              <small>{projectName}</small>
            </div>
            <button
              type="button"
              className="link"
              aria-label="Закрыть"
              onClick={close}
            >
              <Glyph name="close" />
            </button>
          </div>
          <div className="ai-body" ref={scroll}>
            {modes.length > 1 && (
              <div className="row ai-tabs">
                {modes.map((k) => (
                  <B
                    key={k}
                    selected={mode === k}
                    disabled={!!request.busy}
                    on={() => {
                      choose(k);
                      edit("");
                      request.clear();
                    }}
                  >
                    {names[k]}
                  </B>
                ))}
              </div>
            )}
            <p className="ai-meta">
              {mode === "help"
                ? "Справка по текущему экрану. Содержимое отчёта не передаётся."
                : mode === "report"
                  ? s.title +
                    " · оригинал № " +
                    s.version +
                    (s.field ? " · " + s.field : "")
                  : s.versions?.length
                    ? "Выбрано версий · " + s.versions.length
                    : "Принятые записи проекта"}
            </p>
            {overLimit && (
              <p role="alert">Для вопроса оставьте в реестре до 30 версий.</p>
            )}
            {!current.length && !request.busy && (
              <div className="ai-suggestions">
                {prompts[mode].map((v: string) => (
                  <button
                    key={v}
                    className="link"
                    type="button"
                    disabled={!!request.busy}
                    onClick={() => {
                      edit(v);
                      inputRef.current?.focus();
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            )}
            {current.map((r) => (
              <article className="ai-turn" key={r.id}>
                <strong>{r.question}</strong>
                {r.result.map((o: Row) => (
                  <div key={o.model}>
                    {o.answer?.text && <p>{o.answer.text}</p>}
                    {o.answer?.notice && <small>{o.answer.notice}</small>}
                    {o.answer?.steps && (
                      <ol>
                        {o.answer.steps.map((t: string, i: number) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ol>
                    )}
                    {o.answer?.sources?.map((t: Row, i: number) => (
                      <div className="ai-source" key={i}>
                        <b>{t.title}</b>
                        {t.version && " · справка v" + t.version}
                        {t.quote && <blockquote>{t.quote}</blockquote>}
                        {t.text && (
                          <details>
                            <summary>Источник</summary>
                            {t.text}
                          </details>
                        )}
                        {t.route && (
                          <button
                            className="link"
                            onClick={() => jump(t.route)}
                          >
                            Открыть · {t.title}
                          </button>
                        )}
                      </div>
                    ))}
                    {o.error ? (
                      <Metrics out={o} />
                    ) : (
                      <details className="ai-info">
                        <summary>{o.model} · параметры ответа</summary>
                        <Metrics out={o} />
                      </details>
                    )}
                  </div>
                ))}
              </article>
            ))}
            {request.busy && (
              <article className="ai-pending">
                <strong>{q}</strong>
              </article>
            )}
            <AIState request={request} />
            <span className="ai-live" role="status">
              {!request.busy && current.length > 0
                ? "Ответов в диалоге · " + current.length
                : ""}
            </span>
          </div>
          <div className="ai-compose">
            {models.length === 0 && (
              <p>Реальная модель на этом стенде не подключена.</p>
            )}
            <label>
              Ваш вопрос
              <textarea
                ref={inputRef}
                autoFocus
                placeholder="Enter — отправить, Shift+Enter — новая строка"
                enterKeyHint="send"
                maxLength={2000}
                rows={2}
                readOnly={!!request.busy}
                value={q}
                onChange={(e) => edit(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key !== "Enter" ||
                    e.shiftKey ||
                    e.nativeEvent.isComposing
                  )
                    return;
                  e.preventDefault();
                  if (!e.repeat) void send();
                }}
              />
            </label>
            <div className="row">
              <button
                className="link"
                onClick={() => {
                  save([]);
                  edit("");
                  request.clear();
                }}
              >
                Очистить диалог
              </button>
              <B main disabled={!canSend} on={send}>
                Спросить
              </B>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
