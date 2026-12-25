// @ts-check
//
//  Created by Chen Mingliang on 25/12/25.
//  illuspas@msn.com
//  Copyright (c) 2026 NodeMedia. All rights reserved.
//

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const test = require("node:test");

const CHILD = `
const NodeMediaServer = require("./src/index.js");
const nms = new NodeMediaServer({
  bind: "127.0.0.1",
  notify: { url: "" },
  store: { path: "./.tmp/data-guard" },
  auth: { play: false, publish: false, secret: "" },
  rtmp: { port: 0 },
  http: { port: 0 },
  webadmin: { enable: false },
  record: { auto: false, path: "./.tmp/record" }
}, "test-config.json");
const keepAlive = setInterval(() => { }, 1000);
setTimeout(() => {
  // simulate an uncaught error thrown inside a connection callback
  setTimeout(() => { throw new Error("simulated handler crash"); }, 10);
  setTimeout(() => {
    // the process must still be alive and responsive
    console.log("GUARD_CHILD_STILL_ALIVE");
  }, 100);
}, 50);
`;

test("uncaughtException guard keeps the process alive and logs the error", async () => {
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", CHILD], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.on("exit", (code, signal) => {
      if (!output.includes("GUARD_CHILD_STILL_ALIVE")) {
        resolve({ exitedEarly: code, output });
      }
    });
    child.on("error", (err) => resolve({ spawnError: err.message, output }));
    const watch = setInterval(() => {
      if (output.includes("GUARD_CHILD_STILL_ALIVE")) {
        clearInterval(watch);
        child.kill();
        resolve({ output });
      }
    }, 100);
    setTimeout(() => {
      clearInterval(watch);
      child.kill("SIGKILL");
      resolve({ timedOut: true, output });
    }, 10000);
  });
  assert.ok(!result.timedOut && !result.exitedEarly && !result.spawnError, `child must stay alive, got ${JSON.stringify(result).slice(0, 400)}`);
  assert.ok(result.output.includes("uncaughtException"), "the guard must log the uncaught exception");
  assert.ok(result.output.includes("simulated handler crash"), "the log must carry the original error");
});
