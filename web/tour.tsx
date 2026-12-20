import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "./appearance";
import { stepsFor, target, type Step } from "./tourSteps";
import "./tour.css";

const name = "Знакомство с интерфейсом";

export function Tour({ page, roles }: { page: string; roles: string[] }) {
  const [steps, start] = useState<Step[]>([]);
  const close = useCallback(() => start([]), []);
  return (
    <>
      <button
        className="tour-trigger"
        type="button"
        aria-label={name}
        title={name}
        aria-haspopup="dialog"
        onClick={() => start(stepsFor(page, roles))}
      >
        <Glyph name="help" />
      </button>
      {!!steps.length &&
        createPortal(<Guide steps={steps} close={close} />, document.body)}
    </>
  );
}

// Keep the cutout on the control itself, including in scrollable tables and editors.
function place(dialog: HTMLDialogElement, el: HTMLElement) {
  const ring = dialog.querySelector<HTMLElement>(".tour-ring")!;
  const card = dialog.querySelector<HTMLElement>(".tour-card")!;
  const w = dialog.clientWidth,
    h = dialog.clientHeight;
  const r = el.getBoundingClientRect();
  const gap = 20,
    edge = 12;
  const cx = r.x + r.width / 2,
    cy = r.y + r.height / 2;
  const width = card.offsetWidth;
  const below = h - r.bottom,
    above = r.top;
  const side =
    Math.max(w - r.right, r.left) >= width + gap + edge &&
    Math.max(above, below) < card.scrollHeight + gap + edge;
  const down = below >= card.scrollHeight + gap + edge || below > above;
  const space = side ? h - 2 * edge : Math.max(above, below) - gap - edge;
  card.style.maxHeight = Math.max(80, space) + "px";
  const height = card.offsetHeight;
  const clamp = (v: number, limit: number) =>
    Math.max(edge, Math.min(v, limit - edge));
  const x = side
    ? r.left > w - r.right
      ? r.left - gap - width
      : r.right + gap
    : cx - width / 2;
  const y = side
    ? cy - height / 2
    : down
      ? r.bottom + gap
      : r.top - gap - height;
  Object.assign(card.style, {
    left: clamp(x, w - width) + "px",
    top: clamp(y, h - height) + "px",
  });
  Object.assign(ring.style, {
    left: r.left - 5 + "px",
    top: r.top - 5 + "px",
    width: r.width + 10 + "px",
    height: r.height + 10 + "px",
  });
}

function Guide({ steps, close }: { steps: Step[]; close: () => void }) {
  const [index, show] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const step = steps[index],
    last = index === steps.length - 1;
  const next = () => (last ? close() : show(index + 1));
  const back = () => {
    for (let i = index - 1; i >= 0; i--)
      if (target(steps[i].selector)) {
        show(i);
        break;
      }
  };
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.querySelector<HTMLButtonElement>(".tour-trigger");
    const parents = new Map<Element, [number, number]>();
    // Remember the original positions before any step scrolls a nested container.
    for (const { selector } of steps) {
      let node = target(selector)?.parentElement;
      while (node && !parents.has(node)) {
        parents.set(node, [node.scrollLeft, node.scrollTop]);
        node = node.parentElement;
      }
    }
    dialog.showModal();
    dialog
      .querySelector<HTMLButtonElement>(".tour-next")
      ?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      trigger?.focus({ preventScroll: true });
      parents.forEach(([left, top], el) => {
        if (el.isConnected && (el.scrollLeft !== left || el.scrollTop !== top))
          el.scrollTo({ left, top, behavior: "instant" });
      });
    };
  }, [steps]);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const card = dialog.querySelector<HTMLElement>(".tour-card")!;
    card.scrollTop = 0;
    const update = () => {
      const el = target(step.selector);
      if (!el) {
        const available = steps.findIndex(
          (s, i) => i > index && target(s.selector),
        );
        if (available < 0) close();
        else show(available);
        return;
      }
      const r = el.getBoundingClientRect();
      const bottom =
        document.querySelector(".shell")?.getBoundingClientRect().bottom ??
        dialog.clientHeight;
      if (
        !el.closest(".assistant-dock") &&
        (r.top < 8 ||
          r.bottom > Math.min(dialog.clientHeight, bottom) - 8 ||
          r.left < 0 ||
          r.right > dialog.clientWidth)
      )
        el.scrollIntoView({
          block: "center",
          inline: "nearest",
          behavior: "instant",
        });
      place(dialog, el);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(dialog);
    observer.observe(card);
    const main = document.querySelector("main");
    if (main) observer.observe(main);
    const el = target(step.selector);
    if (el) observer.observe(el);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update, true);
    };
  }, [index, steps, step, close]);
  return (
    <dialog
      className="tour"
      ref={ref}
      aria-label={name}
      aria-describedby="tour-content"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" ||
          e.key === "ArrowLeft" ||
          e.key === "ArrowRight"
        ) {
          e.preventDefault();
          if (e.key === "Escape") close();
          else if (e.key === "ArrowLeft") back();
          else if (!last) next();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="tour-ring" aria-hidden="true" />
      <div className="tour-card">
        <button
          type="button"
          className="tour-close"
          aria-label="Закрыть подсказки"
          title="Закрыть · Esc"
          onClick={close}
        >
          <Glyph name="close" />
        </button>
        <div id="tour-content" aria-live="polite" aria-atomic="true">
          <div className="tour-count">
            Шаг {index + 1} из {steps.length}
            {step.role && " · " + step.role}
          </div>
          <h2>{step.title}</h2>
          <p>{step.text}</p>
        </div>
        <div className="tour-controls">
          <button type="button" onClick={index ? back : close}>
            {index ? "Назад" : "Пропустить"}
          </button>
          <button type="button" className="tour-next" onClick={next}>
            {last ? "Готово" : "Далее"}
            <span aria-hidden="true">{last ? "✓" : "→"}</span>
          </button>
        </div>
        <div className="tour-progress" aria-hidden="true">
          <div style={{ width: (100 * (index + 1)) / steps.length + "%" }} />
        </div>
      </div>
    </dialog>
  );
}
