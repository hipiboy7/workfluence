import { open, type Entry, type ZipFile } from 'yauzl';
import { ExportFormatError } from './domain/entities';

/** 풀린 크기의 상한 — 읽은 바이트로 센다(적힌 값은 `yauzl`이 실제와 견준다) */
export const DEFAULT_MAX_XML_BYTES = 4 * 1024 ** 3;
const MAX_ENTRIES = 2_000_000;
const MAX_DESCRIPTOR_BYTES = 64 * 1024;

export type ExportEntry = { name: string; bytes: number };

/**
 * 내보내기 ZIP을 **풀지 않고** 읽는다 (P26_설계서_Import E.3). 디스크에 아무것도 쓰지 않아 경로 조작·심볼릭 링크가 끼어들 자리가 없다.
 * 맨 위의 `entities.xml`과 `exportDescriptor.properties`만 내용을 읽고 나머지는 이름과 크기만 본다
 */
export class ExportZip {
  private constructor(
    private readonly zip: ZipFile,
    readonly entries: ExportEntry[],
    private readonly named: Map<string, Entry>,
  ) {}

  static open(path: string): Promise<ExportZip> {
    return new Promise((resolve, reject) => {
      open(path, { lazyEntries: true, autoClose: false }, (err, zip) => {
        if (err) {
          reject(zipError(err));
          return;
        }
        const entries: ExportEntry[] = [];
        const named = new Map<string, Entry>();
        const fail = (e: Error): void => {
          zip.close();
          reject(e);
        };
        zip.on('error', (e: Error) => fail(zipError(e)));
        zip.on('entry', (e: Entry) => {
          if (entries.length >= MAX_ENTRIES) return fail(new ExportFormatError('zip', `ZIP 안의 파일이 ${MAX_ENTRIES}개를 넘는다`));
          entries.push({ name: e.fileName, bytes: e.uncompressedSize });
          if (e.fileName === 'entities.xml' || e.fileName === 'exportDescriptor.properties') {
            // 같은 이름이 둘이면 무엇을 읽었는지 말할 수 없다
            if (named.has(e.fileName)) return fail(new ExportFormatError('zip', `ZIP 안에 ${e.fileName}이 둘이다`));
            named.set(e.fileName, e);
          }
          zip.readEntry();
        });
        zip.on('end', () => {
          if (!named.has('entities.xml')) return fail(new ExportFormatError('zip', 'ZIP의 맨 위에 entities.xml이 없다 — XML 내보내기가 맞는지 본다(HTML·PDF 내보내기에는 없다)'));
          resolve(new ExportZip(zip, entries, named));
        });
        zip.readEntry();
      });
    });
  }

  /** 글을 흘려 준다. 상한은 풀린 바이트다 */
  async read(name: 'entities.xml' | 'exportDescriptor.properties', onText: (s: string) => void, maxBytes: number): Promise<void> {
    const entry = this.named.get(name);
    if (!entry) return;
    const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => this.zip.openReadStream(entry, (e, s) => (e ? reject(zipError(e)) : resolve(s))));
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let bytes = 0;
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        bytes += chunk.length;
        if (bytes > maxBytes) throw new ExportFormatError('zip', `${name}이 상한(${Math.round(maxBytes / 1024 ** 2)}MB)을 넘는다 — 정상 파일이면 --max-gb로 올린다`);
        onText(decode(decoder, chunk));
      }
      onText(decode(decoder));
    } catch (e) {
      throw e instanceof ExportFormatError ? e : zipError(e);
    }
  }

  async descriptor(): Promise<string | null> {
    if (!this.named.has('exportDescriptor.properties')) return null;
    let text = '';
    await this.read('exportDescriptor.properties', (s) => void (text += s), MAX_DESCRIPTOR_BYTES);
    return text;
  }

  close(): void {
    this.zip.close();
  }
}

function decode(d: InstanceType<typeof TextDecoder>, chunk?: Buffer): string {
  try {
    return chunk ? d.decode(chunk, { stream: true }) : d.decode();
  } catch {
    throw new ExportFormatError('zip', '글자가 UTF-8이 아니다 — 파일이 상했거나 다른 도구가 고친 것이다');
  }
}

/** `yauzl`의 문장에는 ZIP 안의 파일 이름이 들어 있을 수 있다 — 파일 시스템 오류의 코드만 옮긴다 */
function zipError(e: unknown): ExportFormatError {
  const code = (e as { code?: unknown }).code;
  if (code === 'ENOENT') return new ExportFormatError('zip', '파일이 없다 — 경로를 다시 본다');
  if (code === 'EACCES' || code === 'EPERM') return new ExportFormatError('zip', '파일을 읽을 권한이 없다');
  if (code === 'EISDIR') return new ExportFormatError('zip', '폴더다 — 풀지 않은 ZIP 파일을 적는다');
  return new ExportFormatError('zip', 'ZIP을 읽을 수 없다 — 내보내기나 복사가 도중에 끊겼거나 ZIP이 아니다(암호가 걸린 ZIP도 읽지 않는다)');
}
