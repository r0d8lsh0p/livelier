import net from 'net';
import { Relay } from 'nostr-tools';
import { NostrNodeWebSocket } from './node-websocket';

/** A "relay" that takes the TCP connection and never answers the handshake. */
async function silentServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    url: `ws://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy());
        server.close(() => resolve());
      }),
  };
}

const nextTicks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

describe('NostrNodeWebSocket', () => {
  let server: Awaited<ReturnType<typeof silentServer>>;

  beforeEach(async () => {
    server = await silentServer();
  });

  afterEach(async () => {
    await server.close();
  });

  it('is the global WebSocket once imported', () => {
    expect(globalThis.WebSocket).toBe(NostrNodeWebSocket);
  });

  it('keeps an error listener after its owner clears onerror', () => {
    const socket = new NostrNodeWebSocket(server.url);
    socket.onerror = () => {};
    socket.onerror = null;
    expect(socket.listenerCount('error')).toBe(1);
    socket.terminate();
  });

  it('a nostr-tools connect that times out mid-handshake rejects, and nothing is thrown after', async () => {
    const uncaught = jest.fn();
    process.on('uncaughtException', uncaught);
    try {
      const relay = new Relay(server.url);
      await expect(relay.connect({ timeout: 200 })).rejects.toBe('connection timed out');
      await nextTicks();
      expect(uncaught).not.toHaveBeenCalled();
    } finally {
      process.off('uncaughtException', uncaught);
    }
  });
});
