import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Alert } from "./Alert";
import { SetupFoot } from "./SetupFoot";

/** A run the test ends by hand, behind a SetupFoot. */
function Runner({ onRun }: { onRun: () => void }) {
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  return (
    <>
      <SetupFoot
        label="Run"
        running={running}
        stopping={stopping}
        progress="Running"
        elapsed={3}
        disabled={false}
        onRun={() => {
          onRun();
          setRunning(true);
        }}
        onCancel={() => setStopping(true)}
      >
        <span>setup</span>
      </SetupFoot>
      <button
        type="button"
        onClick={() => {
          setRunning(false);
          setStopping(false);
        }}
      >
        end the run
      </button>
    </>
  );
}

describe("SetupFoot", () => {
  it("keeps keyboard focus on the run button while it runs, and ignores another press", async () => {
    const onRun = vi.fn();
    const user = userEvent.setup();
    render(<Runner onRun={onRun} />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run" }));
    await user.keyboard("{Enter}");
    const busy = screen.getByRole("button", { name: /Running/ });
    expect(screen.getByRole("timer", { name: "Time taken" }).textContent).toBe("3s"); // beside, not in, the name
    expect(document.activeElement).toBe(busy); // not dropped to the document body
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    await user.keyboard("{Enter}");
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it("keeps Cancel focusable while stopping, and hands its focus back when the run ends", async () => {
    const user = userEvent.setup();
    render(<Runner onRun={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Run" }));
    const cancel = screen.getByRole("button", { name: "Cancel" });
    await user.click(cancel);
    expect(document.activeElement).toBe(cancel);
    expect(cancel.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: /Stopping/ })).toBeTruthy();
    // The run ends while Cancel has focus (here, pressed from the keyboard elsewhere).
    cancel.focus();
    screen.getByRole("button", { name: "end the run" }).click();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Run" })));
  });
});

describe("Alert", () => {
  it("announces a failure at once, a soft note politely, with a way to try again", async () => {
    const retry = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <Alert onRetry={retry}>The runs could not be loaded.</Alert>
        <Alert soft>An older run.</Alert>
      </>,
    );
    expect(screen.getByRole("alert").textContent).toContain("The runs could not be loaded.");
    expect(screen.getByRole("status").textContent).toBe("An older run.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
