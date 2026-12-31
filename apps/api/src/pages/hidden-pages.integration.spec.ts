import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionUser } from '../auth/auth.guard';
import { spaces as spacesTable } from '../db/schema';
import { LabelsService } from '../labels/labels.service';
import { SearchService } from '../search/search.service';
import { SpacesService } from '../spaces/spaces.service';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';
import { testNotifications } from '../test/notifications';
import { barePage, person, restrict } from '../test/people';
import { TrashService } from '../trash/trash.service';
import { notHidden, spaceReadable } from './hidden-pages';
import { PageAccessService } from './page-access.service';
import { PagesService } from './pages.service';

/**
 * **목록 질의와 판정 함수가 같은 답을 내는가** (P23_설계서_Restrict D.3 · FR-2603). 판정이 두 곳(`pageAccess`와 `hidden` 조각)에 있어 어긋나면 한쪽으로만
 * 샌다. 무작위 트리에서 둘을 견준다. B등급 — 실제 PostgreSQL
 */

let db: TestDb;
let spaces: SpacesService;
let access: PageAccessService;
let pagesSvc: PagesService;
let search: SearchService;
let labels: LabelsService;
let trash: TrashService;

beforeAll(async () => {
  ({ db } = await openTestDb());
  spaces = new SpacesService(db);
  access = new PageAccessService(db, spaces);
  pagesSvc = new PagesService(db, spaces, access, testNotifications(db));
  search = new SearchService(db);
  labels = new LabelsService(db, access);
  trash = new TrashService(db, access);
});
afterAll(closeTestDb);
beforeEach(() => resetTables(db));

/** 되풀이되는 난수 (mulberry32) — 어긋나면 씨앗으로 다시 만든다 */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('함수와 질의가 같은 답이다 — 무작위 트리', () => {
  it.each([1, 2, 3, 4, 5, 6])('씨앗 %i', { timeout: 60_000 }, async (seed) => {
    const rnd = random(seed);
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
    const owner = await person(db, 'owner');
    const crew = [await person(db, 'e1'), await person(db, 'e2'), await person(db, 'v1')];
    const everyone = [owner, ...crew, await person(db, 'outsider'), await person(db, 'admin', 'admin'), await person(db, 'overseer', 'member', { grants: ['space.oversee'] })];
    const spaceIds: string[] = [];
    for (const name of ['가', '나']) {
      const { id } = await spaces.create({ name, kind: 'team', categoryId: null, description: '' }, owner);
      spaceIds.push(id);
      for (const u of crew) if (rnd() < 0.8) await spaces.addMember(id, { username: u.username, role: u.username === 'v1' ? 'viewer' : 'editor' }, owner);
    }
    const all: { id: string; spaceId: string; deleted: boolean }[] = [];
    const restrictions: Promise<void>[] = [];
    for (let i = 0; i < 50; i++) {
      const spaceId = pick(spaceIds);
      const up = all.filter((p) => p.spaceId === spaceId);
      const parent = up.length && rnd() < 0.8 ? pick(up) : null;
      // 지운 페이지 아래에는 살아 있는 페이지가 없다 — 지우기가 지키는 것을 여기서도 지킨다
      const deleted = parent?.deleted || rnd() < 0.15;
      const id = await barePage(db, spaceId, owner, `글 ${i}`, parent?.id ?? null, { searchText: '분기 매뉴얼', position: i, deletedAt: deleted ? new Date() : null });
      all.push({ id, spaceId, deleted });
      const level = rnd() < 0.3 ? 'view' : rnd() < 0.2 ? 'edit' : 'none';
      // Crew가 아닌 사람도 넣는다 — 제한은 좁히기만 해야 한다
      const people = everyone.filter(() => rnd() < 0.4);
      const canEdit = new Set(people.filter(() => rnd() < 0.5));
      if (level !== 'none') restrictions.push(restrict(db, id, level, owner, { edit: people.filter((p) => level === 'edit' || canEdit.has(p)), view: people.filter((p) => level === 'view' && !canEdit.has(p)) }));
      if (!deleted) await labels.attach(id, '분기', owner);
    }
    await Promise.all(restrictions);

    let hiddenSomewhere = 0;
    for (const u of everyone) {
      const live: string[] = [];
      const restorable: string[] = [];
      for (const p of all) {
        const ctx = await access.find(p.id, u, db, p.deleted ? 'trashed' : 'live');
        if (ctx && !p.deleted) live.push(p.id);
        if (ctx?.access.canWrite && p.deleted) restorable.push(p.id);
        if (!ctx && (await spaces.context(p.spaceId, u).then(() => true, () => false))) hiddenSomewhere++;
      }
      const same = (got: Iterable<string>, want: string[], what: string) => expect([...got].sort(), `${u.username} — ${what}`).toEqual([...want].sort());
      const trees: string[] = [];
      for (const s of spaceIds) trees.push(...(await pagesSvc.tree(s, u).then((t) => t.map((p) => p.id), () => [])));
      same(trees, live, '트리');
      same((await search.search(u, '매뉴얼', 100)).map((h) => h.pageId), live, '검색');
      same((await search.search(u, '매뉴얼', 100, spaceIds[0])).map((h) => h.pageId), live.filter((id) => all.find((p) => p.id === id)!.spaceId === spaceIds[0]), '한 공간의 검색');
      same((await labels.findPages('분기', u, 100)).map((h) => h.pageId), live, '라벨');
      same(await access.readableAmong(all.map((p) => p.id), u), live, '알림 제목');
      same((await trash.listPages(u, 100)).map((p) => p.id), restorable, '휴지통');
    }
    expect(hiddenSomewhere).toBeGreaterThan(5); // 아무것도 가려지지 않은 트리로 통과하지 않게
  });
});

