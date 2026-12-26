import { readFileSync } from 'node:fs';

// A tiny hook runtime and browser shim for PanelPage, wired to a real Host
// harness through fetch. No devDependencies: enough React semantics
// (useState/useRef/useCallback/useMemo/useEffect) to mount the panel, click
// its buttons, type in its textarea, and observe Host/state side effects.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const start = source.indexOf("    const NS = 'scratchpad';");
const end = source.indexOf('    return {\n      inject:', start);
if (start < 0 || end < 0) throw new Error('client.js factory markers not found');
const body = source.slice(start, end);

const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children });

function depsChanged(previous, next) {
  if (!previous || !next) return true;
  if (previous.length !== next.length) return true;
  for (let i = 0; i < previous.length; i += 1) {
    if (!Object.is(previous[i], next[i])) return true;
  }
  return false;
}

function allNodes(root, predicate, out = []) {
  if (root === null || root === undefined || typeof root === 'boolean') return out;
  if (Array.isArray(root)) {
    for (const child of root) allNodes(child, predicate, out);
    return out;
  }
  if (typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  if (root.props?.children !== undefined && root.children.length === 0) {
    allNodes(root.props.children, predicate, out);
    return out;
  }
  for (const child of root.children) allNodes(child, predicate, out);
  return out;
}

function nodeText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (typeof node !== 'object') return '';
  let text = nodeText(node.props?.children);
  for (const child of node.children) text += nodeText(child);
  return text;
}

