/** Two to four choices side by side, one of them on. */
export function Segmented({ label, value, options, disabled, onChange }: {
  label: string;
  value: string;
  options: readonly (readonly [value: string, label: string])[];
  disabled?: boolean;
  onChange(value: string): void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex max-w-full flex-wrap rounded-xl bg-foreground/5 p-0.5"
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step || disabled) return;
        event.preventDefault();
        const at = (options.findIndex(([option]) => option === value) + step + options.length) % options.length;
        const next = options[at];
        if (next) onChange(next[0]);
        (event.currentTarget.children[at] as HTMLElement | undefined)?.focus();
      }}>
      {options.map(([option, name]) => (
        <button key={option} type="button" role="radio" aria-checked={value === option} disabled={disabled}
          tabIndex={value === option ? 0 : -1} onClick={() => { if (option !== value) onChange(option); }}
          className="rounded-[10px] px-3 py-1 pointer-coarse:min-h-10 text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm dark:aria-checked:bg-white/10">
          {name}
        </button>
      ))}
    </div>
  );
}
