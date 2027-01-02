import { useCallback, useEffect, useId, useState } from "react";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import type { DesktopUsage, ProviderStatus } from "@/apps/desktop/shared/ipc-contract.js";
import { Button } from "../shared/Button.js";
import { IconButton } from "../shared/IconButton.js";
import { InlineMessage } from "../shared/InlineMessage.js";
import { ipcFailureMessage } from "../shared/ipc-failure.js";
import { Select } from "../shared/Select.js";
import { useT } from "../shared/i18n.js";
import { useNewestValue } from "../shared/useNewestValue.js";
import { CostAmount } from "./CostAmount.js";
import { CostsChart } from "./CostsChart.js";
import { CostsRequests } from "./CostsRequests.js";
import { useCostFormat } from "./cost-format.js";
import { ProviderLogo } from "./ProviderLogo.js";

type Model = DesktopUsage["summary"]["models"][number];

interface CostsTabProps {
  /** Known to the window already: their names and their logos. */
  providers: readonly ProviderStatus[];
  /** Whether what is sent from now on is kept. */
  isKept: boolean;
  onKeepChange(isKept: boolean): void;
  /** What went wrong, said by the window; `null` once something else is asked. */
  onFailure(message: string | null): void;
}

/**
 * Settings › Costs: the requests of a month, and an estimate of what they cost.
 *
 * Read again on coming back to the window: requests leave from the capsule, the
 * panel and the terminal, never from here.
 */
export function CostsTab(props: Readonly<CostsTabProps>): React.JSX.Element {
  const { onFailure } = props;
  const t = useT();
  const { value: usage, showRead } = useNewestValue<DesktopUsage | null>(null);
  // An object, new each time: a month that could not be read is read when asked again.
  const [asked, setAsked] = useState<{ month?: string }>({});
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(
    async (month: string | undefined) => {
      try {
        if (await showRead(window.requigami.readUsage(month))) setError(null);
      } catch (cause) {
        setError(ipcFailureMessage(cause));
      }
    },
    [showRead],
  );

  useEffect(() => {
    const readMonth = (): void => {
      void read(asked.month);
    };
    readMonth();
    window.addEventListener("focus", readMonth);
    return () => {
      window.removeEventListener("focus", readMonth);
    };
  }, [asked, read]);

  const erase = useCallback(async () => {
    onFailure(null);
    try {
      await window.requigami.clearUsage();
    } catch (cause) {
      onFailure(ipcFailureMessage(cause));
    }
    setAsked({});
  }, [onFailure]);

  if (usage === null && error === null) {
    return <p className="provider-empty">{t("settings.costs.loading")}</p>;
  }

  return (
    <>
      {error !== null && (
        <InlineMessage tone="error" role="alert" className="settings-config-notice">
          {error}
        </InlineMessage>
      )}
      {!props.isKept && (
        <InlineMessage tone="info" className="settings-config-notice">
          {t("settings.costs.off")}
        </InlineMessage>
      )}
      {usage !== null && (
        <Month
          usage={usage}
          isKept={props.isKept}
          providers={props.providers}
          onOpen={(month) => {
            setAsked({ month });
          }}
        />
      )}
      <KeptSection
        isKept={props.isKept}
        // What cannot be read can still be erased.
        canErase={usage === null || usage.months.length > 1 || usage.summary.days.length > 0}
        onKeepChange={props.onKeepChange}
        onErase={erase}
      />
    </>
  );
}

interface MonthProps {
  usage: DesktopUsage;
  isKept: boolean;
  providers: readonly ProviderStatus[];
  onOpen(month: string): void;
}

function Month({ usage, isKept, providers, onOpen }: Readonly<MonthProps>): React.JSX.Element {
  const { days, models } = usage.summary;
  return (
    <>
      <MonthSection usage={usage} isKept={isKept} onOpen={onOpen} />
      {models.length > 0 && <ModelsSection models={models} providers={providers} />}
      {days.length > 0 && <CostsRequests key={usage.month} days={days} />}
    </>
  );
}

interface MonthSectionProps {
  usage: DesktopUsage;
  isKept: boolean;
  onOpen(month: string): void;
}

