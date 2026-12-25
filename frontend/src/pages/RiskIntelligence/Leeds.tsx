import { DataTable } from "../../components/charts/DataTable";
import { count, percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { distance } from "../../services/area";
import { Limits, LongText, Method, Section } from "./Section";
import { type MlResults, period } from "./study";

const LeedsMap = lazyMap(() => import("./LeedsMap"));

const MAP_HEIGHT = "h-88 sm:h-96 lg:h-[34rem] lg:max-h-[80vh]";

export function Leeds({ hotspots }: Pick<MlResults, "hotspots">) {
  const { area, years, collisions, choice, stability, groups, radius_note, severity_note } = hotspots;
  return (
    <Section id="leeds" kind="Pattern">
      <LongText>{hotspots.plain_summary}</LongText>
      <div>
        <h3 className="text-lg">Map of the groups</h3>
        <p className="mt-1 mb-3 max-w-prose">
          Each circle has the number of its group. It reaches as far as the distance in the list below. {radius_note}
        </p>
        <MapSlot className={MAP_HEIGHT}>
          <LeedsMap groups={groups} className={MAP_HEIGHT} />
        </MapSlot>
      </div>
      <Card className="space-y-4">
        <DataTable
          caption={`The same groups as a list. ${area}, ${period(years)}, ${count(collisions)} collisions`}
          columns={[
            "Group",
            "Collisions",
            "Half are within",
            groups[0]?.severity[0]?.label ?? "Severity",
            "Centre (latitude, longitude)",
          ]}
          rows={groups.map(({ number, latitude, longitude, collisions, radius_m, severity: [severe] }) => [
            `Group\u00a0${number}`,
            count(collisions),
            distance(radius_m),
            severe ? `${percent(severe.count / collisions)} (${count(severe.count)})` : "Not known",
            `${latitude}, ${longitude}`,
          ])}
        />
        <p className="max-w-prose rounded-control bg-amber-soft px-[min(1rem,4vw)] py-3 text-amber">{severity_note}</p>
      </Card>
      <Limits title="Limits of these groups" items={hotspots.limitations} />
      <div className="space-y-2">
        <Method title="How the number of groups was chosen">{choice.plain}</Method>
        <Method title="Do the groups change with another start?">{stability.plain}</Method>
      </div>
    </Section>
  );
}
