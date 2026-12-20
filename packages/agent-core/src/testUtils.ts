import http from "node:http";
import type { AddressInfo } from "node:net";

export interface TestHarness {
  cleanups: Array<() => Promise<void>>;
  startMockServer: (handler: http.RequestListener) => Promise<{ url: string }>;
  drainCleanups: () => Promise<void>;
}

/**
 * Shared test harness for @heymoss/agent-core domain test suites.
 * Ensures every ephemeral loopback HTTP server and temp directory is cleanly torn down.
 */
export function createTestHarness(): TestHarness {
  const cleanups: Array<() => Promise<void>> = [];

  async function startMockServer(
    handler: http.RequestListener,
  ): Promise<{ url: string }> {
    const srv = http.createServer(handler);
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve, reject) =>
          srv.close((e) => (e ? reject(e) : resolve())),
        ),
    );
    const addr = srv.address() as AddressInfo;
    return { url: `http://127.0.0.1:${addr.port}` };
  }

  async function drainCleanups(): Promise<void> {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  }

  return { cleanups, startMockServer, drainCleanups };
}
