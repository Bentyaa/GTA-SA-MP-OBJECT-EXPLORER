// Custom DOM modals — wry/WebView2 does not provide window.prompt/confirm in
// the Tauri shell, and no native dialog plugin is installed (offline-only app).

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

export function openModal(options: ModalOptions): ModalHandle {
  const overlay = el("div", { class: "modal-backdrop", role: "presentation" });
  let closed = false;

  const handle: ModalHandle = {
    root: overlay,
    close() {
      if (closed) return;
      closed = true;
      openModals = Math.max(0, openModals - 1);
      window.removeEventListener("keydown", onKey, true);
      overlay.remove();
      options.onClose?.();
    },
  };

  function onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handle.close();
    }
  }

  const closeBtn = el(
    "button",
    { class: "modal-close", type: "button", title: "Tutup", onclick: () => handle.close() },
    icon("close", 16),
  );

  const footer = options.actions ? el("div", { class: "modal-footer" }, ...options.actions) : null;

  const panel = el(
    "div",
    {
      class: "modal",
      role: "dialog",
      "aria-modal": "true",
      style: options.width ? `width:min(${options.width}px, calc(100vw - 48px))` : undefined,
    },
    el("div", { class: "modal-head" }, el("h2", { class: "modal-title", text: options.title }), closeBtn),
    el("div", { class: "modal-body" }, options.body),
    footer,
  );

  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) handle.close();
  });

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
  openModals += 1;
  window.addEventListener("keydown", onKey, true);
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

    const input = el("input", {
      class: "input",
      type: "text",
      value: options.value ?? "",
      placeholder: options.placeholder ?? "",
      autocomplete: "off",
    });
    const errorLine = el("div", { class: "modal-error", text: "" });

    const submit = (): void => {
      const raw = input.value;
      const problem = options.validate ? options.validate(raw) : null;
      if (problem) {
        errorLine.textContent = problem;
        input.focus();
        return;
      }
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
      el("label", { class: "form-label", text: options.label }),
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

    const actions = [
      el("button", { class: "btn", type: "button", text: "Batal", onclick: () => finish(false) }),
      el(
        "button",
        {
          class: options.danger ? "btn btn--danger" : "btn btn--accent",
          type: "button",
          text: options.confirmLabel ?? "Lanjut",
          onclick: () => finish(true),
        },
      ),
    ];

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
