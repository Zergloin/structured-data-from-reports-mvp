import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
} from "@mui/material";
import { useState } from "react";
import {
  B,
  LoadState,
  labels,
  Row,
  useApi,
  useData,
  useGuard,
  flash,
} from "./core";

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
export function RoleList({ roles }: { roles: string[] }) {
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

function TemporaryPassword({
  value,
  change,
  disabled,
}: {
  value: string;
  change: (s: string) => void;
  disabled: boolean;
}) {
  const [show, reveal] = useState(false),
    [copied, confirm] = useState(false);
  const update = (s: string) => {
    change(s);
    confirm(false);
  };
  return (
    <div className="temp-password">
      <label>
        Временный пароль
        <input
          type={show ? "text" : "password"}
          autoComplete="new-password"
          value={value}
          maxLength={256}
          disabled={disabled}
          onChange={(e) => update(e.target.value)}
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="link"
          disabled={disabled}
          onClick={() =>
            update(
              Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
                n.toString(16).padStart(2, "0"),
              ).join(""),
            )
          }
        >
          Сгенерировать
        </button>
        <button
          type="button"
          className="link"
          disabled={!value}
          onClick={() => reveal(!show)}
        >
          {show ? "Скрыть" : "Показать"}
        </button>
        <button
          type="button"
          className="link"
          disabled={!value}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value.trim());
              confirm(true);
            } catch {
              reveal(true);
              flash("Выделите пароль и скопируйте вручную.", true);
            }
          }}
        >
          {copied ? "Скопировано" : "Копировать"}
        </button>
      </div>
      <p>
        От 12 символов. Скопируйте пароль до сохранения и передайте сотруднику
        по защищённому каналу. При входе потребуется его сменить.
      </p>
    </div>
  );
}

type Action = "block" | "unblock" | "reset" | "remove";
const commands = {
  block: "Заблокировать",
  unblock: "Разблокировать",
  reset: "Сбросить пароль",
  remove: "Удалить учётную запись",
};
function AccountAction({
  user,
  action,
  close,
  refresh,
}: {
  user: Row;
  action: Action;
  close: () => void;
  refresh: () => void;
}) {
  const { api } = useApi();
  const [password, change] = useState(""),
    [busy, set] = useState(false),
    [error, alert] = useState("");
  const reset = action === "reset",
    removing = action === "remove";
  const [confirmation, confirmLogin] = useState("");
  const canSubmit =
    !busy &&
    (!reset || password.trim().length >= 12) &&
    (!removing || confirmation === user.login);
  async function save() {
    if (!canSubmit) return;
    set(true);
    try {
      const path = "/users/" + user.id;
      if (removing)
        await api(path, { login: confirmation, scopes: user.scopes }, "DELETE");
      else if (reset) await api(path + "/reset-password", { password });
      else await api(path + "/active", { active: action === "unblock" }, "PUT");
      flash(
        user.login +
          " · " +
          {
            block: "Учётная запись заблокирована",
            unblock: "Вход разрешён",
            reset: "Установлен временный пароль",
            remove: "Учётная запись удалена",
          }[action],
      );
      close();
      refresh();
    } catch (e: any) {
      alert(e.message);
      refresh();
    } finally {
      set(false);
    }
  }
  return (
    <Dialog
      open
      fullWidth
      maxWidth="xs"
      className="grant-dialog"
      aria-labelledby="account-action"
      onClose={() => !busy && close()}
    >
      <DialogTitle id="account-action">
        {commands[action]} · {user.login}
      </DialogTitle>
      <DialogContent>
        {removing ? (
          <div className="retire-account">
            <p>
              Все сеансы завершатся. Сотрудник потеряет доступ ко всем проектам.
              Отменить удаление нельзя.
            </p>
            <p>
              Проекты · <strong>{user.scopes.join(", ")}</strong>
            </p>
            <p>
              Логин сохранится в истории решений и будет недоступен для новой
              регистрации. Для временного ограничения входа используйте
              блокировку.
            </p>
            <label>
              Для удаления введите логин
              <input
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                value={confirmation}
                onChange={(e) => confirmLogin(e.target.value)}
              />
            </label>
          </div>
        ) : (
          <p className="grant-project">
            Действие распространяется на все проекты сотрудника.{" "}
            {action === "block"
              ? "Все сеансы завершатся. Роли сохранятся."
              : reset
                ? "Текущий пароль перестанет действовать, все сеансы завершатся."
                : "Сотрудник сможет снова войти с прежними назначениями."}
          </p>
        )}
        {reset && (
          <TemporaryPassword value={password} change={change} disabled={busy} />
        )}
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
      </DialogContent>
      <DialogActions>
        <B on={close} disabled={busy}>
          Отмена
        </B>
        <B
          main
          danger={action === "block" || removing}
          on={save}
          disabled={!canSubmit}
        >
          {removing ? "Удалить" : commands[action]}
        </B>
      </DialogActions>
    </Dialog>
  );
}

