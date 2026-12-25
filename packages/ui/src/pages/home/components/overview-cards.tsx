import {
  type LucideIcon,
  type ReactNode,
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
