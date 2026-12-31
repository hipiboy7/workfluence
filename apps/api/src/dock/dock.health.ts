import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DOCK, parseDockHealth, type DockStatus } from '@workfluence/shared';
import { logLine } from '../common/log-line';
import { APP_ENV, type AppEnvToken } from '../config/config.module';
import { DOCK_UPSTREAM, type DockUpstream } from './dock.upstream';

type Health = { reason: DockStatus['reason']; name: string | null };

/**
 * 모듈 살핌 (P25_설계서_Dock FR-2806, 규격 6절). **부를 때만** 본다 — 화면이 묻거나 중계가 지나갈 때. 결과를 `DOCK.healthCacheMs`만큼 기억하고, 한꺼번에 와도
 * 살핌은 하나다. 로그는 **상태가 바뀔 때만** 남긴다 — 모듈이 내려간 동안 화면마다 한 줄씩 쌓이지 않게
 */
@Injectable()
export class DockHealth implements OnModuleInit {
  private readonly log = new Logger('Dock');
  private cached: { at: number; health: Health } | null = null;
  private inflight: Promise<Health> | null = null;
  private last: Health['reason'] = 'ok';

  constructor(
    @Inject(APP_ENV) private readonly env: Pick<AppEnvToken, 'WF_DOCK_URL' | 'WF_DOCK_NAME'>,
    @Inject(DOCK_UPSTREAM) private readonly upstream: DockUpstream,
  ) {}

  onModuleInit(): void {
    this.log.log(this.enabled ? logLine('dock.enabled', '도킹 켜짐 — LLM 질문 자리를 바깥의 대화 모듈이 맡는다') : logLine('dock.disabled', '도킹을 쓰지 않는다 (WF_DOCK_URL이 비어 있다)'));
  }

  get enabled(): boolean {
    return this.env.WF_DOCK_URL !== '';
  }

  /** `GET /api/dock/status`의 답 */
  async status(): Promise<DockStatus> {
    if (!this.enabled) return { enabled: false, ok: false, name: this.env.WF_DOCK_NAME, reason: 'down' };
    const h = await this.check();
    return { enabled: true, ok: h.reason === 'ok', name: h.name ?? this.env.WF_DOCK_NAME, reason: h.reason };
  }

  check(): Promise<Health> {
    if (this.cached && Date.now() - this.cached.at < DOCK.healthCacheMs) return Promise.resolve(this.cached.health);
    this.inflight ??= this.probe().then((health) => {
      this.cached = { at: Date.now(), health };
      this.inflight = null;
      return health;
    });
    return this.inflight;
  }

  /** 중계가 닿지 못했다 — 기억한 "닿는다"를 버린다. 화면의 다시 시도가 옛 답을 받지 않게 */
  forget(): void {
    this.cached = null;
  }

  /** 던지지 않는다 */
  private async probe(): Promise<Health> {
    let httpStatus: number | undefined;
    let err: unknown;
    try {
      const r = await this.upstream.admin('GET', '/health');
      httpStatus = r.status;
      const h = r.status === 200 ? parseDockHealth(r.body) : null;
      if (h?.contract) return this.changed({ reason: 'ok', name: h.name });
      if (h) return this.changed({ reason: 'contract', name: null });
    } catch (e) {
      err = e;
    }
    return this.changed({ reason: 'down', name: null }, { ...(httpStatus === undefined ? {} : { httpStatus }) }, err);
  }

  private changed(health: Health, fields: Record<string, unknown> = {}, err?: unknown): Health {
    if (health.reason !== this.last) {
      this.last = health.reason;
      if (health.reason === 'down') this.log.warn(logLine('dock.upstream_down', '대화 모듈에 닿지 못했다', fields, err));
      else if (health.reason === 'contract') this.log.warn(logLine('dock.contract_mismatch', `대화 모듈의 규격 판이 ${DOCK.contract}이 아니다 — 쓰지 않는다`));
      else this.log.log(logLine('dock.recovered', '대화 모듈이 다시 맞게 답한다'));
    }
    return health;
  }
}
