import { describe, expect, it } from 'vitest';
import { ESC, RANK, escape, offer, onEscape, supersede, ticket } from '../src/clickRouter';

const settle = () => new Promise<void>((done) => queueMicrotask(() => queueMicrotask(done)));

describe('click router', () => {
  it('runs only the best offer for one click', async () => {
    const ran: string[] = [];
    const click = { originalEvent: {} };
    offer(click, RANK.area, () => ran.push('airspace'));
    offer(click, RANK.line, () => ran.push('stored'));
    offer(click, RANK.pin, () => ran.push('pin'));
    offer(click, RANK.liveLine, () => ran.push('sac'));
    await settle();
    expect(ran).toEqual(['pin']);
  });

  it('keeps separate clicks apart and prefers the earlier offer within a rank', async () => {
    const ran: string[] = [];
    const a = { originalEvent: {} };
    const b = { originalEvent: {} };
    offer(a, RANK.line, () => ran.push('a1'));
    offer(a, RANK.line, () => ran.push('a2'));
    offer(b, RANK.area, () => ran.push('b'));
    await settle();
    expect(ran.sort()).toEqual(['a1', 'b']);
  });

  it('passes the click on when the best offer has nothing to show', async () => {
    const ran: string[] = [];
    const click = { originalEvent: {} };
    offer(click, RANK.wideArea, () => ran.push('bulletin'));
    offer(click, RANK.lookup, (pass) => {
      ran.push('lookup');
      pass();
      pass(); // a second call changes nothing
    });
    await settle();
    expect(ran).toEqual(['lookup', 'bulletin']);
  });

  it('voids tickets taken before a later click', async () => {
    let current: (() => boolean) | null = null;
    offer({ originalEvent: {} }, RANK.line, () => (current = ticket()));
    await settle();
    expect(current!()).toBe(true);
    offer({ originalEvent: {} }, RANK.pin, () => {});
    await settle();
    expect(current!()).toBe(false);
    const again = ticket();
    supersede();
    expect(again()).toBe(false);
  });
});

describe('escape', () => {
  it('lets only the first step that acts handle the key', () => {
    const state = { card: true, popup: true };
    const closed: string[] = [];
    onEscape(ESC.popup, () => state.popup && ((state.popup = false), closed.push('popup'), true));
    onEscape(ESC.card, () => state.card && ((state.card = false), closed.push('card'), true));
    expect(escape()).toBe(true);
    expect(escape()).toBe(true);
    expect(escape()).toBe(false);
    expect(closed).toEqual(['card', 'popup']);
  });
});
