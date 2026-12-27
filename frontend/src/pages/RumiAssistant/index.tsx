import { RumiPanel } from "../../components/chatbot/RumiChat";

export default function RumiAssistant() {
  return <div className="space-y-5"><h1 className="text-3xl">Rumi Research Assistant</h1><p className="max-w-prose">Ask about ONS harassment survey estimates, DfT transport safety findings, STATS19 collision data, casualty categories, or the machine-learning methods. Rumi is a fixed-response research guide, not an emergency service or live harassment-reporting service.</p><RumiPanel /></div>;
}
