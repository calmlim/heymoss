import { startAuthenticatedSidecar } from "./server.js";

/**
 * Sidecar bootstrap entry point.
 * Reads the 256-bit session token strictly once from stdin (never CLI args)
 * and prints the bound 127.0.0.1 port as a single JSON line to stdout.
 */
async function main(): Promise<void> {
  const token = await new Promise<string>((resolve, reject) => {
    let acc = "";
    let settled = false;
    process.stdin.setEncoding("utf-8");
    const onData = (chunk: string) => {
      if (settled) return;
      acc += chunk;
      const nl = acc.indexOf("\n");
      if (nl !== -1) {
        settled = true;
        process.stdin.off("data", onData);
        resolve(acc.slice(0, nl).trim());
      }
    };
    process.stdin.on("data", onData);
    process.stdin.once("end", () => {
      if (!settled) {
        settled = true;
        resolve(acc.trim());
      }
    });
    process.stdin.once("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

  if (token.length < 32) {
    process.stderr.write("Fatal: missing valid 256-bit session token on stdin\n");
    process.exit(1);
  }

  const running = await startAuthenticatedSidecar({ sessionToken: token });
  process.stdout.write(
    `${JSON.stringify({ status: "ready", host: running.host, port: running.port })}\n`,
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await running.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // Exit cleanly when the parent Tauri process closes our stdin pipe (prevents orphan sidecars)
  process.stdin.resume();
  process.stdin.on("data", () => {});
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
}

main().catch((err) => {
  process.stderr.write(`Fatal sidecar error: ${String(err)}\n`);
  process.exit(1);
});
