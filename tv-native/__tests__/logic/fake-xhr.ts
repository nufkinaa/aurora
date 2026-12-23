// A scripted XMLHttpRequest for api.ts's fetchBounded: answers are queued in
// order, and every request made is recorded.
export type Answer = {status: number; body?: string; etag?: string | null; fail?: boolean; retryAfter?: string | null; headers?: Record<string, string>; after?: number /* ms on its way */};
export const sent: {url: string; method: string; headers: Record<string, string>; body?: unknown}[] = [];
let answers: Answer[] = [];
export const queue = (...a: Answer[]) => {
  answers.push(...a);
};
export const resetXhr = () => {
  sent.length = 0;
  answers = [];
};

class FakeXHR {
  readyState = 0;
  status = 0;
  statusText = '';
  response = '';
  responseType = '';
  onprogress: null | (() => void) = null;
  onreadystatechange: null | (() => void) = null;
  onerror: null | (() => void) = null;
  onabort: null | (() => void) = null;
  onload: null | (() => void) = null;
  private url = '';
  private method = 'GET';
  private headers: Record<string, string> = {};
  private etag: string | null = null;
  private retryAfter: string | null = null;
  private extra: Record<string, string> = {};
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  getAllResponseHeaders() {
    return 'Content-Type: application/json\r\n' + (this.etag ? `ETag: ${this.etag}\r\n` : '') + (this.retryAfter != null ? `Retry-After: ${this.retryAfter}\r\n` : '') +
      Object.entries(this.extra).map(([k, v]) => `${k}: ${v}\r\n`).join('');
  }
  abort() {}
  send(body?: unknown) {
    sent.push({url: this.url, method: this.method, headers: this.headers, body});
    const a = answers.shift();
    if (!a) throw new Error(`no answer queued for ${this.url}`);
    setTimeout(() => {
      if (a.fail) return this.onerror?.();
      this.status = a.status;
      this.response = a.body || '';
      this.etag = a.etag ?? null;
      this.retryAfter = a.retryAfter ?? null;
      this.extra = a.headers || {};
      this.readyState = 4;
      this.onload?.();
    }, a.after || 0);
  }
}
(globalThis as unknown as {XMLHttpRequest: unknown}).XMLHttpRequest = FakeXHR;
