// A small document for the component tests in Node: enough of the DOM for React to mount, update and unmount
// a real tree. No layout and no events of its own; `press` and `choose` call the handlers React was given.

import { act, type ReactElement } from "react";
import { vi } from "vitest";

const HTML = "http://www.w3.org/1999/xhtml";

export class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    readonly ownerDocument: unknown,
    public nodeValue: string | null = null,
  ) {}
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): FakeNode | null {
    const all = this.parentNode?.childNodes ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  appendChild(node: FakeNode): FakeNode {
    return this.insertBefore(node, null);
  }
  insertBefore(node: FakeNode, before: FakeNode | null): FakeNode {
    node.parentNode?.removeChild(node);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node: FakeNode): FakeNode {
    // (a browser leaves the focus on <body> when its element goes away)
    const doc = this.ownerDocument as { activeElement?: FakeNode; body?: FakeNode } | null;
    if (doc?.activeElement && node.contains(doc.activeElement)) doc.activeElement = doc.body;
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }
  contains(node: FakeNode | null): boolean {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  get textContent(): string {
    return this.nodeType === 3 ? (this.nodeValue ?? "") : this.nodeType === 8 ? "" : this.childNodes.map((n) => n.textContent).join("");
  }
  set textContent(text: string) {
    for (const n of [...this.childNodes]) this.removeChild(n);
    if (text) this.appendChild(new FakeNode(3, "#text", this.ownerDocument, text));
  }
  addEventListener() {}
  removeEventListener() {}
}

export class FakeElement extends FakeNode {
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, unknown> = { setProperty: () => {} };
  readonly tagName: string;
  open = false;
  constructor(
    tag: string,
    doc: unknown,
    readonly namespaceURI = HTML,
  ) {
    super(1, tag.toUpperCase(), doc);
    this.tagName = this.nodeName;
  }
  setAttribute(name: string, value: unknown) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  get options(): FakeElement[] {
    return elements(this).filter((e) => e.tagName === "OPTION");
  }
  /** (a disabled control takes no focus) */
  focus() {
    const doc = this.ownerDocument as { activeElement?: FakeNode } | null;
    if (doc && !this.hasAttribute("disabled")) doc.activeElement = this;
  }
  blur() {}
  /** (by tag name only) */
  closest(tag: string): FakeElement | null {
    const up = this.parentNode;
    return this.tagName === tag.toUpperCase() ? this : up instanceof FakeElement ? up.closest(tag) : null;
  }
  pause() {}
  play() {
    return Promise.resolve();
  }
  /** (the browser gives the focus to the first control that takes it) */
  showModal() {
    this.open = true;
    elements(this).find((e) => ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(e.tagName) && !e.hasAttribute("disabled"))?.focus();
  }
  close() {
    this.open = false;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  // a canvas: nothing is drawn, every picture is the same small JPEG
  getContext() {
    return new Proxy({}, { get: (_, key) => (key === "canvas" ? this : () => ({})), set: () => true });
  }
  toDataURL() {
    return `data:image/jpeg;base64,/9j/${"A".repeat(80)}`;
  }
  toBlob(done: (blob: Blob) => void) {
    done(new Blob(["x"], { type: "image/jpeg" }));
  }
}

/** window and document for React, stubbed as globals (vi.unstubAllGlobals takes them away again). */
export function stubDocument(extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const emit = (type: string, event: unknown = {}) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  };
  const doc = new FakeNode(9, "#document", null) as FakeNode & Record<string, unknown>;
  const body = new FakeElement("body", doc);
  const html = new FakeElement("html", doc);
  html.appendChild(body);
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const win: Record<string, unknown> = {
    document: doc,
    HTMLIFrameElement: class {},
    HTMLElement: FakeElement,
    location: { href: "http://localhost/p/x/process", hostname: "localhost", pathname: "/p/x/process", reload: () => {} },
    history: { replaceState: () => {} },
    localStorage: storage,
    sessionStorage: storage,
    addEventListener: (type: string, fn: (e: unknown) => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (e: unknown) => void) => void listeners.get(type)?.delete(fn),
    dispatchEvent: (event: Event) => emit(event.type, event),
    getSelection: () => null,
    // (looked up when called: a test may have put its own clock in)
    setTimeout: (fn: () => void, ms?: number) => setTimeout(fn, ms),
    clearTimeout: (id?: ReturnType<typeof setTimeout>) => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    ...extra,
  };
  Object.assign(doc, {
    body,
    documentElement: html,
    activeElement: body,
    defaultView: win,
    visibilityState: "visible",
    createElement: (tag: string) => new FakeElement(tag, doc),
    createElementNS: (ns: string, tag: string) => new FakeElement(tag, doc, ns),
    createTextNode: (text: string) => new FakeNode(3, "#text", doc, text),
    createComment: (text: string) => new FakeNode(8, "#comment", doc, text),
    getElementById: () => null,
    querySelector: () => null,
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("self", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("Image", class {
    src = "";
    decode() {
      return Promise.resolve();
    }
  });
  // (nothing here ever scrolls into view or changes its size)
  for (const name of ["IntersectionObserver", "ResizeObserver"]) {
    vi.stubGlobal(name, class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
  }
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => setTimeout(() => fn(Date.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  return {
    body,
    /** what the browser would send the page (pagehide, beforeunload) */
    emit,
  };
}

/** Mount a tree; `settle` lets requests, timers and effects run for a while. */
export async function mount(tree: ReactElement) {
  // (loaded after the document exists: react-dom looks for it once)
  const { createRoot } = await import("react-dom/client");
  const host = (document as unknown as { createElement: (tag: string) => FakeElement }).createElement("div");
  const root = createRoot(host as unknown as Element);
  await act(async () => root.render(tree));
  return {
    host,
    render: (next: ReactElement) => act(async () => root.render(next)),
    unmount: () => act(async () => root.unmount()),
  };
}

export const settle = (ms = 0) =>
  act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(ms);
    else await new Promise((r) => setTimeout(r, ms));
  });

/** Every element of a tree, in document order. */
export function elements(from: FakeNode): FakeElement[] {
  return from.childNodes.flatMap((n) => [...(n instanceof FakeElement ? [n] : []), ...elements(n)]);
}

export const byTestId = (from: FakeNode, id: string): FakeElement | null => elements(from).find((e) => e.getAttribute("data-testid") === id) ?? null;

/** The props React gave an element (its handlers live there, not on the node). */
export function propsOf(el: FakeNode): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? ((el as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
}

/** Press a button as a click does: nothing happens while it is disabled. */
export async function press(el: FakeNode | null) {
  if (!el) throw new Error("nothing to press");
  const props = propsOf(el);
  if (props.disabled) return;
  await act(async () => void (props.onClick as ((e: unknown) => void) | undefined)?.({ preventDefault: () => {}, stopPropagation: () => {}, currentTarget: el, target: el }));
}

/** Pick the radio button (or tick the box) inside `el`. */
export async function choose(el: FakeNode | null) {
  const input = el && [...(el instanceof FakeElement ? [el] : []), ...elements(el)].find((e) => e.tagName === "INPUT");
  if (!input) throw new Error("nothing to choose");
  const props = propsOf(input);
  if (props.disabled) return;
  await act(async () => void (props.onChange as ((e: unknown) => void) | undefined)?.({ currentTarget: input, target: input }));
}
