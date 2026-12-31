import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ExportFormatError } from '../import/domain/entities';
import { renderReport } from '../import/domain/report';
import { inspectExport } from '../import/inspect-export';

export type InspectOutput = { log: (line: string) => void; error: (line: string) => void };

const USAGE = [
  '쓰는 법: confluence-inspect <내보내기.zip> [--out 결과.txt] [--restricted 수] [--pages 번호,번호] [--max-gb 수]',
  '  --out         결과를 새 파일에 적는다(있는 파일은 덮지 않는다). 없으면 화면에 적는다',
  '  --restricted  Confluence의 공간 도구 > 권한 > "제한된 페이지"에 보이는 페이지 수 — 파일의 수와 견준다',
  '  --pages       제한이 걸린 줄 아는 페이지의 번호(페이지 정보 화면 주소의 pageId) — 그 쪽의 제한이 파일에 있는지 답한다',
  '  --max-gb      entities.xml의 풀린 크기 상한(기본 4)',
].join('\n');

/**
 * Confluence 공간 내보내기에서 **건수만** 센다 (P26_설계서_Import FR-2900). 업무 문서를 우리 쪽에 넘기지 않고 모양만 알아내려는 것이라
 * 결과에 제목·사람·그룹·본문·파일 이름이 없다. 읽기만 하고 네트워크·DB를 쓰지 않는다.
 *
 * 돌려주는 값: 0 볼 것이 없다 · 2 셌지만 사람이 볼 것이 있다(★) · 1 읽지 못했다
 */
export async function confluenceInspect(args: string[], out: InspectOutput = { log: (l) => process.stdout.write(l + '\n'), error: (l) => process.stderr.write(l + '\n') }): Promise<number> {
  let path: string;
  let values: { out?: string; restricted?: string; pages?: string; 'max-gb'?: string };
  try {
    const parsed = parseArgs({ args, allowPositionals: true, options: { out: { type: 'string' }, restricted: { type: 'string' }, pages: { type: 'string' }, 'max-gb': { type: 'string' } } });
    values = parsed.values;
    if (parsed.positionals.length !== 1) throw new Error('usage');
    path = parsed.positionals[0]!;
  } catch {
    out.error(USAGE);
    return 1;
  }
  const pages = values.pages?.split(',').map((s) => s.trim()).filter(Boolean);
  const whole = (v: string | undefined): boolean => v === undefined || /^\d{1,7}$/.test(v);
  if (!whole(values.restricted) || !whole(values['max-gb']) || values['max-gb'] === '0' || pages?.some((id) => !/^\d{1,20}$/.test(id))) {
    out.error(`수와 번호는 숫자로만 적는다\n${USAGE}`);
    return 1;
  }
  const opts = { restricted: values.restricted === undefined ? undefined : Number(values.restricted), pages };
  try {
    const result = await inspectExport(path, {
      maxXmlBytes: values['max-gb'] ? Number(values['max-gb']) * 1024 ** 3 : undefined,
      onPass: (n) => out.error(`읽는 중 ${n}/2 …`),
    });
    const text = renderReport(result, opts);
    if (values.out) {
      // 머리의 표시는 Windows 메모장이 UTF-8로 읽게 한다
      writeFileSync(values.out, '\uFEFF' + text, { flag: 'wx', mode: 0o600 });
      out.error('결과를 적었다 — 열어서 훑어본 뒤 보낸다');
    } else out.log(text);
    return result.needsLook(opts) ? 2 : 0;
  } catch (e) {
    if (e instanceof ExportFormatError) out.error(`멈췄다: ${e.message}`);
    else if ((e as { code?: unknown }).code === 'EEXIST') out.error('멈췄다: --out의 파일이 이미 있다 — 덮지 않는다. 다른 이름을 적는다');
    else out.error(`멈췄다: ${String((e as { code?: unknown }).code ?? (e as Error).name)}`);
    return 1;
  }
}

/** 앱 이미지 안과 전달용 한 파일(`pnpm confluence:bundle`)의 입구다. 개발은 `pnpm confluence:inspect`가 같은 함수를 부른다 */
if (require.main === module) {
  void confluenceInspect(process.argv.slice(2)).then((code) => (process.exitCode = code));
}
