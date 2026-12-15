// Tests for the floating bug-report button.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../lib/proxyAuth", () => ({ proxyAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer t" })) }));
import FabButton from "./FabButton";
import { FAB_FEATURES_KEY } from "../../lib/fab";

function mockApi(features: boolean, report: unknown = { ok: true, queued: "q" }, status = 200) {
  const f = vi.fn(async (_u: string, init: RequestInit) => {
    const op = (JSON.parse(init.body as string) as { op: string }).op;
    return op === "features"
      ? new Response(JSON.stringify({ enabled: features }), { status: 200 })
      : new Response(JSON.stringify(report), { status });
  });
  vi.stubGlobal("fetch", f);
  return f;
}

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("FabButton", () => {
  it("is hidden until answered, and stays hidden when not enabled", async () => {
    const f = mockApi(false);
    render(<FabButton />);
    expect(screen.queryByTestId("fab-flag")).toBeNull();
    await waitFor(() => expect(f).toHaveBeenCalled());
    await waitFor(() => expect(localStorage.getItem(FAB_FEATURES_KEY)).toBe("0"));
    expect(screen.queryByTestId("fab-flag")).toBeNull();
  });

  it("shows when enabled; pick, unpick, send with lettered targets", async () => {
    const f = mockApi(true);
    render(
      <div>
        <button data-testid="target-a">Alpha</button>
        <button data-testid="target-b">Beta</button>
        <FabButton />
      </div>,
    );
    fireEvent.click(await screen.findByTestId("fab-flag"));
    const onApp = vi.fn();
    screen.getByTestId("target-a").addEventListener("click", onApp);
    fireEvent.click(screen.getByTestId("target-a"));
    fireEvent.click(screen.getByTestId("target-b"));
    fireEvent.click(screen.getByTestId("target-b")); // unpick
    expect(onApp).not.toHaveBeenCalled(); // app never sees taps in pick mode
    fireEvent.click(screen.getByTestId("fab-next"));
    fireEvent.change(screen.getByTestId("fab-text"), { target: { value: "broken thing" } });
    fireEvent.click(screen.getByTestId("fab-send"));
    await screen.findByTestId("fab-done");
    const call = f.mock.calls.map((c) => JSON.parse(c[1].body as string) as { op: string; envelope?: { targets: unknown[] } }).find((b) => b.op === "report");
    expect(call?.envelope?.targets).toEqual([
      { role: "app", label: "bb-prospects" },
      { role: "origin", label: "bb-prospects" },
      { role: "surface", label: expect.any(String) },
      { role: "element", label: "button: Alpha", chainLabel: "A" },
    ]);
    expect(screen.queryByTestId("fab-sheet")).toBeNull();
  });

  it("keeps the text and shows the reason on failure", async () => {
    mockApi(true, { ok: false, error: "rate_limited" });
    render(<FabButton />);
    fireEvent.click(await screen.findByTestId("fab-flag"));
    fireEvent.click(screen.getByTestId("fab-next"));
    fireEvent.change(screen.getByTestId("fab-text"), { target: { value: "keep me" } });
    fireEvent.click(screen.getByTestId("fab-send"));
    expect((await screen.findByTestId("fab-error")).textContent).toContain("Too many reports");
    expect((screen.getByTestId("fab-text") as HTMLTextAreaElement).value).toBe("keep me");
  });

  it("Escape and Cancel leave nothing behind", async () => {
    mockApi(true);
    render(<FabButton />);
    fireEvent.click(await screen.findByTestId("fab-flag"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("fab-pick-bar")).toBeNull();
    fireEvent.click(screen.getByTestId("fab-flag"));
    fireEvent.click(screen.getByTestId("fab-next"));
    fireEvent.change(screen.getByTestId("fab-text"), { target: { value: "x" } });
    fireEvent.click(screen.getByTestId("fab-cancel"));
    expect(screen.queryByTestId("fab-sheet")).toBeNull();
    fireEvent.click(screen.getByTestId("fab-flag"));
    fireEvent.click(screen.getByTestId("fab-next"));
    expect((screen.getByTestId("fab-text") as HTMLTextAreaElement).value).toBe("");
  });
  it("a drag moves the flag, remembers the spot, and does not open pick mode", async () => {
    mockApi(true);
    render(<FabButton />);
    const flag = await screen.findByTestId("fab-flag");
    expect(flag.style.right).not.toBe(""); // default: right edge
    fireEvent.pointerDown(flag, { pointerId: 1, clientX: 900, clientY: 600 });
    fireEvent.pointerMove(flag, { pointerId: 1, clientX: 40, clientY: 200 });
    fireEvent.pointerUp(flag, { pointerId: 1, clientX: 40, clientY: 200 });
    fireEvent.click(flag);
    expect(screen.queryByTestId("fab-pick-bar")).toBeNull();
    const saved = JSON.parse(localStorage.getItem("bb-fab-pos") ?? "null") as { side: string; y: number };
    expect(saved.side).toBe("left");
    expect(saved.y).toBeGreaterThan(0.05);
    expect(saved.y).toBeLessThan(0.95);
    expect(screen.getByTestId("fab-flag").style.left).not.toBe("");
    await new Promise((r) => setTimeout(r, 90));
    fireEvent.click(screen.getByTestId("fab-flag")); // a plain tap still opens it
    expect(screen.getByTestId("fab-pick-bar")).toBeTruthy();
  });

  it("the pick bar can be moved out of the way", async () => {
    mockApi(true);
    render(<FabButton />);
    fireEvent.click(await screen.findByTestId("fab-flag"));
    const bar = screen.getByTestId("fab-pick-bar");
    expect(bar.style.bottom).not.toBe("");
    fireEvent.click(screen.getByTestId("fab-bar-flip"));
    expect(screen.getByTestId("fab-pick-bar").style.top).not.toBe("");
  });
});
