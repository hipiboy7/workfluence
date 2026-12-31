/**
 * pnpm confluence:bundle — 건수 세기 명령을 **파일 하나**로 묶는다 (P26_설계서_Import FR-2904).
 *
 * Confluence를 돌보는 쪽에는 이 저장소도 앱 이미지도 없다. 받는 쪽은 Node 24만 있으면 `node confluence-inspect.cjs <내보내기.zip>`로 돌린다.
 * 업무 문서로 돌리기 전에 먼저 해 볼 수 있게 합성 예시 ZIP과 그 결과를 함께 둔다.
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build } from 'esbuild';
import { RESTRICTION_CASES } from '../apps/api/src/import/sample/restriction-cases';
import { exportFiles } from '../apps/api/src/import/sample/synthetic-export';
import { writeZip } from '../apps/api/src/import/sample/zip-write';

const NOTICE_OF = ['saxes', 'xmlchars', 'yauzl', 'pend'];

async function main(): Promise<void> {
  const sha = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  const out = resolve(process.argv[2] ?? join('.local', 'release', `confluence-inspect-${sha}`));
  if (existsSync(out)) throw new Error(`이미 있다: ${out} — 다른 자리를 인자로 준다`);
  mkdirSync(out, { recursive: true });

  const tool = join(out, 'confluence-inspect.cjs');
  const result = await build({
    entryPoints: ['apps/api/src/cli/confluence-inspect.ts'],
    outfile: tool,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    charset: 'utf8',
    // 공유 꾸러미 전체를 끌어오면 zod까지 1.3MB가 든다 — 쓰는 것은 상수 둘뿐이다. 받는 쪽이 훑어볼 수 있는 크기로 둔다
    alias: { '@workfluence/shared': resolve('packages/shared/src/constants.ts') },
    legalComments: 'inline',
    metafile: true,
    banner: { js: `// workfluence confluence-inspect ${sha} — Apache-2.0. 읽기만 한다: 네트워크도 DB도 쓰지 않는다` },
  });
  // 묶음에 든 남의 코드가 아는 것뿐인지 본다 — 조용히 늘면 라이선스 표시가 빠진다
  const packages = new Set(Object.keys(result.metafile.inputs).flatMap((f) => /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1] ?? []));
  const unknown = [...packages].filter((p) => !NOTICE_OF.includes(p));
  if (unknown.length > 0) throw new Error(`묶음에 모르는 의존성이 들었다: ${unknown.join(', ')}`);

  const [linked, broken] = [RESTRICTION_CASES.find((c) => c.name.startsWith('하위와 그 하위'))!, RESTRICTION_CASES.find((c) => c.name === '누구인지 적히지 않은 줄')!];
  writeFileSync(join(out, 'sample-ok.zip'), writeZip(exportFiles(linked.spec)));
  writeFileSync(join(out, 'sample-broken.zip'), writeZip(exportFiles(broken.spec)));
  // 묶은 파일을 그대로 돌려 본다 — 소스가 되는 것과 묶음이 되는 것은 다르다
  for (const [zip, want] of [['sample-ok.zip', 0], ['sample-broken.zip', 2]] as const) {
    const r = spawnSync(process.execPath, [tool, join(out, zip)], { encoding: 'utf8' });
    if (r.status !== want) throw new Error(`묶은 명령이 ${zip}에서 ${r.status}로 끝났다(기대 ${want}): ${r.stderr}`);
  }
  // 원문을 함께 둔다 — 허용 라이선스도 저작권 표시와 조건문은 실어야 한다. saxes는 꾸러미에 원문이 없어 저장소에 받아 두었다
  const root = createRequire(resolve('apps/api/package.json'));
  const textOf = (name: string): string => {
    if (name === 'saxes') return readFileSync(resolve('scripts/notices/saxes-LICENSE.txt'), 'utf8');
    const from = name === 'yauzl' ? root : createRequire(root.resolve(name === 'pend' ? 'yauzl' : 'saxes'));
    return readFileSync(join(dirname(from.resolve(`${name}/package.json`)), 'LICENSE'), 'utf8');
  };
  writeFileSync(join(out, 'LICENSES.txt'), [...packages].sort().map((n) => `===== ${LICENSES[n]} =====\n\n${textOf(n).trim()}\n`).join('\n'));
  writeFileSync(join(out, 'README.txt'), '\uFEFF' + readme(sha, [...packages].sort()).replaceAll('\n', '\r\n'));
  console.log(`[confluence:bundle] ${out}`);
  console.log(`[confluence:bundle] confluence-inspect.cjs sha256 ${createHash('sha256').update(readFileSync(tool)).digest('hex')} · 남의 코드: ${[...packages].sort().join(', ')}`);
}

const readme = (sha: string, packages: string[]): string => `Confluence 내보내기 건수 세기 (${sha})

이 명령은 Confluence 공간 하나의 XML 내보내기(ZIP)를 읽어 "무엇이 몇 개 있나"만 셉니다.
제목, 사람, 그룹, 본문, 파일 이름은 결과에 적지 않습니다. 읽기만 하고, 네트워크를 쓰지 않습니다.
소스: https://github.com/hipiboy7/workfluence (apps/api/src/import)

[준비]
- Node.js 24 (24에서 확인했습니다. 설치하지 않고 압축만 푼 것도 됩니다)
- 공간 관리자 권한

[순서]
1. 시험: node confluence-inspect.cjs sample-ok.zip
   "제한 기록이 서로 이어진다"가 보이면 됩니다. (sample-ok.zip은 지어낸 파일입니다)
2. Confluence에서 공간 도구 > 권한 > "제한된 페이지"를 열어 페이지가 몇 개인지 적어 둡니다.
3. 공간 도구에서 그 공간을 "XML"로 내보냅니다. PDF와 HTML은 제한된 페이지가 말없이 빠지므로 쓰지 않습니다.
4. 셉니다 (아래의 5는 2번에서 적은 수로 바꿉니다):
   node confluence-inspect.cjs 내보내기.zip --restricted 5 --out result.txt
5. result.txt를 열어 훑어본 뒤 그 파일만 보냅니다. 내보내기 ZIP은 보내지 않습니다.
   매크로와 칸의 이름은 그대로 나옵니다. 사내에서 지은 이름이 있으면 지우고 보내면 됩니다.

[더 확실히 보려면]
제한이 걸린 페이지를 하나 알고 있으면 그 번호를 --pages 로 줍니다 (쉼표로 여럿).
번호는 페이지의 ... > 페이지 정보 를 열었을 때 주소의 pageId 입니다.
   node confluence-inspect.cjs 내보내기.zip --restricted 5 --pages 65541,65600 --out result.txt

[끝나는 값] 0 볼 것이 없음 / 2 셌지만 볼 것이 있음(★) / 1 읽지 못함

[라이선스] 이 파일은 Apache-2.0 입니다. 안에 든 것: ${packages.map((p) => LICENSES[p]).join(' · ')} — 원문은 LICENSES.txt
`;
const LICENSES: Record<string, string> = {
  saxes: 'saxes 6 (ISC)',
  xmlchars: 'xmlchars 2 (MIT)',
  yauzl: 'yauzl 3 (MIT)',
  pend: 'pend 1 (MIT)',
};

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
