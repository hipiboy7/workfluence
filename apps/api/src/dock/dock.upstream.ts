import { Inject, Injectable } from '@nestjs/common';
import { DOCK } from '@workfluence/shared';
import { request as httpRequest, type ClientRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { APP_ENV, type AppEnvToken } from '../config/config.module';

/**
 * 끼운 모듈을 부르는 경계 (P25_설계서_Dock, 2절 DIP) — 주소·비밀 글·연결 방식은 여기만 안다. 중계·살핌·멈춤은 이 토큰만 본다.
 */
export const DOCK_UPSTREAM = Symbol('DOCK_UPSTREAM');

export interface DockUpstream {
  /** 브라우저의 요청 하나를 보낼 연결을 연다. 본문은 부르는 쪽이 흘려 넣는다. 비밀 글과 판은 여기서 붙인다 */
  open(method: string, url: string, headers: Record<string, string>): ClientRequest;
  /** 관리 주소(규격 6절)를 부른다. 닿지 않거나 `DOCK.adminTimeoutMs`를 넘으면 던진다 */
  admin(method: 'GET' | 'POST', path: string): Promise<{ status: number; body: unknown }>;
}

/** 관리 주소의 답은 몇백 바이트다 — 끝없는 답이 메모리를 채우지 않게 */
const ADMIN_BODY_MAX = 64 * 1024;

@Injectable()
export class HttpDockUpstream implements DockUpstream {
  constructor(@Inject(APP_ENV) private readonly env: Pick<AppEnvToken, 'WF_DOCK_URL' | 'WF_DOCK_SECRET'>) {}

  /**
   * **요청마다 새 연결이다**(`agent: false` — `Connection: close`). 연결을 돌려쓰면 앞 요청이 본문을 어긋나게 끝냈을 때 다음 사람의 요청이 그 뒤에 이어 붙을 수
   * 있고(요청 밀수), 모듈이 막 닫은 연결을 집어 멀쩡한 질문이 502가 된다. 같은 망 안이라 여는 값은 작다.
   * 주소는 받은 글자 그대로 `path`에 싣는다 — `URL`로 만들면 정규화된다. Node의 요청은 넘겨주기(3xx)를 따르지 않고 TLS 검증을 끄지 않는다
   */
  open(method: string, url: string, headers: Record<string, string>): ClientRequest {
    const base = new URL(this.env.WF_DOCK_URL);
    return (base.protocol === 'https:' ? httpsRequest : httpRequest)({
      protocol: base.protocol,
      hostname: base.hostname.replace(/^\[|\]$/g, ''), // IPv6의 꺾쇠
      port: base.port || undefined,
      method,
      path: url,
      agent: false,
      headers: { ...headers, [DOCK.headers.contract]: String(DOCK.contract), [DOCK.headers.secret]: this.env.WF_DOCK_SECRET },
    });
  }

  admin(method: 'GET' | 'POST', path: string): Promise<{ status: number; body: unknown }> {
    return new Promise((resolve, reject) => {
      const body = method === 'POST' ? '{}' : null;
      const req = this.open(method, `${DOCK.adminPrefix}${path}`, {
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json', 'content-length': String(body.length) } : {}),
      });
      const timer = setTimeout(() => req.destroy(new Error(`${DOCK.adminTimeoutMs}ms 안에 답하지 않았다`)), DOCK.adminTimeoutMs);
      const fail = (e: Error) => {
        clearTimeout(timer);
        reject(e);
      };
      req.on('error', fail);
      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > ADMIN_BODY_MAX) req.destroy(new Error('답이 너무 길다'));
          else chunks.push(c);
        });
        res.on('error', fail);
        res.on('end', () => {
          clearTimeout(timer);
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            // 모양은 부르는 쪽이 본다
          }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      });
      req.end(body ?? undefined);
    });
  }
}
