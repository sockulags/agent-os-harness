import type { ComponentProps } from "react"
import { cn } from "cn"

interface Props extends Omit<ComponentProps<"button">, "onChange" | "children"> {
  checked: boolean
  onChange(checked: boolean): void
}

function Switch({ checked, onChange, className, ...props }: Props) {
  return (
    <button
      type="button"
      role="switch"
      data-slot="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        "tap w-9 shrink-0 rounded-full bg-foreground/25 p-0.5 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-checked:bg-primary",
        className
      )}
      {...props}
    >
      <span className={cn("block size-4 rounded-full bg-white shadow transition-transform", checked && "translate-x-4")} />
    </button>
  )
}

export { Switch }
