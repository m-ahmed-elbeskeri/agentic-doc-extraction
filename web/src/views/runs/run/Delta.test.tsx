import { cleanup, render, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";

import { Change, CostChange, TimeChange } from "./Delta";
import { DeltaOnly } from "./deltaContext";
import { POINTS } from "./helpers";

const text = (ui: ReactElement) => render(ui).container.textContent;
/** The classes of the change shown in `c` (its tone): the bracketed figure, or a bare one. */
const changeOf = (c: HTMLElement) => within(c).getByText(/^\(.*\)$|^[+−]/).className;

describe("Change", () => {
  it("subtracts the values as displayed, so the change matches the figures shown", () => {
    // 87.0% against 86.0%: the raw difference is 1.098 points, but the reader sees 1.0.
    expect(text(<Change now={0.87049} before={0.85951} show="86.0%" {...POINTS} />)).toBe("vs B 86.0%(+1.0 pts)");
  });

  it("says when the displayed values are the same", () => {
    expect(text(<Change now={0.87001} before={0.86999} {...POINTS} />)).toBe("same as B");
    expect(
      text(
        <DeltaOnly.Provider value={true}>
          <Change now={0.87001} before={0.86999} {...POINTS} />
        </DeltaOnly.Provider>,
      ),
    ).toBe("");
  });

  it("colours by which way is better, and not at all inside the noise band", () => {
    const { container } = render(<Change now={3} before={5} unit="" better="down" digits={0} />);
    expect(changeOf(container)).toBe("delta up");
    expect(container.textContent).toBe("(−2)");
    cleanup();
    const noisy = render(<Change now={3} before={5} unit="" better="up" digits={0} noise={1e9} />);
    expect(changeOf(noisy.container)).toBe("delta same");
  });

  it("shows nothing without both values", () => {
    expect(text(<Change now={0.9} before={null} {...POINTS} />)).toBe("");
  });

  it("signs the change and colours it by which way is better", () => {
    const up = render(<Change now={5} before={3} unit="" better="up" digits={0} />).container;
    expect([up.textContent, changeOf(up)]).toEqual(["(+2)", "delta up"]);
    cleanup();
    const worse = render(<Change now={5} before={3} unit="" better="down" digits={0} />).container;
    expect([worse.textContent, changeOf(worse)]).toEqual(["(+2)", "delta down"]);
    cleanup();
    // Only the change in the case-by-case table: no brackets, nor B's value.
    expect(
      text(
        <DeltaOnly.Provider value={true}>
          <Change now={0.9} before={0.8} show="80.0%" {...POINTS} />
        </DeltaOnly.Provider>,
      ),
    ).toBe("+10.0 pts");
  });

  it("colours a change on the edge of the noise band as no change", () => {
    const { container } = render(<Change now={1.5} before={1} unit="s" better="down" noise={0.5} />);
    expect(changeOf(container)).toBe("delta same");
    expect(container.textContent).toBe("(+0.5s)");
  });
});

describe("CostChange", () => {
  it("gives B's cost alone when the two are within a tenth, or either is free", () => {
    expect(text(<CostChange now={0.105} before={0.1} estimated={false} />)).toBe("vs B $0.1000");
    cleanup();
    expect(text(<CostChange now={0} before={0.1} estimated={false} />)).toBe("vs B $0.1000");
    cleanup();
    expect(text(<CostChange now={null} before={0.1} estimated={false} />)).toBe("");
  });

  it("says how many times cheaper or dearer, marking an estimate", () => {
    const cheaper = render(<CostChange now={0.001} before={0.0161} estimated />).container;
    expect(cheaper.textContent).toBe("vs B ≈$0.0161(16x cheaper)");
    expect(changeOf(cheaper)).toBe("delta up");
    cleanup();
    const dearer = render(<CostChange now={0.3} before={0.2} estimated={false} />).container;
    expect(dearer.textContent).toBe("vs B $0.2000(1.5x dearer)");
    expect(changeOf(dearer)).toBe("delta down");
  });
});

describe("TimeChange", () => {
  it("gives B's time alone for jitter, and nothing without it", () => {
    expect(text(<TimeChange now={4.7} before={4.6} />)).toBe("vs B 4.6s");
    cleanup();
    expect(text(<TimeChange now={0.04} before={0.02} />)).toBe("vs B 0.0s"); // under 50 ms apart
    cleanup();
    expect(text(<TimeChange now={4} />)).toBe("");
    cleanup();
    expect(text(<TimeChange now={4} before={0} />)).toBe("");
  });

  it("reads big swings as a ratio, small ones as a percentage, marking twice or more", () => {
    const slower = render(<TimeChange now={253} before={4.6} />).container;
    expect(slower.textContent).toBe("vs B 4.6s(55x slower)");
    expect(changeOf(slower)).toBe("delta down big");
    cleanup();
    const faster = render(<TimeChange now={3} before={4.6} />).container;
    expect(faster.textContent).toBe("vs B 4.6s(1.5x faster)");
    expect(changeOf(faster)).toBe("delta up");
    cleanup();
    expect(text(<TimeChange now={5.5} before={4.6} />)).toBe("vs B 4.6s(+20%)");
    cleanup();
    expect(text(<TimeChange now={4} before={4.6} />)).toBe("vs B 4.6s(−13%)");
  });
});
