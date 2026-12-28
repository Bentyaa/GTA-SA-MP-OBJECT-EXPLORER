// P10-1 — shared crash-recovery check for app startup (dashboard) and
// Mapping Studio. One finder, one modal, one session gate, so the
// draft is offered exactly once per session wherever the user lands
// first. Nothing is applied or discarded silently: Pulihkan / Buang /
// Nanti are explicit buttons, and closing the modal counts as Nanti.

import { formatNumber, formatTimestamp } from "./format";
import { sceneDraftClear, sceneDraftList, sceneList } from "./scenes";
import type { SceneDraftSummary } from "./types";
import { RecoveryPromptGate, selectRecoverableDrafts } from "../studio/environment";
import { el } from "../ui/dom";
import { openModal } from "../ui/modal";

/** Session-wide gate shared by the startup and Studio prompts. */
export const recoveryGate = new RecoveryPromptGate();

let pendingRecoveryKey: string | null = null;

/**
 * Remember that the user chose Pulihkan outside Studio; Studio
 * consumes this on init and loads the draft dirty, without a second
 * modal.
 */
export function setPendingRecovery(draftKey: string): void {
  pendingRecoveryKey = draftKey;
}

export function takePendingRecovery(): string | null {
  const key = pendingRecoveryKey;
  pendingRecoveryKey = null;
  return key;
}

export function peekPendingRecovery(): string | null {
  return pendingRecoveryKey;
}

/**
 * Drafts worth offering, newest first. Throws on IPC failure — the
 * caller must surface it honestly (P10-1: no silent `[]`).
 */
export async function findRecoverableDrafts(): Promise<SceneDraftSummary[]> {
  const [listed, scenes] = await Promise.all([sceneDraftList(), sceneList()]);
  const updatedById = new Map(scenes.map((sc) => [sc.id, sc.updatedAt]));
  return selectRecoverableDrafts(listed, updatedById);
}

export interface RecoveryPromptHandlers {
  onRecover: (draft: SceneDraftSummary) => void;
  onDiscard?: (draft: SceneDraftSummary) => void;
  onLater?: (draft: SceneDraftSummary) => void;
  onError?: (message: string) => void;
}

/**
 * Show the Pulihkan / Buang draft / Nanti modal for one draft. The
 * session gate is marked when the modal is shown, so no second modal
 * for the same draft version can appear later in this session.
 */
export function promptRecoveryDraft(
  draft: SceneDraftSummary,
  handlers: RecoveryPromptHandlers,
): void {
  recoveryGate.markPrompted(draft);
  const body = el(
    "div",
    { class: "modal-text" },
    `Draft autosave "${draft.sceneName || "Untitled Scene"}" ditemukan ` +
      `(${formatNumber(draft.objectCount)} objek, ${formatTimestamp(draft.updatedAt)}). ` +
      "Draft ini belum tersimpan manual — kemungkinan aplikasi tertutup/crash " +
      "sebelum sempat menyimpan. Scene tersimpan tidak berubah.",
  );
  const handle = openModal({
    title: "Pulihkan draft autosave?",
    body,
    width: 520,
    actions: [
      el("button", {
        class: "btn",
        type: "button",
        text: "Nanti",
        onclick: () => {
          handle.close();
          handlers.onLater?.(draft);
        },
      }),
      el("button", {
        class: "btn btn--danger",
        type: "button",
        text: "Buang draft",
        onclick: () => {
          void (async () => {
            try {
              await sceneDraftClear(draft.draftKey);
              handle.close();
              handlers.onDiscard?.(draft);
            } catch (error) {
              handle.close();
              handlers.onError?.(
                `Gagal membuang draft autosave: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
          })();
        },
      }),
      el("button", {
        class: "btn btn--accent",
        type: "button",
        text: "Pulihkan draft",
        onclick: () => {
          handle.close();
          handlers.onRecover(draft);
        },
      }),
    ],
  });
}

/**
 * Honest warning when the draft check itself fails. The draft (if
 * any) is untouched; the user can retry or continue without recovery.
 */
export function promptRecoveryError(
  message: string,
  onRetry?: () => void,
): void {
  const body = el(
    "div",
    { class: "modal-text" },
    "Pemeriksaan draft autosave gagal, jadi pemulihan tidak bisa " +
      `ditawarkan saat ini. Draft yang mungkin ada tidak diubah. (${message})`,
  );
  const actions = [
    el("button", {
      class: "btn",
      type: "button",
      text: "Tutup",
      onclick: () => handle.close(),
    }),
  ];
  if (onRetry) {
    actions.push(
      el("button", {
        class: "btn btn--accent",
        type: "button",
        text: "Coba lagi",
        onclick: () => {
          handle.close();
          onRetry();
        },
      }),
    );
  }
  const handle = openModal({
    title: "Gagal memeriksa draft autosave",
    body,
    width: 520,
    actions,
  });
}
