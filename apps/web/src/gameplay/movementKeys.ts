/**
 * Tracks which movement keys are physically held while a Vietnamese typing tool (OpenKey, EVKey...) rewrites
 * the same W/A/S/D presses into accented letters.
 *
 * On macOS those tools swallow the real keydown and post, with virtual key 0 (reported as code 'KeyA'):
 *   [U+202F down/up]  [Backspace down/up] x N  [replacement text down/up]
 * Browsers expose only the LAST character of the replacement text as `event.key`. The real keyup is never
 * swallowed and always carries the true `code`, so keyups are the source of truth here; the key behind a
 * swallowed keydown is inferred from what the rewrite changed, and dropped once a real event contradicts it.
 */

export interface KeyEventLike {
  code: string;
  key: string;
  timeStamp: number;
  repeat?: boolean;
}

export interface KeyDownResult {
  /** Key that was really pressed; '' for tool-internal events that must be ignored */
  code: string;
  synthetic: boolean;
}

export interface KeyUpResult {
  /** False for keyups posted by the typing tool rather than by the user */
  real: boolean;
  /** Letter whose keydown never arrived because the typing tool swallowed it; '' otherwise */
  swallowedCode: string;
}

const MOVE_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);
const TOOL_KEY_UP: KeyUpResult = { real: false, swallowedCode: '' };
const PLACEHOLDER_CHARS = new Set(['\u202f', '\u200c']);
/** Events of one rewrite are posted back to back; a longer gap means a real Backspace press */
const BURST_GAP_MS = 80;
const MAX_WORD = 32;

const MARK_TO_CODE: ReadonlyArray<[string, string]> = [
  ['\u0301', 'KeyS'], // sắc
  ['\u0300', 'KeyF'], // huyền
  ['\u0309', 'KeyR'], // hỏi
  ['\u0303', 'KeyX'], // ngã
  ['\u0323', 'KeyJ'], // nặng
  ['\u031b', 'KeyW'], // ơ ư
  ['\u0306', 'KeyW'], // ă
];

export function isMoveCode(code: string): boolean {
  return MOVE_CODES.has(code);
}

/** Telex key that turns `prev` into the accented letter `next`; '' when the letter did not change */
function addedAccentCode(prev: string, next: string): string {
  if (next === prev) return '';
  if (next === 'đ') return 'KeyD';
  const before = prev.normalize('NFD');
  const after = next.normalize('NFD');
  for (const [mark, code] of MARK_TO_CODE) {
    if (after.includes(mark) && !before.includes(mark)) return code;
  }
  if (after.includes('\u0302') && !before.includes('\u0302')) return `Key${after[0].toUpperCase()}`;
  return '';
}

