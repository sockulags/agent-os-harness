import {
  IconAlertTriangle, IconAppWindow, IconCheck, IconClock, IconCloud, IconCode, IconDatabase, IconDeviceDesktop, IconDeviceMobile,
  IconEye, IconFile, IconFlask, IconFolder, IconGitBranch, IconKey, IconLock, IconMail, IconMessage, IconRobot, IconRocket,
  IconSearch, IconSend, IconServer, IconSettings, IconUser, type Icon,
} from "@tabler/icons-react";
import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { Handle, PartFrame, STAGE, SURFACE } from "./frame";
import { clamp, scrub } from "./scrub";
import type { StepsSpec } from "./spec";

const ICONS = new Map<string, Icon>(Object.entries({
  alert: IconAlertTriangle, app: IconAppWindow, check: IconCheck, clock: IconClock, cloud: IconCloud, code: IconCode, database: IconDatabase,
  computer: IconDeviceDesktop, phone: IconDeviceMobile, eye: IconEye, file: IconFile, test: IconFlask, folder: IconFolder, branch: IconGitBranch,
  key: IconKey, lock: IconLock, mail: IconMail, message: IconMessage, agent: IconRobot, release: IconRocket, search: IconSearch,
  send: IconSend, server: IconServer, settings: IconSettings, user: IconUser,
}));

const FIRST = 0.09, SPAN = 0.82;
const share = (x: number) => `${x * 100}%`;

export function Steps({ spec }: { spec: StepsSpec }) {
  const { title, steps } = spec;
  const stage = useRef<HTMLDivElement>(null);
  const lit = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const stops = steps.map((_, i) => FIRST + SPAN * i / (steps.length - 1));
  useLayoutEffect(() => {
    const marks = [...stage.current!.querySelectorAll<HTMLElement>("[data-mark]")];
    const lines = [...words.current!.children] as HTMLElement[];
    return scrub(stage.current!, {
      start: FIRST,
      stops: steps.map((_, i) => FIRST + SPAN * i / (steps.length - 1)),
      say: (at) => [steps[at]!.title, steps[at]!.text].filter(Boolean).join(". "),
      draw(x, at, width) {
        handle.current!.style.transform = `translate3d(${x * width}px,0,0)`;
        lit.current!.style.transform = `scaleX(${clamp((x - FIRST) / SPAN, 0, 1)})`;
        marks.forEach((mark, i) => {
          const near = clamp(1 - Math.abs(at - i), 0, 1);
          mark.style.opacity = String(0.55 + 0.45 * near);
          mark.style.transform = `scale(${1 + 0.16 * near})`;
        });
        lines.forEach((line, i) => {
          const seen = clamp(1 - Math.abs(at - i) * 2.2, 0, 1);
          line.style.visibility = seen ? "visible" : "hidden";
          line.style.opacity = String(seen);
        });
      },
    });
  }, [steps]);
  return (
    <PartFrame title={title}>
      <div ref={stage} role="slider" tabIndex={0} aria-label={title} className={cn(STAGE, SURFACE, "h-[8.25rem] @min-[36rem]:h-[9.75rem]")}>
        {[false, true].map((bright) => (
          <div key={String(bright)} ref={bright ? lit : undefined} style={{ left: share(FIRST), width: share(SPAN) }}
            className={cn("absolute top-[5.75rem] h-0.5 origin-left rounded-full", bright ? "bg-primary will-change-transform" : "bg-foreground/20")} />
        ))}
        {steps.map((step, i) => {
          const Icon = ICONS.get(step.icon ?? "");
          return (
            <div key={i} aria-hidden className="absolute inset-y-0 flex w-0 flex-col items-center" style={{ left: share(stops[i]!) }}>
              <span data-mark className="absolute top-6 grid size-8 place-items-center will-change-[transform,opacity]">
                {Icon ? <Icon className="size-[1.875rem]" stroke={1.6} /> : <span className="text-xl font-semibold tabular-nums">{i + 1}</span>}
              </span>
              <span className="absolute top-[5.5rem] size-2.5 rounded-full bg-background ring-2 ring-foreground/35" />
              {/* A phone has no room for the names, so there only the step under the handle is named. */}
              <span className="absolute top-[7.25rem] hidden truncate px-1 text-center text-[0.8125rem] text-muted-foreground @min-[36rem]:block"
                style={{ width: `${Math.min(18, 82 / (steps.length - 1))}cqw` }}>{step.title}</span>
            </div>
          );
        })}
        <Handle ref={handle} className="top-[4.6875rem]" />
      </div>
      {/* Every step has its words in place from the start, so the thread never moves. */}
      <div ref={words} className="mt-2 grid">
        {steps.map((step, i) => (
          <p key={i} className="col-start-1 row-start-1 text-pretty"><b className="font-semibold">{step.title}</b>{step.text && <><br />{step.text}</>}</p>
        ))}
      </div>
    </PartFrame>
  );
}
