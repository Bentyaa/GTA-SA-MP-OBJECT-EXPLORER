// Command-based undo/redo history.
//
// Commands store only the data they change (item lists, transform before/after,
// group names) — never a snapshot of the whole scene. A command can expose a
// `mergeKey`; when the top of the undo stack has the same key and `absorb()`
// succeeds, the new command is folded into it (used for numeric input typing).

export interface Command {
  /** Human-readable label shown in the status bar (e.g. "Move 3 objects"). */
  label: string;
  execute(): void;
  undo(): void;
  /**
   * Instance ids this command touches, when known (Phase 6 P6-5). Lets the
   * history listener sync only those visuals instead of the whole scene.
   * Undefined = unknown, listener must do a full sync. Semantics of
   * execute/undo are unchanged.
   */
  affectedIds?: readonly string[];
  /**
   * False when the command cannot change any 3D visual (rename, group tag):
   * the listener may skip visual sync entirely. Default true.
   */
  affectsVisuals?: boolean;
  /** Commands with an equal non-empty mergeKey may be merged into one entry. */
  mergeKey?: string;
  /** Absorb a newer command. Return true when merged. */
  absorb?(next: Command): boolean;
}

const HISTORY_LIMIT = 250;

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private listener: (cmd: Command) => void;

  constructor(listener: (cmd: Command) => void) {
    this.listener = listener;
  }

  /** Executes a command and records it. */
  execute(cmd: Command): void {
    cmd.execute();
    this.redoStack = [];
    this.accept(cmd);
    this.listener(cmd);
  }

  /** Records a command the caller already applied (e.g. a gizmo drag). */
  pushApplied(cmd: Command): void {
    this.redoStack = [];
    this.accept(cmd);
    this.listener(cmd);
  }

  private accept(cmd: Command): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (cmd.mergeKey && top && top.mergeKey === cmd.mergeKey && top.absorb?.(cmd)) {
      return;
    }
    this.undoStack.push(cmd);
    if (this.undoStack.length > HISTORY_LIMIT) {
      this.undoStack.shift();
    }
  }

  undo(): string | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    cmd.undo();
    this.redoStack.push(cmd);
    this.listener(cmd);
    return cmd.label;
  }

  redo(): string | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    cmd.execute();
    this.undoStack.push(cmd);
    this.listener(cmd);
    return cmd.label;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undoLabel(): string {
    return this.undoStack[this.undoStack.length - 1]?.label ?? "";
  }

  redoLabel(): string {
    return this.redoStack[this.redoStack.length - 1]?.label ?? "";
  }

  depth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  /**
   * Chronological view for the history panel (Phase 10 P10-7): labels of
   * every retained entry oldest-first — applied (undo) entries followed by
   * undone (redo) entries in the order redo would reapply them — and
   * `current`, how many of them are currently applied. Entries merged via
   * mergeKey are one timeline entry; entries dropped by HISTORY_LIMIT are
   * gone from the timeline, exactly as they are gone from undo.
   */
  timeline(): { labels: string[]; current: number } {
    const labels = this.undoStack.map((cmd) => cmd.label);
    for (let i = this.redoStack.length - 1; i >= 0; i -= 1) {
      labels.push(this.redoStack[i].label);
    }
    return { labels, current: this.undoStack.length };
  }

  /**
   * Jump to a timeline position (0 = nothing applied, labels.length =
   * everything applied) by undoing/redoing sequentially. The position is
   * clamped to the retained range; jumping to the current position (or to
   * NaN) is a no-op. The listener fires exactly once at
   * the end with a synthetic command whose affectedIds is undefined, so
   * the listener does a full sync — a multi-step jump must not pretend
   * only some ids changed. Returns true when it moved.
   */
  jumpTo(position: number): boolean {
    if (Number.isNaN(position)) return false;
    const total = this.undoStack.length + this.redoStack.length;
    const target = Math.max(0, Math.min(total, Math.trunc(position)));
    const from = this.undoStack.length;
    if (target === from) return false;
    while (this.undoStack.length > target) {
      const cmd = this.undoStack.pop() as Command;
      cmd.undo();
      this.redoStack.push(cmd);
    }
    while (this.undoStack.length < target) {
      const cmd = this.redoStack.pop() as Command;
      cmd.execute();
      this.undoStack.push(cmd);
    }
    const steps = Math.abs(target - from);
    this.listener({
      label:
        target < from
          ? `Undo ${steps} langkah (riwayat ${target}/${total})`
          : `Redo ${steps} langkah (riwayat ${target}/${total})`,
      execute() {},
      undo() {},
      // affectedIds deliberately undefined: full sync.
    });
    return true;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
