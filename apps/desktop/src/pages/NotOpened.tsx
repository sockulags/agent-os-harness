import { Button } from "@/components/ui/button";

/** Stands where the thread would, so the user knows which one it is and can ask for it again. */
export function NotOpened({ title, why, onRetry }: { title?: string; why: string; onRetry(): void }) {
  return (
    <div role="alert" className="m-auto flex w-full max-w-md flex-col items-start gap-1 p-6">
      <h1 className="text-lg font-semibold wrap-anywhere">{title ?? "This thread"}</h1>
      <p>This thread could not be opened.</p>
      <p className="text-sm text-muted-foreground wrap-anywhere">{why}</p>
      <Button className="mt-3" onClick={onRetry}>Try again</Button>
    </div>
  );
}
