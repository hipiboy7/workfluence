import { type CanActivate, ConflictException, Inject, Injectable } from '@nestjs/common';
import { APP_ENV, type AppEnvToken } from '../config/config.module';

/**
 * 도킹이 켜진 설치에서 예전 'LLM 질문'에 **새로 쌓이는 것을 막는다** (P25_설계서_Dock FR-2809) — 질문(새 대화 포함)·새 고정·지시문 저장. 읽기·지우기·고정 풀기는
 * 이 가드를 걸지 않는다: 남은 대화는 보존 규칙이 비운다. 화면이 단추를 내리는 것만으로는 옛 탭과 직접 부르는 요청을 막지 못한다
 */
@Injectable()
export class LlmWriteGuard implements CanActivate {
  constructor(@Inject(APP_ENV) private readonly env: Pick<AppEnvToken, 'WF_DOCK_URL'>) {}

  canActivate(): boolean {
    if (this.env.WF_DOCK_URL) {
      throw new ConflictException({ code: 'DOCK_ENABLED', message: '지금은 도우미가 LLM 질문을 대신한다 — 예전 대화는 읽고 지우고 고정을 풀 수만 있다' });
    }
    return true;
  }
}
