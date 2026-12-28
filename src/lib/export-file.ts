// Phase 8 P0-1: export overwrite protection dialog.
// No conflict -> written directly. Conflict -> Timpa / Simpan dengan nama
// baru / Batal. Cancel changes nothing; no timestamp fallback.

import { el } from "../ui/dom";
import { openModal, promptText } from "../ui/modal";

export interface ExportFileResult {
  status: "written" | "conflict";
  path: string;
  fileName: string;
  existingSize: number | null;
  existingModifiedMs: number | null;
}

/** Export-folder state from the backend (P10-13). */
export interface ExportFolderInfo {
  customPath: string | null;
  defaultPath: string;
  effectivePath: string;
  isCustom: boolean;
  /** Honest problem with the stored folder right now, or null. */
  problem: string | null;
}

export type ExportAttempt = (
  fileName: string,
  overwrite: boolean,
  expectedSize: number | null,
  expectedModifiedMs: number | null,
) => Promise<ExportFileResult>;

type Choice = "overwrite" | "rename" | "cancel";

function conflictDialog(result: ExportFileResult): Promise<Choice> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice: Choice): void => {
      if (settled) return;
      settled = true;
      handle.close();
      resolve(choice);
    };
    const actions = [
      el("button", { class: "btn", type: "button", text: "Batal", onclick: () => finish("cancel") }),
      el("button", {
        class: "btn",
        type: "button",
        text: "Simpan dengan nama baru",
        onclick: () => finish("rename"),
      }),
      el("button", {
        class: "btn btn--danger",
        type: "button",
        text: "Timpa",
        onclick: () => finish("overwrite"),
      }),
    ];
    const handle = openModal({
      title: "File ekspor sudah ada",
      body: el("div", {
        class: "modal-text",
        text:
          `File ${result.fileName} sudah ada di folder ekspor (${result.path}). ` +
          "Timpa menggantinya, nama baru menyimpan salinan terpisah, Batal tidak mengubah apa pun.",
      }),
      actions,
      width: 480,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve("cancel");
        }
      },
    });
  });
}

/** Runs an export, asking on conflict. Returns the written path, or null on Batal. */
export async function exportWithOverwriteDialog(
  initialName: string,
  attempt: ExportAttempt,
): Promise<string | null> {
  let name = initialName;
  for (;;) {
    const result = await attempt(name, false, null, null);
    if (result.status === "written") return result.path;
    const choice = await conflictDialog(result);
    if (choice === "cancel") return null;
    if (choice === "overwrite") {
      const done = await attempt(
        result.fileName,
        true,
        result.existingSize,
        result.existingModifiedMs,
      );
      if (done.status === "written") return done.path;
      // File changed since the dialog: ask again with the fresh conflict.
      name = done.fileName;
      continue;
    }
    const newName = await promptText({
      title: "Simpan dengan nama baru",
      label: "Nama file baru",
      value: result.fileName,
      confirmLabel: "Simpan",
      validate: (value) =>
        value.trim().length === 0 ? "Nama file tidak boleh kosong." : null,
    });
    if (newName === null) return null;
    name = newName.trim();
  }
}
