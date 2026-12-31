import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectExport } from '../import/inspect-export';
import { exportFiles, type ExportSpec } from '../import/sample/synthetic-export';
import { writeZip, type ZipFile } from '../import/sample/zip-write';
import { confluenceInspect } from './confluence-inspect';

/** 명령 하나를 실제 ZIP 파일로 끝까지 (P26 FR-2900) */
describe('confluence-inspect', () => {
  let dir: string;
  beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), 'wf-inspect-'))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const file = (name: string, files: ZipFile[]): string => {
    const p = join(dir, name);
    writeFileSync(p, writeZip(files));
    return p;
  };
  const run = async (...args: string[]) => {
    const log: string[] = [];
    const error: string[] = [];
    const code = await confluenceInspect(args, { log: (l) => log.push(l), error: (l) => error.push(l) });
    return { code, log: log.join('\n'), error: error.join('\n') };
  };
  const SPEC: ExportSpec = {
    contents: [{ id: 11, title: '비밀제목', body: '<p>가</p>', restrictions: [{ type: 'View', subjects: [{ group: 'g' }] }] }, { id: 12, parent: 11 }],
    attachments: [{ id: 13, page: 11, name: 'a.png' }],
  };

  it('화면의 수와 같으면 0, 다르면 2', async () => {
    const zip = file('ok.zip', exportFiles(SPEC));
    const same = await run(zip, '--restricted', '1', '--pages', '11, 12');
    expect(same.code).toBe(0);
    expect(same.log).toContain('11: 보기 제한(사람 0 · 그룹 1)');
    expect(same.log).toContain('12: 위에서 물려받은 보기 제한');
    expect(same.log).toContain('createdByBuildNumber=8804');
    expect(same.log + same.error).not.toContain('비밀제목');
    expect((await run(zip, '--restricted', '2')).code).toBe(2);
  });

  it('--out은 새 파일에만 적는다', async () => {
    const zip = file('out.zip', exportFiles(SPEC));
    const out = join(dir, 'r.txt');
    const first = await run(zip, '--out', out);
    expect(first).toMatchObject({ code: 0, log: '' });
    expect(readFileSync(out, 'utf8')).toMatch(/^\uFEFFConfluence 공간 내보내기/);
    if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600);
    const again = await run(zip, '--out', out);
    expect(again.code).toBe(1);
    expect(again.error).toContain('이미 있다');
    expect((await run(zip, '--out', join(dir, 'no', 'r.txt'))).error).toContain('ENOENT');
  });

  it.each([[[]], [['a.zip', 'b.zip']], [['a.zip', '--nope']], [['a.zip', '--restricted', '셋']], [['a.zip', '--pages', '1,제목']], [['a.zip', '--max-gb', '0']]])('잘못 부르면 쓰는 법을 말한다 — %j', async (args) => {
    const r = await run(...args);
    expect(r.code).toBe(1);
    expect(r.error).toContain('쓰는 법');
  });

  it.each<[string, () => string, RegExp]>([
    ['파일이 없다', () => join(dir, 'none.zip'), /파일이 없다/],
    ['폴더다', () => dir, /폴더다|ZIP을 읽을 수 없다/],
    ['ZIP이 아니다', () => (writeFileSync(join(dir, 'x.zip'), 'hello'), join(dir, 'x.zip')), /ZIP을 읽을 수 없다/],
    ['HTML 내보내기다', () => file('html.zip', [{ name: 'space/index.html', data: '<html/>' }]), /entities\.xml이 없다/],
    ['이름이 둘이다', () => file('dup.zip', [{ name: 'entities.xml', data: 'a' }, { name: 'entities.xml', data: 'b' }]), /둘이다/],
    ['경로를 빠져나가는 이름', () => file('trav.zip', [...exportFiles(SPEC), { name: '../../비밀제목', data: 'x' }]), /ZIP을 읽을 수 없다/],
    ['XML이 잘렸다', () => file('cut.zip', [{ name: 'entities.xml', data: '<hibernate-generic><object class="Page">' }]), /끝까지 있지 않다/],
    ['UTF-8이 아니다', () => file('enc.zip', [{ name: 'entities.xml', data: Buffer.from([0x3c, 0x61, 0xff, 0xfe]) }]), /UTF-8/],
    ['UTF-8이 가운데서 끊겼다', () => file('enc2.zip', [{ name: 'entities.xml', data: Buffer.from([0x3c, 0xea]) }]), /UTF-8/],
  ])('%s → 1과 까닭', async (_n, path, want) => {
    const r = await run(path());
    expect(r.code).toBe(1);
    expect(r.log).toBe('');
    expect(r.error).toMatch(want);
    expect(r.error).not.toContain('비밀제목');
  });

  it('ZIP이 가운데서 잘렸거나 내용이 상했으면 멈춘다', async () => {
    const good = writeZip(exportFiles(SPEC));
    writeFileSync(join(dir, 'half.zip'), good.subarray(0, good.length / 2));
    expect((await run(join(dir, 'half.zip'))).code).toBe(1);
    const bad = Buffer.from(good);
    bad.fill(0xff, 60, 90);
    writeFileSync(join(dir, 'bad.zip'), bad);
    expect((await run(join(dir, 'bad.zip'))).code).toBe(1);
  });

  it('풀린 크기가 상한을 넘으면 멈춘다 — 압축 폭탄', async () => {
    const zip = file('bomb.zip', [{ name: 'entities.xml', data: `<hibernate-generic>${' '.repeat(3_000_000)}</hibernate-generic>` }]);
    await expect(inspectExport(zip, { maxXmlBytes: 1_000_000 })).rejects.toThrow(/상한/);
  });

  it('설명 파일이 없어도 센다', async () => {
    const r = await run(file('nodesc.zip', exportFiles({ ...SPEC, descriptor: null })));
    expect(r.code).toBe(2);
    expect(r.log).toContain('종류를 읽지 못했다');
  });
});
