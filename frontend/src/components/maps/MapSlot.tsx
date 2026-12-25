import { Component, type ReactNode, Suspense } from "react";

import { Skeleton } from "../common/Skeleton";

/**
 * Holds a map that comes in its own file, made with `lazy(() => import("./MyMap"))`. The rest of the page works
 * while that file is on its way, and also when it never arrives or the map crashes.
 */
export class MapSlot extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <p role="status" className="rounded-card bg-amber-soft p-5 text-amber">
          The map could not be loaded. The rest of this page works without it.
        </p>
      );
    }
    return (
      <Suspense fallback={<Skeleton label="Loading the map" className="rounded-card border border-rose bg-white p-5" />}>
        {this.props.children}
      </Suspense>
    );
  }
}
