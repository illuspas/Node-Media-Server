// @ts-check
//
//  Created by Chen Mingliang on 25/12/25.
//  illuspas@msn.com
//  Copyright (c) 2026 NodeMedia. All rights reserved.
//

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const WebSocket = require("ws");

const Context = require("../src/core/context.js");
const NodeHttpServer = require("../src/server/http_server.js");

test("invalid FLV session is marked not valid and not run", () => {
  const FlvSession = require("../src/session/flv_session.js");
  const req = {
    socket: { remoteAddress: "127.0.0.1", remotePort: 1 },
    url: "/",
    headers: { host: "localhost" },
    hostname: "localhost",
    params: { app: "", name: "" },
    query: {},
    method: "GET"
  };
  const res = { end() { }, write() { }, writableEnded: false };
  const session = new FlvSession(/** @type {any} */ (req), /** @type {any} */ (res));
  assert.equal(session.isValid, false);
  assert.equal(session.broadcast, undefined);
});

test("a valid FLV session path is marked valid", () => {
  const FlvSession = require("../src/session/flv_session.js");
  const req = {
    socket: { remoteAddress: "127.0.0.1", remotePort: 1 },
    url: "/live/stream.flv",
    headers: { host: "localhost" },
    hostname: "localhost",
    params: { app: "live", name: "stream" },
    query: {},
    method: "GET"
  };
  const res = { end() { }, write() { }, writableEnded: false };
  const session = new FlvSession(/** @type {any} */ (req), /** @type {any} */ (res));
  assert.equal(session.isValid, true);
  assert.equal(session.streamPath, "/live/stream");
  Context.broadcasts.delete(session.streamPath);
});

test("WebSocket upgrade on an invalid path does not crash the server", async () => {
  Context.config = {
    bind: "127.0.0.1",
    http: { port: 18081 },
    webadmin: { enable: false }
  };
  const server = new NodeHttpServer();
  server.run();
  const httpServer = /** @type {http.Server} */ (server.httpServer);
  await new Promise((resolve) => httpServer.on("listening", resolve));
  const port = /** @type {import("node:net").AddressInfo} */ (httpServer.address()).port;

  const result = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    ws.on("close", () => resolve("closed"));
    ws.on("error", (err) => resolve(`error:${err.message}`));
  });
  assert.ok(result === "closed" || result.startsWith("error:"), `ws should be rejected, got ${result}`);

  // The server must still accept new connections after the bad upgrade.
  const alive = await new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/v1/health" }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
  });
  assert.ok(typeof alive === "number", `server must stay responsive, got ${alive}`);

  // A valid WebSocket-FLV path must still work end to end.
  const flvResult = await new Promise((resolve) => {
    const validWs = new WebSocket(`ws://127.0.0.1:${port}/live/stream.flv`);
    validWs.on("open", () => {
      validWs.close();
      resolve("open");
    });
    validWs.on("close", () => resolve("closed"));
    validWs.on("error", (err) => resolve(`error:${err.message}`));
  });
  assert.equal(flvResult, "open", "valid ws-flv path must still be accepted");

  server.stop();
});
