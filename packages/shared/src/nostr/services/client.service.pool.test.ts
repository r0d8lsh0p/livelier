/**
 * ClientService's pool against the real nostr-tools relay code, with a fake
 * WebSocket standing in for the network. nostr-tools applies no connect
 * deadline unless given one (its own reconnects included) and closes relays
 * idle for 20 s; ReconnectingRelayPool gives every connect a deadline and
 * keeps idle relays open. Without it, the reconnect tests hang.
 */
type SocketEvent = { message?: string; data?: string };

class FakeSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all: FakeSocket[] = [];

  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: ((ev: SocketEvent) => void) | null = null;
  onclose: ((ev: SocketEvent) => void) | null = null;
  onmessage: ((ev: SocketEvent) => void) | null = null;

  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }

  /** A live relay answers every REQ (nostr-tools' keepalive ping included) with EOSE. */
  send(data: string): void {
    const [type, id] = JSON.parse(data) as [string, string];
    if (type !== 'REQ') return;
    setTimeout(() => {
      if (this.readyState === FakeSocket.OPEN) this.onmessage?.({ data: JSON.stringify(['EOSE', id]) });
    }, 0);
  }

  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return;
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({});
  }

  // The relay's side.
  accept(): void {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  drop(): void {
    this.readyState = FakeSocket.CLOSED;
    this.onclose?.({});
  }
}

const RELAY = 'wss://relay.test';

type ClientServiceModule = typeof import('./client.service');
let clientService: ClientServiceModule['default'];
let connectionTimeoutMs: number;
const realWebSocket = globalThis.WebSocket;

const settle = (ms = 0): Promise<void> => jest.advanceTimersByTimeAsync(ms);
const poolOf = (svc: ClientServiceModule['default']) =>
  (svc as unknown as { pool: InstanceType<ClientServiceModule['ReconnectingRelayPool']> }).pool;

describe('ClientService pool (ReconnectingRelayPool)', () => {
  beforeAll(() => {
    // nostr-tools reads the WebSocket class when it loads.
    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    jest.resetModules();
    const loaded = require('./client.service') as ClientServiceModule;
    clientService = loaded.default;
    connectionTimeoutMs = loaded.RELAY_CONNECTION_TIMEOUT_MS;
  });

  afterAll(() => {
    globalThis.WebSocket = realWebSocket;
  });

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSocket.all = [];
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'debug').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    clientService.close();
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('never closes a relay for being idle (nostr-tools would after 20 s)', async () => {
    const pool = poolOf(clientService);
    expect(pool.idleTimeout).toBe(0);

    const connected = pool.ensureRelay(RELAY);
    FakeSocket.all[0].accept();
    await connected;
    await settle(60_000);

    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].readyState).toBe(FakeSocket.OPEN);
  });

  it('a reconnect to a relay that never answers times out, so it holds no caller', async () => {
    const pool = poolOf(clientService);
    const first = pool.ensureRelay(RELAY, { connectionTimeout: connectionTimeoutMs });
    FakeSocket.all[0].accept();
    await first;

    // The relay drops; nostr-tools reconnects on its own after its backoff,
    // and the relay takes the connection but never answers it.
    FakeSocket.all[0].drop();
    await settle(10_000);
    expect(FakeSocket.all).toHaveLength(2);
    const reconnecting = FakeSocket.all[1];

    // A caller arriving meanwhile shares that connect, whatever deadline it asks for.
    const caller = pool.ensureRelay(RELAY, { connectionTimeout: connectionTimeoutMs });
    const outcome = caller.then(() => 'connected', () => 'failed');
    await settle(connectionTimeoutMs);

    await expect(outcome).resolves.toBe('failed');
    expect(reconnecting.readyState).toBe(FakeSocket.CLOSED);
  });

  it('a caller naming no deadline gets one', async () => {
    const pool = poolOf(clientService);
    const outcome = pool.ensureRelay(RELAY).then(() => 'connected', () => 'failed');
    await settle(connectionTimeoutMs);

    await expect(outcome).resolves.toBe('failed');
    expect(FakeSocket.all[0].readyState).toBe(FakeSocket.CLOSED);
  });

  it('a URL nostr-tools cannot parse rejects, and leaves no rejection unhandled', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await expect(poolOf(clientService).ensureRelay('wss://bad host')).rejects.toThrow('Invalid URL');
      // Node reports an unhandled rejection once the microtasks have run.
      const { setImmediate: realSetImmediate } = jest.requireActual<typeof import('timers')>('timers');
      await new Promise((resolve) => realSetImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});