export function AccessPanel({
  userId,
  projectName,
}: {
  userId: string;
  projectName: string;
}) {
  const { api } = useApi();
  const [users, reload, , state] = useData<Row[] | null>("/users", null);
  const [search, find] = useState("");
  const staff = users?.filter((user) =>
    user.login.includes(search.toLowerCase().trim()),
  );
  const [target, pick] = useState<Row>();
  const [roles, edit] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [dialog, openAction] = useState<{ user: Row; action: Action }>();
  const [login, name] = useState(""),
    [password, change] = useState(""),
    [error, alert] = useState("");
  const creating = !!target && !target.id;
  const valid =
    !!login.trim() && password.trim().length >= 12 && roles.length > 0;
  const changed =
    !!target &&
    (creating
      ? !!(login || password || roles.length)
      : target.roles.length !== roles.length ||
        roles.some((role) => !target.roles.includes(role)));
  async function assign() {
    if (!target || !changed || saving) return false;
    if (creating && !valid) return false;
    setSaving(true);
    alert("");
    try {
      if (creating) {
        const user = await api("/users", { login, password, roles });
        flash("Учётная запись создана · " + user.login);
        find("");
        change("");
        name("");
      } else {
        await api(
          "/users/" + target.id + "/roles",
          { roles, previous: target.roles },
          "PUT",
        );
        flash("Назначения сохранены для " + target.login);
      }
      pick(undefined);
      reload();
      return true;
    } catch (error: any) {
      if (error.code !== "roles_changed") {
        alert(error.message);
        return false;
      }
      pick(undefined);
      reload();
      flash(error.message, true);
      return false;
    } finally {
      setSaving(false);
    }
  }
  useGuard(changed, assign);
  const close = () => {
    if (!saving) {
      pick(undefined);
      change("");
      name("");
      alert("");
    }
  };
  return (
    <>
      <section className="access-panel">
        <div className="row">
          <h2>Доступ к проекту</h2>
          <input
            className="end"
            type="search"
            aria-label="Поиск по логину"
            placeholder="Поиск по логину"
            value={search}
            onChange={(e) => find(e.target.value)}
          />
          <B
            main
            on={() => {
              edit([]);
              alert("");
              pick({ roles: [] });
            }}
          >
            Создать учётную запись
          </B>
        </div>
        <p>
          Роли действуют в выбранном проекте. Пароль, блокировка и удаление
          относятся ко всей учётной записи.
        </p>
        {!staff ? (
          <LoadState state={state} retry={reload} />
        ) : !staff.length ? (
          <p className="empty" role="status">
            Совпадений нет. Измените логин в строке поиска.
          </p>
        ) : (
          <ul className="staff">
            {staff.map((user) => (
              <li key={user.id}>
                <div className="staff-name">
                  <strong>{user.login}</strong>
                  {user.can_manage && (
                    <small
                      className={
                        !user.active || user.locked_until ? "locked" : ""
                      }
                    >
                      {!user.active
                        ? "Заблокирована"
                        : user.locked_until
                          ? "Вход ограничен до " +
                            new Date(user.locked_until).toLocaleString("ru-RU")
                          : user.must_change_password
                            ? "Временный пароль"
                            : "Активна"}
                    </small>
                  )}
                </div>
                <RoleList roles={user.roles} />
                {user.id === userId ? (
                  <span className="muted">Это вы</span>
                ) : (
                  <div className="staff-actions">
                    <button
                      className="link"
                      type="button"
                      aria-label={"Изменить роли " + user.login}
                      onClick={() => {
                        alert("");
                        pick(user);
                        edit(user.roles);
                      }}
                    >
                      Изменить роли
                    </button>
                    {user.can_manage ? (
                      <>
                        {user.active && (
                          <button
                            type="button"
                            className="link"
                            aria-label={"Сбросить пароль " + user.login}
                            onClick={() =>
                              openAction({ user, action: "reset" })
                            }
                          >
                            Сбросить пароль
                          </button>
                        )}
                        <button
                          type="button"
                          className="link"
                          aria-label={
                            (user.active && !user.locked_until
                              ? "Заблокировать "
                              : "Разблокировать ") + user.login
                          }
                          onClick={() =>
                            openAction({
                              user,
                              action:
                                user.active && !user.locked_until
                                  ? "block"
                                  : "unblock",
                            })
                          }
                        >
                          {user.active && !user.locked_until
                            ? "Заблокировать"
                            : "Разблокировать"}
                        </button>
                        <button
                          className="link remove-account"
                          type="button"
                          aria-label={"Удалить учётную запись " + user.login}
                          onClick={() => openAction({ user, action: "remove" })}
                        >
                          Удалить
                        </button>
                      </>
                    ) : (
                      user.roles.length > 0 && (
                        <small>
                          Для управления учётной записью нужны права
                          администратора во всех проектах сотрудника.
                        </small>
                      )
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {dialog && (
        <AccountAction
          {...dialog}
          close={() => openAction(undefined)}
          refresh={reload}
        />
      )}
      <Dialog
        transitionDuration={{ enter: 160, exit: 0 }}
        open={!!target}
        fullWidth
        maxWidth={creating ? "md" : "sm"}
        onClose={close}
        aria-labelledby="grant-title"
        className="grant-dialog"
      >
        <DialogTitle id="grant-title">
          {creating
            ? "Новая учётная запись"
            : "Роли сотрудника · " + target?.login}
        </DialogTitle>
        <DialogContent>
          <p className="grant-project">{projectName}</p>
          <div className={creating ? "account-layout" : undefined}>
            {creating && (
              <div className="create-account">
                <label>
                  Логин
                  <input
                    autoFocus
                    autoComplete="off"
                    disabled={saving}
                    value={login}
                    onChange={(e) => {
                      name(e.target.value);
                      alert("");
                    }}
                    maxLength={64}
                  />
                </label>
                <small>
                  3–64 символа. Буквы, цифры, точка, дефис и подчёркивание.
                </small>
                <TemporaryPassword
                  value={password}
                  change={change}
                  disabled={saving}
                />
              </div>
            )}
            <div role="group" aria-label="Полномочия в проекте">
              {creating && <strong>Роли в проекте</strong>}
              {order.map((key) => (
                <label key={key} className="grant-option">
                  <input
                    type="checkbox"
                    checked={roles.includes(key)}
                    disabled={saving}
                    aria-label={labels[key]}
                    aria-describedby={"description-" + key}
                    onChange={(e) =>
                      edit(
                        e.target.checked
                          ? roles.concat(key)
                          : roles.filter((k) => k !== key),
                      )
                    }
                  />
                  <span>
                    <strong>{labels[key]}</strong>
                    <span id={"description-" + key}>{descriptions[key]}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="grant-summary" aria-live="polite">
            <strong>После сохранения</strong>
            {roles.length ? (
              <RoleList roles={roles} />
            ) : (
              <span className="revoke">
                {creating
                  ? "Выберите хотя бы одну роль."
                  : "Сотрудник потеряет доступ к этому проекту."}
              </span>
            )}
          </div>
        </DialogContent>
        {error && (
          <div role="alert" className="account-error">
            {error}
          </div>
        )}
        <DialogActions>
          <B on={close} disabled={saving}>
            Отмена
          </B>
          <B
            main
            danger={!creating && !roles.length}
            disabled={!changed || saving || (creating && !valid)}
            on={assign}
          >
            {creating
              ? "Создать"
              : roles.length
                ? "Сохранить назначение"
                : "Отозвать доступ"}
          </B>
        </DialogActions>
      </Dialog>
    </>
  );
}
