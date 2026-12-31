import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { LogEvent } from '@workfluence/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Pool } from 'pg';
import { AppModule } from './app.module';
import { attachGateways, configureApp } from './bootstrap';
import { errorText, isQueryError } from './common/error-text';
import { PinoNestLogger, createLogger } from './common/logger';
import { APP_ENV, type AppEnvToken } from './config/config.module';
import { PG_POOL } from './db/db.module';
import { runMigrations } from './db/migrate';

/**
 * 부트스트랩 (P0_설계서_Foundation 6절, P1_설계서_Auth 4절).
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  const env = app.get<AppEnvToken>(APP_ENV);
  const logger = createLogger(env.WF_LOG_LEVEL);
  app.useLogger(new PinoNestLogger(logger));

  if (env.WF_DB_AUTO_MIGRATE) {
    // 운영에서는 env 스키마가 true를 거부한다 (FR-014)
    const applied = await runMigrations(app.get<Pool>(PG_POOL));
    logger.info({ event: 'app.migrated' satisfies LogEvent, applied }, '개발 모드 자동 마이그레이션 완료');
  }

  configureApp(app, env, logger);

  await app.listen(env.WF_PORT, '0.0.0.0');

  attachGateways(app);
  // event는 목록(`LOG_EVENTS`)의 코드다 — `satisfies`가 오타를 컴파일에서 막는다(가이드 대조는 목록만 본다, P11 자체 점검 7)
  logger.info({ event: 'app.started' satisfies LogEvent, port: env.WF_PORT, env: env.WF_ENV, serveWeb: env.WF_SERVE_WEB }, 'workfluence api 기동');
}

bootstrap().catch((err) => {
  // 기동 실패(환경변수 검증 실패 등)는 즉시 종료한다. 조용히 뜬 채로 두지 않는다.
  // 환경변수 오류는 여러 줄 문장 그대로 — 무엇을 고칠지 다 보여야 한다. DB 질의 오류는 매개변수를 싣지 않는다(7절, `errorText`)
  console.error(isQueryError(err) ? errorText(err) : err instanceof Error ? err.message : err);
  process.exit(1);
});
