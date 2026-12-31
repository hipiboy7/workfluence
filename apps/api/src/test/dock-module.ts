import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

/**
 * **가짜 모듈** (P25_규격_Dock 13절) — 통합 시험(api)과 E2E(Playwright)가 같이 쓴다. 규격의 "모듈" 쪽을 흉내 내는 작은 HTTP 서버이고, 핵심은 **받은 요청을
 * 적어 두는 것**이다: 시험이 `requests`로, E2E는 `GET /__test/requests`로 들여다본다.
 *
 * Node 내장만 쓴다(공유 계약도 부르지 않는다) — 규격만 보고 만든 짝이라야 우리 상수가 틀렸을 때 함께 틀리지 않는다. 컨테이너 확인에서는 이 파일만 들고 가
 * `node`로 바로 띄운다(타입만 벗기면 도는 문법으로 쓴다).
 *
 * | 주소 | 하는 일 |
 * |---|---|
 * | `GET /` · `/app.js` · `/style.css` | 상대 주소만 쓰는 화면 — `ready`를 보내고 `theme`을 받아 `<html data-theme>`를 바꾼다. 단추: 질문 보내기 · 제목 보내기 · 로그인 글 보내기 |
 * | `GET /api/events` | SSE — `sseIntervalMs`마다 한 줄 |
 * | `POST /api/sessions/{번호}/prompt` | `202 {"ok":true}` |
 * | `GET /redirect` · `/cookie` · `/slow` · `/die` | 302 · `Set-Cookie`와 버려져야 할 머리말 · `slowMs` 뒤에 답함 · 머리말과 앞부분만 보내고 소켓을 끊음 |
 * | `GET /_dock/health` · `POST /_dock/users/{번호}/stop` | 규격 6절 |
 * | 그 밖 | 받은 것(메서드·주소·바이트 수·SHA-256)을 JSON으로 |
 * | `GET /__test/requests` · `POST /__test/config` · `POST /__test/reset` | 시험 손잡이 — 비밀 글 없이, **모듈에 직접** 부른다(호스트를 거치지 않는다) |
 */
export type DockModuleOptions = {
  secret: string;
  port?: number;
  /** 기본 127.0.0.1. 컨테이너에서만 0.0.0.0 */
  host?: string;
  contract?: unknown;
  name?: string;
  /** 거짓이면 살핌이 503이다 */
  healthy?: boolean;
  slowMs?: number;
  sseIntervalMs?: number;
  /** 질문의 답 머리말을 **본문을 다 받기 전에** 보낸다 */
  earlyAnswer?: boolean;
};

export type DockModuleRequest = {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  bodyBytes: number;
  bodySha256: string;
  /** 답을 마치기 전에 받는 쪽이 끊었다 */
  closedEarly: boolean;
};

export type DockModule = {
  url: string;
  port: number;
  /** 받은 순서대로. 살핌(`/_dock/health`)도 있다 */
  requests: DockModuleRequest[];
  /** 살핌을 뺀 것 — "모듈에 가지 않았다"를 볼 때 쓴다 */
  relayed(): DockModuleRequest[];
  /** 돌고 있는 채로 바꾼다 */
  options: Required<Omit<DockModuleOptions, 'port' | 'host'>>;
  /** 지금 열려 있는 소켓 수 */
  sockets(): number;
  close(): Promise<void>;
};

const HTML = `<!doctype html>
<html lang="ko">
<head><meta charset="utf-8"><title>시험 도우미</title><link rel="stylesheet" href="style.css"><script src="app.js" defer></script></head>
<body>
<h1>시험 도우미</h1>
<button type="button" id="ask">질문 보내기</button>
<button type="button" id="title">제목 보내기</button>
<button type="button" id="login">로그인 글 보내기</button>
<p>질문 결과: <output id="result">없음</output></p>
<p>받은 조각: <output id="ticks">0</output></p>
</body>
</html>
`;

const CSS = `:root { color-scheme: light; } html[data-theme="dark"] { color-scheme: dark; } body { font-family: sans-serif; margin: 24px; }\n`;

const JS = `(() => {
  const root = document.documentElement;
  const setTheme = (t) => root.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
  setTheme(new URLSearchParams(location.search).get('theme'));
  const send = (m) => window.parent.postMessage({ dock: 1, ...m }, location.origin);
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.dock !== 1) return;
    if (m.type === 'theme') {
      setTheme(m.theme);
      root.setAttribute('data-theme-messages', String(Number(root.getAttribute('data-theme-messages') || 0) + 1));
    }
  });
  const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);
  const result = document.getElementById('result');
  on('ask', async () => {
    const r = await fetch('api/sessions/t1/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dock-Csrf': '1' }, body: JSON.stringify({ text: '시험 질문' }) });
    result.textContent = String(r.status);
    const b = await r.json().catch(() => null);
    if (b && b.dockError === 'AUTH') send({ type: 'login' });
  });
  on('title', () => send({ type: 'title', title: '<b>시험 대화</b>' }));
  on('login', () => send({ type: 'login' }));
  const ticks = document.getElementById('ticks');
  const es = new EventSource('api/events');
  es.onmessage = () => { ticks.textContent = String(Number(ticks.textContent) + 1); };
  es.onerror = () => es.close();
  send({ type: 'ready', name: '시험 도우미', version: '0.0.1' });
})();
`;

