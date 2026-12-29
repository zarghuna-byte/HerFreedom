import { Icon } from "../common/Icon";
import { useSupportDirectory } from "./directory";

/** For someone who tells about harassment: the lines for sexual violence and harassment, with no word about the police. */
const LINES = ["rape-crisis-247", "sarsvl", "hazlehurst-sarc"];

/** Checked support lines in little room. Without the network the emergency numbers beside it still show. */
export function SupportCalls() {
  const { data } = useSupportDirectory();
  const services = LINES.flatMap((id) => data?.services.find((service) => service.id === id) ?? []);
  if (!services.length) return null;
  return (
    <ul aria-label="Support after harassment or sexual violence" className="mt-2 divide-y divide-rose">
      {services.map(({ id, name, phone, serves, hours }) => (
        <li key={id} className="py-2">
          <p className="font-semibold">{name}</p>
          <a
            href={`tel:${phone!.replace(/[^\d+]/g, "")}`}
            className="inline-flex min-h-11 items-center gap-2 text-lg font-semibold whitespace-nowrap underline decoration-berry decoration-2 underline-offset-4"
          >
            <Icon name="phone" />
            <span className="sr-only">Call {name}, </span>
            {phone}
          </a>
          <p className="text-sm">
            For: {serves}. {hours}.
          </p>
        </li>
      ))}
    </ul>
  );
}
