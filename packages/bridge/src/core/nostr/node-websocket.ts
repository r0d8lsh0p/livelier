/**
 * The WebSocket nostr-tools uses in Node: ws, with an 'error' listener of its
 * own. Importing this module installs it as the global WebSocket, so import it
 * before anything that makes a nostr-tools pool or relay.
 *
 * nostr-tools closes a socket whose connect timed out, then clears its
 * onerror. ws reports a close during the handshake as an 'error' event on the
 * next tick, and an EventEmitter's 'error' with no listener throws: the
 * process would crash on the first relay that takes the TCP connection and
 * never answers the handshake. nostr-tools still hears every error while its
 * onerror is set; the listener here only keeps the process alive after it has
 * stopped listening.
 */
import WebSocket from 'ws';

function ignoreErrorAfterOwnerStoppedListening(): void {}

export class NostrNodeWebSocket extends WebSocket {
  constructor(...args: ConstructorParameters<typeof WebSocket>) {
    super(...args);
    this.on('error', ignoreErrorAfterOwnerStoppedListening);
  }
}

Object.defineProperty(globalThis, 'WebSocket', {
  value: NostrNodeWebSocket,
  writable: true,
  configurable: true,
});
