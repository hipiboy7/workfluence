import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **페이지의 판정을 건너뛰는 길이 없는가** (P23_설계서_Restrict D.1). 소스를 읽는다 — 스페이스의 판정만 보고 페이지를 내주는 줄은 오류 없이 제한을
 * 새게 하므로 사람 눈에 맡기지 않는다. 새로 걸리면 `PageAccessService`로 바꾸고, 정말 스페이스를 묻는 것이면 아래 목록에 까닭과 함께 더한다
 */

const SRC = resolve(__dirname, '..');

/** 시험이 아닌 소스 — 주석 줄은 뺀다(주석이 옛 이름을 말할 수 있다) */
function sources(): { file: string; code: string }[] {
  return (readdirSync(SRC, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.startsWith('test/'))
    .map((f) => ({
      file: relative(SRC, join(SRC, f)),
      code: readFileSync(join(SRC, f), 'utf8')
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\/?\*)/.test(l))
        .join('\n'),
    }));
}

/** 파일마다 걸린 것 — 줄 번호가 아니라 부른 모양으로 적는다 */
function matches(re: RegExp, skip: (file: string) => boolean = () => false): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { file, code } of sources()) {
    if (skip(file)) continue;
    const found = [...code.matchAll(re)].map((m) => `${m[1]}(${m[2].trim()})`);
    if (found.length) out[file] = found;
  }
  return out;
}

/**
 * 메서드(또는 파일의 함수)마다 `pages`를 읽는 질의의 수와 그 가운데 `notHidden`으로 거르는 수. 들여쓰기 둘까지의 줄이 메서드의 머리다 — 이 저장소의
 * 모양이고, 머리를 놓치면 앞 메서드의 수가 늘어 아래 표와 어긋난다
 */
