import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DELEGABLE_ACTIONS, DELEGATION, PAGE_RESTRICTIONS, ROLES, SPACE_KINDS, SPACE_MEMBER_ROLES, SPACE_STATUSES, USER_STATUSES } from '@workfluence/shared';
import { closeTestDb, openTestDb, resetTables, type TestDb } from '../test/db';

/**
 * `0006_constraints`가 실제로 거는지 본다 (FR-627).
 *
 * **코드를 안 거치고 들어오는 값**을 막으려고 넣은 제약이므로, 테스트도 서비스가 아니라
 * SQL로 직접 넣어 본다. 서비스를 거치면 zod가 먼저 막아 제약이 있는지 알 수 없다.
 */

let db: TestDb;

beforeAll(async () => {
  ({ db } = await openTestDb());
});
afterAll(closeTestDb);
beforeEach(() => resetTables(db));

const rejected = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(() => null).catch((x: unknown) => x);
  expect(e, '거부돼야 한다').not.toBeNull();
  return inspect(e, { depth: 6 });
};

/** `users_login_method_chk`(기존 제약)가 로그인 수단 하나를 요구하므로 해시 자리를 채운다 */
async function makeUser(role = 'member', status = 'active'): Promise<void> {
  await db.execute(
    sql`INSERT INTO users (username, display_name, role, status, password_hash)
        VALUES ('u1', '사용자', ${role}, ${status}, '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA')`,
  );
}

