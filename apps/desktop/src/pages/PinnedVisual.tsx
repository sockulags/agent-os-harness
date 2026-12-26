import { Button } from "@/components/ui/button";

/** The place beside or above the thread that a pinned visual moves into. */
export function PinnedVisual({ setPanel, onWork }: { setPanel(node: HTMLDivElement | null): void; onWork?(): void }) {
  return (
    <aside aria-label="Pinned visual" className="order-first flex shrink-0 flex-col px-6 pt-3 @min-[56rem]:order-last @min-[56rem]:w-[min(42%,36rem)] @min-[56rem]:pb-6 @min-[56rem]:pl-0">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Pinned visual</span>
        {onWork && <Button variant="ghost" size="xs" className="hidden @min-[56rem]:inline-flex" onClick={onWork}>Show work</Button>}
      </div>
      <div ref={setPanel} className="pinned-content h-[var(--visual-height,28dvh)] max-h-[28dvh] min-h-0 @min-[56rem]:h-auto @min-[56rem]:max-h-none @min-[56rem]:flex-1" />
    </aside>
  );
}
