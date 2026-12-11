import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { resolve } from "node:path";

let source = "";
beforeEach(() => {
  source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
});

function harness() {
  const origin = "https://haydencoder.github.io/netready/";
  const records = new Map<string, Response>();
  const deleted: string[] = [];
  const listeners = new Map<string, Function>();
  let online = true;
  let nextResponse: Response | undefined;
  const html =
    '<script type="module" src="./assets/runtime-generated.js"></script><link rel="stylesheet" href="./assets/runtime-generated.css">';
  const cache = {
    put: async (path: string, value: Response) => {
      records.set(new URL(path, origin).href, value.clone());
    },
    addAll: async (paths: string[]) => {
      for (const path of paths)
        records.set(new URL(path, origin).href, new Response(path));
    },
  };
  const context = {
    URL,
    Request,
    Response,
    console,
    self: {
      location: new URL(origin),
      registration: { scope: origin },
      clients: { claim: async () => {} },
      skipWaiting: async () => {},
      addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
    },
    caches: {
      open: async () => cache,
      keys: async () => [
        "netready-shell-old",
        "another-application",
        "netready-shell-v1",
      ],
      delete: async (key: string) => {
        deleted.push(key);
        return true;
      },
      match: async (path: RequestInfo | URL, options?: CacheQueryOptions) => {
        const value =
          typeof path === "string"
            ? path
            : path instanceof URL
              ? path.href
              : path.url;
        if (options?.ignoreSearch) {
          const expected = new URL(value, origin).pathname;
          return [...records].find(
            ([key]) => new URL(key).pathname === expected,
          )?.[1];
        }
        return records.get(new URL(value, origin).href);
      },
    },
    fetch: async () => {
      if (!online) throw new Error("Simulated offline network");
      if (nextResponse) {
        const result = nextResponse;
        nextResponse = undefined;
        return result;
      }
      return new Response(html, {
        headers: { "Content-Type": "text/html;charset=utf-8" },
      });
    },
  };
  vm.runInNewContext(source, context);
  return {
    listeners,
    deleted,
    records,
    offline: () => {
      online = false;
    },
    respondNext: (response: Response) => {
      nextResponse = response;
    },
    async fireFetch(url: string, mode = "cors") {
      const request = new Request(url);
      Object.defineProperty(request, "mode", { value: mode });
      let response: Promise<Response> | undefined;
      listeners.get("fetch")?.({
        request,
        respondWith: (result: Promise<Response>) => {
          response = result;
        },
      });
      return response;
    },
  };
}

async function activate(app: ReturnType<typeof harness>) {
  let waiting: Promise<unknown> | undefined;
  app.listeners.get("activate")?.({
    waitUntil: (promise: Promise<unknown>) => {
      waiting = promise;
    },
  });
  expect(waiting).toBeDefined();
  await waiting;
}

describe("Netready service worker", () => {
  it("installs the real entrypoint referenced generated JS/CSS and only clears older Netready caches", async () => {
    const app = harness();
    let waiting: Promise<unknown> | undefined;
    app.listeners.get("install")?.({
      waitUntil: (promise: Promise<unknown>) => {
        waiting = promise;
      },
    });
    expect(waiting).toBeDefined();
    await waiting;
    await activate(app);
    expect(app.deleted).toEqual(["netready-shell-old", "netready-shell-v1"]);
    const keys = [...app.records.keys()];
    expect(keys).toContain(
      "https://haydencoder.github.io/netready/assets/runtime-generated.js",
    );
    expect(keys).toContain(
      "https://haydencoder.github.io/netready/assets/runtime-generated.css",
    );
    expect(keys).toContain(
      "https://haydencoder.github.io/netready/manifest.webmanifest",
    );
  });

  it("serves the installed shell on a normal offline navigation, without a warm HTTP cache", async () => {
    const app = harness();
    let waiting: Promise<unknown> | undefined;
    app.listeners.get("install")?.({
      waitUntil: (promise: Promise<unknown>) => {
        waiting = promise;
      },
    });
    await waiting;
    await activate(app);
    app.offline();
    const response = await app.fireFetch(
      "https://haydencoder.github.io/netready/?visit=offline",
      "navigate",
    );
    expect(response?.status).toBe(200);
    expect(await response?.text()).toContain("runtime-generated.js");
  });

  it("keeps a non-application navigation out of the offline shell", async () => {
    const app = harness();
    let waiting: Promise<unknown> | undefined;
    app.listeners.get("install")?.({
      waitUntil: (promise: Promise<unknown>) => { waiting = promise; },
    });
    await waiting;
    await activate(app);
    app.respondNext(new Response('<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>', {
      headers: { "Content-Type": "image/svg+xml" },
    }));
    await app.fireFetch("https://haydencoder.github.io/netready/icon.svg", "navigate");
    app.offline();
    const response = await app.fireFetch("https://haydencoder.github.io/netready/", "navigate");
    expect(response?.headers.get("content-type")).toContain("text/html");
    expect(await response?.text()).toContain("runtime-generated.js");
  });

  it("leaves another repository or origin to the browser", async () => {
    const app = harness();
    expect(
      await app.fireFetch(
        "https://haydencoder.github.io/gridline/",
        "navigate",
      ),
    ).toBeUndefined();
    expect(
      await app.fireFetch("https://other.example/netready/", "navigate"),
    ).toBeUndefined();
    expect(() => new vm.Script(source)).not.toThrow();
  });
});
