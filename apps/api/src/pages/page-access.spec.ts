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
   * 페이지를 **여럿** 내주는 질의도 창구다 — `pages`를 읽는 파일은 모두 여기 적고, 목록을 내주면 `notHidden`을 쓴다. 새 목록이 제한을 빠뜨리면 오류 없이
   * 새므로 파일이 늘면 여기서 멈추게 한다
   */
  it('**`pages`를 읽는 파일은 정한 곳뿐이고, 목록을 내주는 곳은 가려진 페이지를 뺀다** (FR-2603)', () => {
    const reads = sources().filter(({ code }) => /\b(?:FROM|JOIN) pages\b|\.from\(pages\)|[jJ]oin\(pages,|query\.pages\./.test(code));
    const hides = (code: string) => /notHidden\(/.test(code);
    expect(Object.fromEntries(reads.map(({ file, code }) => [file, hides(code) ? '거른다' : '목록이 아니다']))).toEqual({
      'pages/hidden-pages.ts': '거른다',
      'pages/page-access.service.ts': '거른다',
      'pages/pages.service.ts': '거른다',
      'search/search.service.ts': '거른다',
      'labels/labels.service.ts': '거른다',
      'trash/trash.service.ts': '거른다',
      // 알림의 제목은 `readableAmong`이 거른다
      'notifications/notifications.service.ts': '목록이 아니다',
      // 이미 판정한 페이지의 제목·저장할 정본, 빠진 사람의 제한 줄
      'comments/comments.usecases.ts': '목록이 아니다',
      'pages/collab/collab.gateway.ts': '목록이 아니다',
      'spaces/spaces.service.ts': '목록이 아니다',
      // 사람에게 내주지 않는다 — 명령줄
      'pages/reindex.ts': '목록이 아니다',
      'cli/trash-purge.ts': '목록이 아니다',
    });
  });
});