export async function mountPanel(harness, overrides = {}) {
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const storage = new Map([['dsh-scratchpad-panel:host-migrated', '1']]);
  const localStorage = {
    getItem: (key) => (storage.has(String(key)) ? storage.get(String(key)) : null),
    setItem: (key, value) => { storage.set(String(key), String(value)); },
    removeItem: (key) => { storage.delete(String(key)); },
  };
  const listeners = new Map();
  const activeTimers = new Set();
  const addListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  const removeListener = (type, fn) => { listeners.get(type)?.delete(fn); };
  const win = {
    localStorage,
    setTimeout: (fn, delay, ...args) => {
      let id = 0;
      const wrapped = (...callArgs) => {
        activeTimers.delete(id);
        if (typeof fn === 'function') fn(...callArgs);
      };
      id = setTimeout(wrapped, delay, ...args);
      activeTimers.add(id);
      return id;
    },
    clearTimeout: (id) => {
      activeTimers.delete(id);
      clearTimeout(id);
    },
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: addListener,
    removeEventListener: removeListener,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (fn) => win.setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: (id) => win.clearTimeout(id),
    innerWidth: 1280,
    innerHeight: 800,
    devicePixelRatio: 1,
  };
  const doc = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement() {
      return { style: {}, setAttribute() {}, appendChild() {}, remove() {}, click() {}, focus() {} };
    },
    head: { appendChild() {} },
    body: { appendChild() {} },
    activeElement: null,
  };
  const fetchBridge = async (path, init = {}) => {
    const url = new URL(String(path), 'http://127.0.0.1:1');
    const route = harness.routes.get(url.pathname);
    if (route === undefined) return new Response(JSON.stringify({ ok: false, error: { message: 'missing route ' + url.pathname } }), { status: 404 });
    const request = new Request(url, {
      method: init.method || 'GET',
      headers: init.headers,
      body: init.body,
      signal: init.signal,
    });
    return route.fetch(request);
  };
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.fetch = fetchBridge;

  // --- hook runtime ---
  const cells = [];
  let cursor = 0;
  let pendingEffects = [];
  let tree = null;
  let scheduled = false;
  let rendering = false;
  let unmounted = false;
  const errors = [];
  let sentCount = 0;

  const useState = (initial) => {
    const index = cursor++;
    if (cells[index] === undefined) {
      cells[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial };
    }
    const cell = cells[index];
    const setState = (next) => {
      const value = typeof next === 'function' ? next(cell.value) : next;
      if (Object.is(value, cell.value)) return;
      cell.value = value;
      scheduleRender();
    };
    return [cell.value, setState];
  };
  const useRef = (initial) => {
    const index = cursor++;
    if (cells[index] === undefined) cells[index] = { kind: 'ref', current: initial };
    return cells[index];
  };
  const useCallback = (fn, deps) => {
    const index = cursor++;
    const cell = cells[index];
    if (cell === undefined || depsChanged(cell.deps, deps)) cells[index] = { kind: 'callback', deps, value: fn };
    return cells[index].value;
  };
  const useMemo = (compute, deps) => {
    const index = cursor++;
    const cell = cells[index];
    if (cell === undefined || depsChanged(cell.deps, deps)) cells[index] = { kind: 'memo', deps, value: compute() };
    return cells[index].value;
  };
  const useEffect = (fn, deps) => {
    const index = cursor++;
    const previous = cells[index];
    if (previous !== undefined && !depsChanged(previous.deps, deps)) return;
    pendingEffects.push({ index, fn, cleanup: previous?.cleanup });
    cells[index] = { kind: 'effect', deps };
  };
  const useLayoutEffect = useEffect;
  const React = { Fragment: 'fragment' };

  const parts = new Function(
    'h', 'React', 'useState', 'useEffect', 'useLayoutEffect', 'useMemo', 'useRef', 'useCallback',
    `${body}\nreturn { PanelPage, takeComposerText, continueListOnEnter, toggleLinePrefix };`,
  )(createElement, React, useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback);

  // A DOM-ish facade for the editor textarea so ref.current has value and a
  // real selection; other refs stay null like an unmounted node.
  const textareaFacade = {
    value: '',
    selectionStart: 0,
    selectionEnd: 0,
    style: {},
    scrollHeight: 24,
    focus() {},
    blur() {},
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };

  function commitRefs(node) {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const child of node) commitRefs(child);
      return;
    }
    if (node.type === 'textarea') {
      const ref = node.props?.ref;
      if (ref && typeof ref === 'object') ref.current = textareaFacade;
      const value = typeof node.props?.value === 'string' ? node.props.value : '';
      textareaFacade.value = value;
      textareaFacade.selectionStart = Math.min(textareaFacade.selectionStart, value.length);
      textareaFacade.selectionEnd = Math.min(textareaFacade.selectionEnd, value.length);
    }
    if (node.props?.children !== undefined && node.children.length === 0) commitRefs(node.props.children);
    for (const child of node.children) commitRefs(child);
  }

  function render() {
    if (rendering || unmounted) return;
    rendering = true;
    cursor = 0;
    pendingEffects = [];
    try {
      tree = parts.PanelPage(currentProps);
    } catch (error) {
      errors.push(error);
      rendering = false;
      return;
    }
    rendering = false;
    commitRefs(tree);
    const effects = pendingEffects;
    pendingEffects = [];
    for (const effect of effects) {
      try {
        if (typeof effect.cleanup === 'function') effect.cleanup();
        const cleanup = effect.fn();
        if (typeof cleanup === 'function') {
          const cell = cells[effect.index];
          if (cell) cell.cleanup = cleanup;
        }
      } catch (error) {
        errors.push(error);
      }
    }
  }

  function scheduleRender() {
    if (scheduled || unmounted) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!unmounted) render();
    });
  }

  const t = (key) => 'L:' + key;
  const props = overrides.props ?? {};
  const currentProps = {
    t,
    sendToConversation: () => { sentCount += 1; },
    shortcutHint: () => '',
    newHint: () => '',
    searchHint: () => '',
    ...props,
  };

  const settle = async (ms = 8) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    if (errors.length > 0) throw errors[0];
  };
  const waitFor = async (predicate, timeout = 3000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (errors.length > 0) throw errors[0];
      const value = predicate();
      if (value) return value;
      if (Date.now() > deadline) throw new Error('waitFor timed out');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const nodes = (predicate = () => true) => allNodes(tree, predicate);
  const find = (predicate) => nodes(predicate)[0];
  const findButton = (label) => find((node) => node.type === 'button' && nodeText(node).includes(label));
  const click = async (node) => {
    if (!node || typeof node.props?.onClick !== 'function') throw new Error('not a clickable node');
    node.props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: null, target: null });
    await settle();
  };
  const textareaNode = () => find((node) => node.type === 'textarea');
  const change = async (value) => {
    const node = textareaNode();
    if (!node) throw new Error('no textarea');
    node.props.onChange({ target: { value } });
    await settle();
  };
  const keydown = async (event) => {
    const node = textareaNode();
    if (!node) throw new Error('no textarea');
    let prevented = false;
    node.props.onKeyDown({
      metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
      preventDefault() { prevented = true; },
      ...event,
    });
    await settle();
    return prevented;
  };
  const setCaret = (start, end = start) => {
    textareaFacade.selectionStart = start;
    textareaFacade.selectionEnd = end;
  };
  const caret = () => ({ start: textareaFacade.selectionStart, end: textareaFacade.selectionEnd });

  render();
  await settle(15);

  return {
    windows: { win, doc },
    t,
    text: () => nodeText(tree),
    nodes,
    find,
    findButton,
    nodeText,
    click,
    change,
    keydown,
    setCaret,
    caret,
    textarea: textareaNode,
    textareaFacade,
    parts,
    takeComposerText: parts.takeComposerText,
    sentCount: () => sentCount,
    settle,
    waitFor,
    errors,
    unmount() {
      unmounted = true;
      for (const cell of cells) {
        if (typeof cell?.cleanup === 'function') {
          try { cell.cleanup(); } catch {}
        }
      }
      for (const id of activeTimers) clearTimeout(id);
      activeTimers.clear();
      globalThis.window = saved.window;
      globalThis.document = saved.document;
      globalThis.fetch = saved.fetch;
    },
  };
}
