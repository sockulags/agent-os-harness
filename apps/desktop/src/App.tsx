import { useEffect, useState } from "react";

import type { Api } from "./api";
import styles from "./App.module.css";
import type { CapabilityMatrix } from "./contracts/CapabilityMatrix";
import { MatrixPage } from "./pages/MatrixPage";

type Loaded = { state: "loading" } | { state: "ready"; matrix: CapabilityMatrix | null } | { state: "error"; message: string };

export function App({ api }: { api: Api }) {
  const [version, setVersion] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<Loaded>({ state: "loading" });

  useEffect(() => {
    api.appVersion().then(setVersion, () => setVersion(null));
    api.probeMatrix().then(
      (loaded) => setMatrix({ state: "ready", matrix: loaded }),
      (error: unknown) => setMatrix({ state: "error", message: String(error) }),
    );
  }, [api]);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <h1 className={styles.name}>Harness</h1>
        <span className={styles.version} data-testid="version">
          {version ? `v${version}` : ""}
        </span>
      </header>
      <main className={styles.main}>
        <MatrixPage loaded={matrix} />
      </main>
    </div>
  );
}
