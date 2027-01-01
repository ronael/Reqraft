import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { DesktopUsage } from "@/apps/desktop/shared/ipc-contract.js";
import { useT } from "../shared/i18n.js";
import { useProfiles } from "../shared/useProfiles.js";
import { CostAmount } from "./CostAmount.js";
import { useCostFormat } from "./cost-format.js";

type Day = DesktopUsage["summary"]["days"][number];
type Request = Day["records"][number];

/** What a day shows at first. The ones after are one press away. */
const FIRST_REQUESTS = 10;

/** The requests of a month, by day, the last ones first. */
export function CostsRequests({ days }: Readonly<{ days: readonly Day[] }>): React.JSX.Element {
  const t = useT();
  const { entries } = useProfiles();
  const nameOf = (id: string): string => entries.find((entry) => entry.id === id)?.name ?? id;

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3 className="settings-subhead">{t("settings.costs.requestsSection")}</h3>
      </div>
      <div className="settings-group">
        {[...days].reverse().map((day, index) => (
          <DayRequests key={day.date} day={day} isLast={index === 0} nameOf={nameOf} />
        ))}
      </div>
    </section>
  );
}

/**
 * One day, closed but for the last one: a month can hold thousands of requests,
 * and a closed day has none of them in the page.
 */
function DayRequests(
  props: Readonly<{ day: Day; isLast: boolean; nameOf(profile: string): string }>,
): React.JSX.Element {
  const { day } = props;
  const t = useT();
  const format = useCostFormat();
  const [isOpen, setIsOpen] = useState(props.isLast);
  const [isWhole, setIsWhole] = useState(false);
  const requests = [...day.records].reverse();
  const shown = isWhole ? requests : requests.slice(0, FIRST_REQUESTS);

  return (
    <details
      className="costs-day"
      open={isOpen}
      onToggle={(event) => {
        setIsOpen(event.currentTarget.open);
      }}
    >
      <summary className="costs-day-head">
        <ChevronRight size={14} aria-hidden />
        <span className="settings-row-title costs-day-name">{format.day(day.date)}</span>
        <span className="costs-day-count">
          {format.count("settings.costs.requests", day.requests)}
        </span>
        <CostAmount dollars={day.costUsd} write={format.sum} />
      </summary>
      {isOpen && (
        <ul className="costs-requests">
          {shown.map((request, index) => (
            <RequestRow
              // Two requests can be sent in the same second.
              key={`${request.at} ${String(requests.length - index)}`}
              request={request}
              profile={props.nameOf(request.profile)}
            />
          ))}
          {shown.length < requests.length && (
            <li className="costs-more">
              <button
                type="button"
                className="chip"
                onClick={() => {
                  setIsWhole(true);
                }}
              >
                {t("settings.costs.showAll", { count: format.number(requests.length) })}
              </button>
            </li>
          )}
        </ul>
      )}
    </details>
  );
}

function RequestRow(props: Readonly<{ request: Request; profile: string }>): React.JSX.Element {
  const { request } = props;
  const t = useT();
  const format = useCostFormat();
  const { inputTokens, outputTokens, outcome } = request;
  const hasTokens = inputTokens !== undefined || outputTokens !== undefined;
  const details = [
    request.model,
    t("profiles.levelMeta", { level: request.level }),
    hasTokens &&
      t("settings.costs.requestTokens", {
        count: format.number((inputTokens ?? 0) + (outputTokens ?? 0)),
      }),
    format.seconds(request.durationMs),
  ].filter((detail) => detail !== false);

  return (
    <li className="costs-request">
      <time className="costs-time" dateTime={request.at}>
        {format.time(request.at)}
      </time>
      <span className="settings-group-copy">
        <span className="settings-row-title">
          {props.profile}
          {request.origin === "terminal" && <Badge>{t("settings.costs.terminal")}</Badge>}
          {outcome !== "done" && <Badge>{t(`settings.costs.${outcome}`)}</Badge>}
        </span>
        <span className="settings-row-detail">{details.join(" · ")}</span>
      </span>
      <RequestCost request={request} />
    </li>
  );
}

/** A refused request costs nothing: a dash, where the others can say « unknown ». */
function RequestCost({ request }: Readonly<{ request: Request }>): React.JSX.Element {
  const format = useCostFormat();
  const isRefused = request.outcome === "failed" && request.costUsd === undefined;
  return <CostAmount dollars={request.costUsd} write={isRefused ? () => "—" : format.request} />;
}

function Badge({ children }: Readonly<{ children: string }>): React.JSX.Element {
  return <span className="provider-default-badge">{children}</span>;
}
