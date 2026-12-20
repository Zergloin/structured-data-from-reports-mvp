import { useEffect, useState, useRef, useMemo, useCallback } from "react";
import { createRoot } from "react-dom/client";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  ThemeProvider,
  createTheme,
} from "@mui/material";
import { Row, Context, Save, request, labels, fail, B, flash } from "./core";
import { Glyph, useAppearance } from "./appearance";
import "./style.css";

const paths: Record<string, string> = {
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  works: "M3 7h18v13H3z M8 7V4h8v3 M3 12h18 M10 12v2h4v-2",
  people:
    "M15 20v-2a6 5 0 0 0-12 0v2 M12.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0 M16 4q6 3 0 7 M17 14q5 1 4 6",
  schema: "M3 4h18v16H3z M3 9h18 M3 14h18 M11 9v11",
  documents: "M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6 M9 17h4",
  review: "M20 12v8H4V4h12 M9 11l3 3 9-10",
  records: "M4 5h16M4 12h16M4 19h16 M4 3v4 M4 10v4 M4 17v4",
  exports: "M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5",
  admin: "M3 6h6m4 0h8M3 17h11m4 0h3 M9 4h4v4H9z M14 15h4v4h-4z",
};
function Icon({ name }: { name: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path d={paths[name]} />
    </svg>
  );
}

const descriptions = {
  admin:
    "Управляет доступом, проверяет подключения и повторяет задания после сбоя.",
  analyst:
    "Ведёт справочники, публикует схемы и анализирует принятые результаты.",
  operator: "Регистрирует документы, запускает обработку и следит за её ходом.",
  expert:
    "Сверяет данные с оригиналом, исправляет, принимает или отклоняет их.",
  consumer: "Сравнивает принятые результаты, создаёт и передаёт выгрузки.",
};
const order = Object.keys(descriptions) as (keyof typeof descriptions)[];
function RoleList({ roles }: { roles: string[] }) {
  if (!roles.length) return <span className="muted">Нет доступа</span>;
  return (
    <span className="role-list">
      {order
        .filter((key) => roles.includes(key))
        .map((key) => (
          <span className="role-name" key={key}>
            {labels[key]}
          </span>
        ))}
    </span>
  );
}

