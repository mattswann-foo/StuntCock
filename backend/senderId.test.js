const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSender, sameSender } = require('./senderId');

test('normalizes phone numbers and WhatsApp JIDs to E.164', () => {
  assert.equal(normalizeSender('+1 (206) 555-1234'), '+12065551234');
  assert.equal(normalizeSender('12065551234'), '+12065551234');
  assert.equal(normalizeSender('12065551234@s.whatsapp.net'), '+12065551234');
  assert.equal(normalizeSender('12065551234:7@s.whatsapp.net'), '+12065551234');
});

test('keeps non-phone identifiers as-is', () => {
  const uuid = '3f2b8c1e-1d2a-4f5b-9c3d-2a1b0c9d8e7f';
  assert.equal(normalizeSender(uuid), uuid);
  assert.equal(normalizeSender('123456789@lid'), '123456789@lid');
});

test('matches the same number across formats', () => {
  assert.ok(sameSender('+12065551234', '+12065551234'));
  assert.ok(sameSender('12065551234@s.whatsapp.net', '+1 206 555 1234'));
});

test('does not match numbers that only share trailing digits', () => {
  assert.ok(!sameSender('+442065551234', '+12065551234'));
  assert.ok(!sameSender('442065551234@s.whatsapp.net', '+12065551234'));
  assert.ok(!sameSender('+12065551234', '2065551234'));
  assert.ok(!sameSender('+12065551234', '5551234'));
});

test('empty values never match', () => {
  assert.ok(!sameSender('', ''));
  assert.ok(!sameSender(undefined, null));
});
