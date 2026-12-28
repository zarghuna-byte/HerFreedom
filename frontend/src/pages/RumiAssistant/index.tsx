import { Link } from "react-router";

import { useRumi } from "../../components/chatbot/RumiProvider";
import { Button, buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";

const TOPICS: { title: string; questions: string[] }[] = [
  { title: "Your routes", questions: ["Why is this route recommended?", "Which route preferences can I choose?"] },
  { title: "The map", questions: ["What does the Safety Map show?", "What does it mean when there are no reports?"] },
  { title: "Support", questions: ["Which support services for women are there?", "What are the emergency numbers?"] },
  { title: "Check-ins", questions: ["How does Safety Check-in work?", "What happens if I am late?"] },
  { title: "Reports", questions: ["How can I report an incident?", "Is my report anonymous?"] },
  { title: "Privacy", questions: ["What do you store about me?", "Does SheRoute track my location?"] },
];

/** The chat itself is the same one as on every page. Two of them would hold one conversation in two places. */
export default function RumiAssistant() {
  const { open, ask } = useRumi();
  return (
    <div className="max-w-2xl space-y-6 xl:max-w-3xl">
      <div>
        <h1 className="text-3xl">Rumi Assistant</h1>
        <p className="mt-2">
          Rumi explains how SheRoute works. After you have compared routes, stay on that page and ask why one comes first:
          Rumi then answers with the numbers of your routes.
        </p>
        <p className="mt-2">Rumi gives prepared answers. It is not a person and not an emergency service.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button onClick={open}>Open the chat</Button>
          <Link to="/app/route" className={buttonClass("secondary")}>
            Compare routes first
          </Link>
        </div>
      </div>
      <section aria-labelledby="ask-heading">
        <h2 id="ask-heading" className="text-xl">
          What you can ask
        </h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {TOPICS.map(({ title, questions }) => (
            <li key={title}>
              <Card className="h-full">
                <h3 className="text-lg">{title}</h3>
                {questions.map((question) => (
                  <Button
                    key={question}
                    variant="quiet"
                    className="-mx-2 px-2! text-left"
                    onClick={() => {
                      open();
                      ask(question);
                    }}
                  >
                    {question}
                  </Button>
                ))}
              </Card>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
