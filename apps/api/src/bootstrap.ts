import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { Server } from 'node:http';
import type { Pool } from 'pg';
import type { Logger } from 'pino';
import { sessionMiddlewares } from './auth/session-middleware';
import { ChatGateway } from './chat/chat.gateway';
import { requestMiddleware } from './common/request-log.middleware';
import type { AppEnvToken } from './config/config.module';
import { PG_POOL } from './db/db.module';
import { DockRelay } from './dock/dock.relay';
import { CollabGateway } from './pages/collab/collab.gateway';

/**
 * 앱의 배선 — 미들웨어의 **차례**와 같은 서버에 붙는 WebSocket. `main.ts`와 통합 시험(`dock/dock.integration.spec.ts`)이 같은 함수를 쓴다:
 * 시험이 따로 짠 차례를 보면 진짜 차례가 틀려도 초록이다 (P25_설계서_Dock C.1)
 */
export function configureApp(app: NestExpressApplication, env: AppEnvToken, logger: Logger): void {
  // **첫 미들웨어** — 요청 식별자·요청 문맥·접근 로그 (P11_설계서_Ops D.2·D.3). 뒤의 모든 미들웨어·가드·서비스가 그 문맥 안에서 돈다
  app.use(requestMiddleware(logger));

  if (env.WF_TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // 보안 응답 헤더 (CLAUDE.md 7절). SPA 자산이 self만 참조한다는 전제. `frame-src 'self'`는 도킹의 칸(iframe `/dock/`)을 품으려고 적어 둔다(P25 FR-2802)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    if (env.WF_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // API 응답은 캐시 금지
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const sessions = sessionMiddlewares(app.get<Pool>(PG_POOL), env);

  // **도킹의 중계는 JSON 본문 처리기보다 앞에서 끝난다** (P25 C.1) — 본문 처리기는 2MB에서 막고 본문을 풀어 읽는데, 규격은 20 MiB까지 풀지 않고 흘려보내라고
  // 한다(H-08). 세션은 중계가 스스로 거친다. `/dock/`이 아니면 그대로 지나간다
  app.use(app.get(DockRelay).handler(sessions));

  app.useBodyParser('json', { limit: '2mb' });

  // 서버측 세션 — 배경 요청(알림 수)은 세션을 늘리지 않는다 (`sessionMiddlewares`, P17 병합 전 검토)
  app.use(sessions.auto);
}

/** `listen` 뒤에 부른다 */
export function attachGateways(app: NestExpressApplication): void {
  // **실시간 편집을 같은 HTTP 서버에 붙인다** (P6_설계서_Collab C.2절). 포트를 따로 열면
  // nginx 설정이 둘이 되고 방화벽 규칙도 둘이 된다 — 폐쇄망에서 늘릴 이유가 없다.
  // `listen` 뒤에 붙이는 것은 그때 서버 객체가 실제로 듣고 있기 때문이다
  app.get(CollabGateway).attach(app.getHttpServer() as Server);
  // 채팅도 같은 서버에 붙인다 — 편집 게이트웨이는 채팅 경로를 건드리지 않는다(P21 C.1)
  app.get(ChatGateway).attach(app.getHttpServer() as Server);
}
