// @ts-check
//
//  Created by Chen Mingliang on 23/12/01.
//  illuspas@msn.com
//  Copyright (c) 2023 Nodemedia. All rights reserved.
//

const fs = require("fs");
const path = require("path");
const cors = require("cors");
const http = require("http");
const http2 = require("http2");
const WebSocket = require("ws");

const express = require("express");
const logger = require("../core/logger.js");
const Context = require("../core/context.js");
const FlvSession = require("../session/flv_session.js");
const http2Express = require("http2-express");
const ApiRouter = require("../routers/api.js");
const { jwtAuth, jwtErrorHandler } = require("../api/middleware/auth.js");
const { createLoginLimiter } = require("../api/middleware/login_rate_limit.js");

/** @typedef {import("express").Request} Request */
/** @typedef {import("express").Response} Response */

class NodeHttpServer {
  constructor() {
    const app = http2Express(express);

    if (Context.config.static?.router && Context.config.static?.root) {
      // @ts-ignore
      app.use(Context.config.static.router, express.static(Context.config.static.root));
    }

    // Serve the bundled webadmin console (built from webadmin/, shipped in the npm package)
    if (Context.config.webadmin?.enable !== false) {
      const webadminRoot = path.resolve(__dirname, "../../webadmin/dist");
      if (fs.existsSync(webadminRoot)) {
        // @ts-ignore
        app.use("/admin", express.static(webadminRoot));
      }
    } else {
      logger.info("Webadmin console is disabled.");
    }

    // @ts-ignore
    app.use(cors());

    if (Context.config.auth?.jwt) {
      // @ts-ignore
      app.use(express.json());
      // Rate-limit login attempts before JWT handling (login is unauthenticated)
      // @ts-ignore
      app.use("/api/v1/login", createLoginLimiter());
      // Apply JWT authentication middleware to API routes
      // @ts-ignore
      app.use("/api/v1", jwtAuth, jwtErrorHandler);

      // Setup API routes
      const apiRouter = new ApiRouter();
      // @ts-ignore
      app.use("/api/v1", apiRouter.router);

      logger.info("API service has been activated.");
    }
    // @ts-ignore
    app.all("/:app/:name.flv", this.handleFlv);


    if (Context.config.http?.port) {
      this.httpServer = http.createServer(app);
      // Attach before WebSocket.Server: ws re-emits server errors on its own
      // instance, and an unhandled 'error' there crashes before our handler runs.
      this.httpServer.on("error", this.handleListenError("HTTP server", Context.config.http.port));
      this.wsServer = new WebSocket.Server({ server: this.httpServer });
      this.wsServer.on("connection", (ws, req) => {
        this.handleFlv(req, ws);
      });
    }
    if (Context.config.https?.port) {
      const opt = {
        key: fs.readFileSync(Context.config.https.key),
        cert: fs.readFileSync(Context.config.https.cert),
        allowHTTP1: true
      };
      this.httpsServer = http2.createSecureServer(opt, app);
      this.httpsServer.on("error", this.handleListenError("HTTPS server", Context.config.https.port));
      this.wssServer = new WebSocket.Server({ server: this.httpsServer });
      this.wssServer.on("connection", (ws, req) => {
        this.handleFlv(req, ws);
      });
    }

  }

  /**
   * Log a friendly message and exit when a listener fails (e.g. port already in use).
   * @param {string} name - Service name for log messages
   * @param {number} port - The port that failed to listen
   * @returns {(err: Error) => void}
   */
  handleListenError = (name, port) => {
    return (err) => {
      if (err.code === "EADDRINUSE") {
        logger.error(`${name} failed to start: port ${Context.config.bind}:${port} is already in use.`);
        logger.error("Another process (possibly a previous instance of this server) is using it. Stop it or change the port in bin/config.json.");
      } else {
        logger.error(`${name} failed to start: ${err.message}`);
      }
      process.exit(1);
    };
  };

  run() {
    this.httpServer?.listen(Context.config.http.port, Context.config.bind);
    this.httpServer?.on("listening", () => {
      logger.info(`HTTP server listening on port ${Context.config.bind}:${Context.config.http.port}`);
    });
    this.wsServer?.on("listening", () => {
      logger.info(`WebSocket server listening on port ${Context.config.bind}:${Context.config.http.port}`);
    });
    this.httpsServer?.listen(Context.config.https.port, Context.config.bind, () => {
      logger.info(`HTTPS server listening on port ${Context.config.bind}:${Context.config.https.port}`);
    });
    this.wssServer?.on("listening", () => {
      logger.info(`WebSocket server listening on port ${Context.config.bind}:${Context.config.https.port}`);
    });
  }

  /**
   * Stop HTTP/HTTPS listeners, close WebSocket servers and their clients.
   * @returns {void}
   */
  stop() {
    for (const ws of this.wsServer?.clients ?? []) {
      ws.close();
    }
    for (const ws of this.wssServer?.clients ?? []) {
      ws.close();
    }
    this.wsServer?.close();
    this.wssServer?.close();
    this.httpServer?.close(() => {
      logger.info("HTTP server stopped");
    });
    this.httpsServer?.close(() => {
      logger.info("HTTPS server stopped");
    });
  }

  /**
   * @param {Request | http.IncomingMessage} req
   * @param {Response | WebSocket} res
   */
  handleFlv = (req, res) => {
    const session = new FlvSession(req, res);
    // A session with an invalid stream path (e.g. a WebSocket upgrade on "/")
    // closed itself in the constructor; running it would dereference the
    // missing broadcast and throw an uncaught TypeError that kills the process.
    if (!session.isValid) {
      return;
    }
    session.run();
    Context.sessions.set(session.id, session);
  };
}

module.exports = NodeHttpServer;
