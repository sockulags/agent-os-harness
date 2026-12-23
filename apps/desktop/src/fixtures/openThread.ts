import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { SAMPLE_META } from "./sample-thread";

/** The selection that opens the sample thread. */
export const thread = { kind: "thread", id: SAMPLE_META.id } as const;

afterEach(() => { cleanup(); localStorage.clear(); });
