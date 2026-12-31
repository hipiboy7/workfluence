import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import {
  PAGE_RESTRICTION_PEOPLE_MAX,
  restrictionToStore,
  sameRestriction,
  type PageRestriction,
  type PageRestrictionDto,
  type PageRestrictionView,
  type Principal,
  type RestrictionState,
} from '@workfluence/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { byName } from '../db/order';
import { pageRestrictions, spaceMembers, users } from '../db/schema';
import { PageAccessService, inheritedFrom, writeProblem, type PageContext } from './page-access.service';
import { readRestriction, writeRestriction } from './restriction-rows';

/**
 * 페이지 제한을 보고 건다 (P23_설계서_Restrict D.2, FR-2600). B등급 — 실제 PostgreSQL로 통합 테스트한다. 무엇을 적을지는 A등급 `restrictionToStore`가
 * 정하고, 행은 `restriction-rows.ts`가 쓴다. 감사와 편집 연결은 `PageRestrictionUseCases`의 일이다
 */
@Injectable()
export class PageRestrictionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: PageAccessService,
  ) {}

  /** 읽을 수 있는 사람에게 단계와 물려받은 상위를, **사람 목록은 바꿀 수 있는 사람에게만** 준다 */
  async get(id: string, principal: Principal, tx: Db = this.db): Promise<PageRestrictionView> {
    const { page, access, chain } = await this.access.context(id, principal, tx);
    const people = access.canRestrict
      ? await tx
          .select({ userId: users.id, username: users.username, displayName: users.displayName, canEdit: pageRestrictions.canEdit })
          .from(pageRestrictions)
          .innerJoin(users, eq(users.id, pageRestrictions.userId))
          .where(eq(pageRestrictions.pageId, id))
          .orderBy(byName(users.displayName), byName(users.username))
      : null;
    return { level: page.restriction as PageRestriction, inheritedFrom: inheritedFrom(chain), canRestrict: access.canRestrict, people };
  }

  /**
   * 걸고, 바꾸고, 푼다. **트랜잭션 안에서 부른다** — 순서가 뜻이다(D.2).
   *
   * 1. 판정하고(권한 없는 사람은 줄에 서지 않는다) 2. 트리와 공간 행을 잠근 뒤 다시 판정한다 — 옮기기와 엇갈리면 판정한 것과 다른 상위 아래에 걸리고,
   * Crew 빼기와 엇갈리면 방금 빠진 사람의 줄이 남는다 3. Crew를 확인하고 쓴다.
   *
   * 같은 제한이면 아무것도 쓰지 않고 `null`을 돌려준다 — 바뀐 것이 없는 감사 행을 만들지 않는다
   */
  async set(id: string, dto: PageRestrictionDto, principal: Principal, tx: Db): Promise<{ from: RestrictionState; to: RestrictionState } | null> {
    const found = await this.restrictable(id, principal, tx);
    await this.access.lockForRestriction(found.space.id, tx);
    const { page, space } = await this.restrictable(id, principal, tx);

    const asked = dto.level === 'none' ? [] : dto.people.map((p) => p.userId);
    const members = await tx
      .select({ userId: spaceMembers.userId })
      .from(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, space.id), inArray(spaceMembers.userId, [...asked, principal.id])));
    const crew = new Set(members.map((m) => m.userId));
    if (asked.some((u) => !crew.has(u))) throw new BadRequestException('Crew에 없는 사람은 넣을 수 없다');
    const to = restrictionToStore(dto, crew.has(principal.id) ? principal.id : null);
    // 거는 사람까지 센다 — 100명을 채워 보내면 자기가 들어갈 자리가 없다
    if (to.people.length > PAGE_RESTRICTION_PEOPLE_MAX) throw new BadRequestException(`제한 목록은 거는 사람까지 ${PAGE_RESTRICTION_PEOPLE_MAX}명이다`);

    const from = await readRestriction(tx, page);
    if (sameRestriction(from, to)) return null;
    // 화면이 본 것과 다르면 쓰지 않는다 — 옛 화면의 저장이 그 사이 남이 건 보기 제한을 말없이 푼다 (D.2, 병합 전 검토)
    if (dto.expected && !sameRestriction(from, dto.expected)) throw new ConflictException('그 사이 이 페이지의 제한이 바뀌었다 — 창을 닫고 다시 연다');
    await writeRestriction(tx, id, to, principal.id);
    return { from, to };
  }

  /** 개인 공간은 권한보다 먼저 답한다 — 권한이 있는 주인에게도 없는 기능이다 (A.1-4) */
  private async restrictable(id: string, principal: Principal, tx: Db): Promise<PageContext> {
    const ctx = await this.access.context(id, principal, tx);
    if (ctx.space.kind !== 'team') throw new BadRequestException('개인 공간의 페이지에는 제한을 걸지 않는다 — 읽는 사람이 주인과 관리자뿐이다');
    if (!ctx.access.canRestrict) throw new ForbiddenException(writeProblem(ctx.access));
    return ctx;
  }
}
