import {
  type LucideIcon,
  type MetricTone,
  type ReactNode,
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from "../shared/index";

type OverviewHeadingTone = "blue" | "green" | "orange" | "purple" | "red" | "slate";

export function OverviewCardHeading({
  icon: Icon,
  title,
  tone = "blue",
  trailing
}: {
  icon: LucideIcon;
  title: string;
  tone?: OverviewHeadingTone;
  trailing?: ReactNode;
}) {
  return (
    <CardHeader className="overview-card-header shrink-0 flex-row items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className="overview-heading-icon" data-tone={tone}>
          <Icon className="h-3.5 w-3.5" />
        </span>
        <CardTitle>{title}</CardTitle>
      </div>
      {trailing ? <div className="min-w-0 shrink-0">{trailing}</div> : null}
    </CardHeader>
  );
}

export function OverviewMetricCard({
  item,
  variant = "card",
  showsRatio = false,
  reserveRatioSpace = false
}: {
  item: { label: string; ratio: number; tone: MetricTone; value: string };
  variant?: "bar" | "card" | "compact" | "ring";
  showsRatio?: boolean;
  reserveRatioSpace?: boolean;
}) {
  if (variant === "compact") {
    return (
      <Card
        className="overview-card overview-metric-card flex h-full min-h-0 min-w-0 flex-col"
        data-tone={item.tone}
      >
        <CardContent className="flex min-h-0 flex-1 items-center justify-between gap-3 p-3">
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="overview-metric-dot" />
            <div className="min-w-0 truncate text-[12px] font-medium text-muted-foreground">{item.label}</div>
          </div>
          <div className="shrink-0 text-[19px] font-semibold tracking-[-0.02em]">{item.value}</div>
        </CardContent>
      </Card>
    );
  }

  if (variant === "bar") {
    return (
      <Card
        className="overview-card overview-metric-card flex h-full min-h-0 min-w-0 flex-col"
        data-tone={item.tone}
      >
        <CardContent className="min-h-0 flex-1 p-3">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 truncate text-[12px] font-medium text-muted-foreground">{item.label}</div>
            <div className="shrink-0 text-[18px] font-semibold tracking-tight">{item.value}</div>
          </div>
          <div className="overview-metric-track mt-3">
            <div
              className="overview-metric-fill"
              style={{ width: `${Math.max(0, Math.min(100, Math.round(item.ratio * 100)))}%` }}
            />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (variant === "ring") {
    return (
      <Card
        className="overview-card overview-metric-card flex h-full min-h-0 min-w-0 flex-col"
        data-tone={item.tone}
      >
        <CardContent className="grid min-h-0 flex-1 grid-cols-[58px_minmax(0,1fr)] items-center gap-3 p-3">
          <OverviewRingMetric ratio={item.ratio} tone={item.tone} />
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-muted-foreground">{item.label}</div>
            <div className="truncate text-[18px] font-semibold tracking-tight">{item.value}</div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      className="overview-card overview-metric-card flex h-full min-h-0 min-w-0 flex-col"
      data-tone={item.tone}
    >
      <CardContent className="relative flex min-h-0 flex-1 flex-col justify-between p-4">
        <div className={"flex items-center justify-between gap-3" + (reserveRatioSpace ? " min-h-[15px]" : "")}>
          <span aria-hidden="true" className="overview-metric-dot" />
          {showsRatio ? (
            <span className="text-[10px] font-semibold text-muted-foreground">
              {Math.round(Math.max(0, Math.min(1, item.ratio)) * 100)}%
            </span>
          ) : null}
        </div>
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium text-muted-foreground">{item.label}</div>
          <div
            title={item.value}
            className="mt-0.5 truncate text-[24px] font-semibold tracking-[-0.035em] text-foreground"
          >
            {item.value}
          </div>
        </div>
        {showsRatio ? (
          <div className="overview-metric-track">
            {item.ratio > 0 && (
              <div
                className="overview-metric-fill"
                style={{ width: `${Math.max(3, Math.round(item.ratio * 100))}%` }}
              />
            )}
          </div>
        ) : reserveRatioSpace ? (
          <div aria-hidden="true" className="h-[5px]" />
        ) : null}
      </CardContent>
    </Card>
  );
}

function OverviewRingMetric({ ratio, tone }: { ratio: number; tone: MetricTone }) {
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(1, ratio));

  return (
    <svg aria-hidden="true" className="h-[58px] w-[58px]" viewBox="0 0 48 48">
      <circle cx="24" cy="24" fill="none" r={radius} stroke="var(--muted)" strokeWidth="6" />
      <circle
        cx="24"
        cy="24"
        fill="none"
        r={radius}
        stroke={overviewMetricToneColor(tone)}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - clamped)}
        strokeLinecap="round"
        strokeWidth="6"
        transform="rotate(-90 24 24)"
      />
    </svg>
  );
}

function overviewMetricToneColor(tone: MetricTone): string {
  if (tone === "blue") return "#1680f3";
  if (tone === "indigo") return "#7c5cff";
  if (tone === "amber") return "#da830e";
  if (tone === "rose") return "#e5484d";
  if (tone === "slate") return "#8e8e93";
  return "#10a693";
}
