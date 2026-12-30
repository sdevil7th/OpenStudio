import { recordProjectFXHistory } from "../../utils/projectFXInstances";
/**
 * Command Pattern for Undo/Redo System
 *
 * Each action that modifies state should be wrapped in a Command object.
 * Commands can execute (do) and undo their changes.
 */

export interface Command {
  /** Unique identifier for the command type */
  type: string;

  /** Human-readable description for history panel */
  description: string;

  /** Timestamp when command was executed */
  timestamp: number;

  /** Project replacement invalidates older closures and later redo resources. */
  documentBoundary?: boolean;

  /** Execute the command (do) */
  execute: () => void | boolean | Promise<void | boolean>;

  /** Undo the command */
  undo: () => void | boolean | Promise<void | boolean>;
}

/**
 * Serializable snapshot of a Command (metadata only, no callbacks).
 * Used for persisting undo history display across project save/load.
 */
export interface SerializedCommand {
  type: string;
  description: string;
  timestamp: number;
}

/**
 * Serializable snapshot of the undo/redo history.
 */
export interface SerializedUndoHistory {
  version: 1;
  undoStack: SerializedCommand[];
  redoStack: SerializedCommand[];
}

export interface CommandBatchMetadata {
  type: string;
  description: string;
  timestamp?: number;
  /** Restore ephemeral selection/focus after replaying the child commands. */
  afterExecute?: () => void;
  /** Restore ephemeral selection/focus after undoing the child commands. */
  afterUndo?: () => void;
  /** Resource owners can retire a sequence before project teardown finishes. */
  isCurrent?: () => boolean;
}

/**
 * CommandManager handles the undo/redo stacks and execution
 */
export class CommandManager {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private archived: SerializedUndoHistory = { version: 1, undoStack: [], redoStack: [] };
  private listeners = new Set<() => void>();
  private legacyListener?: () => void;
  private activeBatch: Command[] | null = null;
  private revision = 0;
  private generation = 0;
  private pending: Promise<boolean> | null = null;
  // A native edit started earlier can push during replay or a batch. Only
  // explicit batch steps belong to its rollback and compound history entry.
  private pendingPushes: Command[] = [];
  private batchPending: Promise<boolean> | null = null;
  private batchStepDepth = 0;
  private error = "";
  constructor(private maxHistory = 50) {}

  /** Rebind validated edits to a fresh document owner. No previous listeners,
   * pending calls, navigation commands or native resources are inherited. */
  static resumeEdits(limit: number, undo: Command[], redo: Command[]) {
    if (!Number.isSafeInteger(limit) || limit < 1 || undo.length + redo.length > limit ||
        [...undo, ...redo].some(command => command.documentBoundary))
      throw new Error("Invalid document history");
    const manager = new CommandManager(limit);
    manager.undoStack = undo.slice();
    manager.redoStack = redo.slice();
    return manager;
  }