const pages: Record<string, string> = {
  overview: "Обзор проекта",
  works: "Работы",
  people: "Исполнители",
  schema: "Схемы",
  documents: "Документы",
  review: "Проверка",
  records: "Реестр",
  exports: "Выгрузки",
  admin: "Управление",
};
const here = () => location.pathname + location.search;
function route(user: Row, url: string) {
  const target = new URL(url, location.origin);
  const [, prefix, code, section, item] = target.pathname.split("/");
  const list: Row[] = user.projects;
  const memory = "project:" + user.id;
  const p =
    list.find((x) => prefix === "projects" && x.id === code) ||
    list.find((x) => x.id === localStorage.getItem(memory)) ||
    list[0];
  if (!p) return;
  const menus = Object.keys(pages).filter((k) => p.sections.includes(k));
  const page =
    code === p.id && prefix === "projects" && menus.includes(section)
      ? section
      : "overview";
  const same = page === section && p.id === code && prefix === "projects";
  const id = same && item && /^[a-zA-Z0-9_-]+$/.test(item) ? item : "";
  const q = same ? target.searchParams : new URLSearchParams();
  const path =
    "/projects/" +
    p.id +
    "/" +
    page +
    (id ? "/" + id : "") +
    (q.size ? "?" + q : "");
  return { p, menus, page, id, q, path, memory };
}
function Brand() {
  return (
    <div className="brand">
      <div className="logo">
        <svg
          width="24"
          height="24"
          fill="none"
          stroke="white"
          strokeWidth="1.7"
          viewBox="0 0 24 24"
        >
          <path d="M5 6h14M5 12h10M5 18h6M16 17l2 2 4-5" />
        </svg>
      </div>
      Реестр отчётов
    </div>
  );
}
function App() {
  const { dark, toggle: mode } = useAppearance();
  const [menu, expand] = useState(false),
    [checking, check] = useState(true),
    [user, set] = useState<Row>(),
    [notice, msg] = useState<Row>(),
    [url, setUrl] = useState(here),
    [pending, prompt] = useState<(() => void) | null>(null);
  const guardRef = useRef<Save | null>(null),
    pos = useRef<number>(history.state?.step || 0);
  const guard = useCallback((save: Save | null) => {
    guardRef.current = save;
  }, []);
  const r = user && route(user, url);
  const task =
    r && ["admin", "documents", "review"].includes(r.page)
      ? r.q.get("task") || (r.page === "admin" ? r.q.get("job") : null)
      : null;
  const p = r?.p,
    roles: string[] = p?.roles || [];
  // A grant unrelated to an open, still-authorized form must not discard edits.
  // Shared pages refresh their role-specific content when permissions change.
  const roleScope =
    r &&
    !task &&
    (["schema", "review", "exports"].includes(r.page) ||
      (r.page === "admin" && r.q.get("tab") === "roles") ||
      (r.q.has("new") &&
        roles.includes("analyst") &&
        ["works", "people"].includes(r.page)))
      ? r.page
      : roles.join();
  const ctl = useMemo(
    () => new AbortController(),
    [p?.id, user?.id, user?.csrf, roleScope],
  );
  useEffect(() => () => ctl.abort(), [ctl]);
  function attempt(fn: () => void) {
    if (guardRef.current) prompt(() => fn);
    else fn();
  }
  function visit(path: string, replace = false, committed = false) {
    const commit = () => {
      if (path === here()) return;
      if (!replace) pos.current++;
      history[replace ? "replaceState" : "pushState"](
        { step: pos.current },
        "",
        path,
      );
      msg(undefined);
      setUrl(path);
    };
    if (committed) commit();
    else attempt(commit);
  }
  const go = (path: string, replace = false, committed = false) => {
    if (!ctl.signal.aborted)
      visit("/projects/" + p!.id + "/" + path, replace, committed);
  };
  useEffect(() => {
    if (!r) return;
    localStorage.setItem(r.memory, r.p.id);
    if (r.path !== here() || history.state?.step == null) {
      history.replaceState({ step: pos.current }, "", r.path);
      setUrl(r.path);
    }
  }, [r?.path, url]);
  useEffect(() => {
    let reverting = false,
      approved = false;
    const back = (event: PopStateEvent) => {
      if (reverting) {
        reverting = false;
        return;
      }
      const step = event.state?.step || 0,
        delta = step - pos.current;
      if (!approved && guardRef.current && delta) {
        reverting = true;
        history.go(-delta);
        prompt(() => () => {
          approved = true;
          history.go(delta);
        });
        return;
      }
      approved = false;
      pos.current = step;
      msg(undefined);
      setUrl(here());
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const logout = () => {
    set(undefined);
    prompt(null);
    msg(undefined);
    history.replaceState({ step: pos.current }, "", "/");
    setUrl("/");
  };
  const auth = (path: string, body?: any) =>
    request({ csrf: user?.csrf }, path, body);
  async function me() {
    const a = await request({ csrf: user?.csrf }, "/auth/me");
    set(a);
    msg(undefined);
  }
  useEffect(() => {
    const listen = (e: any) => msg(e.detail);
    window.addEventListener("notice", listen);
    window.addEventListener("expired", logout);
    me()
      .catch((e) => {
        if (e.status !== 401) fail(e);
      })
      .finally(() => check(false));
    return () => {
      window.removeEventListener("notice", listen);
      window.removeEventListener("expired", logout);
    };
  }, []);
  useEffect(() => {
    if (!user || user.must_change_password) return;
    let alive = true;
    let sequence = 0;
    async function refresh(passive = false) {
      const current = ++sequence;
      const active = () => alive && current === sequence;
      try {
        if (passive) {
          const snapshot = await request({ csrf: user?.csrf }, "/auth/access");
          if (
            !active() ||
            (snapshot.id === user?.id &&
              JSON.stringify(snapshot.projects) ===
                JSON.stringify(user?.projects))
          )
            return;
        }
        const a = await request({ csrf: user?.csrf }, "/auth/me");
        if (!active()) return;
        if (
          a.id !== user?.id ||
          a.csrf !== user?.csrf ||
          JSON.stringify(a.projects) !== JSON.stringify(user?.projects)
        ) {
          prompt(null);
          set(a);
          flash("Роли в проектах изменились. Список разделов обновлён.");
        } else if (
          JSON.stringify(a.summaries) !== JSON.stringify(user?.summaries)
        ) {
          set(a);
        }
      } catch (e) {
        if (active() && !passive) fail(e as Error);
      }
    }
    const now = () => refresh();
    const poll = () => {
      if (!document.hidden) void refresh(true);
    };
    const timer = window.setInterval(poll, 5000);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("accesschange", now);
    window.addEventListener("focus", now);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("accesschange", now);
      window.removeEventListener("focus", now);
    };
  }, [user]);
  useEffect(() => {
    expand(false);
    window.scrollTo(0, 0);
    document.querySelector(".shell")?.scrollTo(0, 0);
  }, [p?.id, r?.page, r?.id, task]);
  useEffect(() => {
    if (!menu) return;
    const escape = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === "Escape") {
        expand(false);
        document.getElementById("menu-button")?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [menu]);
  useEffect(() => {
    if (notice && !notice.bad) {
      const t = setTimeout(() => msg(undefined), 4800);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const banner = notice && (
    <div
      role={notice.bad ? "alert" : "status"}
      className={"toast " + (notice.bad ? "danger" : "success")}
    >
      <Glyph name={notice.bad ? "error" : "check"} />
      <span>{notice.message}</span>
      <button type="button" aria-label="Закрыть" onClick={() => msg(undefined)}>
        <Glyph name="close" />
      </button>
    </div>
  );
  const must = user?.must_change_password;
  return (
    <ThemeProvider
      theme={createTheme({
        palette: {
          mode: dark ? "dark" : "light",
          primary: { main: dark ? "#9abeff" : "#345da3" },
        },
        typography: {
          fontFamily: "Roboto, Arial, sans-serif",
          button: { textTransform: "none", fontSize: 13, fontWeight: 600 },
        },
        shape: { borderRadius: 5 },
      })}
    >
      {banner}
      {checking ? (
        <div className="session-check" role="status">
          Открываем реестр…
        </div>
      ) : !user || must ? (
        <div className="login">
          <Brand />
          <section>
            <h2>{must ? "Измените временный пароль" : "Вход в систему"}</h2>
            <form
              key={must ? "temporary" : "login"}
              onSubmit={async (e) => {
                e.preventDefault();
                const body = Object.fromEntries(new FormData(e.currentTarget));
                try {
                  if (must) {
                    await auth("/auth/password", body);
                    logout();
                    flash("Пароль изменён. Войдите с новым паролем.");
                  } else {
                    await auth("/auth/login", body);
                    await me();
                  }
                } catch (e) {
                  fail(e as Error);
                }
              }}
            >
              {!must && (
                <label>
                  Логин
                  <input name="login" autoComplete="username" required />
                </label>
              )}
              <label>
                {must ? "Новый пароль, от 12 символов" : "Пароль"}
                <input
                  minLength={must ? 12 : undefined}
                  maxLength={must ? 256 : undefined}
                  name="password"
                  type="password"
                  autoComplete={must ? "new-password" : "current-password"}
                  required
                />
              </label>
              <Button variant="contained" type="submit">
                {must ? "Сменить пароль" : "Войти"}
              </Button>
              {must && (
                <B
                  on={async () => {
                    await auth("/auth/logout", {});
                    logout();
                  }}
                >
                  Выйти
                </B>
              )}
            </form>
          </section>
          <div className="login-theme">{mode}</div>
        </div>
      ) : (
        <div className="shell">
          <aside>
            <Brand />
            <button
              type="button"
              id="menu-button"
              aria-label="Меню разделов"
              aria-controls="sections"
              aria-expanded={menu}
              onClick={() => expand(!menu)}
            >
              <Glyph name={menu ? "close" : "menu"} />
            </button>
            <nav
              id="sections"
              aria-label="Разделы проекта"
              className={menu ? "expanded" : ""}
            >
              {p && (
                <div className="mobile-roles">
                  <small>Роли в проекте</small>
                  <RoleList roles={roles} />
                </div>
              )}
              {r?.menus.map((k) => (
                <button
                  key={k}
                  data-section={k}
                  className={k === r.page ? "on" : ""}
                  aria-current={k === r.page ? "page" : undefined}
                  onClick={() => {
                    expand(false);
                    go(k);
                  }}
                >
                  <Icon name={k} />
                  {pages[k]}
                </button>
              ))}
            </nav>
            <div className="user">
              <span className="avatar" aria-hidden="true">
                {user.login.slice(0, 1).toUpperCase()}
              </span>
              <div className="identity">
                <strong>{user.login}</strong>
                <p aria-label="Роли в текущем проекте">
                  {roles.map((x) => (
                    <span key={x}>{labels[x]}</span>
                  ))}
                </p>
              </div>
              <button
                type="button"
                aria-label="Выйти"
                title="Выйти из системы"
                className="logout"
                onClick={() =>
                  attempt(() => {
                    auth("/auth/logout", {}).then(logout).catch(fail);
                  })
                }
              >
                <Glyph name="exit" />
                <span>Выйти</span>
              </button>
            </div>
          </aside>
          <div className="workspace">
            <header>
              {p && (
                <div className="project-context">
                  <strong>{p.name}</strong>
                  <small>Проект · {p.id}</small>
                  {user.projects.length > 1 && (
                    <select
                      aria-label="Проект"
                      title="Выбрать проект"
                      onFocus={() =>
                        window.dispatchEvent(new Event("accesschange"))
                      }
                      value={p.id}
                      onChange={(e) =>
                        visit("/projects/" + e.target.value + "/overview")
                      }
                    >
                      {user.projects.map((x: Row) => (
                        <option value={x.id} key={x.id}>
                          {x.name} · {x.id} · {user.summaries[x.id]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {user.mode === "demo" && (
                <span className="tag amber">Демо · синтетическая модель</span>
              )}
              <div className="header-tools">{mode}</div>
            </header>
            {r && p ? (
              <Context.Provider
                value={{
                  project: p.id,
                  models: user.models,
                  roles,
                  sections: r.menus,
                  page: r.page,
                  id: r.id,
                  q: r.q,
                  go,
                  guard,
                  csrf: user.csrf,
                  signal: ctl.signal,
                }}
              >
                <main
                  key={[user.id, p.id, roleScope, r.page, r.id, task].join(":")}
                >
                  <h1>{pages[r.page]}</h1>
                  {r.page === "overview" ? (
                    <>
                      <p>{user.summaries[p.id]}</p>
                      <section>
                        <h2>Мои роли в проекте</h2>
                        {order
                          .filter((key) => roles.includes(key))
                          .map((key) => (
                            <p key={key}>
                              <strong>{labels[key]}</strong> ·{" "}
                              {descriptions[key]}
                            </p>
                          ))}
                      </section>
                      {r.menus.length > 1 && (
                        <section>
                          <h2>Доступные разделы</h2>
                          <div className="actions">
                            {r.menus
                              .filter((key) => key !== "overview")
                              .map((key) => (
                                <B key={key} on={() => go(key)}>
                                  {pages[key]}
                                </B>
                              ))}
                          </div>
                        </section>
                      )}
                    </>
                  ) : (
                    <section>
                      <p>
                        Раздел «{pages[r.page]}» пока не подключён в этой
                        сборке.
                      </p>
                      <div className="actions">
                        <B on={() => go("overview")}>К обзору проекта</B>
                      </div>
                    </section>
                  )}
                </main>
              </Context.Provider>
            ) : (
              <main>
                <div className="note">
                  Нет доступных проектов. Обратитесь к системному
                  администратору.
                </div>
              </main>
            )}
          </div>
        </div>
      )}
      <Dialog open={!!pending} onClose={() => prompt(null)}>
        <DialogTitle>Сохранить изменения?</DialogTitle>
        <DialogContent>
          При переходе без сохранения введённые данные будут потеряны.
        </DialogContent>
        <DialogActions>
          <B on={() => prompt(null)}>Остаться</B>
          <B
            danger
            on={() => {
              prompt(null);
              pending?.();
            }}
          >
            Не сохранять
          </B>
          <B
            main
            on={async () => {
              prompt(null);
              if ((await guardRef.current?.()) !== false) pending?.();
            }}
          >
            Сохранить и перейти
          </B>
        </DialogActions>
      </Dialog>
    </ThemeProvider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