function stripAccents(text: string): string {
  return text.replace(/ư/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}

export class MovementKeyTracker {
  /** Held movement code -> order in which it was pressed */
  private held = new Map<string, number>();
  /** Held codes that were only inferred, never confirmed by a real event */
  private inferred = new Set<string>();
  private seq = 0;
  /** Letters whose real keydown arrived and whose keyup is still to come */
  private seenDown = new Set<string>();

  private word = '';
  private burst: { backspaces: number; placeholder: boolean; lastMs: number } | null = null;
  /** `key` of the last tool-posted 'KeyA' keydown whose keyup is still to come */
  private pendingSyntheticUp: string | null = null;

  get forward(): boolean {
    return this.held.has('KeyW') || this.held.has('ArrowUp');
  }
  get backward(): boolean {
    return this.held.has('KeyS') || this.held.has('ArrowDown');
  }
  get left(): boolean {
    return this.held.has('KeyA') || this.held.has('ArrowLeft');
  }
  get right(): boolean {
    return this.held.has('KeyD') || this.held.has('ArrowRight');
  }

  clear(): void {
    this.held.clear();
    this.inferred.clear();
    this.seenDown.clear();
    this.word = '';
    this.burst = null;
    this.pendingSyntheticUp = null;
  }

  /** `fallbackCode` is used when the event carries no usable `code` */
  keyDown(e: KeyEventLike, fallbackCode = ''): KeyDownResult {
    const key = e.key.toLowerCase();
    if (this.burst && e.timeStamp - this.burst.lastMs > BURST_GAP_MS) this.abandonBurst();

    if (e.code === 'Backspace' || key === 'backspace') {
      this.burst ??= { backspaces: 0, placeholder: false, lastMs: 0 };
      this.burst.backspaces += 1;
      this.burst.lastMs = e.timeStamp;
      return { code: '', synthetic: true };
    }

    if (PLACEHOLDER_CHARS.has(key)) {
      this.burst = { backspaces: 0, placeholder: true, lastMs: e.timeStamp };
      this.pendingSyntheticUp = key;
      return { code: '', synthetic: true };
    }

    const isSingleChar = key.length === 1;
    const isAccented = isSingleChar && key.charCodeAt(0) > 127;
    const isToolText =
      e.code === 'KeyA' && isSingleChar && (key !== 'a' || this.burst !== null);

    if (isToolText || (isAccented && !e.code)) {
      const code = this.applyRewrite(key);
      this.pendingSyntheticUp = key;
      if (isMoveCode(code)) this.infer(code);
      return { code, synthetic: true };
    }

    if (e.code === 'KeyA' && !isSingleChar) {
      return { code: '', synthetic: true }; // 'Process' / 'Dead' / 'Unidentified'
    }

    this.abandonBurst();
    const code = e.code && e.code !== 'Unidentified' ? e.code : fallbackCode;
    if (/^[a-z]$/.test(key)) this.word = (this.word + key).slice(-MAX_WORD);
    else if (isSingleChar || code.startsWith('Arrow')) this.word = '';

    if (code.startsWith('Key')) this.seenDown.add(code);
    if (isMoveCode(code)) this.confirm(code, Boolean(e.repeat));
    return { code, synthetic: false };
  }

  keyUp(e: KeyEventLike, fallbackCode = ''): KeyUpResult {
    const key = e.key.toLowerCase();
    if (e.code === 'Backspace' || key === 'backspace') return TOOL_KEY_UP;

    if (this.pendingSyntheticUp !== null && this.pendingSyntheticUp === key && (e.code === 'KeyA' || !e.code)) {
      this.pendingSyntheticUp = null;
      return TOOL_KEY_UP;
    }
    if (e.code === 'KeyA' && key.length === 1 && key.normalize('NFD')[0] !== 'a') return TOOL_KEY_UP;

    const code = e.code && e.code !== 'Unidentified' ? e.code : fallbackCode;
    const swallowed = !this.seenDown.delete(code) && code.startsWith('Key');
    // The rewrite this press caused was credited to another key, unless this one was inferred correctly
    if (swallowed && !this.held.has(code)) this.dropLatestInferred();
    this.held.delete(code);
    this.inferred.delete(code);
    return { real: true, swallowedCode: swallowed ? code : '' };
  }

  private infer(code: string): void {
    if (this.held.has(code)) return;
    this.held.set(code, ++this.seq);
    this.inferred.add(code);
  }

  private confirm(code: string, repeat: boolean): void {
    const pressedAt = this.held.get(code);
    if (repeat) {
      // Only the most recently pressed key auto-repeats, so anything inferred after it was a wrong guess
      if (pressedAt === undefined) {
        this.dropLatestInferred();
      } else {
        for (const guess of [...this.inferred]) {
          if (guess !== code && (this.held.get(guess) ?? 0) > pressedAt) this.release(guess);
        }
      }
    }
    if (pressedAt === undefined) this.held.set(code, ++this.seq);
    this.inferred.delete(code);
  }

  private dropLatestInferred(): void {
    let latest = '';
    for (const guess of this.inferred) {
      if (!latest || (this.held.get(guess) ?? 0) > (this.held.get(latest) ?? 0)) latest = guess;
    }
    if (latest) this.release(latest);
  }

  private release(code: string): void {
    this.held.delete(code);
    this.inferred.delete(code);
  }

  /** The user really pressed Backspace: just shorten the word */
  private abandonBurst(): void {
    if (!this.burst) return;
    const removed = this.burst.backspaces;
    this.word = removed > 0 ? this.word.slice(0, -removed) : this.word;
    this.burst = null;
  }

  /** Works out which key made the tool rewrite the end of the current word, given the last new character */
  private applyRewrite(last: string): string {
    const removedCount = Math.max(
      0,
      (this.burst?.backspaces ?? 0) - (this.burst?.placeholder ? 1 : 0)
    );
    this.burst = null;
    const cut = this.word.length - removedCount;
    const kept = this.word.slice(0, Math.max(0, cut));
    const removed = this.word.slice(Math.max(0, cut));
    const prev = removed.slice(-1);

    if (last !== prev) {
      const accent = last.charCodeAt(0) > 127 ? addedAccentCode(prev, last) : '';
      if (accent) {
        this.word = kept + removed.slice(0, -1) + last;
        return accent;
      }
      if (/^[a-z]$/.test(last)) {
        // Undo ("đ" + d -> "dd"): the text ends with the raw key again
        this.word = kept + stripAccents(removed) + last;
        return `Key${last.toUpperCase()}`;
      }
    }
    // Last character unchanged, so an earlier one was accented: "da" + d -> "đa", "ưa" + s -> "ứa"
    if (removed.includes('d')) {
      this.word = kept + removed.replace('d', 'đ');
      return 'KeyD';
    }
    this.word = kept + removed;
    return 'KeyS';
  }
}
