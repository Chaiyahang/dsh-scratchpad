import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import os from 'node:os';
import { apply } from '../index.js';

/**
 * One isolated Host fixture: a temp data directory, a connection registry that
 * enforces the real "one route per path" rule and exposes only the public
 * `fetch.register` surface, captured tools, and stubbed interval timers so the
 * hourly sweep never keeps the process alive.
 *
 * `dir` is the data directory to use; by default a fresh one is created (and
 * owned: cleanup removes it). Passing another harness's dir makes this a
 * second host process on a shared store — web and desktop opened together.
 * Clean up the guest first, then the owner.
 */
export async function createHarness(dir = null, pluginConfig = undefined) {
  const root = dir ?? await mkdtemp(join(os.tmpdir(), 'dsh-scratchpad-test-'));
  const routes = new Map();
  const tools = [];
  const warnings = [];
  const watchdogs = [];

  // Mirrors HostConnectionService.fetch: only `register` is public. Each
  // registration returns the effect disposer that unregisters the path.
  const connection = {
    fetch: {
      register(route) {
        if (routes.has(route.path)) throw new Error(`connection: exact Fetch route "${route.path}" is already registered`);
        routes.set(route.path, {
          methods: new Set(route.methods),
          requestBody: route.requestBody,
          fetch: route.fetch,
        });
        return () => {
          routes.delete(route.path);
        };
      },
    },
  };

  const realSetInterval = global.setInterval;
  const realClearInterval = global.clearInterval;
  global.setInterval = (callback) => {
    watchdogs.push(callback);
    return 0;
  };
  global.clearInterval = () => {};

  /** Contexts of every live plugin generation; reload() disposes the old one first. */
  const generations = [];
  const makeContext = (disposers) => ({
    logger: {
      warn: (...args) => warnings.push(args.join(' ')),
      info() {},
    },
    get(name) {
      if (name === 'dshHomePath') return (...parts) => join(root, ...parts);
      if (name === 'connection') return connection;
      return undefined;
    },
    effect(fn) {
      const cleanup = fn();
      if (typeof cleanup === 'function') disposers.push(cleanup);
      return () => {};
    },
    inject(names, callback) {
      callback(this);
      return () => {};
    },
    tools: {
      register(definition) {
        tools.push(definition);
        return () => {};
      },
    },
  });

  const disposeGeneration = (disposers) => {
    for (const cleanup of disposers.splice(0).reverse()) {
      try {
        const result = cleanup();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch {}
    }
  };

  const startGeneration = () => {
    const disposers = [];
    generations.push(disposers);
    apply(makeContext(disposers), pluginConfig);
  };

  startGeneration();

  const request = async (method, path, options = {}) => {
    const url = new URL(`http://127.0.0.1:1${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (Array.isArray(value)) for (const item of value) url.searchParams.append(key, item);
      else url.searchParams.set(key, value);
    }
    const init = { method };
    if (options.signal !== undefined) init.signal = options.signal;
    init.headers = { ...(options.headers ?? {}) };
    if (options.json !== undefined) {
      init.body = JSON.stringify(options.json);
      init.headers['content-type'] = 'application/json';
    } else if (options.bytes !== undefined) {
      init.body = options.bytes;
    }
    const route = routes.get(path);
    if (route === undefined) throw new Error(`missing route ${method} ${path}`);
    const response = await route.fetch(new Request(url, init));
    const buffer = Buffer.from(await response.arrayBuffer());
    let body = null;
    try {
      body = JSON.parse(buffer.toString('utf8'));
    } catch {}
    return { status: response.status, headers: response.headers, body, buffer };
  };

  const runToolRaw = (name, args = {}, options = {}) => {
    const definition = tools.find((tool) => tool.name === name);
    if (definition === undefined) throw new Error(`missing tool ${name}`);
    return definition.execute(args, { signal: options.signal ?? new AbortController().signal });
  };

  const runTool = async (name, args = {}, options = {}) => {
    const definition = tools.find((tool) => tool.name === name);
    if (definition === undefined) throw new Error(`missing tool ${name}`);
    const value = await runToolRaw(name, args, options);
    const blocks = definition.output.render(args, value);
    return blocks.map((block) => block.text ?? '').join('');
  };

  return {
    dir: root,
    routes,
    tools,
    warnings,
    watchdogs,
    request,
    runTool,
    runToolRaw,
    /**
     * Load a new plugin generation. By default the previous generation is
     * disposed first (its effect cleanups unregister routes), as on a normal
     * unload-then-load. With `{ dispose: false }` the old generation stays
     * alive, reproducing the brief overlap of a hot reload.
     */
    reload: (options = {}) => {
      if (options.dispose !== false) {
        const previous = generations.pop();
        if (previous !== undefined) disposeGeneration(previous);
      }
      startGeneration();
    },
    /** Dispose every generation except the newest (the late disposal of an old reload). */
    disposeStale: () => {
      while (generations.length > 1) disposeGeneration(generations.shift());
    },
    async cleanup() {
      while (generations.length > 0) disposeGeneration(generations.pop());
      global.setInterval = realSetInterval;
      global.clearInterval = realClearInterval;
      // A sweep or a queued write may still be in flight — it takes the notes
      // lock, so a lock file can appear under the directory while it is being
      // removed. Let those settle instead of racing them.
      for (let attempt = 0; ; attempt += 1) {
        try {
          await rm(root, { recursive: true, force: true });
          return;
        } catch (error) {
          if (attempt >= 40 || error.code !== 'ENOTEMPTY') throw error;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
    },
  };
}

export function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}
