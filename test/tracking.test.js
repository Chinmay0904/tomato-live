import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createTracker } from "../server/tracking.js";

class Viewer extends EventEmitter {
  messages = [];
  write(data) {
    this.messages.push(data);
  }
  end() {
    this.writableEnded = true;
    this.emit("close");
  }
}
test("one read per order per tick, independent backpressure, expiry and cleanup", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1000 });
  let reads = 0;
  const subscribe = createTracker((id) => ({
    id,
    status: "READY",
    sequence: ++reads,
  }));
  const first = new Viewer(),
    second = new Viewer(),
    other = new Viewer();
  subscribe("A", first, 2100);
  subscribe("A", second, 10000);
  subscribe("B", other, 10000);
  assert.equal(reads, 3);
  t.mock.timers.tick(500);
  assert.equal(reads, 5);
  assert.equal(first.messages.at(-1), second.messages.at(-1));
  assert.match(other.messages.at(-1), /"id":"B"/);
  second.writableNeedDrain = true;
  t.mock.timers.tick(500);
  assert.equal(second.messages.length, 2);
  assert.equal(first.messages.length, 3);
  second.writableNeedDrain = false;
  t.mock.timers.tick(500);
  assert(first.writableEnded);
  assert.equal(second.messages.length, 3);
  second.end();
  other.end();
  const total = reads;
  t.mock.timers.tick(1000);
  assert.equal(reads, total);
});
test("unchanged snapshots get heartbeats, then one terminal message and no further polls", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1000 });
  let state = "READY",
    reads = 0;
  const subscribe = createTracker(() => {
    reads++;
    return { status: state };
  });
  const viewer = new Viewer();
  subscribe("A", viewer, 60000);
  for (let i = 0; i < 30; i++) t.mock.timers.tick(500);
  assert.deepEqual(viewer.messages, [
    'data: {"status":"READY"}\n\n',
    ": heartbeat\n\n",
  ]);
  state = "DELIVERED";
  t.mock.timers.tick(500);
  assert(viewer.writableEnded);
  assert.match(viewer.messages.at(-1), /DELIVERED/);
  const total = reads;
  t.mock.timers.tick(500);
  assert.equal(reads, total);
  const late = new Viewer();
  subscribe("A", late, 60000);
  assert(late.writableEnded);
  assert.equal(late.messages.length, 1);
});
