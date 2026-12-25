import "./StudyBanner.css";

import { Icon } from "../../components/common/Icon";
import type { MlResults } from "./study";

/** Also shown without any results. The type is this one text, so another text in the API stops the type check. */
const LABEL: MlResults["study_label"] = "UK road-collision study. Not about Peshawar and not about harassment.";

export function StudyBanner() {
  return (
    <div className="study-banner z-10 -mx-4 flex gap-3 border-y border-amber/30 bg-amber-soft px-4 py-2.5 text-amber sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
      <Icon name="info" className="mt-0.5" />
      <p role="note" aria-label="About this study" className="text-sm font-semibold sm:text-base">
        {LABEL}
      </p>
    </div>
  );
}
