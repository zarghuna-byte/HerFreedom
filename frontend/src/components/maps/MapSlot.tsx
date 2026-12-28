import {
  Component,
  type ComponentType,
  createContext,
  createRef,
  lazy,
  type LazyExoticComponent,
  type ReactNode,
  Suspense,
  useContext,
} from "react";

import { Button } from "../common/Button";
import { Skeleton } from "../common/Skeleton";
import { MapNotes } from "./MapNotes";

/** A new object for each visit and for each press on "Load the map again". */
const Attempt = createContext({});

/**
 * Like `lazy`, for a map inside `MapSlot`: `const MyMap = lazyMap(() => import("./MyMap"))`, outside the page.
 * A file that did not arrive is asked for again at the next attempt. With `lazy` it stays missing.
 */
export function lazyMap<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>) {
  let failed = false;
  const newFile = () =>
    lazy(() =>
      load().catch((error: unknown) => {
        failed = true;
        throw error;
      }),
    );
  let file = newFile();
  const files = new WeakMap<object, LazyExoticComponent<ComponentType<Props>>>();

  return function LazyMap(props: Props) {
    const attempt = useContext(Attempt);
    if (!files.has(attempt)) {
      if (failed) file = newFile();
      failed = false;
      files.set(attempt, file);
    }
    const Map = files.get(attempt)! as ComponentType<Props>;
    return <Map {...props} />;
  };
}

type MapSlotProps = {
  /** The height of the map, the same as `className` of `BaseMap`. So nothing moves when the map arrives. */
  className?: string;
  /** The same as for `BaseMap`. */
  fill?: boolean;
  children: ReactNode;
};

/**
 * Holds a map that comes in its own file, made with `lazyMap`. The rest of the page works while that file is on its
 * way, and also when it never arrives or the map crashes. Its `ref` tells the page whether there is a map: with
 * `const [map, setMap] = useState<LeafletMap | null>(null)` and `ref={setMap}`, `map` is null until then.
 */
export class MapSlot extends Component<MapSlotProps, { failed: boolean; attempt: object }> {
  state = { failed: false, attempt: {} };
  box = createRef<HTMLDivElement>();

  static getDerivedStateFromError() {
    return { failed: true };
  }

  loadAgain = () => {
    this.box.current?.focus(); // the button goes away
    this.setState({ failed: false, attempt: {} });
  };

  render() {
    const { className = "h-72", fill = false, children } = this.props;
    const { failed, attempt } = this.state;
    return (
      <div ref={this.box} tabIndex={-1} className={fill ? "lg:h-full" : undefined}>
        {failed ? (
          <InPlaceOfMap>
            <div className={`max-h-(--free-height) overflow-y-auto rounded-card bg-amber-soft p-5 text-amber ${className}`}>
              <p role="status">The map could not be loaded. The rest of this page works without it.</p>
              <Button variant="quiet" className="mt-2 -ml-4 text-amber!" onClick={this.loadAgain}>
                Load the map again
              </Button>
            </div>
          </InPlaceOfMap>
        ) : (
          <Attempt value={attempt}>
            <Suspense
              fallback={
                <InPlaceOfMap>
                  <Skeleton
                    label="Loading the map"
                    className={`max-h-(--free-height) rounded-card border border-rose bg-white p-5 ${className}`}
                  />
                </InPlaceOfMap>
              }
            >
              {children}
            </Suspense>
          </Attempt>
        )}
      </div>
    );
  }
}

/** As tall as the map with its lines, or the page would move under the finger of the user. */
export function InPlaceOfMap({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <div aria-hidden className="invisible">
        <MapNotes />
      </div>
    </>
  );
}
