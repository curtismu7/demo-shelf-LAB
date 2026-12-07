import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatPanel from '../components/ChatPanel.jsx';

const demos = [{ id: 'a', name: 'ID-JAG kit', catalogId: 'C1', description: 'Identity proofing for agents', url: 'http://localhost:18080', proxyUrl: 'https://local.ping-devops.com:8443/id-jag-kit/', canStart: true, status: { state: 'down' } }];
const config = { configured: true, model: 'small-model' };
const reply = (over = {}) => ({ ok: true, json: async () => ({ answer: '[ID-JAG kit] shows a user-to-agent delegation flow.', demoIds: ['a'], startProposal: null, sources: [{ id: 'a', description: 'Identity proofing for agents', documentation: 'local', documents: ['README.md', 'docs/talk-track.md'] }], ...over }) });
const mockFetch = (response = reply()) => { const f = vi.fn(async () => response); vi.stubGlobal('fetch', f); return f; };
afterEach(() => vi.unstubAllGlobals());

describe('Shelf assistant', () => {
  it('explains the required model configuration without AI-imitation or disabling the launcher', () => {
    render(<ChatPanel open config={{ configured: false }} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    expect(screen.getByTestId('chat-not-configured')).toHaveTextContent('AI not configured');
    expect(screen.getByText(/Search/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
  it('renders a grounded answer, registered citation and local document names', async () => {
    const fetch = mockFetch();
    render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a short token-exchange demo' }));
    expect(await screen.findByText(/shows a user-to-agent delegation flow/)).toBeInTheDocument();
    expect(screen.getByText(/Local docs used: README.md, docs\/talk-track.md/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ID-JAG kit' })).toHaveAttribute('href', demos[0].proxyUrl);
    expect(fetch.mock.calls[0][1].body).toContain('token-exchange');
  });
  it('bounds history to the last eight turns and uses the user question on retry', async () => {
    const fetch = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ message: 'Model unavailable; no action ran.' }) }).mockResolvedValueOnce(reply());
    vi.stubGlobal('fetch', fetch);
    render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    const input = screen.getByRole('textbox', { name: 'Your demo question' });
    fireEvent.change(input, { target: { value: 'A presentation question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Model unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    for (const [, init] of fetch.mock.calls) {
      const sent = JSON.parse(init.body);
      expect(sent.message).toBe('A presentation question');
      expect(sent.history.every((turn) => turn.role === 'user')).toBe(true);
    }
    expect(await screen.findByText(/user-to-agent delegation/)).toBeInTheDocument();
  });
  it('a proposed launch still needs the named Start click and sends no model-supplied command', async () => {
    const fetch = mockFetch(reply({ startProposal: 'a', demoIds: ['a'] }));
    const start = vi.fn();
    render(<ChatPanel open config={config} demos={demos} onStart={start} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Please start the ID-JAG kit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/Nothing has been started yet/)).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start ID-JAG kit' }));
    expect(start).toHaveBeenCalledWith('a');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('surfaces a refused launch in the drawer and cannot start an unavailable app', async () => {
    mockFetch(reply({ startProposal: 'a' }));
    const start = vi.fn();
    const { rerender } = render(<ChatPanel open config={config} demos={demos} onStart={start} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Start ID-JAG' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText(/Nothing has been started yet/);
    rerender(<ChatPanel open config={config} demos={demos} onStart={start} cardErrors={{ a: 'Start did not run: start agent is not running.' }} onClose={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent('start agent is not running');
    expect(start).not.toHaveBeenCalled();
  });
  it('a reply card offers Start demo for a stopped cited demo, and says Not on this shelf for an unregistered source', async () => {
    mockFetch(reply({ demoIds: ['a', 'x'], sources: [{ id: 'a', description: 'd', documentation: 'local', documents: [] }, { id: 'x', name: 'Elsewhere', url: 'http://localhost:4999', description: 'Not here', documentation: 'none', documents: [] }] }));
    const start = vi.fn();
    render(<ChatPanel open config={config} demos={demos} onStart={start} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a short token-exchange demo' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start demo ID-JAG kit' }));
    expect(start).toHaveBeenCalledWith('a');
    expect(screen.getByText('Not on this shelf')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open/ })).toBeNull();
  });
  it('loads the Ping mark from the site root, so it shows behind the /demo-shelf/ proxy path too', async () => {
    mockFetch();
    const { container } = render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a short token-exchange demo' }));
    expect(container.querySelector('.chat__avatar.is-working img').getAttribute('src')).toBe('/branding/ping-logo.png');
    await screen.findByText(/shows a user-to-agent delegation flow/);
    expect(container.querySelector('.chat__agent .chat__mark').getAttribute('src')).toBe('/branding/ping-logo.png');
  });
  it('the floating launcher carries the AI mark and says it opens an AI agent', () => {
    render(<ChatPanel open={false} onOpen={vi.fn()} config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    const launcher = screen.getByTestId('chat-launcher');
    expect(launcher).toHaveAccessibleName('Open Find a demo (AI agent)');
    expect(launcher.querySelector('.chat-launcher__ai')).toHaveTextContent('✨');
    expect(launcher.querySelector('.chat-launcher__ai')).toHaveAttribute('aria-hidden', 'true');
    expect(launcher).toHaveAttribute('title', expect.stringMatching(/AI agent/));
  });
  it('picking a demo, by its name in the answer or on its card, shows it in the list instead of opening it', async () => {
    mockFetch();
    const onShow = vi.fn();
    render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onShow={onShow} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a short token-exchange demo' }));
    await screen.findByText(/shows a user-to-agent delegation flow/);
    expect(screen.queryByRole('link', { name: 'ID-JAG kit' })).toBeNull(); // the answer no longer opens the app
    const [inAnswer, onCard] = screen.getAllByRole('button', { name: 'ID-JAG kit' });
    fireEvent.click(inAnswer);
    fireEvent.click(onCard);
    expect(onShow).toHaveBeenCalledTimes(2);
    expect(onShow).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 'a' }));
    expect(onShow).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 'a' }));
  });
  it('is a non-modal floating panel: closed, only the launcher shows, and it opens the panel', () => {
    const onOpen = vi.fn();
    const { rerender } = render(<ChatPanel open={false} onOpen={onOpen} config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByTestId('chat-launcher'));
    expect(onOpen).toHaveBeenCalled();
    rerender(<ChatPanel open onOpen={onOpen} config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Demo Shelf assistant' })).toHaveAttribute('aria-modal', 'false');
    expect(screen.queryByTestId('chat-launcher')).toBeNull();
    expect(screen.getByText('How can I help?')).toBeInTheDocument();
  });
  it('Start over clears the conversation and Show in list hands the demo to the page', async () => {
    mockFetch();
    const onShow = vi.fn();
    render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onShow={onShow} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Find a short token-exchange demo' }));
    await screen.findByText(/shows a user-to-agent delegation flow/);
    fireEvent.click(screen.getByRole('button', { name: 'Show in list' }));
    expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.queryByText(/shows a user-to-agent delegation flow/)).toBeNull();
    expect(screen.getByText('How can I help?')).toBeInTheDocument();
  });
  it.each([
    { props: { launcherBusy: true }, text: 'other Shelf action' },
    { props: { startEnabled: false }, text: 'launcher is unavailable' },
    { props: { demos: demos.map((demo) => ({ ...demo, install: 'not-installed' })) }, text: 'not installed' },
  ])('uses the card guards before offering a Start: $text', async ({ props, text }) => {
    mockFetch(reply({ startProposal: 'a' }));
    const start = vi.fn();
    render(<ChatPanel open config={config} demos={demos} starting={{ other: {} }} {...props} onStart={start} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Start ID-JAG' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText(/Nothing has been started yet/);
    expect(screen.getByRole('button', { name: 'Start ID-JAG kit' })).toBeDisabled();
    expect(screen.getByText(new RegExp(text))).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });
  it('drops a stale start proposal after the next assistant answer', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply({ startProposal: 'a' })).mockResolvedValueOnce(reply());
    vi.stubGlobal('fetch', fetch);
    render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Start ID-JAG' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText(/Nothing has been started yet/);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'How do I present it?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Nothing has been started yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start ID-JAG kit' })).toBeNull();
  });
  it('closes with Escape, restores focus through the parent and locks close only while awaiting a model', async () => {
    const close = vi.fn();
    mockFetch();
    render(<ChatPanel open config={{ configured: false }} demos={demos} onStart={vi.fn()} onClose={close} />);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(close).toHaveBeenCalled();
  });
  it('does not convert model HTML or an uncited javascript URL into a link', async () => {
    mockFetch(reply({ answer: '<img src=x onerror=bad()> [unknown](javascript:bad())', sources: [] }));
    const { container } = render(<ChatPanel open config={config} demos={demos} onStart={vi.fn()} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Which demo shows MCP authorization?' }));
    await waitFor(() => expect(screen.getByText(/javascript:bad/)).toBeInTheDocument());
    expect(container.querySelector('img:not(.chat__mark)')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
