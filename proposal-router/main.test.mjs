// Issue #137 regressions driven through a minimal DOM stub, so the fixes are
// exercised via real select-change events and text typed while the catalog
// request is still in flight — not bypassed by calling the router directly.
//
// Run: node proposal-router/main.test.mjs

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

class Element {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.value = "";
    this.textContent = "";
    this.title = "";
    this.disabled = false;
    this.href = "#";
    this.className = "";
    this._handlers = new Map();
    this._attrs = new Map();
  }
  addEventListener(type, handler) {
    if (!this._handlers.has(type)) {
      this._handlers.set(type, []);
    }
    this._handlers.get(type).push(handler);
  }
  dispatchEvent(event) {
    for (const handler of this._handlers.get(event.type) ?? []) {
      handler.call(this, event);
    }
    return true;
  }
  // Model native <select> semantics: picking an option equal to the committed
  // value changes nothing and fires no change event (this is exactly how bug
  // #137 escaped its listener); only a differing pick fires.
  userPick(value) {
    if (value === this.value) {
      return false;
    }
    this.value = value;
    this.dispatchEvent(new Event("change"));
    return true;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
  }
  getAttribute(name) {
    return this._attrs.get(name) ?? null;
  }
}

const catalog = JSON.parse(await readFile(new URL("./repositories.json", import.meta.url), "utf8"));

function setup() {
  const nodes = new Map(
    ["proposal", "title", "repository", "suggestions", "issue-link", "copy-link"].map((id) => [`#${id}`, new Element()])
  );
  globalThis.document = {
    querySelector: (key) => nodes.get(key),
    createElement: (tag) => new Element(tag),
  };
  const { promise, resolve } = Promise.withResolvers();
  const { promise: requestStarted, resolve: markStarted } = Promise.withResolvers();
  globalThis.fetch = () => {
    markStarted();
    return promise;
  };
  return { resolve, requestStarted, node: (id) => nodes.get(`#${id}`) };
}

function enter(node, value, type = "input") {
  node.value = value;
  node.dispatchEvent(new Event(type));
}

// Scenario 1: text typed while the catalog request is still in flight.
const happy = setup();
const happyLoad = import(`./main.js?scenario=typing-during-load`);
await happy.requestStarted;

// Both bugs #137 lived here: a title typed at this point used to be
// overwritten once the catalog resolved, because its listener (and the whole
// suggestion pass) only existed after the await.
enter(happy.node("title"), "Manual title");
enter(happy.node("proposal"), "Fix cash out on pay.ubq.fi");

happy.resolve({ ok: true, json: async () => catalog });
await happyLoad;

assert.equal(happy.node("title").value, "Manual title", "a manual title typed during the in-flight fetch must survive initial rendering");
assert.equal(happy.node("repository").children[0].value, "");
assert.match(happy.node("repository").children[0].textContent, /^Auto: ubiquity\/pay\.ubq\.fi$/);

// Picking the repository currently on screen must record an explicit choice.
// Auto mode parks the committed value on "", so this pick differs from the
// committed value and fires a change event (the same pick fired nothing in a
// real browser before the sentinel existed, which is how #137 stayed invisible).
const displayed = happy.node("repository").children.find((option) => option.value !== "");
assert.ok(happy.node("repository").userPick(displayed.value), "an explicit pick of the displayed repository must fire change");
assert.equal(happy.node("repository").value, displayed.value);

// Re-picking the already-committed repository fires nothing but must not lose
// the recorded choice either.
assert.equal(happy.node("repository").userPick(displayed.value), false);

// Later edits that re-rank the catalog must not retarget the explicit choice.
enter(happy.node("proposal"), "Route webhook to kernel plugin");
assert.match(happy.node("issue-link").href, /\/ubiquity\/pay\.ubq\.fi\/issues\/new/, "the explicit choice must survive re-ranking");

// Picking Auto again deliberately releases the choice back to inference.
assert.ok(happy.node("repository").userPick(""));
assert.match(happy.node("issue-link").href, /\/ubiquity-os-kernel\/issues\/new/, "Auto must resume following the top-ranked suggestion");

// Scenario 2: the catalog request fails; the error notice must survive later edits.
const failed = setup();
const failedLoad = import(`./main.js?scenario=fetch-failed`);
await failed.requestStarted;
failed.resolve({ ok: false, status: 404 });
await failedLoad;

assert.match(failed.node("suggestions").children[0].textContent, /catalog unavailable/i);
assert.equal(failed.node("repository").disabled, true);
enter(failed.node("proposal"), "Proposal edited after a failed fetch");
assert.match(failed.node("suggestions").children[0].textContent, /catalog unavailable/i, "proposal edits must not erase the catalog-failure notice");

console.log("proposal-router DOM-stub tests passed");
