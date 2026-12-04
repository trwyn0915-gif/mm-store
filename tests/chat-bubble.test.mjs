import test from 'node:test';
import assert from 'node:assert/strict';
import { clearPreviousChatBubbles } from '../online/chat-bubble.js';

function makeBubble(tagged = true) {
  const calls = { mapDisposed: 0, materialDisposed: 0 };
  return {
    userData: tagged ? { mmWorldChatBubble: true } : {},
    material: {
      map: { dispose() { calls.mapDisposed += 1; } },
      dispose() { calls.materialDisposed += 1; }
    },
    calls
  };
}

function makeRecord(children, tracked = null) {
  const group = {
    children: [...children],
    remove(child) { this.children = this.children.filter(item => item !== child); }
  };
  return { group, chatBubble: tracked, chatBubbleExpiresAt: 1234 };
}

test('removes all previous tagged chat bubbles, not only the latest reference', () => {
  const oldA = makeBubble();
  const oldB = makeBubble();
  const unrelated = makeBubble(false);
  const record = makeRecord([oldA, oldB, unrelated], oldB);

  assert.equal(clearPreviousChatBubbles(record), 2);
  assert.deepEqual(record.group.children, [unrelated]);
  assert.equal(record.chatBubble, null);
  assert.equal(record.chatBubbleExpiresAt, 0);
  for (const bubble of [oldA, oldB]) {
    assert.equal(bubble.calls.mapDisposed, 1);
    assert.equal(bubble.calls.materialDisposed, 1);
  }
  assert.equal(unrelated.calls.materialDisposed, 0);
});

test('removes a tracked old bubble even if it has no marker', () => {
  const oldBubble = makeBubble(false);
  const record = makeRecord([oldBubble], oldBubble);
  assert.equal(clearPreviousChatBubbles(record), 1);
  assert.equal(record.group.children.length, 0);
});

test('is safe when the avatar group is absent', () => {
  assert.equal(clearPreviousChatBubbles(null), 0);
  assert.equal(clearPreviousChatBubbles({}), 0);
});
