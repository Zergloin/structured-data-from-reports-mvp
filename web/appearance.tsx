import { useEffect, useLayoutEffect, useState } from "react";
import { useMediaQuery } from "@mui/material";

const choices = [
  ["light", "Светлая тема", "sun"],
  ["dark", "Тёмная тема", "moon"],
  ["system", "Системная тема", "screen"],
] as const;
type Preference = (typeof choices)[number][0];

const shapes = {
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
    </>
  ),
  moon: <path d="M20.7 14.1A9 9 0 0 1 9.9 3.3a9 9 0 1 0 10.8 10.8Z" />,
  screen: (
    <>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M12 17v3.5M8 20.5h8" />
    </>
  ),
  exit: (
    <path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5" />
  ),
  menu: <path d="M3 5h18M3 12h18M3 19h18" />,
  close: <path d="M6 6l12 12M6 18 18 6" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.3 9a2.75 2.75 0 1 1 4.1 2.5c-1 .6-1.4 1-1.4 2M12 16.8v.1" />
    </>
  ),
  check: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12l3 3 5-6" />
    </>
  ),
  error: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v6m0 3v.2" />
    </>
  ),
};
export function Glyph({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}

function preference(): Preference {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* Blocked storage still allows an in-memory preference. */
  }
  return "system";
}
export function useAppearance() {
  const [choice, select] = useState(preference);
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)", {
    noSsr: true,
  });
  const dark = choice === "dark" || (choice === "system" && systemDark);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === "theme" || e.key === null) select(preference());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function choose(value: Preference) {
    select(value);
    try {
      localStorage.setItem("theme", value);
    } catch {
      /* The session keeps the selected theme. */
    }
  }
  const toggle = (
    <div className="theme-picker" role="group" aria-label="Тема оформления">
      {choices.map(([value, label, icon]) => (
        <button
          type="button"
          key={value}
          aria-pressed={choice === value}
          aria-label={label}
          title={value === "system" ? label + " · как на устройстве" : label}
          onClick={() => choose(value)}
        >
          <Glyph name={icon} />
        </button>
      ))}
    </div>
  );
  return { dark, toggle };
}
