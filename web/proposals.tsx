import { Value } from "./measurement";
import { formatPeriod } from "./period";
import { useState, useRef } from "react";
import { B, Row, LoadState, useData, useApi, flash, short } from "./core";
import { AIState, Metrics, useAsk } from "./assistant";

const types: Row = {
  integer: "Целое",
  number: "Число",
  string: "Текст",
  date: "Дата",
  boolean: "Да / нет",
};
function Choice({
  value,
  pick,
  title = "Модель",
}: {
  value: string;
  pick: (v: string) => void;
  title?: string;
}) {
  const { models } = useApi();
  return (
    <label className="grow">
      {title}
      <select value={value} onChange={(e) => pick(e.target.value)}>
        {models.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </label>
  );
}
export function Design({
  fields,
  apply,
}: {
  fields: Row[];
  apply: (v: Row[]) => void;
}) {
  const { models, roles, api } = useApi();
  const [question, edit] = useState(""),
    [model, choose] = useState(models[0]),
    [doc, sample] = useState("");
  const access = roles.includes("operator") || roles.includes("expert");
  const [docs, reload, , state] = useData(access ? "/documents" : "");
  const request = useAsk(),
    r = request.result,
    out = r?.result[0],
    proposed: Row[] = out?.answer?.fields || [];
  const removed = fields.filter(
    (f) => !proposed.some((t) => t.field_id === f.field_id),
  );
  return (
    <details className="ai-tools ai-design">
      <summary>Подготовить схему по описанию</summary>
      {!models.length ? (
        <p>Нет подключения к реальной модели.</p>
      ) : (
        <>
          <p>
            Опишите фактические показатели, период и единицы. Прогнозы и планы
            не извлекаются.
          </p>
          <label>
            Задача извлечения
            <textarea
              rows={3}
              maxLength={2000}
              value={question}
              onChange={(e) => edit(e.target.value)}
              placeholder="За месяц нужны завершённые задачи и суммарные человеко-часы. Планы исключить."
            />
          </label>
          <div className="row">
            <Choice value={model} pick={choose} />
            {access && (
              <label className="grow">
                Образец отчёта
                <select value={doc} onChange={(e) => sample(e.target.value)}>
                  <option value="">Без образца</option>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} · № {d.version_no}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <B
              main
              disabled={!question.trim() || !!request.busy}
              on={() =>
                request.ask({
                  operation: "schema",
                  question,
                  models: [model],
                  document_id: doc || undefined,
                })
              }
            >
              Получить предложение
            </B>
          </div>
          {access && <LoadState state={state} retry={reload} />}
          <AIState request={request} />
          {out && (
            <>
              <Metrics out={out} />
              {out.answer?.questions?.length > 0 && (
                <div className="ai-source">
                  <b>Дополните описание и повторите запрос</b>
                  {out.answer.questions.map((q: string) => (
                    <p key={q}>{q}</p>
                  ))}
                </div>
              )}
              {!!proposed.length && (
                <>
                  <h3>Предложение · {proposed.length} из 50</h3>
                  {proposed.map((f) => (
                    <div className="ai-source" key={f.field_id}>
                      <b>{f.title}</b> · {f.field_id} · смысл №{" "}
                      {f.field_version} · {types[f.datatype]} ·{" "}
                      {f.required ? "обязательно" : "необязательно"}{" "}
                      {f.unit && "· " + f.unit + " · точность " + f.precision}{" "}
                      {f.minimum != null && " · минимум " + f.minimum}
                      <p>{f.description}</p>
                    </div>
                  ))}
                  <p>
                    Предложение заменит поля в редакторе, включая несохранённые
                    правки.{" "}
                    {removed.length > 0 &&
                      "Будут исключены " +
                        removed.map((f) => f.title).join(", ")}{" "}
                    Проверьте и отредактируйте результат до сохранения.
                    Публикация выполняется отдельно.
                  </p>
                  <div className="row">
                    <B
                      main
                      on={async () => {
                        if ((await api("/assistant/" + r.id)).stale)
                          throw Error(
                            "Черновик схемы изменился. Обновите страницу после проверки местных правок.",
                          );
                        apply(proposed);
                        request.clear();
                        flash(
                          "Поля перенесены в редактор. Проверьте и сохраните черновик.",
                        );
                      }}
                    >
                      Перенести в редактор
                    </B>
                    <B on={request.clear}>Отклонить предложение</B>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </details>
  );
}
export function Advisor({
  answered,
  d,
  field,
  fragment,
  dirty,
  apply,
}: {
  d: Row;
  answered: (id: string) => void;
  field: Row;
  fragment: string;
  dirty: boolean;
  apply: (v: Row) => void;
}) {
  const { models, api } = useApi();
  const [q, edit] = useState(""),
    [model, choose] = useState(models[0]),
    [other, second] = useState(models[1]);
  const [stale, expired] = useState(false),
    [examples, useExamples] = useState(true);
  const blocked = useRef(dirty);
  blocked.current = dirty;
  const request = useAsk();
  const r = request.result;
  async function ask(question: string, extended = false, compare = false) {
    expired(false);
    const reply = await request.ask({
      question,
      operation: compare ? "compare" : "field",
      draft_id: d.id,
      revision: d.revision,
      field_id: field.field_id,
      fragment_id: fragment || undefined,
      extended,
      examples,
      models: compare ? [model, other] : [model],
    });
    if (reply) answered(reply.id);
  }
  const conflict = stale || r?.stale || (r && r.origin.revision !== d.revision);
  const disabled = !!request.busy || dirty;
  const pair = r?.result.length === 2;
  return (
    <details className="ai-tools ai-field">
      <summary>Уточнить у модели · {field.title}</summary>
      {!models.length ? (
        <p>Нет подключения к реальной модели.</p>
      ) : (
        <>
          <p>
            {d.title} · оригинал № {d.document_no} · редакция {d.revision} ·{" "}
            {d.entity_key.work_item_id} · {d.entity_key.performer_id} ·{" "}
            {formatPeriod(d.entity_key.period)}
          </p>
          {dirty && (
            <p>
              Сохраните свои изменения перед обращением или применением ответа.
            </p>
          )}
          <div className="row">
            <Choice value={model} pick={choose} />
            {models.length > 1 && (
              <Choice value={other} pick={second} title="Для сравнения" />
            )}
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={examples}
              onChange={(e) => useExamples(e.target.checked)}
            />
            Использовать одобренные примеры
          </label>
          <div className="row">
            {[
              "Проверить факт и план",
              "Найти другое основание",
              "Проверить с расширенным контекстом",
            ].map((t, i) => (
              <B key={t} disabled={disabled} on={() => ask(t, i !== 0)}>
                {t}
              </B>
            ))}
          </div>
          <label>
            Вопрос о показателе
            <textarea
              value={q}
              rows={2}
              maxLength={2000}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <div className="row">
            <B main disabled={disabled || !q.trim()} on={() => ask(q, true)}>
              Уточнить
            </B>
            {models.length > 1 && (
              <B
                disabled={disabled || model === other}
                on={() => ask(q || "Проверить факт и план", true, true)}
              >
                Сравнить модели
              </B>
            )}
          </div>
          <AIState request={request} />
          {r && (
            <div className="ai-answer">
              <p>
                <b>{r.question}</b> · фрагментов {r.origin.fragments.length} ·
                примеров {r.origin.examples?.length || 0} · схема{" "}
                {short(r.origin.schema_id)} · инструкция № {r.instruction}
                {r.origin.examples?.map((id: string) => (
                  <span key={id}> · {short(id)}</span>
                ))}
              </p>
              {conflict && (
                <p role="alert" className="danger">
                  Черновик уже изменён. Ответ устарел. Ваш ввод сохранён в
                  форме. Сверьте его с новой редакцией и повторите запрос.
                </p>
              )}
              {pair && (
                <p>
                  Один предметный ключ и набор фрагментов для обеих моделей.{" "}
                  {r.result.some((o: Row) => o.error)
                    ? "Сравнение неполное. Проверьте ошибки."
                    : r.result[0].answer.value !== r.result[1].answer.value
                      ? "Значения расходятся"
                      : r.result[0].answer.value == null
                        ? "Обе модели не нашли значение"
                        : "Значения совпали. Требуется экспертная проверка."}
                </p>
              )}
              <div className={pair ? "ai-pair" : ""}>
                {r.result.map((o: Row) => (
                  <div className="ai-source" key={o.model}>
                    <b>{o.model}</b>
                    <Metrics out={o} />
                    {o.answer && (
                      <>
                        <strong>
                          {o.answer.value == null ? (
                            "Нет подтверждённого значения"
                          ) : (
                            <Value value={o.answer.value} unit={field.unit} />
                          )}
                        </strong>
                        {o.answer.basis && (
                          <blockquote>
                            Фрагмент {o.answer.basis.ordinal + 1} · «
                            {o.answer.quote}»
                          </blockquote>
                        )}
                        <p>{o.answer.explanation}</p>
                        {o.answer.value != null && (
                          <B
                            disabled={conflict || dirty}
                            on={async () => {
                              const fresh = await api("/assistant/" + r.id);
                              if (fresh.stale || blocked.current) {
                                expired(true);
                                return;
                              }
                              apply(o.answer);
                              flash(
                                "Значение и цитата в форме. Укажите причину, сохраните и сверьте поле.",
                              );
                            }}
                          >
                            Применить в форме
                          </B>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </details>
  );
}

export function ExampleApproval({
  d,
  k,
  disabled,
}: {
  d: Row;
  k: string;
  disabled: boolean;
}) {
  const { api } = useApi();
  const [why, explain] = useState(""),
    [done, mark] = useState(false);
  if (
    d.decisions[k]?.decision !== "supported" ||
    d.review_status === "rejected"
  )
    return null;
  return (
    <details className="ai-tools">
      <summary>Одобрить пример исправления</summary>
      <p>
        В следующих запросах проекта с совместимым полем модель сможет получить
        цитату, определение, значение и причину. Веса модели не изменятся.
      </p>
      <blockquote>{d.sources[k]?.quote}</blockquote>
      <p>Подтверждённое значение · {String(d.values[k])}</p>
      <label>
        Причина исправления для примера
        <textarea
          maxLength={1000}
          value={why}
          onChange={(e) => explain(e.target.value)}
        />
      </label>
      <B
        disabled={disabled || done || !why.trim()}
        on={async () => {
          await api(
            "/drafts/" + d.id + "/examples",
            { field_id: k, reason: why },
            "POST",
            d.revision,
          );
          mark(true);
          flash("Пример одобрен");
        }}
      >
        {done ? "Одобрено" : "Одобрить для проекта"}
      </B>
    </details>
  );
}
export function PastProposals({
  id,
  refreshKey,
}: {
  id: string;
  refreshKey?: string;
}) {
  const [rows, reload, , state] = useData<Row[]>(
    "/drafts/" +
      id +
      "/suggestions" +
      (refreshKey ? "?after=" + refreshKey : ""),
  );
  const [active, show] = useState("");
  const [r, retry, , load] = useData<Row | null>(
    active ? "/assistant/" + active : "",
    null,
  );
  if (!rows.length && !state.error) return null;
  return (
    <details
      className="ai-tools"
      onToggle={(e) => {
        if (e.currentTarget.open) reload();
      }}
    >
      <summary>Мои обращения по черновику · {rows.length}</summary>
      <LoadState state={state} retry={reload} />
      {rows.map((x) => (
        <div key={x.id}>
          <button className="link" onClick={() => show(x.id)}>
            {new Date(x.created_at).toLocaleString("ru")} · {x.title} · ред.{" "}
            {x.revision} · {x.question}
          </button>
        </div>
      ))}
      <LoadState state={load} retry={retry} />
      {r && (
        <>
          <b>{r.question}</b>
          <p>
            Редакция {r.origin.revision} ·{" "}
            {r.stale ? "Ответ устарел" : "Сохранённое обращение"}
          </p>
          {r.result?.map((o: Row) => (
            <div key={o.model} className="ai-source">
              <Metrics out={o} />
              {o.answer && (
                <p>
                  {String(o.answer.value ?? "Нет значения")} · {o.answer.quote}{" "}
                  · {o.answer.explanation}
                </p>
              )}
            </div>
          ))}
        </>
      )}
    </details>
  );
}
