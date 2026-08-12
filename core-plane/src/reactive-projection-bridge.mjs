import { createHash } from "node:crypto";
import { REACTIVE_READ_CONTRACTS, validateReactiveResult } from "./compatibility-contract.mjs";

const canonical = (value) => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
const stable = (value) => JSON.stringify(canonical(value));
const keyFor = (name, args) => `${name}:${createHash("sha256").update(stable(args ?? {})).digest("hex")}`;

/** Push bridge for Core-native event projections exposed under the existing Convex read names. */
export class ReactiveProjectionBridge {
  #projectors;
  #states = new Map();
  #subscribers = new Map();
  #lastSequence = 0;

  constructor(projectors) {
    this.#projectors = new Map(Object.entries(projectors ?? {}));
    for (const name of Object.keys(REACTIVE_READ_CONTRACTS)) if (!this.#projectors.has(name)) throw new Error(`Missing reactive projector: ${name}`);
  }

  get watermark() { return this.#lastSequence; }

  read(name, args = {}) {
    const state = this.#states.get(keyFor(name, args));
    return state ? structuredClone(state.value) : undefined;
  }

  subscribe(name, args, listener) {
    this.#assertContract(name);
    const key = keyFor(name, args);
    const subscription = { name, args: structuredClone(args ?? {}), listener };
    const subscribers = this.#subscribers.get(key) ?? new Set();
    subscribers.add(subscription); this.#subscribers.set(key, subscribers);
    if (this.#states.has(key)) queueMicrotask(() => listener(this.read(name, args), { sequence: this.#states.get(key).sequence, rebuilt: true }));
    return () => { subscribers.delete(subscription); if (subscribers.size === 0) this.#subscribers.delete(key); };
  }

  rebuild({ name, args = {}, events, sequence }) {
    this.#assertSequence(sequence, true);
    const value = this.#projectors.get(name)({ events: structuredClone(events), args: structuredClone(args), previous: undefined, event: null });
    validateReactiveResult(name, value);
    const result = this.#publish(name, args, value, sequence, true);
    this.#lastSequence = sequence;
    return result;
  }

  apply(event) {
    if (!Number.isSafeInteger(event?.sequence) || event.sequence !== this.#lastSequence + 1) throw new Error(`Reactive event sequence must be ${this.#lastSequence + 1}`);
    const pending = [];
    for (const [key, subscribers] of this.#subscribers) {
      const [{ name, args }] = subscribers;
      const previous = this.#states.get(key)?.value;
      const next = this.#projectors.get(name)({ event: structuredClone(event), args: structuredClone(args), previous: structuredClone(previous), events: null });
      if (next !== undefined) { validateReactiveResult(name, next); pending.push({ name, args, next }); }
    }
    const updates = pending.map(({ name, args, next }) => this.#publish(name, args, next, event.sequence, false));
    this.#lastSequence = event.sequence;
    return updates;
  }

  #publish(name, args, value, sequence, rebuilt) {
    validateReactiveResult(name, value);
    const key = keyFor(name, args); const prior = this.#states.get(key);
    const bytes = JSON.stringify(value);
    if (prior?.bytes === bytes && !rebuilt) return { name, changed: false, sequence };
    this.#states.set(key, { value: structuredClone(value), bytes, sequence });
    for (const subscriber of this.#subscribers.get(key) ?? []) queueMicrotask(() => subscriber.listener(structuredClone(value), { sequence, rebuilt }));
    return { name, changed: true, sequence };
  }

  #assertContract(name) { if (!REACTIVE_READ_CONTRACTS[name]) throw new Error(`Unknown reactive compatibility contract: ${name}`); }
  #assertSequence(sequence, rebuilding) {
    if (!Number.isSafeInteger(sequence) || sequence < this.#lastSequence || (!rebuilding && sequence !== this.#lastSequence + 1)) throw new Error("Reactive projection watermark cannot move backwards or skip events");
  }
}