describe('질의에서 거른다 (FR-2603)', () => {
  let owner: SessionUser;
  let editor: SessionUser;
  let spaceId: string;
  beforeEach(async () => {
    owner = await person(db, 'owner');
    editor = await person(db, 'editor');
    spaceId = (await spaces.create({ name: '팀', kind: 'team', categoryId: null, description: '' }, owner)).id;
    await spaces.addMember(spaceId, { username: 'editor', role: 'editor' }, owner);
  });

  it('**`limit`보다 적게 오지 않는다** — 가려진 것이 가장 최근이어도 보이는 것으로 채운다', async () => {
    const at = (i: number) => ({ searchText: '매뉴얼', updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)), deletedAt: null as Date | null });
    const visible: string[] = [];
    for (let i = 0; i < 3; i++) visible.unshift(await barePage(db, spaceId, owner, `보임 ${i}`, null, at(i)));
    const top = await barePage(db, spaceId, owner, '비밀', null, at(10));
    await barePage(db, spaceId, owner, '비밀의 하위', top, at(11));
    await restrict(db, top, 'view', owner, { edit: [owner] });
    for (const id of [...visible, top]) await labels.attach(id, '분기', owner);
    expect((await search.search(editor, '매뉴얼', 3)).map((h) => h.pageId)).toEqual(visible);
    expect((await labels.findPages('분기', editor, 3)).map((h) => h.pageId)).toEqual(visible);
    await db.execute(sql`UPDATE pages SET deleted_at = updated_at`);
    expect((await trash.listPages(editor, 3)).map((p) => p.id)).toEqual(visible);
  });

  it('휴지통에는 되살릴 수 없는 것도 나오지 않는다 — 편집 제한에 걸린 사람에게', async () => {
    const id = await barePage(db, spaceId, owner, '지운 글', null, { deletedAt: new Date() });
    await restrict(db, id, 'edit', owner, { edit: [owner] });
    expect([await trash.listPages(editor, 10), (await trash.listPages(owner, 10)).length]).toEqual([[], 1]);
    await restrict(db, id, 'edit', owner, { edit: [owner, editor] });
    expect(await trash.listPages(editor, 10)).toHaveLength(1);
  });

  it('고리가 있는 데이터에서도 끝난다. 지운 공간의 제한이 남을 가리지 않는다', async () => {
    const a = await barePage(db, spaceId, owner, 'a');
    const b = await barePage(db, spaceId, owner, 'b', a);
    await db.execute(sql`UPDATE pages SET parent_id = ${b} WHERE id = ${a}`);
    await restrict(db, a, 'view', owner, { edit: [owner] });
    expect(await pagesSvc.tree(spaceId, editor)).toEqual([]);
    await db.update(spacesTable).set({ deletedAt: new Date() });
    expect(await search.search(editor, 'a', 10)).toEqual([]);
  });

  it('**가려진 것은 한 번만 구해 해시로 견준다** — 줄마다 다시 훑는 모양이 되면 느려진다 (NFR-260)', async () => {
    const { rows } = await db.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN SELECT p.id FROM pages p WHERE ${notHidden(editor, sql`p.id`)}`);
    expect(rows.map((r) => r['QUERY PLAN']).join('\n')).toMatch(/hashed SubPlan/);
    // 관리자는 조각이 비어 있다
    const admin = await db.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN SELECT p.id FROM pages p WHERE ${notHidden({ id: owner.id, role: 'admin' }, sql`p.id`)}`);
    expect(admin.rows.map((r) => r['QUERY PLAN']).join('\n')).not.toMatch(/SubPlan/);
    // 읽을 수 있는 스페이스도 조인으로 풀리지 않는다
    const space = await db.execute<{ 'QUERY PLAN': string }>(sql`EXPLAIN SELECT p.id FROM pages p WHERE ${spaceReadable(editor, sql`p.space_id`)}`);
    const plan = space.rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(plan).toMatch(/hashed SubPlan/);
    expect(plan).not.toMatch(/Join|Nested Loop/);
  });
});
