import { spawn } from "node:child_process";

const port = process.env.PORT?.trim() || "3000";
const child = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", port],
  { stdio: "inherit", env: process.env },
);

child.on("exit", (code) => {
  process.exit(code ?? 1);
});
