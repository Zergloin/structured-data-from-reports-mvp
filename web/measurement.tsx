const plural = new Intl.PluralRules("ru");
export function Value({ value, unit }: { value: unknown; unit?: string }) {
  if (value == null) return <span className="missing">Нет данных</span>;
  const text =
    typeof value === "boolean" ? (value ? "Да" : "Нет") : String(value);
  const measure =
    unit === "час"
      ? "ч"
      : unit === "задача" && typeof value === "number"
        ? (
            {
              one: "задача",
              few: "задачи",
              many: "задач",
              other: "задачи",
            } as Record<string, string>
          )[plural.select(value)]
        : unit;
  return (
    <span className="reading">
      <b>{text}</b>
      {measure && " " + measure}
    </span>
  );
}
