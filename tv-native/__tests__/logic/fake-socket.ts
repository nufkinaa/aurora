// The one line to the server, with the test at both ends of it: `sent` is what the app said, `say` is the
// server's word, `close` ends it.
export class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 1;
  onopen: null | (() => void) = null;
  onmessage: null | ((e: {data: string}) => void) = null;
  onclose: null | ((e?: {code?: number}) => void) = null;
  onerror: null | (() => void) = null;
  sent: Record<string, unknown>[] = [];
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(JSON.parse(d));
  }
  close(code?: number) {
    this.readyState = 3;
    this.onclose?.(code == null ? undefined : {code});
  }
  say(msg: unknown) {
    this.onmessage?.({data: JSON.stringify(msg)});
  }
  of(type: string) {
    return this.sent.filter(m => m.type === type);
  }
}
(globalThis as unknown as {WebSocket: unknown}).WebSocket = FakeSocket;
