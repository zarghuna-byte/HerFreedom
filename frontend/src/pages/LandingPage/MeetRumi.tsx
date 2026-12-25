import { RumiMascot } from "../../components/chatbot/RumiMascot";
import { useRumi } from "../../components/chatbot/RumiProvider";
import { Button } from "../../components/common/Button";
import { useOpenEmergencyPanel } from "../../components/common/EmergencyPanel";
import samples from "../../content/rumi-samples.json";
import welcome from "../../content/rumi-welcome.json";
import { Section } from "./Section";

export function MeetRumi() {
  const openEmergencyPanel = useOpenEmergencyPanel();
  const { open: openChat } = useRumi();
  return (
    <Section title="Meet Rumi, your guide" id="rumi" className="bg-blush">
      {(heading) => (
        <div className="grid gap-10 lg:grid-cols-[5fr_6fr] lg:gap-16">
          <div>
            {heading}
            {/* When large text does not fit beside Rumi, the bubble goes above her. */}
            <div className="mt-7 flex flex-wrap-reverse gap-3 sm:gap-4">
              <RumiMascot mood="idle" size={160} className="h-auto w-[112px] shrink-0 sm:w-[160px]" />
              <p className="mb-6 max-w-sm flex-1 basis-40 self-start rounded-card rounded-bl-none bg-white px-4 py-3 leading-relaxed sm:mb-10 sm:px-5 sm:py-4">
                {welcome.greeting}
              </p>
            </div>
            <p className="mt-6 max-w-prose leading-relaxed">
              Rumi is a guide, not an emergency service. If you are in danger, call for help first.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button aria-haspopup="dialog" onClick={openChat}>
                Ask Rumi a question
              </Button>
              <Button variant="secondary" aria-haspopup="dialog" onClick={openEmergencyPanel}>
                See emergency numbers
              </Button>
            </div>
          </div>
          <div className="self-start rounded-card bg-white px-5 py-3 shadow-raised sm:px-7 sm:py-4">
            {samples.map(({ id, question, answer }, index) => (
              <details key={id} open={index === 0} className="group border-b border-blush last:border-0">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-heading text-lg font-semibold [&::-webkit-details-marker]:hidden">
                  {question}
                  <svg
                    viewBox="0 0 20 20"
                    className="size-5 shrink-0 fill-none stroke-berry-strong transition-transform duration-200 group-open:rotate-45"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M10 3v14M3 10h14" />
                  </svg>
                </summary>
                <div className="flex items-end gap-3 pb-5">
                  <RumiMascot mood="idle" size={40} className="hidden shrink-0 sm:block" />
                  <p className="max-w-prose rounded-card bg-pearl px-4 sm:rounded-bl-none py-3 leading-relaxed">{answer}</p>
                </div>
              </details>
            ))}
          </div>
        </div>
      )}
    </Section>
  );
}