function sameSecret(got: string | string[] | undefined, want: string): boolean {
  if (typeof got !== 'string') return false;
  const a = createHash('sha256').update(got).digest();
  const b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

export async function startDockModule(opts: DockModuleOptions): Promise<DockModule> {
  const options: DockModule['options'] = {
    secret: opts.secret,
    contract: opts.contract ?? 1,
    name: opts.name ?? '시험 도우미',
    healthy: opts.healthy ?? true,
    slowMs: opts.slowMs ?? 60_000,
    sseIntervalMs: opts.sseIntervalMs ?? 1_000,
    earlyAnswer: opts.earlyAnswer ?? false,
  };
  const requests: DockModuleRequest[] = [];
  const relayed = () => requests.filter((r) => r.url !== '/_dock/health');
  const sockets = new Set<Socket>();

  function answer(req: IncomingMessage, res: ServerResponse, seen: DockModuleRequest): void {
    const path = seen.url.split('?', 1)[0];
    const get = seen.method === 'GET' || seen.method === 'HEAD';
    if (path === '/_dock/health') return options.healthy ? json(res, 200, { ok: true, contract: options.contract, name: options.name, version: '0.0.1', edition: 'test' }) : json(res, 503, { error: '아프다' });
    if (/^\/_dock\/users\/[^/]+\/stop$/.test(path) && seen.method === 'POST') return json(res, 200, { ok: true, stopped: true });
    if (get && path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(HTML);
      return;
    }
    if (get && path === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end(JS);
      return;
    }
    if (get && path === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      res.end(CSS);
      return;
    }
    if (get && path === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      let n = 0;
      const tick = () => res.write(`data: ${n++}\n\n`);
      tick();
      const timer = setInterval(tick, options.sseIntervalMs);
      res.on('close', () => clearInterval(timer));
      return;
    }
    if (seen.method === 'POST' && /^\/api\/sessions\/[^/]+\/prompt$/.test(path)) return res.headersSent ? void res.end('{"ok":true}') : json(res, 202, { ok: true });
    if (path === '/redirect') {
      res.writeHead(302, { location: 'https://evil.example.internal/' });
      res.end();
      return;
    }
    if (path === '/cookie') {
      return json(res, 200, { ok: true }, {
        'set-cookie': 'module=1; Path=/',
        location: '/x',
        'content-security-policy': 'default-src *',
        'strict-transport-security': 'max-age=0',
        'x-frame-options': 'ALLOWALL',
        'access-control-allow-origin': '*',
      });
    }
    if (path === '/slow') {
      const timer = setTimeout(() => json(res, 200, { ok: true }), options.slowMs);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    if (path === '/die') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.write('앞부분');
      setTimeout(() => req.socket.destroy(), 50);
      return;
    }
    json(res, 200, { method: seen.method, url: seen.url, bodyBytes: seen.bodyBytes, bodySha256: seen.bodySha256 });
  }

  const server = createServer((req, res) => {
    const hash = createHash('sha256');
    const seen: DockModuleRequest = { method: req.method ?? '', url: req.url ?? '', headers: { ...req.headers }, bodyBytes: 0, bodySha256: '', closedEarly: false };
    const chunks: Buffer[] = [];
    const handle = seen.url.startsWith('/__test/');
    if (!handle) requests.push(seen);
    if (options.earlyAnswer && seen.url.endsWith('/prompt')) res.writeHead(202, { 'content-type': 'application/json; charset=utf-8' }).flushHeaders();
    res.on('error', () => undefined);
    res.on('close', () => {
      if (!res.writableFinished) seen.closedEarly = true;
    });
    req.on('error', () => undefined);
    req.on('data', (c: Buffer) => {
      seen.bodyBytes += c.length;
      hash.update(c);
      if (handle) chunks.push(c);
    });
    req.on('end', () => {
      seen.bodySha256 = hash.digest('hex');
      if (handle) {
        if (seen.url === '/__test/requests') return json(res, 200, requests);
        if (seen.url === '/__test/reset') requests.length = 0;
        if (seen.url === '/__test/config') Object.assign(options, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        return json(res, 200, { ok: true });
      }
      if (!sameSecret(req.headers['x-dock-secret'], options.secret)) return json(res, 403, { error: '비밀 글이 다르다' });
      answer(req, res, seen);
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, opts.host ?? '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    relayed,
    options,
    sockets: () => sockets.size,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const s of sockets) s.destroy();
      }),
  };
}
