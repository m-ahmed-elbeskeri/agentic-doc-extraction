import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REFUSED, resumeSession, setApiToken, setTokenPrompt, startSession, UNREACHABLE } from "./auth";
import { api } from "./client";

beforeEach(() => {
  setApiToken(null);
});
afterEach(() => setTokenPrompt(null));

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: status === 401 ? { "WWW-Authenticate": "Bearer" } : {} }),
  );
const refused = () => json({ detail: "this server needs its API token" }, 401);
/** The token kept for the next page load; setApiToken writes it through, so it is the one in memory too. */
const kept = () => sessionStorage.getItem("agx.token");
const urlOf = (call: unknown[] | undefined) => String(call?.[0]);
const sentToken = (call: unknown[] | undefined) =>
  new Headers((call?.[1] as RequestInit | undefined)?.headers).get("Authorization");

/** A server that wants token `s3cret`: a request without it is refused. */
function server() {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("Authorization");
    if (auth !== "Bearer s3cret") return refused();
    return url === "/api/session" ? json({ session: true }) : json(url === "/api/datasets" ? [] : { deleted: "x" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("the API token", () => {
  it("asks for it on a refused read or write, starts the session, keeps it and sends the request again", async () => {
    const fetchMock = server();
    const asked: string[] = [];
    setTokenPrompt(async (reason) => {
      asked.push(reason);
      return "s3cret";
    });
    await expect(api.datasets()).resolves.toEqual([]); // a GET needs it too now
    expect(asked).toEqual(["this server needs its API token"]);
    expect(fetchMock.mock.calls.map(urlOf)).toEqual(["/api/datasets", "/api/session", "/api/datasets"]);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST"); // the cookie for page images
    expect(sentToken(fetchMock.mock.calls[2])).toBe("Bearer s3cret");
    expect(sessionStorage.getItem("agx.token")).toBe("s3cret");
    await api.deleteDataset("x.yaml"); // every request from then on carries it, unasked
    expect(sentToken(fetchMock.mock.calls[3])).toBe("Bearer s3cret");
    expect(asked).toHaveLength(1);
  });

  it("asks once for requests refused together, and sends each of them again", async () => {
    const fetchMock = server();
    let answer!: (token: string | null) => void;
    const prompt = vi.fn(() => new Promise<string | null>((resolve) => (answer = resolve)));
    setTokenPrompt(prompt);
    const both = Promise.all([api.datasets(), api.deleteDataset("x.yaml")]);
    await vi.waitFor(() => expect(prompt).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0)); // the second refusal arrives while the first is asked
    answer("s3cret");
    await expect(both).resolves.toEqual([[], { deleted: "x" }]);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.filter((c) => urlOf(c) === "/api/session")).toHaveLength(1);
  });

  it("leaves every refusal standing when the user declines", async () => {
    server();
    const prompt = vi.fn(async () => null);
    setTokenPrompt(prompt);
    const both = Promise.allSettled([api.datasets(), api.deleteDataset("x.yaml")]);
    const [a, b] = await both;
    expect([a?.status, b?.status]).toEqual(["rejected", "rejected"]);
    expect(a).toMatchObject({ reason: { status: 401 } });
    expect(kept()).toBeNull();
  });

  it("keeps a token only once the server accepts it, and asks again, saying so, when it refuses", async () => {
    const fetchMock = server();
    const asked: string[] = [];
    const answers = ["wrong", "s3cret"];
    setTokenPrompt(async (reason) => {
      asked.push(reason);
      expect(kept()).toBeNull(); // the wrong one was never kept
      return answers.shift() ?? null;
    });
    await expect(api.datasets()).resolves.toEqual([]);
    expect(asked).toEqual(["this server needs its API token", REFUSED]);
    expect(kept()).toBe("s3cret");
    expect(sessionStorage.getItem("agx.token")).toBe("s3cret");
    expect(fetchMock.mock.calls.map(urlOf)).toEqual(["/api/datasets", "/api/session", "/api/session", "/api/datasets"]);
  });

  it("sends a request refused before the token was given again with it, without asking", async () => {
    // The first request goes out without a token; its 401 comes back only after another
    // request's question has been answered.
    let late!: () => void;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("Authorization");
      if (auth === "Bearer s3cret") return url === "/api/session" ? json({}) : json([]);
      if (url === "/api/datasets" && !late)
        return new Promise<Response>((resolve) => (late = () => void refused().then(resolve)));
      return refused();
    });
    vi.stubGlobal("fetch", fetchMock);
    const prompt = vi.fn(async () => "s3cret");
    setTokenPrompt(prompt);
    const first = api.datasets();
    await vi.waitFor(() => expect(late).toBeDefined());
    await api.deleteDataset("x.yaml").catch(() => {}); // asked, and answered
    expect(prompt).toHaveBeenCalledTimes(1);
    late();
    await expect(first).resolves.toEqual([]);
    expect(prompt).toHaveBeenCalledTimes(1); // not asked twice
    expect(sentToken(fetchMock.mock.calls.at(-1))).toBe("Bearer s3cret");
  });

  it("keeps no token the server could not check, and asks again saying it could not be reached", async () => {
    let down = true; // the first session call fails on the network
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/session" && down) {
        down = false;
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return new Headers(init?.headers).get("Authorization") === "Bearer s3cret"
        ? json(url === "/api/session" ? {} : [])
        : refused();
    });
    vi.stubGlobal("fetch", fetchMock);
    const asked: string[] = [];
    setTokenPrompt(async (reason) => {
      asked.push(reason);
      expect(kept()).toBeNull(); // the unchecked token was not stored
      return "s3cret";
    });
    await expect(api.datasets()).resolves.toEqual([]);
    expect(asked).toEqual(["this server needs its API token", UNREACHABLE]);
    expect(kept()).toBe("s3cret");
  });

  it("tells a refused token from a server it could not reach", async () => {
    server();
    await expect(startSession("s3cret")).resolves.toBe("accepted");
    await expect(startSession("wrong")).resolves.toBe("refused");
    await expect(startSession(null)).resolves.toBe("refused");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await expect(startSession("s3cret")).resolves.toBe("unreachable");
  });

  it("keeps a kept token while the server cannot be reached, as it was accepted before", async () => {
    setApiToken("s3cret");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    await resumeSession();
    expect(kept()).toBe("s3cret");
  });

  it("forgets a kept token the server no longer accepts", async () => {
    server();
    setApiToken("old");
    await resumeSession();
    expect(kept()).toBeNull();
    setApiToken("s3cret");
    await resumeSession();
    expect(kept()).toBe("s3cret");
  });
});

describe("the API token prompt, when it fails", () => {
  it("passes the failure to the request that asked, and leaves no rejection unhandled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => refused()),
    );
    setTokenPrompt(() => Promise.reject(new Error("the dialog could not open")));
    await expect(api.datasets()).rejects.toThrow("the dialog could not open");
    await new Promise((resolve) => setTimeout(resolve, 0)); // an unhandled rejection would surface here
  });
});
