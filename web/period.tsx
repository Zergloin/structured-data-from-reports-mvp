import { useEffect, useState } from "react";

const months = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];
export function formatPeriod(value?: string) {
  if (!value) return "—";
  const [year, month] = value.split("-");
  return months[+month - 1] ? months[+month - 1] + " " + year : value;
}

export function PeriodInput({
  value,
  change,
  optional = false,
}: {
  value: string;
  change: (next: string) => void;
  optional?: boolean;
}) {
  const defaultYear = value.slice(0, 4) || String(new Date().getFullYear());
  const [year, setYear] = useState(defaultYear);
  useEffect(() => setYear(defaultYear), [value]);
  const month = value.slice(5);
  return (
    <fieldset className="period-input">
      <legend>{optional ? "Период" : "Отчётный период"}</legend>
      <select
        aria-label="Месяц"
        value={month}
        required={!optional}
        onChange={(e) => {
          const m = e.target.value;
          change(m ? (year.length === 4 ? year : defaultYear) + "-" + m : "");
        }}
      >
        {optional && <option value="">Все месяцы</option>}
        {months.map((m, i) => (
          <option key={m} value={String(i + 1).padStart(2, "0")}>
            {m}
          </option>
        ))}
      </select>
      {(!optional || month) && (
        <input
          aria-label="Год"
          required
          inputMode="numeric"
          pattern="[1-9][0-9]{3}"
          maxLength={4}
          value={year}
          onChange={(e) => {
            const y = e.target.value;
            if (!/^([1-9]\d{0,3})?$/.test(y)) return;
            setYear(y);
            if (y.length === 4) change(y + "-" + month);
          }}
          onBlur={() => {
            if (year.length !== 4) setYear(defaultYear);
          }}
        />
      )}
      {!optional && <input type="hidden" name="period" value={value} />}
    </fieldset>
  );
}
