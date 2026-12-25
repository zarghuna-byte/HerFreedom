import { Link } from "react-router";

import { RumiMascot } from "../components/chatbot/RumiMascot";
import { buttonClass } from "../components/common/Button";

export function NotFound() {
  return (
    <div className="flex flex-col items-start gap-4">
      <RumiMascot mood="think" size={144} />
      <h1 className="text-3xl sm:text-4xl">Page not found</h1>
      <p className="max-w-prose">There is no page at this address. The link may be old or have a typing mistake.</p>
      <div className="flex flex-wrap gap-3">
        <Link to="/app" className={buttonClass("primary")}>
          Open Command Center
        </Link>
        <Link to="/" className={buttonClass("secondary")}>
          Go to the home page
        </Link>
      </div>
    </div>
  );
}
