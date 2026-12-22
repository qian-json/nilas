// A small stand-in for the browser's document, enough for components built with h() from dom.ts:
// elements with attributes, children, text, events, focus and the <dialog> methods. The tests run in
// node without a DOM library; install() puts this document on globalThis and returns a remover.

type Listener = (e: FakeEvent) => void;

export interface FakeEvent {
  type: string;
  target: FakeElement;
  preventDefault(): void;
}

export class FakeElement {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly kids: (FakeElement | string)[] = [];
  parent: FakeElement | null = null;
  private readonly on = new Map<string, Set<Listener>>();
  /** <dialog> state. */
  open = false;
  modal = false;
  scrollTop = 0;
  focused = 0;

  /** Custom properties set with style.setProperty. */
  readonly style = {
    props: new Map<string, string>(),
    setProperty(k: string, v: string): void { this.props.set(k, v); },
    getPropertyValue(k: string): string { return this.props.get(k) ?? ''; },
  };

  constructor(tag: string, private readonly doc: FakeDocument) {
    this.tagName = tag.toUpperCase();
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  get id(): string {
    return this.attrs.get('id') ?? '';
  }
  get className(): string {
    return this.attrs.get('class') ?? '';
  }
  /** add, remove, toggle and contains, kept in the class attribute. */
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const set = (list: string[]) => this.attrs.set('class', list.join(' '));
    return {
      contains: (c: string) => names().includes(c),
      add: (...cs: string[]) => set([...names(), ...cs.filter((c) => !names().includes(c))]),
      remove: (...cs: string[]) => set(names().filter((n) => !cs.includes(n))),
      toggle: (c: string, force?: boolean) => {
        const on = force ?? !names().includes(c);
        if (on) set([...names().filter((n) => n !== c), c]);
        else set(names().filter((n) => n !== c));
        return on;
      },
    };
  }
  get hidden(): boolean {
    return this.attrs.has('hidden');
  }
  set hidden(v: boolean) {
    if (v) this.attrs.set('hidden', '');
    else this.attrs.delete('hidden');
  }

  append(...kids: (FakeElement | string)[]): void {
    for (const k of kids) {
      if (k instanceof FakeElement) {
        k.parent?.kids.splice(k.parent.kids.indexOf(k), 1);
        k.parent = this;
      }
      this.kids.push(k);
    }
  }
  replaceChildren(...kids: (FakeElement | string)[]): void {
    this.textContent = '';
    this.append(...kids);
  }
  remove(): void {
    if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1);
    this.parent = null;
  }
  get children(): FakeElement[] {
    return this.kids.filter((k): k is FakeElement => k instanceof FakeElement);
  }
  get textContent(): string {
    return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join('');
  }
  set textContent(v: string) {
    for (const k of this.children) k.parent = null;
    this.kids.length = 0;
    if (v) this.kids.push(v);
  }
  /** Attached to the fake document's body. */
  get isConnected(): boolean {
    let e: FakeElement | null = this;
    while (e.parent) e = e.parent;
    return e === this.doc.body;
  }

  addEventListener(type: string, fn: Listener): void {
    if (!this.on.has(type)) this.on.set(type, new Set());
    this.on.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.on.get(type)?.delete(fn);
  }
  /** Fires an event at this element; it bubbles to the ancestors with this element as target. */
  dispatch(type: string): void {
    const e: FakeEvent = { type, target: this, preventDefault: () => {} };
    for (let el: FakeElement | null = this; el; el = el.parent) for (const fn of [...(el.on.get(type) ?? [])]) fn(e);
  }
  click(): void {
    this.dispatch('click');
  }
  focus(): void {
    this.focused++;
    this.doc.activeElement = this;
  }

  /** <dialog>: showModal() and close() as the browser runs them (close fires a 'close' event). */
  showModal(): void {
    if (this.open) throw new Error('InvalidStateError: the dialog is already open');
    this.open = true;
    this.modal = true;
  }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.modal = false;
    this.dispatch('close');
  }
  /** What the browser does on Esc: 'cancel', then close. */
  pressEscape(): void {
    this.dispatch('cancel');
    this.close();
  }

  /** Every descendant element, depth first. */
  all(): FakeElement[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  find(test: (e: FakeElement) => boolean): FakeElement[] {
    return this.all().filter(test);
  }
}

export class FakeDocument {
  readonly body: FakeElement;
  activeElement: FakeElement | null = null;
  constructor() {
    this.body = new FakeElement('body', this);
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this);
  }
}

/** Puts a fresh fake document on globalThis. Returns it and a function that takes it away again. */
export function installFakeDom(): { doc: FakeDocument; uninstall: () => void } {
  const g = globalThis as { document?: unknown };
  const before = g.document;
  const doc = new FakeDocument();
  g.document = doc;
  return { doc, uninstall: () => (g.document = before) };
}

/** Casts a real-typed element from the code under test to the fake it is. */
export const fake = (el: unknown): FakeElement => el as FakeElement;
