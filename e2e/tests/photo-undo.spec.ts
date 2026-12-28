// M57: a photograph removed by mistake comes back where it was, with its details.
import { expect, test, unique } from '../support/fixtures';

test('a removed photograph comes back with Undo, in its place and with its focus', async ({
  page,
  owner,
}) => {
  const deck = await owner.createDeck({
    name: unique('Harbour days'),
    moments: [{ headline: 'Harbour swim', localDateTime: '2031-07-10T12:00' }],
  });
  const photo = (n: number) => ({
    source: { kind: 'url', url: `https://photos.invalid/${String(n)}.jpg` },
    focus: { x: n / 10, y: 0.5 },
    alt: `Harbour ${String(n)}`,
  });
  const id = deck.events[0]?.id ?? '';
  await owner.updateEvent(deck.id, id, { images: [photo(1), photo(2), photo(3)] });
  const saved = async () =>
    (
      (await owner.deck(deck.id)) as unknown as {
        events: { images: { alt?: string; focus?: { x: number } }[] }[];
      }
    ).events[0]?.images.map((image) => `${image.alt ?? ''} ${String(image.focus?.x)}`);

  await page.goto(`/app/decks/${deck.id}`);
  const remove = page.getByRole('button', { name: 'Remove photograph 2' });
  const target = await remove.boundingBox();
  expect(target?.width).toBeGreaterThanOrEqual(44);
  expect(target?.height).toBeGreaterThanOrEqual(44);
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect.poll(saved).toEqual(['Harbour 1 0.1', 'Harbour 3 0.3']);

  // The focus is on the way back, so the keyboard needs no search for it.
  const undo = page.getByRole('button', { name: /^Undo/ });
  await expect(undo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(undo).toBeHidden();
  await expect.poll(saved).toEqual(['Harbour 1 0.1', 'Harbour 2 0.2', 'Harbour 3 0.3']);
});
