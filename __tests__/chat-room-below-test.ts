// The room kept under a sent message, and what the way down says.

import { jumpLabel, roomBelow, roomKept } from '@/lib/chat/auto-scroll';

describe('room under your message', () => {
  test('keeps your message at the top while the reply fits', () => {
    expect(roomBelow(700, 120, 100)).toBe(480);
    expect(roomBelow(700, 120, 400)).toBe(180);
  });

  test('is none once the reply is taller than the screen', () => {
    expect(roomBelow(700, 120, 900)).toBe(0);
  });

  test('on settling, only what is out of sight is given back, so nothing moves', () => {
    // At the end of 1000 of content, 480 of it room: all of it is in view.
    expect(roomKept(480, 300, 700, 1000)).toBe(480);
    // Scrolled up 200: the bottom 200 of the room are out of sight.
    expect(roomKept(480, 100, 700, 1000)).toBe(280);
    // Scrolled far up: all of it can go.
    expect(roomKept(480, 0, 300, 1000)).toBe(0);
    // Never more than was there.
    expect(roomKept(100, 900, 700, 1000)).toBe(100);
  });
});

describe('the way down', () => {
  test('says what is below', () => {
    expect(jumpLabel(true, false)).toBe('Still writing');
    expect(jumpLabel(false, true)).toBe('New answer');
    expect(jumpLabel(false, false)).toBeUndefined();
  });
});
