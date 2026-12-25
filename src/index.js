// @ts-check
//
//  Created by Chen Mingliang on 24/11/28.
//  illuspas@msn.com
//  Copyright (c) 2024 NodeMedia. All rights reserved.
//

const logger = require("./core/logger.js");
const Package = require("../package.json");
const Context = require("./core/context.js");
const BaseSession = require("./session/base_session.js");
const NodeHttpServer = require("./server/http_server.js");
const NodeRtmpServer = require("./server/rtmp_server.js");
const NodeRecordServer = require("./server/record_server.js");
const NodeNotifyServer = require("./server/notify_server.js");
const NodeHistoryServer = require("./server/history_server.js");
const NodeRelayServer = require("./server/relay_server.js");
const LightweightStore = require("./store/lightweight_store.js");
const { rateSampler } = require("./core/rate_sampler.js");

class NodeMediaServer {
  /**
   * 
   * @param {Context.NmsConfig } config 
   * @param {string} configPath 
   */
  constructor(config, configPath) {
    logger.level = "debug";
    logger.info(`Node-Media-Server v${Package.version}`);
    logger.info(`Homepage: ${Package.homepage}`);
    logger.info(`License: ${Package.license}`);
    logger.info(`Author: ${Package.author}`);

    Context.config = config;
    Context.configFile = configPath;
    this.setupCrashGuards();
    this.httpServer = new NodeHttpServer();
    this.rtmpServer = new NodeRtmpServer();
    this.recordServer = new NodeRecordServer();
    this.notifyServer = new NodeNotifyServer();
    this.historyServer = new NodeHistoryServer();
    this.relayServer = new NodeRelayServer();

    // Lightweight JSON store: relay tasks, record metadata, stream history
    const storeConfig = config.store ?? {};
    this.store = new LightweightStore({
      dir: storeConfig.path || "./data",
      flushInterval: storeConfig.flushInterval,
      maxOps: storeConfig.maxOps,
      pretty: storeConfig.pretty,
      durability: storeConfig.durability,
      // Partition layout is fixed by the system: changing it after data exists
      // strands stale shard files that resurrect deleted docs on reload.
      partitions: 1
    });
    Context.store = this.store;

    // Expose relay/record managers to context for API access
    Context.relayServer = this.relayServer;
    Context.recordServer = this.recordServer;

    // Sliding-window inBps/outBps for /streams and /stats
    rateSampler.start();

    this._stopping = false;
  }

  /**
   *
   * @param {string} eventName
   * @param {(session:BaseSession)=>void} listener
   */
  on(eventName, listener) {
    Context.eventEmitter.on(eventName, listener);
  }

  /**
   * Install last-resort handlers so that one unexpected error in a connection
   * callback degrades to a logged error instead of a remote-triggered process
   * exit (e.g. CVE-style uncaught TypeError in a session state machine).
   * This is defense in depth only: session/server code must stay correct on
   * its own, and a process manager should restart the service if these fire
   * repeatedly (the in-memory state after an uncaught error is not trusted).
   * @returns {void}
   */
  setupCrashGuards() {
    process.on("uncaughtException", (err) => {
      logger.error(`uncaughtException: ${err.stack ?? err}`);
    });
    process.on("unhandledRejection", (reason) => {
      logger.error(`unhandledRejection: ${(reason instanceof Error ? reason.stack : String(reason))}`);
    });
  }

  async run() {
    this.httpServer.run();
    this.rtmpServer.run();
    this.notifyServer.run();
    try {
      await this.store.open();
      this.recordServer.run();
      this.relayServer.run();
      this.historyServer.run();
      logger.info(`Store ready at ${this.store.options.dir}`);
    } catch (error) {
      logger.error(`Store open failed, persistence disabled: ${error.message}`);
    }
  }

  /**
   * Stop all servers and flush the store. Call before exit for a clean shutdown.
   * Idempotent: repeated calls (e.g. duplicated signals) return immediately.
   * @returns {Promise<void>}
   */
  async stop() {
    if (this._stopping) {
      return;
    }
    this._stopping = true;
    rateSampler.stop();
    this.relayServer.stop();
    this.recordServer.stop();
    this.rtmpServer.stop();
    this.httpServer.stop();
    this.notifyServer.stop();
    this.historyServer.stop();
    if (this.store.opened) {
      await this.store.close();
    }
  }
}

module.exports = NodeMediaServer;
