import { beforeEach, describe, expect, test } from 'bun:test';
import { MovementKeyTracker } from '../movementKeys';

let keys: MovementKeyTracker;
let now: number;

const heldNow = () =>
  [keys.forward && 'W', keys.left && 'A', keys.backward && 'S', keys.right && 'D']
    .filter(Boolean)
    .join('');

const down = (code: string, key: string, repeat = false) =>
  keys.keyDown({ code, key, repeat, timeStamp: now });
const up = (code: string, key: string) => keys.keyUp({ code, key, timeStamp: now });
const tap = (code: string, key: string) => {
  down(code, key);
  up(code, key);
};
const press = (k: string) => down(`Key${k.toUpperCase()}`, k);
const release = (k: string) => up(`Key${k.toUpperCase()}`, k);
const repeat = (k: string) => {
  now += 33;
  down(`Key${k.toUpperCase()}`, k, true);
};
/** OpenKey rewrite with FixRecommendBrowser on: placeholder, backspaces, replacement (last char visible) */
const openKey = (deleted: number, last: string) => {
  tap('KeyA', '\u202f');
  for (let i = 0; i < deleted + 1; i++) tap('Backspace', 'Backspace');
  tap('KeyA', last);
};
const evKey = (deleted: number, last: string) => {
  for (let i = 0; i < deleted; i++) tap('Backspace', 'Backspace');
  tap('KeyA', last);
};
const wait = (ms = 400) => (now += ms);

beforeEach(() => {
  keys = new MovementKeyTracker();
  now = 1000;
});

describe('MovementKeyTracker', () => {
  test('plain typing without a Vietnamese tool', () => {
    press('w');
    press('d');
    expect(heldNow()).toBe('WD');
    release('w');
    expect(heldNow()).toBe('D');
    release('d');
    expect(heldNow()).toBe('');
  });

  for (const [name, rewrite] of [['OpenKey', openKey], ['EVKey', evKey]] as const) {
    describe(name, () => {
      test.each([
        ['w', 'ư', 0, 'W'],
        ['d', 'đ', 1, 'D'],
        ['a', 'â', 1, 'A'],
      ] as const)('holding %s never presses or drops another direction', (k, accented, n, want) => {
        if (n === 1) {
          press(k);
          expect(heldNow()).toBe(want);
          wait();
        }
        rewrite(n, accented);
        expect(heldNow()).toBe(want);
        now += 33;
        rewrite(1, k); // undo
        expect(heldNow()).toBe(want);
        for (let i = 0; i < 10; i++) {
          repeat(k);
          expect(heldNow()).toBe(want);
        }
        release(k);
        expect(heldNow()).toBe('');
      });

      test('W + A, then tapping S keeps W and A held', () => {
        rewrite(0, 'ư');
        wait();
        press('a'); // "ưa"
        expect(heldNow()).toBe('WA');
        wait();
        rewrite(2, 'a'); // "ưa" + s -> "ứa": only the trailing "a" is visible
        expect(heldNow()).toBe('WAS');
        release('s');
        expect(heldNow()).toBe('WA');
        release('a');
        expect(heldNow()).toBe('W');
        release('w');
        expect(heldNow()).toBe('');
      });

      test('D, A, then D again ("đa")', () => {
        press('d');
        wait();
        release('d');
        press('a');
        wait();
        rewrite(2, 'a');
        expect(heldNow()).toBe('AD');
        release('a');
        release('d');
        expect(heldNow()).toBe('');
      });
    });
  }

  test('a wrong guess is dropped as soon as a real event contradicts it', () => {
    press('a');
    wait();
    openKey(1, 'a'); // guessed as A or S; the key really pressed was W
    repeat('w');
    expect(heldNow()).toBe('WA');
    release('w');
    release('a');
    expect(heldNow()).toBe('');
  });

  test('a real Backspace press does not swallow the next A', () => {
    tap('Backspace', 'Backspace');
    wait();
    press('a');
    expect(heldNow()).toBe('A');
    release('a');
    expect(heldNow()).toBe('');
  });

  test('keyUp tells real releases from tool-posted ones', () => {
    press('d');
    wait();
    down('KeyA', '\u202f');
    expect(up('KeyA', '\u202f').real).toBe(false);
    down('Backspace', 'Backspace');
    expect(up('Backspace', 'Backspace').real).toBe(false);
    down('KeyA', 'đ');
    expect(up('KeyA', 'đ').real).toBe(false);
    expect(release('d').real).toBe(true);
  });

  test('clear releases everything', () => {
    openKey(0, 'ư');
    keys.clear();
    expect(heldNow()).toBe('');
  });

  test('a letter swallowed by the typing tool is reported once on keyup', () => {
    press('a');
    wait();
    openKey(1, 'ạ'); // J was pressed: only the rewrite arrives
    expect(up('KeyJ', 'j')).toEqual({ real: true, swallowedCode: 'KeyJ' });
    expect(heldNow()).toBe('A');
    expect(up('KeyJ', 'j').swallowedCode).toBe('KeyJ');
    down('KeyJ', 'j');
    expect(up('KeyJ', 'j').swallowedCode).toBe('');
    expect(release('a')).toEqual({ real: true, swallowedCode: '' });
  });
});
