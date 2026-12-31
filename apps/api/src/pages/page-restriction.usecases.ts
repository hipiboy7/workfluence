import { Inject, Injectable } from '@nestjs/common';
import type { PageRestrictionDto, PageRestrictionView } from '@workfluence/shared';
import { AuditService } from '../audit/audit.service';
import type { SessionUser } from '../auth/auth.guard';
import type { RequestMeta } from '../common/request-meta';
import { RevocationBus } from '../common/revocation.bus';
import { DB, type Db } from '../db/db.module';
import { PageAccessService } from './page-access.service';
import { PageRestrictionService } from './page-restriction.service';

/** 페이지 제한 걸기 (P23_설계서_Restrict D.2). 쓰기와 감사가 한 트랜잭션이고, **커밋된 뒤에** 열린 편집 연결을 다시 본다 */
@Injectable()
export class PageRestrictionUseCases {
  constructor(
    private readonly svc: PageRestrictionService,
    private readonly access: PageAccessService,
    private readonly audit: AuditService,
    private readonly revocation: RevocationBus,
    @Inject(DB) private readonly db: Db,
  ) {}

  async set(id: string, dto: PageRestrictionDto, me: SessionUser, meta: RequestMeta): Promise<PageRestrictionView> {
    const { view, recheck } = await this.db.transaction(async (tx) => {
      const changed = await this.svc.set(id, dto, me, tx);
      // 앞뒤 단계와 사용자 id — 누가 볼 수 있게 됐고 누가 못 보게 됐는지를 되짚는다 (FR-2608)
      if (changed) await this.audit.record({ action: 'page.restrict', actorId: me.id, targetType: 'page', targetId: id, detail: changed, ip: meta.ip }, tx);
      return { view: await this.svc.get(id, me, tx), recheck: changed ? await this.access.withDescendants(id, tx) : [] };
    });
    // 커밋 전에 부르면 옛 제한으로 판정해 놓친다 (D.4-6)
    this.revocation.recheckPages(recheck);
    return view;
  }
}
