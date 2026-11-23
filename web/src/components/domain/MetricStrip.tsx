import type { ReactNode } from "react";

import { Tip } from "@/components/ui/Tip";
import { cx } from "@/lib/format";

export interface MetricItem {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "good" | "warn" | "bad";
  title?: string;
}

export function MetricStrip({ items }: { items: MetricItem[] }) {
  return (
    <dl className="metrics">
      {items.map((m) => (
        <div key={m.label} className={cx("metric", m.tone && `tone-${m.tone}`)}>
          <dt>
            <Tip text={m.title}>{m.label}</Tip>
          </dt>
          <dd>{m.value}</dd>
          {m.sub !== undefined && <dd className="metric-sub">{m.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