function MonthSection({ usage, isKept, onOpen }: Readonly<MonthSectionProps>): React.JSX.Element {
  const t = useT();
  const format = useCostFormat();
  const { total, days } = usage.summary;
  const month = format.month(usage.month);

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3 className="costs-month">{month}</h3>
        {usage.months.length > 1 && <MonthButtons usage={usage} onOpen={onOpen} />}
      </div>
      <div className="settings-group">
        {days.length === 0 ? (
          <div className="costs-none">
            <span className="settings-row-title">{t("settings.costs.none", { month })}</span>
            {isKept && <span className="settings-row-detail">{t("settings.costs.first")}</span>}
          </div>
        ) : (
          <>
            <div className="costs-total">
              <strong>{format.sum(total.costUsd)}</strong>
              <span>{format.requests(total)}</span>
            </div>
            {/* A single day would be a single bar, as high as the total above it. */}
            {days.length > 1 && <CostsChart month={usage.month} days={days} />}
            <div className="settings-group-foot">
              <p className="settings-note costs-estimate">
                {t("settings.costs.estimate", { date: format.date(usage.pricesUpdatedAt) })}
              </p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** One month back or forth, over those with nothing to show. */
function MonthButtons(
  props: Readonly<{ usage: DesktopUsage; onOpen(month: string): void }>,
): React.JSX.Element {
  const t = useT();
  const { month, months } = props.usage;
  const shown = months.indexOf(month);
  const previous = months[shown - 1];
  const next = months[shown + 1];

  return (
    <div className="profile-actions">
      <IconButton
        label={t("settings.costs.previousMonth")}
        disabled={previous === undefined}
        onClick={() => {
          if (previous !== undefined) props.onOpen(previous);
        }}
      >
        <ChevronLeft size={16} aria-hidden />
      </IconButton>
      <IconButton
        label={t("settings.costs.nextMonth")}
        disabled={next === undefined}
        onClick={() => {
          if (next !== undefined) props.onOpen(next);
        }}
      >
        <ChevronRight size={16} aria-hidden />
      </IconButton>
    </div>
  );
}

interface ModelsSectionProps {
  /** The one that cost the most first. */
  models: readonly Model[];
  providers: readonly ProviderStatus[];
}

function ModelsSection({ models, providers }: Readonly<ModelsSectionProps>): React.JSX.Element {
  const t = useT();
  const largest = Math.max(...models.map((model) => model.costUsd ?? 0));

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3 className="settings-subhead">{t("settings.costs.byModel")}</h3>
      </div>
      <div className="settings-group">
        {models.map((model) => (
          <ModelRow
            key={`${model.provider} ${model.model}`}
            model={model}
            provider={providers.find(({ id }) => id === model.provider)}
            // A bar alone has nothing to be compared with.
            share={models.length > 1 && largest > 0 ? (model.costUsd ?? 0) / largest : 0}
          />
        ))}
      </div>
    </section>
  );
}

function ModelRow(
  props: Readonly<{ model: Model; provider: ProviderStatus | undefined; share: number }>,
): React.JSX.Element {
  const { model, provider, share } = props;
  const t = useT();
  const format = useCostFormat();
  const name = provider?.label ?? model.provider;
  const details = [
    name,
    format.requests(model),
    // None at all: every request stopped before its provider counted them.
    model.inputTokens + model.outputTokens > 0 &&
      t("settings.costs.tokens", {
        input: format.number(model.inputTokens),
        output: format.number(model.outputTokens),
      }),
  ].filter((detail) => detail !== false);

  return (
    <div className="settings-group-row costs-model">
      <ProviderLogo providerId={provider?.id ?? "endpoint"} label={name} />
      <span className="settings-group-copy">
        <span className="settings-row-title provider-name-text" title={model.model}>
          {model.model}
        </span>
        <span className="settings-row-detail">{details.join(" · ")}</span>
        {share > 0 && <span className="costs-share" style={{ width: `${String(share * 100)}%` }} />}
      </span>
      <CostAmount dollars={model.costUsd} write={format.sum} />
    </div>
  );
}

interface KeptSectionProps {
  isKept: boolean;
  canErase: boolean;
  onKeepChange(isKept: boolean): void;
  onErase(): Promise<void>;
}

/** What stays on the computer, and how to have none of it. */
function KeptSection(props: Readonly<KeptSectionProps>): React.JSX.Element {
  const t = useT();
  const selectId = useId();
  const [isConfirming, setIsConfirming] = useState(false);

  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h3 className="settings-subhead">{t("settings.costs.keptSection")}</h3>
      </div>
      <div className="settings-group">
        <div className="settings-group-row">
          <span className="settings-row-icon">
            <History size={18} strokeWidth={1.7} aria-hidden />
          </span>
          <span className="settings-group-copy">
            <label className="settings-row-title" htmlFor={selectId}>
              {t("settings.costs.log")}
            </label>
            <span className="settings-row-detail">{t("settings.costs.logDetail")}</span>
          </span>
          <span className="settings-row-control">
            <Select
              id={selectId}
              value={props.isKept ? "keep" : "stop"}
              ariaLabel={t("settings.costs.log")}
              onChange={(value) => {
                props.onKeepChange(value === "keep");
              }}
              options={[
                { value: "keep", label: t("settings.costs.logKeep") },
                { value: "stop", label: t("settings.costs.logStop") },
              ]}
            />
          </span>
        </div>
        {props.canErase && (
          <div className="settings-group-foot settings-group-foot-split">
            <span className="settings-note costs-erase-question" role="status">
              {isConfirming && t("settings.costs.confirmErase")}
            </span>
            <div className="settings-actions">
              {isConfirming ? (
                <>
                  <button
                    type="button"
                    className="chip chip-danger"
                    onClick={() => {
                      setIsConfirming(false);
                      void props.onErase();
                    }}
                  >
                    {t("settings.deleteForever")}
                  </button>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      setIsConfirming(false);
                    }}
                  >
                    {t("settings.cancel")}
                  </button>
                </>
              ) : (
                <Button
                  variant="neutral"
                  onClick={() => {
                    setIsConfirming(true);
                  }}
                >
                  {t("settings.costs.erase")}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