function pageReads(code: string): Record<string, string> {
  const out: Record<string, string> = {};
  const heads = [...code.matchAll(/^(?:(?:export )?(?:async )?function (\w+)|(?:export )?const (\w+)\b| {2}(?:(?:private|protected|public|static|async) )*(?!if\b|for\b|while\b|switch\b|return\b|catch\b)(\w+)(?:<[^>]*>)?\()/gm)];
  const bounds = [{ name: '(머리)', at: 0 }, ...heads.map((m) => ({ name: m[1] ?? m[2] ?? m[3], at: m.index }))];
  bounds.forEach(({ name, at }, i) => {
    const body = code.slice(at, bounds[i + 1]?.at);
    const reads = body.match(/\b(?:FROM|JOIN) (?:pages\b|\$\{pages\})|\.from\(pages\)|[jJ]oin\(pages,|query\.pages\./g)?.length ?? 0;
    if (!reads) return;
    const hides = body.match(/\bnotHidden\(/g)?.length ?? 0;
    out[name] = `${reads} — ${hides === 0 ? '거르지 않는다' : hides === reads ? '거른다' : `${hides} 거른다`}`;
  });
  return out;
}

/** 거르지 않는 것은 모두 까닭이 있다 — 페이지 하나를 판정했거나 판정하는 중이거나, 사람에게 내주지 않는다 */
const PAGE_READS: Record<string, Record<string, string>> = {
  // 조각 자신 — 하나는 이름을 정의하는 줄이다
  'pages/hidden-pages.ts': { notHidden: '2 — 1 거른다' },
  'pages/page-access.service.ts': {
    readableAmong: '1 — 거른다',
    // 판정에 쓰는 것과 잠그는 것
    find: '1 — 거르지 않는다',
    locked: '1 — 거르지 않는다',
    chain: '2 — 거르지 않는다',
    readersAmong: '1 — 거르지 않는다',
    // 편집 연결을 다시 볼 id — 사람에게 내주지 않는다
    withDescendants: '2 — 거르지 않는다',
  },
  'pages/pages.service.ts': {
    tree: '1 — 거른다',
    move: '1 — 거른다',
    softDelete: '1 — 거른다',
    // 깊이는 모두로 재고, 까닭을 말할 때만 보이는 것으로 다시 잰다
    subtreeHeight: '1 — 거른다',
    // 맨 뒤의 자리 값 하나 (D.4-10)
    create: '1 — 거르지 않는다',
    // 이미 판정한 페이지 하나
    authorship: '1 — 거르지 않는다',
    update: '1 — 거르지 않는다',
    saveCollabVersion: '1 — 거르지 않는다',
    restoreVersion: '1 — 거르지 않는다',
    assertParent: '1 — 거르지 않는다',
  },
  'search/search.service.ts': { search: '1 — 거른다' },
  'labels/labels.service.ts': { findPages: '1 — 거른다' },
  'trash/trash.service.ts': {
    listPages: '1 — 거른다',
    // 부모가 살아 있는가와 맨 뒤의 자리, 단수
    restorePage: '2 — 거르지 않는다',
    depthOf: '1 — 거르지 않는다',
  },
  // 알림의 제목은 `readableAmong`이 거른다
  'notifications/notifications.service.ts': { list: '1 — 거르지 않는다' },
  // 이미 판정한 페이지의 제목·저장할 정본, 빠진 사람의 제한 줄
  'comments/comments.usecases.ts': { create: '1 — 거르지 않는다' },
  'pages/collab/collab.gateway.ts': { runSave: '1 — 거르지 않는다', setTitle: '1 — 거르지 않는다' },
  'spaces/spaces.service.ts': { removeMember: '1 — 거르지 않는다' },
  // 명령줄
  'pages/reindex.ts': { REINDEX_SELECT_SQL: '1 — 거르지 않는다' },
  'cli/trash-purge.ts': { trashPurge: '3 — 거르지 않는다' },
};

describe('페이지의 판정은 창구 하나다 (P23 D.1)', () => {
  it('**스페이스 id로 판정하는 줄은 정한 곳뿐이다** — 받는 이름이 무엇이든', () => {
    // `spaces/`는 스페이스 자신을 다룬다
    expect(matches(/(\w+[?!]?\.(?:context|assertWrite))\(\s*([^,)]*spaceId[^,)]*)/gi, (f) => f.startsWith('spaces/'))).toEqual({
      // 창구 자신
      'pages/page-access.service.ts': ['spaces.context(spaceId)'],
      // 트리(스페이스를 읽을 수 있는가)와 만들기(아직 페이지가 없다 — 잠그기 전과 뒤). 만들기의 부모는 창구가 본다
      'pages/pages.service.ts': ['spaces.context(spaceId)', 'spaces.assertWrite(dto.spaceId)', 'spaces.assertWrite(dto.spaceId)'],
    });
  });

  it('스페이스의 판정 함수를 직접 부르는 곳도 정한 곳뿐이다', () => {
    expect(Object.fromEntries(Object.entries(matches(/\b(spaceAccess)\((\s*)/g)).map(([f, m]) => [f, m.length]))).toEqual({
      'spaces/spaces.service.ts': 3,
    });
  });

  /**
   * 페이지를 **여럿** 내주는 질의도 창구다 — 목록을 내주면 `notHidden`을 쓴다. 새 목록이 제한을 빠뜨리면 오류 없이 새므로 **메서드마다 질의의 수까지** 적어
   * 둔다: 거르는 메서드가 있는 파일에 거르지 않는 질의를 더해도, 이미 읽는 메서드에 질의를 하나 더해도 여기서 멈춘다. 새로 걸리면 목록을 내주는지 보고,
   * 내주면 `notHidden`을 쓰고, 아니면 까닭이 있는 자리에 적는다
   */
  it('**`pages`를 읽는 메서드는 정한 곳뿐이고, 목록을 내주는 곳은 가려진 페이지를 뺀다** (FR-2603)', () => {
    expect(Object.fromEntries(sources().flatMap(({ file, code }) => (Object.keys(pageReads(code)).length ? [[file, pageReads(code)]] : [])))).toEqual(PAGE_READS);
  });

  it('**거르기를 하나 빼거나, 거르지 않는 질의를 더하면 잡힌다**', () => {
    const { code } = sources().find((s) => s.file === 'labels/labels.service.ts')!;
    const expected = PAGE_READS['labels/labels.service.ts'];
    expect(pageReads(code)).toEqual(expected);
    // 거르기를 뺀다
    expect(pageReads(code.replace(/AND \$\{notHidden\([^\n]*/, ''))).toEqual({ findPages: '1 — 거르지 않는다' });
    // 같은 메서드에 질의를 하나 더한다
    expect(pageReads(code.replace('const rows = await tx.execute', 'await tx.select().from(pages);\n    const rows = await tx.execute'))).toEqual({ findPages: '2 — 1 거른다' });
    // 새 메서드로 더한다 — 같은 파일의 다른 메서드가 거르는 것으로 지나가지 못한다
    const added = code.replace(/\n\}\n*$/, '\n\n  async recent(tx: Db) {\n    return tx.execute(sql`SELECT id FROM pages`);\n  }\n}\n');
    expect(pageReads(added)).toEqual({ ...expected, recent: '1 — 거르지 않는다' });
  });
});
