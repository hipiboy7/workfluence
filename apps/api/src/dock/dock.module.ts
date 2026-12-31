import { Controller, Get, Module, UseGuards } from '@nestjs/common';
import type { DockStatus } from '@workfluence/shared';
import { AuthGuard } from '../auth/auth.guard';
import { APP_ENV, type AppEnvToken } from '../config/config.module';
import { UsersModule } from '../users/users.module';
import { DockHealth } from './dock.health';
import { DockRelay, DockRelayConfig } from './dock.relay';
import { DOCK_UPSTREAM, HttpDockUpstream } from './dock.upstream';

/** 화면이 묻는다 — 도킹이 켜져 있나, 이름은, 닿는가 (P25_설계서_Dock FR-2806). 모듈의 주소와 판 번호는 내보내지 않는다 */
@Controller('api/dock')
@UseGuards(AuthGuard)
export class DockController {
  constructor(private readonly health: DockHealth) {}

  @Get('status')
  status(): Promise<DockStatus> {
    return this.health.status();
  }
}

/**
 * 도킹 배선 (P25_설계서_Dock C절). 모듈을 부르는 쪽은 `DOCK_UPSTREAM` 토큰 뒤에 있다 — `LLM_CLIENT`·`MAIL_SENDER`와 같은 모양이다(2절 DIP).
 * 중계(`DockRelay`)는 컨트롤러가 아니라 미들웨어다 — `bootstrap.ts`가 JSON 본문 처리기 앞에 세운다
 */
@Module({
  imports: [UsersModule],
  providers: [
    { provide: DOCK_UPSTREAM, useClass: HttpDockUpstream },
    { provide: DockRelayConfig, useFactory: (env: AppEnvToken) => new DockRelayConfig(env.WF_DOCK_TIMEOUT_MS), inject: [APP_ENV] },
    DockHealth,
    DockRelay,
  ],
  controllers: [DockController],
  exports: [DockRelay, DockHealth],
})
export class DockModule {}
