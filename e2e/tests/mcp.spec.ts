// M41 MCP endpoint: an admin switches it on in Settings, the account screen sets Claude up
// with a new token filled in, and an MCP client (a plain JSON-RPC request here) reads
// and adds moments with that token.
import { expect, test, unique } from '../support/fixtures';

test('an admin switches on the MCP endpoint, and a token from the account screen works with it', async ({
  page,
  owner,
  api,
  playwright,
  daymark,
}) => {
  const deck = await owner.createDeck({
    name: unique('Porto'),
    moments: [{ headline: 'Harbour dinner', localDateTime: '2031-05-02T20:00' }],
  });
  const before = await owner.settings();
  try {
    await api.updateSettings({ mcp: false });
    await page.goto('/app/account');
    await expect(page.getByRole('heading', { name: 'Use with Claude' })).toHaveCount(0);

    await page.goto('/app/settings/assistants');
    const assistants = page.getByRole('region', { name: 'AI assistants' });
    const toggle = assistants.getByRole('button', { name: 'MCP endpoint for AI assistants' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/app/account');
    const panel = page.getByRole('region', { name: 'Use with Claude' });
    await panel.getByRole('button', { name: 'Set up Claude Desktop' }).click();
    const desktop = page.getByRole('dialog', { name: 'Set up Claude Desktop' });
    await desktop.getByRole('button', { name: 'Cancel' }).click();
    await expect(desktop).toHaveCount(0);

    await panel.getByRole('button', { name: 'Set up Claude Code' }).click();
    const dialog = page.getByRole('dialog', { name: 'Set up Claude Code' });
    await expect(dialog.getByLabel('Name')).toHaveValue('Claude Code');
    await dialog.getByLabel('Name').fill(unique('Claude'));
    await dialog.getByLabel('Access').selectOption({ label: 'Read and write' });
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const command = dialog.getByRole('region', { name: 'Claude Code command' });
    await expect(command).toContainText(
      `claude mcp add --transport http daymark ${daymark.url}/mcp --header "Authorization: Bearer dmk_`,
    );
    const token = /dmk_[\w-]+/.exec(await command.innerText())?.[0] ?? '';
    await dialog.getByRole('button', { name: 'Done' }).click();

    const client = await playwright.request.newContext({
      baseURL: daymark.url,
      extraHTTPHeaders: { authorization: `Bearer ${token}` },
    });
    const rpc = async (id: number, method: string, params?: unknown) => {
      const res = await client.post('/mcp', {
        data: { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) },
      });
      expect(res.status()).toBe(200);
      return (await res.json()) as { result: Record<string, unknown> };
    };
    const init = await rpc(1, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e', version: '1' },
    });
    expect(init.result.serverInfo).toMatchObject({ name: 'daymark' });
    const added = await rpc(2, 'tools/call', {
      name: 'add_moment',
      arguments: {
        deck: deck.id,
        headline: 'Tram to the beach',
        localDateTime: '2031-05-03T11:00',
        timeZone: 'Europe/Lisbon',
      },
    });
    expect(added.result.isError).toBeUndefined();
    const read = await api.deck(deck.id);
    expect(read.events.map((e) => e.headline)).toContain('Tram to the beach');
    await client.dispose();
  } finally {
    await api.updateSettings({ mcp: before.mcp ?? false });
  }
});