  isBusy(): boolean { return this.pending !== null || this.batchPending !== null; }
  getError(): string { return this.error; }
  whenIdle(): Promise<boolean> { return this.batchPending ?? this.pending ?? Promise.resolve(true); }
  /** Only the batch coordinator may invoke a step while its UI is busy. */
  withBatchStep<T>(operation: () => T): T {
    if (!this.batchPending) throw new Error("No custom action is running");
    ++this.batchStepDepth;
    try { return operation(); } finally { --this.batchStepDepth; }
  }
  waitForBatchStep(): Promise<boolean> { return this.pending ?? Promise.resolve(true); }
  isBatchStep(): boolean { return this.batchStepDepth > 0; }
  private perform(operation: () => void | boolean | Promise<void | boolean>, commit: () => void): boolean | Promise<boolean> {
    if (this.pending || (this.batchPending && !this.batchStepDepth)) return false;
    this.error = "";
    let result: ReturnType<Command["execute"]>;
    try { result = operation(); }
    catch (error) { this.error = String(error); this.notifyChange(); return false; }
    if (!result || typeof (result as PromiseLike<unknown>).then !== "function") {
      if (result === false) { this.error = "The command could not be completed. Its history position was retained."; this.notifyChange(); return false; }
      commit(); return true;
    }
    const generation = this.generation;
    const pending = Promise.resolve(result).then(value => {
      if (generation !== this.generation) return false;
      if (value === false) { this.error = "The command could not be completed. Its history position was retained."; return false; }
      commit(); return true;
    }).catch(error => {
      if (generation === this.generation) this.error = String(error);
      return false;
    }).finally(() => {
      if (this.pending === pending) {
        this.pending = null;
        if (!this.batchPending) this.flushPendingPushes();
        this.notifyChange();
      }
    });
    this.pending = pending;
    this.notifyChange();
    return pending;
  }
  execute(command: Command): boolean | Promise<boolean> {
    return this.perform(command.execute, () => {
      if (command.documentBoundary) this.archiveLiveHistory();
      this.commitOwned(command);
    });
  }
  push(command: Command): void {
    if (this.isBusy() && !this.isBatchStep()) {
      recordProjectFXHistory(command);
      this.pendingPushes.push(command);
      if (this.pendingPushes.length > this.maxHistory) this.pendingPushes.shift();
      return;
    }
    this.commitOwned(command);
  }
  // execute() has already checked ownership on entry. Its asynchronous commit
  // can arrive after withBatchStep has returned, as can the compound itself.
  private commitOwned(command: Command): void {
    recordProjectFXHistory(command);
    this.append(command);
    if (!this.activeBatch) this.notifyChange();
  }
  private flushPendingPushes(): void {
    for (const command of this.pendingPushes) this.append(command);
    this.pendingPushes = [];
  }
  private append(command: Command): void {
    if (this.activeBatch) { this.activeBatch.push(command); return; }
    this.undoStack.push(command); this.redoStack = [];
    if (this.undoStack.length > this.maxHistory) this.undoStack.shift();
  }
  runBatch(metadata: CommandBatchMetadata, operation: () => void): boolean {
    if (this.isBusy()) return false;
    if (this.activeBatch) { operation(); return false; }
    const commands: Command[] = []; this.activeBatch = commands;
    try {
      const result = operation() as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === "function") throw new Error("CommandManager.runBatch only supports synchronous operations");
    } catch (error) {
      this.activeBatch = null;
      for (const command of [...commands].reverse()) command.undo();
      throw error;
    }
    this.activeBatch = null;
    if (!commands.length) return false;
    metadata.afterExecute?.();
    this.push(this.compoundCommand(metadata, commands));
    return true;
  }
  /** Bounded registry sequences collect ordinary undo-aware commands. */
  runBatchAsync(metadata: CommandBatchMetadata, operation: () => Promise<void>): Promise<boolean> {
    if (this.isBusy() || this.activeBatch) return Promise.resolve(false);
    const generation = this.generation, commands: Command[] = [];
    this.activeBatch = commands;
    this.error = "";
    const batch = Promise.resolve().then(operation).then(() => {
      if (generation !== this.generation || metadata.isCurrent?.() === false) return false;
      if (this.pending) throw new Error("A custom action step did not finish");
      this.activeBatch = null;
      if (commands.length) this.commitOwned(this.compoundCommand(metadata, commands));
      return true;
    }).catch(async error => {
      if (generation !== this.generation || metadata.isCurrent?.() === false) return false;
      try { await this.replayCommands(commands, "undo", undefined, metadata.isCurrent); }
      catch (rollbackError) {
        if (generation !== this.generation || metadata.isCurrent?.() === false) return false;
        this.activeBatch = null;
        if (commands.length) this.commitOwned(this.compoundCommand({ ...metadata, description: `Incomplete: ${metadata.description}` }, commands));
        error = new Error(`${String(error)}. Rollback failed: ${String(rollbackError)}. Completed steps were retained in history.`);
      }
      this.error = String(error);
      return false;
    }).finally(() => {
      if (this.batchPending === batch) {
        this.batchPending = null; this.activeBatch = null;
        this.flushPendingPushes();
        this.notifyChange();
      }
    });
    this.batchPending = batch; this.notifyChange();
    return batch;
  }
  private compoundCommand(metadata: CommandBatchMetadata, commands: Command[]): Command {
    return { type: metadata.type, description: metadata.description, timestamp: metadata.timestamp ?? Date.now(),
      execute: () => this.replayCommands(commands, "execute", metadata.afterExecute, metadata.isCurrent),
      undo: () => this.replayCommands(commands, "undo", metadata.afterUndo, metadata.isCurrent) };
  }
  /** Compensate completed children if replay fails, keeping the entry retryable. */
  private replayCommands(commands: Command[], direction: "execute" | "undo", after?: () => void, isCurrent?: () => boolean): void | Promise<void> {
    const generation = this.generation;
    const ordered = direction === "undo" ? [...commands].reverse() : commands;
    const completed: Command[] = [];
    const compensate = (cause: unknown): never | Promise<never> => {
      if (generation !== this.generation || isCurrent?.() === false) throw cause;
      const opposite = direction === "undo" ? "execute" : "undo";
      const rollback = (index: number): never | Promise<never> => {
        if (generation !== this.generation || isCurrent?.() === false) throw cause;
        if (index < 0) throw cause;
        let result: ReturnType<Command["execute"]>;
        try { result = completed[index][opposite](); }
        catch (error) { throw new Error(`${String(cause)}. Rollback failed: ${String(error)}`); }
        if (result && typeof (result as PromiseLike<unknown>).then === "function")
          return Promise.resolve(result).then(value => {
            if (value === false) throw new Error(`${String(cause)}. Rollback was rejected`);
            return rollback(index - 1);
          }, error => { throw new Error(`${String(cause)}. Rollback failed: ${String(error)}`); });
        if (result === false) throw new Error(`${String(cause)}. Rollback was rejected`);
        return rollback(index - 1);
      };
      return rollback(completed.length - 1);
    };
    const next = (index: number): void | Promise<void> => {
      if (generation !== this.generation || isCurrent?.() === false) throw new Error("The document changed during history replay");
      if (index === ordered.length) {
        try { after?.(); } catch (error) { return compensate(error); }
        return;
      }
      let result: ReturnType<Command["execute"]>;
      try { result = ordered[index][direction](); } catch (error) { return compensate(error); }
      const accepted = (value: void | boolean): void | Promise<void> => {
        if (generation !== this.generation || isCurrent?.() === false) throw new Error("The document changed during history replay");
        if (value === false) return compensate(new Error(`History step failed: ${ordered[index].description}`));
        completed.push(ordered[index]); return next(index + 1);
      };
      return result && typeof (result as PromiseLike<unknown>).then === "function"
        ? Promise.resolve(result).then(accepted, compensate) : accepted(result as void | boolean);
    };
    return next(0);
  }
  undo(): boolean {
    if (!this.canUndo()) return false;
    const command = this.undoStack[this.undoStack.length - 1];
    const result = this.perform(command.undo, () => {
      this.undoStack.pop();
      // A new document lifetime cannot revive queued resource edits from the
      // replaced document. Retain just the replacement's full-snapshot Redo.
      if (command.documentBoundary) this.redoStack = [];
      this.redoStack.push(command); this.notifyChange();
    });
    return typeof result === "boolean" ? result : true;
  }
  redo(): boolean {
    if (!this.canRedo()) return false;
    const command = this.redoStack[this.redoStack.length - 1];
    const result = this.perform(command.execute, () => { this.redoStack.pop(); this.undoStack.push(command); this.notifyChange(); });
    return typeof result === "boolean" ? result : true;
  }
  /** The inactive document was archived. Retire only the transition to
   * that exact slot, preserving edits reachable in the open document. */
  retireDocumentBoundary(command:Command): boolean {
    if (!command.documentBoundary || this.isBusy() || this.activeBatch) return false;
    for (const stack of [this.undoStack,this.redoStack]) {
      const index=stack.indexOf(command);
      if (index<0) continue;
      stack.splice(0,index+1);
      this.notifyChange();
      return true;
    }
    return false;
  }

  canUndo(): boolean { return !this.isBusy() && this.undoStack.length > 0; }
  canRedo(): boolean { return !this.isBusy() && this.redoStack.length > 0; }
  getUndoStack(): Command[] { return [...this.undoStack]; }
  getRedoStack(): Command[] { return [...this.redoStack]; }
  getArchivedHistory(): SerializedUndoHistory { return structuredClone(this.archived); }
  getRevision(): number { return this.revision; }
  clear(): void {
    ++this.generation; this.pending = null; this.pendingPushes = []; this.batchPending = null; this.undoStack = []; this.redoStack = []; this.activeBatch = null;
    this.archived = {version:1,undoStack:[],redoStack:[]}; this.error = ""; this.notifyChange();
  }
  private metadata(command: SerializedCommand): SerializedCommand { return {type:command.type,description:command.description,timestamp:command.timestamp}; }
  private archiveLiveHistory(): void {
    this.archived = this.serialize(); this.undoStack = []; this.redoStack = [];
  }
  serialize(): SerializedUndoHistory {
    return {version:1,undoStack:[...this.archived.undoStack,...this.undoStack.map(c=>this.metadata(c))].slice(-this.maxHistory),
      redoStack:[...this.archived.redoStack,...this.redoStack.map(c=>this.metadata(c))].slice(-this.maxHistory)};
  }
  deserialize(data: SerializedUndoHistory | undefined | null): void {
    if (!data || data.version !== 1) return;
    const valid = (v: SerializedCommand) => v && typeof v.type === "string" && typeof v.description === "string" && Number.isFinite(v.timestamp);
    this.undoStack = []; this.redoStack = [];
    this.archived = {version:1,undoStack:(Array.isArray(data.undoStack)?data.undoStack:[]).filter(valid).slice(-this.maxHistory).map(c=>this.metadata(c)),
      redoStack:(Array.isArray(data.redoStack)?data.redoStack:[]).filter(valid).slice(-this.maxHistory).map(c=>this.metadata(c))};
    this.notifyChange();
  }
  subscribe(callback: () => void): () => void { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  onChange(callback: () => void): void { this.legacyListener = callback; }
  private notifyChange(): void { this.revision += 1; this.legacyListener?.(); for (const listener of this.listeners) listener(); }
}

// Stable facade for existing actions; each retained project owns a real manager.
let activeManager = new CommandManager(50);
const facadeListeners = new Set<() => void>();
let facadeLegacyListener: (() => void) | undefined;
const notifyFacade = () => { facadeLegacyListener?.(); for (const listener of facadeListeners) listener(); };
let unsubscribeActive = activeManager.subscribe(notifyFacade);
export const getActiveCommandManager = () => activeManager;
export function activateCommandManager(manager: CommandManager) {
  if (activeManager.isBusy() || manager.isBusy()) throw new Error("Finish the current history operation before switching projects.");
  unsubscribeActive(); activeManager=manager; unsubscribeActive=manager.subscribe(notifyFacade); notifyFacade();
}
export const commandManager: CommandManager = new Proxy(activeManager, {
  get(_target, key) {
    if (key === "subscribe") return (listener: () => void) => { facadeListeners.add(listener); return () => { facadeListeners.delete(listener); }; };
    if (key === "onChange") return (listener: () => void) => { facadeLegacyListener=listener; };
    const value=Reflect.get(activeManager,key); return typeof value === "function" ? value.bind(activeManager) : value;
  },
});
