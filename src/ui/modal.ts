// Custom DOM modals — wry/WebView2 does not provide window.prompt/confirm in
// the Tauri shell, and no native dialog plugin is installed (offline-only app).
//
// P12-6 accessibility: only the topmost stacked modal answers
// Esc/Tab (previously every stacked modal closed on one Esc), focus
// moves into the dialog on open, Tab wraps inside it, Esc always
// closes, and focus returns to the opener on close. Enter confirms
// only through the focused button / prompt input, never globally.

import { trapTabIndex } from "../studio/workflow-a11y";
import { el, icon, replace } from "./dom";

export interface ModalOptions {
  title: string;
  body: HTMLElement;
  actions?: HTMLElement[];
  width?: number;
  onClose?: () => void;
}

export interface ModalHandle {
  close(): void;
  root: HTMLElement;
}

let openModals = 0;
let modalSeq = 0;
const modalStack: object[] = [];

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

export function openModal(options: ModalOptions): ModalHandle {
  const overlay = el("div", { class: "modal-backdrop", role: "presentation" });
  const token = {};
  const previouslyFocused =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;

  const handle: ModalHandle = {
    root: overlay,
    close() {
      if (closed) return;
      closed = true;
      openModals = Math.max(0, openModals - 1);
      const at = modalStack.indexOf(token);
      if (at >= 0) modalStack.splice(at, 1);
      window.removeEventListener("keydown", onKey, true);
      overlay.remove();
      // Restore focus to the opener when it is still in the document;
      // never yank focus if the user already moved it elsewhere
      // outside a closing stack.
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
      options.onClose?.();
    },
  };

  function onKey(event: KeyboardEvent): void {
    // Only the topmost modal reacts: one Esc closes one dialog.
    if (modalStack[modalStack.length - 1] !== token) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handle.close();
      return;
    }
    if (event.key === "Tab") {
      const panel = overlay.querySelector<HTMLElement>(".modal");
      if (!panel) return;
      const focusables = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (node) => node.offsetParent !== null || node === document.activeElement,
      );
      const current = focusables.indexOf(document.activeElement as HTMLElement);
      const next = trapTabIndex(focusables.length, current, event.shiftKey);
      event.preventDefault();
      if (next >= 0) focusables[next].focus();
      else panel.focus();
    }
  }

  const closeBtn = el(
    "button",
    {
      class: "modal-close",
      type: "button",
      title: "Tutup (Esc)",
      "aria-label": "Tutup dialog",
      onclick: () => handle.close(),
    },
    icon("close", 16),
  );

  const footer = options.actions ? el("div", { class: "modal-footer" }, ...options.actions) : null;
  modalSeq += 1;
  const titleId = `modal-title-${modalSeq}`;

  const panel = el(
    "div",
    {
      class: "modal",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": titleId,
      tabindex: -1,
      style: options.width ? `width:min(${options.width}px, calc(100vw - 48px))` : undefined,
    },
    el(
      "div",
      { class: "modal-head" },
      el("h2", { class: "modal-title", id: titleId, text: options.title }),
      closeBtn,
    ),
    el("div", { class: "modal-body" }, options.body),
    footer,
  );

  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) handle.close();
  });

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  openModals += 1;
  modalStack.push(token);
  window.addEventListener("keydown", onKey, true);
  // Initial focus: first real control in the body/footer (prompt
  // input, primary action), else the panel itself. Deferred so
  // callers that focus a specific field right after opening win.
  window.setTimeout(() => {
    if (closed || modalStack[modalStack.length - 1] !== token) return;
    if (panel.contains(document.activeElement)) return;
    const first = panel.querySelector<HTMLElement>(
      `.modal-body ${FOCUSABLE}, .modal-footer ${FOCUSABLE}`,
    );
    (first ?? panel).focus();
  }, 0);
  return handle;
}

export interface PromptOptions {
  title: string;
  label: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
  validate?: (value: string) => string | null;
}

export function promptText(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(value);
    };

    modalSeq += 1;
    const inputId = `modal-prompt-input-${modalSeq}`;
    const errorId = `modal-prompt-error-${modalSeq}`;
    const input = el("input", {
      class: "input",
      id: inputId,
      type: "text",
      value: options.value ?? "",
      placeholder: options.placeholder ?? "",
      autocomplete: "off",
      "aria-describedby": errorId,
    });
    const errorLine = el("div", {
      class: "modal-error",
      id: errorId,
      role: "alert",
      text: "",
    });

    const submit = (): void => {
      const raw = input.value;
      const problem = options.validate ? options.validate(raw) : null;
      if (problem) {
        errorLine.textContent = problem;
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      input.removeAttribute("aria-invalid");
      finish(raw);
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });

    const body = el(
      "div",
      { class: "modal-form" },
      el("label", { class: "form-label", for: inputId, text: options.label }),
      input,
      errorLine,
    );

    const actions = [
      el("button", { class: "btn", type: "button", text: "Batal", onclick: () => finish(null) }),
      el(
        "button",
        { class: "btn btn--accent", type: "button", text: options.confirmLabel ?? "OK", onclick: submit },
      ),
    ];

    const handle = openModal({
      title: options.title,
      body,
      actions,
      width: 460,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      },
    });

    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  });
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(value);
    };

    const cancelBtn = el("button", {
      class: "btn",
      type: "button",
      text: "Batal",
      onclick: () => finish(false),
    });
    const confirmBtn = el("button", {
      class: options.danger ? "btn btn--danger" : "btn btn--accent",
      type: "button",
      text: options.confirmLabel ?? "Lanjut",
      onclick: () => finish(true),
    });
    const actions = [cancelBtn, confirmBtn];

    const handle = openModal({
      title: options.title,
      body: el("div", { class: "modal-text", text: options.message }),
      actions,
      width: 440,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
    // Enter must not confirm a destructive action by accident:
    // danger dialogs start focused on Batal, safe ones on confirm.
    window.setTimeout(() => (options.danger ? cancelBtn : confirmBtn).focus(), 0);
  });
}

/** Replaces the body of an open modal (used by the scene manager refresh). */
export function setModalBody(handle: ModalHandle, ...children: HTMLElement[]): void {
  const body = handle.root.querySelector(".modal-body");
  if (body) {
    replace(body, ...children);
  }
}

export function modalIsOpen(): boolean {
  return openModals > 0;
}
