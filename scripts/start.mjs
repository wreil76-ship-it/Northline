import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const port = process.env.PORT?.trim() || "3000";
const hostname = listenHostname(process.env.HOSTNAME);
const dataDir = process.env.DATA_DIR?.trim() || "";

if (dataDir) {
  await mkdir(path.join(dataDir, "db"), { recursive: true });
  await mkdir(path.join(dataDir, "uploads"), { recursive: true });
}

const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "--hostname", hostname, "--port", port],
  { stdio: "inherit", env: process.env },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

function listenHostname(value) {
  const hostname = value?.trim() ?? "";
  // Docker sets HOSTNAME to the container id. Binding there makes Fly health
  // checks miss the process, so only honor an explicit all-interfaces address.
  if (hostname === "0.0.0.0" || hostname === "::" || hostname === "[::]") {
    return hostname === "[::]" ? "::" : hostname;
  }
  return "0.0.0.0";
}