describe('값 집합 제약 (0006)', () => {
  it('users.role은 상수 목록 밖의 값을 거부한다', async () => {
    expect(await rejected(makeUser('superuser'))).toMatch(/users_role_chk/);
  });

  it('users.status도 마찬가지다', async () => {
    expect(await rejected(makeUser('member', 'deleted'))).toMatch(/users_status_chk/);
  });

  it('**대소문자가 다른 값도 거부한다** — 조용히 살아 있으면 판정이 엉뚱해진다', async () => {
    expect(await rejected(makeUser('Member'))).toMatch(/users_role_chk/);
  });

  it('상수 목록에 있는 값은 전부 들어간다 — 제약이 코드보다 좁으면 기동이 깨진다', async () => {
    for (const role of ROLES) {
      for (const status of USER_STATUSES) {
        await resetTables(db);
        await makeUser(role, status);
      }
    }
    expect(ROLES.length * USER_STATUSES.length).toBe(9);
  });

  it('spaces.kind·status와 space_members.role도 같은 방식으로 걸린다', async () => {
    await makeUser('root');
    const uid = (await db.execute<{ id: string }>(sql`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const mk = (kind: string, status: string) =>
      db.execute(sql`INSERT INTO spaces (key, name, kind, status, created_by) VALUES ('K1', '스페이스', ${kind}, ${status}, ${uid})`);

    expect(await rejected(mk('shared', 'active'))).toMatch(/spaces_kind_chk/);
    expect(await rejected(mk('team', 'archived'))).toMatch(/spaces_status_chk/);

    await mk('team', 'active');
    const sid = (await db.execute<{ id: string }>(sql`SELECT id FROM spaces LIMIT 1`)).rows[0].id;
    expect(
      await rejected(db.execute(sql`INSERT INTO space_members (space_id, user_id, role) VALUES (${sid}, ${uid}, 'admin')`)),
    ).toMatch(/space_members_role_chk/);

    // 정본 목록은 전부 통과해야 한다
    expect(SPACE_KINDS.length + SPACE_STATUSES.length + SPACE_MEMBER_ROLES.length).toBe(7);
  });
});

describe('page_versions는 고쳐 쓰지 않는다 (0006)', () => {
  async function onePage(): Promise<{ pageId: string }> {
    await makeUser('root');
    const uid = (await db.execute<{ id: string }>(sql`SELECT id FROM users LIMIT 1`)).rows[0].id;
    await db.execute(sql`INSERT INTO spaces (key, name, kind, status, created_by) VALUES ('K2', '스페이스', 'team', 'active', ${uid})`);
    const sid = (await db.execute<{ id: string }>(sql`SELECT id FROM spaces LIMIT 1`)).rows[0].id;
    await db.execute(
      sql`INSERT INTO pages (space_id, title, current_version_no, created_by, updated_by) VALUES (${sid}, '문서', 1, ${uid}, ${uid})`,
    );
    const pid = (await db.execute<{ id: string }>(sql`SELECT id FROM pages LIMIT 1`)).rows[0].id;
    await db.execute(
      sql`INSERT INTO page_versions (page_id, version_no, title, content_json, created_by)
          VALUES (${pid}, 1, '문서', '{"type":"doc","content":[]}'::jsonb, ${uid})`,
    );
    return { pageId: pid };
  }

  it('UPDATE는 막는다 — 저장된 버전의 내용이 나중에 달라지면 이력이 아니다', async () => {
    await onePage();
    const msg = await rejected(db.execute(sql`UPDATE page_versions SET title = '바꿔치기'`));
    expect(msg).toMatch(/고쳐 쓰지 않는다/);
    const rows = await db.execute<{ title: string }>(sql`SELECT title FROM page_versions`);
    expect(rows.rows[0].title).toBe('문서');
  });

  it('**DELETE는 막지 않는다** — `pnpm trash:purge`가 실제로 하는 순서대로 지워 본다', async () => {
    const { pageId } = await onePage();
    // FK가 CASCADE가 아니므로 정리 명령은 버전을 **먼저** 지운다 (scripts/trash-purge.ts).
    // 여기서 DELETE를 막았다면 보존 기간이 지난 데이터를 영원히 못 지운다
    await db.execute(sql`DELETE FROM page_versions WHERE page_id = ${pageId}`);
    await db.execute(sql`DELETE FROM pages WHERE id = ${pageId}`);
    const left = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM page_versions`);
    expect(left.rows[0].n).toBe(0);
  });
});

describe('페이지 제한 (0018 — P23 C.1)', () => {
  async function restricted(): Promise<{ uid: string; pid: string }> {
    await makeUser();
    const uid = (await db.execute<{ id: string }>(sql`SELECT id FROM users LIMIT 1`)).rows[0].id;
    const sid = (await db.execute<{ id: string }>(sql`INSERT INTO spaces (key, name, kind, status, created_by) VALUES ('K3', '스페이스', 'team', 'active', ${uid}) RETURNING id`)).rows[0].id;
    const pid = (await db.execute<{ id: string }>(sql`INSERT INTO pages (space_id, title, created_by, updated_by) VALUES (${sid}, '문서', ${uid}, ${uid}) RETURNING id`)).rows[0].id;
    return { uid, pid };
  }
  const line = (pid: string, uid: string) => db.execute(sql`INSERT INTO page_restrictions (page_id, user_id, can_edit, added_by) VALUES (${pid}, ${uid}, true, ${uid})`);

  it('이미 있던 페이지는 제한 없음이고, 단계는 코드의 목록과 같은 셋만 받는다', async () => {
    const { pid } = await restricted();
    expect((await db.execute<{ r: string }>(sql`SELECT restriction AS r FROM pages`)).rows[0].r).toBe('none');
    for (const r of PAGE_RESTRICTIONS) await db.execute(sql`UPDATE pages SET restriction = ${r} WHERE id = ${pid}`);
    expect(await rejected(db.execute(sql`UPDATE pages SET restriction = 'read' WHERE id = ${pid}`))).toMatch(/pages_restriction_chk/);
    const def = (await db.execute<{ def: string }>(sql`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'pages_restriction_chk'`)).rows[0].def;
    expect([...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]).sort()).toEqual([...PAGE_RESTRICTIONS].sort());
  });

  it('한 페이지에 같은 사람은 한 줄이고, 없는 사람은 넣지 못한다', async () => {
    const { uid, pid } = await restricted();
    await line(pid, uid);
    expect(await rejected(line(pid, uid))).toMatch(/page_restrictions_pkey/);
    expect(await rejected(db.execute(sql`INSERT INTO page_restrictions (page_id, user_id, can_edit, added_by) VALUES (${pid}, gen_random_uuid(), true, ${uid})`))).toMatch(/page_restrictions_user_id_fkey/);
  });

  it('**페이지를 물리 삭제하면 목록도 함께 사라진다** — 휴지통 정리(`pnpm trash:purge`)가 막히지 않는다', async () => {
    const { uid, pid } = await restricted();
    await line(pid, uid);
    await db.execute(sql`DELETE FROM pages WHERE id = ${pid}`);
    expect((await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM page_restrictions`)).rows[0].n).toBe(0);
  });
});

describe('위임할 수 있는 행위 — 코드의 목록과 DB의 CHECK (P11 코드 리뷰 5)', () => {
  it('**마이그레이션의 CHECK가 `DELEGABLE_ACTIONS`와 같은 목록이다** — 행위를 더하고 CHECK를 잊으면 위임이 날것의 500이 된다 (`0010_ops` → `0012_grants`)', async () => {
    // 마이그레이션은 손으로 쓴 SQL이라 코드의 목록을 읽을 수 없다(보류 17). 둘이 같은지는 여기서만 본다
    const r = await db.execute<{ def: string }>(
      sql`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'users_grants_known_chk'`,
    );
    expect(r.rows).toHaveLength(1);
    const inCheck = [...r.rows[0].def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]).sort();
    expect(inCheck).toEqual([...DELEGABLE_ACTIONS].sort());
  });

  it('**받는 역할 — 규칙표(`DELEGATION`)의 holder만 그 위임을 가진다** — 다른 역할의 행에 적으면 DB가 받지 않는다 (P15 NFR-151)', async () => {
    let n = 0;
    for (const action of DELEGABLE_ACTIONS) {
      for (const role of ['root', 'admin', 'member'] as const) {
        n += 1;
        const attempt = db.execute(
          sql`INSERT INTO users (username, display_name, password_hash, role, status, grants) VALUES (${`grant${n}`}, ${`위임 ${n}`}, 'x', ${role}, 'active', ARRAY[${action}]::text[])`,
        );
        // 거절은 **이 제약 때문**이어야 한다 — 어떤 오류든 통과하면 오타나 다른 제약으로 실패해도 초록이다(병합 전 자체 점검 8)
        if (DELEGATION[action].holder === role) await expect(attempt, `${action} → ${role}`).resolves.toBeDefined();
        else expect(await rejected(attempt), `${action} → ${role}`).toMatch(/users_grants_holder_chk/);
      }
    }
  });
});

describe('이미 중지된 공간 — 0012가 건 사람을 지금의 사실로 채운다 (P15 D.2)', () => {
  /** 마이그레이션 파일의 채우기 문장을 **그대로** 읽는다 — 시험에 SQL을 다시 적으면 둘이 달라져도 모른다(T-069) */
  function backfillStatement(): string {
    const file = readFileSync(resolve(__dirname, '../../drizzle/0012_grants.sql'), 'utf8');
    const start = file.indexOf('UPDATE spaces s SET suspended_by_owner');
    expect(start, '0012에 채우기 문장이 있다').toBeGreaterThan(-1);
    return file.slice(start, file.indexOf(';', start) + 1);
  }

  it('**건 사람이 만든 사람이거나 Crew의 owner면 주인, 아니거나 모르면 관리자가 건 것** — 활성인 공간은 건드리지 않는다', async () => {
    const id = async (username: string, role = 'member') =>
      (
        await db.execute<{ id: string }>(
          sql`INSERT INTO users (username, display_name, password_hash, role, status) VALUES (${username}, ${username}, 'x', ${role}, 'active') RETURNING id`,
        )
      ).rows[0].id;
    const maker = await id('maker');
    const crewOwner = await id('crew-owner');
    const editor = await id('editor');
    const boss = await id('boss', 'admin');
    const space = async (key: string, kind: string, status: string, suspendedBy: string | null) =>
      (
        await db.execute<{ id: string }>(
          sql`INSERT INTO spaces (key, name, kind, status, description, created_by, suspended_by, suspended_by_owner)
              VALUES (${key}, ${key}, ${kind}, ${status}, '', ${maker}, ${suspendedBy}, ${status === 'active'})
              RETURNING id`,
        )
      ).rows[0].id;
    const byMaker = await space('WFBYMAKR', 'team', 'suspended', maker);
    const byCrewOwner = await space('WFBYCROW', 'team', 'suspended', crewOwner);
    const byEditor = await space('WFBYEDIT', 'team', 'suspended', editor);
    const byAdmin = await space('WFBYADMN', 'personal', 'suspended', boss);
    const unknown = await space('WFBYNULL', 'personal', 'suspended', null);
    // 활성 공간의 값은 뜻이 없다 — 채우기가 건드리지 않는지 보려고 일부러 참으로 둔다
    const active = await space('WFACTIVE', 'team', 'active', null);
    for (const [sp, user, role] of [
      [byCrewOwner, crewOwner, 'owner'],
      [byEditor, editor, 'editor'],
    ] as const) {
      await db.execute(sql`INSERT INTO space_members (space_id, user_id, role, added_by) VALUES (${sp}, ${user}, ${role}, ${maker})`);
    }

    await db.execute(sql.raw(backfillStatement()));

    const rows = await db.execute<{ id: string; suspended_by_owner: boolean }>(sql`SELECT id, suspended_by_owner FROM spaces`);
    const got = new Map(rows.rows.map((r) => [r.id, r.suspended_by_owner]));
    expect([byMaker, byCrewOwner, byEditor, byAdmin, unknown, active].map((x) => got.get(x))).toEqual([true, true, false, false, false, true]);
  });
});

