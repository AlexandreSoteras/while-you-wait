// Minimal protocol-v1 activity used by session-activity tests: acknowledges
// init and echoes every key back as a frame.
import readline from "node:readline";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
readline.createInterface({ input: process.stdin }).on("close", () => process.exit(0)).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.event === "init") out({ render: { lines: [`ready p${msg.protocol}`] }, title: "echo" });
  if (msg.event === "key") out({ render: { lines: [`key:${msg.key}`] } });
  if (msg.event === "pause") out({ render: { lines: ["paused"] } });
  if (msg.event === "quit") process.exit(0);
});
