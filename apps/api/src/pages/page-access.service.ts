import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { pageAccess, type PageAccess, type PageRestrictionLink, type Principal, type SpaceKind } from '@workfluence/shared';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import { pages, type PageRow, type SpaceRow } from '../db/schema';
import { SpacesService, type SpaceContext } from '../spaces/spaces.service';

export type PageContext = { page: PageRow; space: SpaceRow; access: PageAccess };

/** 살아 있는 페이지인가 휴지통의 페이지인가 — 되살리기만 `trashed`로 묻는다 */
export type PageState = 'live' | 'trashed';

/** 없는 페이지와 볼 수 없는 페이지가 함께 쓰는 말 (P23 FR-2602) — 갈라 말하면 아는 id가 살아 있는지를 알려 준다 */
const NOT_FOUND: Readonly<Record<PageState, string>> = { live: '페이지를 찾을 수 없다', trashed: '휴지통에서 찾을 수 없다' };

/**
 * **페이지를 다루는 길의 창구 하나** (P23_설계서_Restrict D.1). B등급 — 실제 PostgreSQL로 통합 테스트한다.
 *
 * 페이지 id를 받는 곳은 모두 여기를 지난다 — `SpacesService.context`·`assertWrite`를 페이지의 스페이스로 직접 부르면 페이지의 제한을 보지 않는다.
 * `page-access.spec.ts`가 그런 줄이 남아 있으면 실패한다. 판정은 `shared`의 `pageAccess`가 하고 여기는 데이터를 모은다.
 *
 * `PagesService`와 따로 둔다 — 첨부·댓글·라벨·휴지통이 `PagesService`를 끌어오지 않게.
 */
@Injectable()
export class PageAccessService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly spaces: SpacesService,
  ) {}

  /** 읽을 수 있는 페이지. **없거나 볼 수 없으면 `null`이다** — 둘을 가리지 않는다. DB 오류는 그대로 던진다 */
  async find(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live'): Promise<PageContext | null> {
    const page = await tx.query.pages.findFirst({
      where: and(eq(pages.id, pageId), state === 'live' ? isNull(pages.deletedAt) : isNotNull(pages.deletedAt)),
    });
    if (!page) return null;
    const ctx = await this.space(page.spaceId, principal, tx);
    if (!ctx) return null;
    const access = pageAccess(principal, { kind: ctx.space.kind as SpaceKind, access: ctx.access }, this.chain(page));
    return access.canRead ? { page, space: ctx.space, access } : null;
  }

  /**
   * 읽을 수 없으면 404. `missing`은 **페이지가 아니라 그것에 달린 것을 물었을 때**의 말이다 — 첨부·댓글의 id로 물었는데 "페이지를 찾을 수 없다"로
   * 답하면 그 id가 살아 있다는 뜻이 된다 (FR-2602)
   */
  async context(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live', missing: string = NOT_FOUND[state]): Promise<PageContext> {
    const ctx = await this.find(pageId, principal, tx, state);
    if (!ctx) throw new NotFoundException(missing);
    return ctx;
  }

  /** 본문·제목·자리·지우기·라벨·첨부를 바꾸기 전에 본다. 읽을 수 없으면 404, 읽기만 되면 403 */
  async assertWrite(pageId: string, principal: Principal, tx: Db = this.db, state: PageState = 'live', missing?: string): Promise<PageContext> {
    const ctx = await this.context(pageId, principal, tx, state, missing);
    if (!ctx.access.canWrite) throw new ForbiddenException('이 스페이스에 쓸 권한이 없다');
    return ctx;
  }

  /** 댓글을 쓰고 고치고 지우기 전에 본다 — 편집 제한은 댓글을 막지 않는다 (P23 쟁점 5) */
  async assertComment(pageId: string, principal: Principal, tx: Db = this.db, missing?: string): Promise<PageContext> {
    const ctx = await this.context(pageId, principal, tx, 'live', missing);
    if (!ctx.access.canComment) throw new ForbiddenException('이 스페이스에 쓸 권한이 없다');
    return ctx;
  }

  /** 볼 수 없거나 지운 스페이스의 404를 `null`로 바꾼다 — 스페이스의 말로 답하면 그 페이지가 있다는 뜻이 된다 (보류 34) */
  private async space(spaceId: string, principal: Principal, tx: Db): Promise<SpaceContext | null> {
    try {
      return await this.spaces.context(spaceId, principal, tx);
    } catch (e) {
      if (e instanceof NotFoundException) return null;
      throw e;
    }
  }

  /** 자기부터 뿌리까지의 제한. **아직 제한을 담는 표가 없어 자기 한 칸이 `none`이다** — 묶음 2(P23 F절)가 여기서 사슬을 읽는다 */
  private chain(_page: PageRow): PageRestrictionLink[] {
    return [{ restriction: 'none', mine: null }];
  }
}
