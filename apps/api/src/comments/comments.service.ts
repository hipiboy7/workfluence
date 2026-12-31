import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { can, stampSchemaVersion, type CommentView, type CreateCommentDto, type DocNode, type Principal, type UpdateCommentDto } from '@workfluence/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { DB, type Db } from '../db/db.module';
import type { MentionOutcome } from '../notifications/notifications.service';
import { comments, users, type CommentRow } from '../db/schema';
import { NotificationsService } from '../notifications/notifications.service';
import { PageAccessService, type PageContext } from '../pages/page-access.service';

/** 없는 댓글과, 볼 수 없는 페이지의 댓글이 함께 쓰는 말 (P23 FR-2602) */
const NOT_FOUND = '댓글을 찾을 수 없다';

/**
 * 댓글 (P3_설계서_Content 5절, FR-420~424).
 *
 * 본문은 페이지와 **같은 문서 검증**을 쓴다 (`createCommentDto`의 `documentSchema`).
 * 댓글만 따로 검증하면 페이지에서 막은 것이 댓글로 들어온다.
 */
@Injectable()
export class CommentsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: PageAccessService,
    private readonly notifications: NotificationsService,
  ) {}

  private async view(row: CommentRow, principal: Principal, canModerate: boolean, tx: Db): Promise<CommentView> {
    const who = await tx.query.users.findFirst({ where: eq(users.id, row.createdBy) });
    return {
      id: row.id,
      pageId: row.pageId,
      parentId: row.parentId,
      body: row.bodyJson as DocNode,
      createdBy: row.createdBy,
      createdByName: who?.displayName ?? '(삭제된 사용자)',
      createdByUsername: who?.username ?? '',
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      canDelete: row.createdBy === principal.id || canModerate,
    };
  }

  /** 지울 수 있는 사람: 작성자 본인 또는 그 페이지를 고칠 수 있는 `page.delete` 권한자 (FR-422) */
  private moderates(access: { canWrite: boolean }, principal: Principal): boolean {
    return access.canWrite && can(principal, 'page.delete');
  }

  async list(pageId: string, principal: Principal, tx: Db = this.db): Promise<CommentView[]> {
    const ctx = await this.access.context(pageId, principal, tx); // 읽을 수 없으면 404
    const rows = await tx.query.comments.findMany({
      where: and(eq(comments.pageId, pageId), isNull(comments.deletedAt)),
      orderBy: asc(comments.createdAt),
    });
    const canModerate = this.moderates(ctx.access, principal);
    return Promise.all(rows.map((r) => this.view(r, principal, canModerate, tx)));
  }

  async create(pageId: string, dto: CreateCommentDto, principal: Principal, tx: Db = this.db, onMentions?: (m: MentionOutcome) => void): Promise<CommentView> {
    return this.change(pageId, principal, tx, undefined, (ctx, t) => this.insert(pageId, dto, principal, t, ctx, onMentions));
  }

  /** 판정하고, 페이지 행을 잠근 뒤 다시 판정하고 쓴다 (P23 D.2) */
  private async change<T>(pageId: string, principal: Principal, tx: Db, missing: string | undefined, write: (ctx: PageContext, t: Db) => Promise<T>): Promise<T> {
    const judge = (t: Db) => this.access.assertComment(pageId, principal, t, missing);
    await judge(tx);
    return this.access.locked(pageId, tx, judge, write);
  }

  private async insert(pageId: string, dto: CreateCommentDto, principal: Principal, tx: Db, ctx: PageContext, onMentions?: (m: MentionOutcome) => void): Promise<CommentView> {
    if (dto.parentId) {
      const parent = await tx.query.comments.findFirst({ where: and(eq(comments.id, dto.parentId), isNull(comments.deletedAt)) });
      if (!parent || parent.pageId !== pageId) throw new BadRequestException('원 댓글을 찾을 수 없다');
      // 한 단계까지다 (FR-421). 대댓글의 대댓글을 허용하면 화면의 들여쓰기가 끝없이 깊어진다
      if (parent.parentId) throw new BadRequestException('대댓글에는 다시 답할 수 없다');
    }

    const [row] = await tx
      .insert(comments)
      // 페이지와 같은 이유로 **서버가 버전을 찍는다** (P2 자체 점검 #2). 클라이언트가 빠뜨려도 정본에는 남는다
      .values({ pageId, parentId: dto.parentId ?? null, bodyJson: stampSchemaVersion(dto.body), createdBy: principal.id })
      .returning();
    // 멘션 알림은 **같은 트랜잭션**이다 — 댓글이 롤백되면 알림도 롤백돼야 한다.
    // **메일만 밖으로 뺀다** (FR-754): 부른 사람들을 호출부에 넘기고 커밋 뒤에 보낸다
    const mentions = await this.notifications.notifyMentions(
      { doc: dto.body, pageId, commentId: row.id, actorId: principal.id },
      tx,
    );
    onMentions?.(mentions);
    return this.view(row, principal, this.moderates(ctx.access, principal), tx);
  }

  /** 고치는 것은 작성자 본인만이다. 남의 말을 고치는 것은 지우는 것과 다른 문제다 */
  async update(id: string, dto: UpdateCommentDto, principal: Principal, tx: Db = this.db): Promise<CommentView> {
    const row = await tx.query.comments.findFirst({ where: and(eq(comments.id, id), isNull(comments.deletedAt)) });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return this.change(row.pageId, principal, tx, NOT_FOUND, async (ctx, t) => {
      if (row.createdBy !== principal.id) throw new ForbiddenException('남의 댓글은 고칠 수 없다');
      const [next] = await t
        .update(comments)
        .set({ bodyJson: stampSchemaVersion(dto.body), updatedAt: new Date() })
        .where(eq(comments.id, id))
        .returning();
      return this.view(next, principal, this.moderates(ctx.access, principal), t);
    });
  }

  async remove(id: string, principal: Principal, tx: Db = this.db): Promise<CommentRow> {
    const row = await tx.query.comments.findFirst({ where: and(eq(comments.id, id), isNull(comments.deletedAt)) });
    if (!row) throw new NotFoundException(NOT_FOUND);
    // 중지된 스페이스에서는 작성자도 지우지 못한다 — 판정을 두 벌로 만들지 않는다 (P3 자체 점검 #4)
    return this.change(row.pageId, principal, tx, NOT_FOUND, async (ctx, t) => {
      if (row.createdBy !== principal.id && !this.moderates(ctx.access, principal)) {
        throw new ForbiddenException('이 댓글을 지울 권한이 없다');
      }
      // soft delete (CLAUDE.md 6절). 대댓글은 함께 지우지 않는다 — 답만 남으면 문맥이 사라지지만,
      // 남의 답을 지우는 쪽이 더 큰 일이다. 화면은 지워진 원 댓글 자리를 비워 둔다
      await t.update(comments).set({ deletedAt: new Date() }).where(eq(comments.id, id));
      return row;
    });
  }
}
