import type { BackupCheck } from "./contracts/BackupCheck";
import type { BackupSaved } from "./contracts/BackupSaved";
import type { ImportChoices } from "./contracts/ImportChoices";
import type { ImportDone } from "./contracts/ImportDone";
import type { ImportPreview } from "./contracts/ImportPreview";
import type { Host } from "./host";

export interface BackupApi {
  /** What a backup would leave out although it exists nowhere else. */
  check(): Promise<BackupCheck>;
  /** Asks where to save. Null when the user closed the dialog. */
  save(): Promise<BackupSaved | null>;
  /** Asks for a file and checks it. Nothing changes before `import`. */
  open(): Promise<ImportPreview | null>;
  import(choices: ImportChoices): Promise<ImportDone>;
  cancel(): Promise<void>;
}

/** Missing where the app has no file dialogs. */
export function backupApi(call: Host["call"]): BackupApi | undefined {
  if (typeof navigator === "undefined" || !navigator.platform.startsWith("Win")) return undefined;
  return {
    check: () => call<BackupCheck>("check_backup"),
    save: () => call<BackupSaved | null>("export_backup"),
    open: () => call<ImportPreview | null>("open_backup"),
    import: (choices) => call<ImportDone>("import_backup", { choices }),
    cancel: () => call<void>("cancel_import"),
  };
}
