import { Component, type ErrorInfo, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { message } from "@/lib/utils";

interface Props {
  /** What failed, as the start of a sentence. */
  name: string;
  report?: (message: string) => Promise<void>;
  /** A new value draws again after a failure, without remounting what works. */
  resetKey?: string | null;
  children: ReactNode;
}

/** One surface that cannot draw says so, and the rest of the window keeps working. */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(reason: unknown) {
    return { error: reason instanceof Error ? reason : new Error(message(reason)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    const stack = (error instanceof Error && error.stack) || message(error);
    this.props.report?.(`${this.props.name}: ${stack}${info.componentStack ?? ""}`).catch(() => undefined);
  }

  override componentDidUpdate(before: Props) {
    if (this.state.error && before.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="m-auto flex max-w-md flex-col items-start gap-3 p-6 text-sm">
        <p className="font-medium">{this.props.name} could not be shown.</p>
        <p className="text-muted-foreground wrap-anywhere">{error.message}</p>
        <Button variant="outline" size="sm" onClick={() => this.setState({ error: null })}>Try again</Button>
      </div>
    );
  }
}
