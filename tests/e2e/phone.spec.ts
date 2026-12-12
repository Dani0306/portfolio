import { expect, test } from '@playwright/test';

import { canPlayH264, expectStopShown, scrollToY, segments, stopAnchor, watchErrors } from './helpers';

test('phones get the 720p clips and keep the copy clear of the rail and hint', async ({ page }) => {
  const errors = watchErrors(page);
  const clips: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.mp4')) clips.push(request.url().split('/').pop()!);
  });
  await page.goto('/');
  test.skip(!(await canPlayH264(page)), 'This browser build cannot decode H.264');

  for (const seg of await segments(page)) {
    await scrollToY(page, seg.kind === 'stop' ? stopAnchor(seg, 5) : (seg.start + seg.end) / 2);
    if (seg.kind === 'stop') await expectStopShown(page, ['hello', 'about', 'stack', 'how-i-work', 'testing', 'shipping'][seg.i]);
  }
  await expect.poll(() => clips.length).toBeGreaterThanOrEqual(5);
  expect(clips.every((name) => name.endsWith('-720.mp4'))).toBe(true);
  await expect(page.locator('.sw-route')).toBeHidden();
  await expect(page.locator('.sw-hint')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('every clip scrubs under the iOS rule that a video loads nothing before play()', async ({ page }) => {
  await page.goto('/');
  test.skip(!(await canPlayH264(page)), 'This browser build cannot decode H.264');
  // Hold each video's source until play(), as iOS Safari does, then reload under that rule.
  await page.addInitScript(() => {
    const proto = HTMLMediaElement.prototype;
    const src = Object.getOwnPropertyDescriptor(proto, 'src')!;
    const play = proto.play;
    const held = new WeakMap<HTMLMediaElement, string>();
    Object.defineProperty(proto, 'src', {
      get(this: HTMLMediaElement) { return held.get(this) ?? src.get!.call(this); },
      set(this: HTMLMediaElement, value: string) { held.set(this, value); },
    });
    proto.play = function (this: HTMLMediaElement) {
      const value = held.get(this);
      if (value !== undefined) { held.delete(this); src.set!.call(this, value); }
      return play.call(this);
    };
  });
  await page.reload();
  // The first touch comes before any clip has downloaded, like a visitor who starts scrolling at once.
  await page.evaluate(() => window.dispatchEvent(new Event('touchstart')));

  for (const clip of (await segments(page)).filter((s) => s.kind === 'clip')) {
    const scene = page.locator('.sw-scene').nth(2 * clip.i - 1);
    const time = () => scene.evaluate((el) => el.querySelector('video')?.currentTime ?? -1);
    await scrollToY(page, clip.start + (clip.end - clip.start) * 0.3);
    await expect(scene, `clip-${clip.i} replaces its still`).toHaveClass(/has-clip/, { timeout: 15_000 });
    await expect.poll(time).toBeGreaterThan(0);
    const early = await time();
    await scrollToY(page, clip.start + (clip.end - clip.start) * 0.7);
    await expect.poll(time, { message: `clip-${clip.i} follows the scroll` }).toBeGreaterThan(early + 1);
  }
});

test('selected work shows stacked cards that fade in', async ({ page }) => {
  await page.goto('/#work');
  await expect(page.locator('.work-pin')).toBeHidden();
  const first = page.locator('[data-work-item]').first();
  await expect(first).toHaveClass(/is-in/);
  await expect(first.locator('.work-inline img')).toBeVisible();
});

test('case studies, the Spanish home and the 404 fit the screen', async ({ page }) => {
  for (const path of ['/work/forest-media-records/', '/es/work/classly/', '/es/', '/missing']) {
    await page.goto(path);
    // The page clips sideways overflow, so also check that nothing is laid out past the right edge.
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('main *')]
        .filter((el) => !el.closest('pre, .activity-scroll, .sw-root'))
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .map((el) => el.tagName.toLowerCase() + (el.className ? `.${String(el.className).split(' ')[0]}` : '')),
    );
    expect(overflow, path).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
  }
});
