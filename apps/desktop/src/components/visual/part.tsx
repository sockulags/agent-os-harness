import { useMemo } from "react";
import { message } from "@/lib/utils";
import { CodeBlock } from "../code-block";
import { Choice } from "./choice";
import { Difference } from "./difference";
import { parsePart, type PartName, type PartSpec } from "./spec";
import { Steps } from "./steps";

/** Spec 101: one part of the toolbox, from the content an agent wrote. */
export function Part({ part, source }: { part: PartName; source: string }) {
  const { spec, error } = useMemo((): { spec?: PartSpec; error?: string } => {
    try { return { spec: parsePart(part, source) }; } catch (failure) { return { error: message(failure) }; }
  }, [part, source]);
  if (!spec) return (
    <div>
      <CodeBlock language="json" code={source} />
      <p role="status" className="mt-1 whitespace-pre-wrap text-xs text-destructive">{error}</p>
    </div>
  );
  if (spec.part === "difference") return <Difference spec={spec} />;
  return spec.part === "steps" ? <Steps spec={spec} /> : <Choice spec={spec} />;
}

/** While the agent still writes its content. */
export function PartToCome() {
  return <div role="status" className="grid min-h-32 place-items-center text-sm text-muted-foreground">Drawing…</div>;
}
