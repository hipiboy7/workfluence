import type { ZipFile } from './zip-write';

/**
 * 합성 Confluence 공간 내보내기 (P26_설계서_Import J절). **실제 파일을 본뜬 것이 아니다** — 공개 문서에서 읽은 이름과 우리 가정(설계서 H절)으로
 * 만든 것이라, 이것이 통과해도 실제 파일이 이 모양이라는 증거는 되지 않는다. 내용은 모두 지어낸 것이다
 */
export type Subject = { user: string } | { group: string } | { userName: string } | { nobody: true };
export type Restriction = {
  type: string;
  subjects: Subject[];
  /** 관계가 어느 쪽에 적혔나 — 문서는 "한쪽에만 적혀 있을 수 있다"고 한다 */
  link?: 'both' | 'page-only' | 'set-only' | 'none';
};
export type ContentSpec = {
  id: number;
  cls?: 'Page' | 'BlogPost' | 'Comment';
  title?: string;
  parent?: number;
  container?: number;
  /** null이면 상태 칸이 없다 */
  status?: string | null;
  originalOf?: number;
  body?: string;
  bodyType?: number;
  restrictions?: Restriction[];
  /** 내보내기에 없는 제한 묶음을 가리킨다 */
  danglingSet?: number;
  props?: Record<string, string>;
};
export type AttachmentSpec = {
  id: number;
  page: number;
  name: string;
  version?: number;
  status?: string;
  originalOf?: number;
  /** 폴더에 적히는 첨부 id. 주지 않으면 자기 id, null이면 파일이 없다 */
  fileId?: number | null;
  /** 8.1부터 있는 판 폴더 */
  versionDir?: boolean;
  bytes?: number;
};
export type ExportSpec = {
  contents: ContentSpec[];
  attachments?: AttachmentSpec[];
  users?: { key: string; name: string }[];
  /** 끝에 그대로 붙일 객체 XML */
  extra?: string;
  /** 객체를 거꾸로 적는다 — 읽는 차례에 기대지 않는지 본다 */
  reverse?: boolean;
  descriptor?: string | null;
};

const cdata = (s: string): string => `<![CDATA[${s.replaceAll(']]>', ']] >')}]]>`;
const prop = (name: string, value: string): string => `<property name="${name}">${cdata(value)}</property>`;
const ref = (name: string, cls: string, id: string | number, idName = 'id'): string =>
  `<property name="${name}" class="${cls}" package="synthetic"><id name="${idName}">${idName === 'key' ? cdata(String(id)) : id}</id></property>`;
const list = (name: string, cls: string, ids: number[]): string =>
  ids.length === 0
    ? ''
    : `<collection name="${name}" class="java.util.Collection">${ids.map((i) => `<element class="${cls}" package="synthetic"><id name="id">${i}</id></element>`).join('')}</collection>`;
export const object = (cls: string, id: string | number, inner: string, idName = 'id'): string =>
  `<object class="${cls}" package="synthetic">\n<id name="${idName}">${idName === 'key' ? cdata(String(id)) : id}</id>\n${inner}\n</object>`;

const DATE = '2024-03-02 09:10:11.123';

export function entitiesXml(spec: ExportSpec): string {
  const objects: string[] = [];
  let next = 900_000;
  for (const c of spec.contents) {
    const cls = c.cls ?? 'Page';
    const setIds: number[] = c.danglingSet ? [c.danglingSet] : [];
    const own: string[] = [];
    for (const r of c.restrictions ?? []) {
      const setId = next++;
      const link = r.link ?? 'both';
      const permIds = r.subjects.map(() => next++);
      if (link === 'both' || link === 'page-only') setIds.push(setId);
      own.push(
        object(
          'ContentPermissionSet',
          setId,
          prop('type', r.type) + list('contentPermissions', 'ContentPermission', permIds) + (link === 'both' || link === 'set-only' ? ref('owningContent', cls, c.id) : ''),
        ),
      );
      r.subjects.forEach((s, i) => {
        const who = 'user' in s ? ref('userSubject', 'ConfluenceUserImpl', s.user, 'key') : 'group' in s ? prop('groupName', s.group) : 'userName' in s ? prop('userName', s.userName) : '';
        own.push(object('ContentPermission', permIds[i]!, prop('type', r.type) + who + ref('owningSet', 'ContentPermissionSet', setId)));
      });
    }
    const bodyId = c.body === undefined ? null : next++;
    objects.push(
      object(
        cls,
        c.id,
        [
          prop('title', c.title ?? `쪽 ${c.id}`),
          c.status === null ? '' : prop('contentStatus', c.status ?? 'current'),
          c.parent ? ref('parent', 'Page', c.parent) : '',
          c.container ? ref('containerContent', 'Page', c.container) : '',
          c.originalOf ? ref('originalVersion', cls, c.originalOf) : '',
          `<property name="creationDate">${DATE}</property>`,
          ref('creator', 'ConfluenceUserImpl', spec.users?.[0]?.key ?? 'user-1', 'key'),
          list('contentPermissionSets', 'ContentPermissionSet', setIds),
          bodyId === null ? '' : list('bodyContents', 'BodyContent', [bodyId]),
          ...Object.entries(c.props ?? {}).map(([k, v]) => prop(k, v)),
        ].join('\n'),
      ),
      ...own,
    );
    if (bodyId !== null) objects.push(object('BodyContent', bodyId, prop('body', c.body!) + ref('content', cls, c.id) + `<property name="bodyType">${c.bodyType ?? 2}</property>`));
  }
  for (const a of spec.attachments ?? []) {
    objects.push(
      object(
        'Attachment',
        a.id,
        prop('title', a.name) +
          prop('contentStatus', a.status ?? 'current') +
          `<property name="version">${a.version ?? 1}</property>` +
          ref('containerContent', 'Page', a.page) +
          (a.originalOf ? ref('originalVersion', 'Attachment', a.originalOf) : ''),
      ),
    );
  }
  for (const u of spec.users ?? [{ key: 'user-1', name: 'hong' }]) objects.push(object('ConfluenceUserImpl', u.key, prop('name', u.name) + prop('lowerName', u.name), 'key'));
  if (spec.reverse) objects.reverse();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<hibernate-generic datetime="2024-03-02 09:10:11">\n${objects.join('\n')}\n${spec.extra ?? ''}</hibernate-generic>\n`;
}

export function exportFiles(spec: ExportSpec): ZipFile[] {
  const files: ZipFile[] = [{ name: 'entities.xml', data: entitiesXml(spec) }];
  if (spec.descriptor !== null) {
    files.push({ name: 'exportDescriptor.properties', data: spec.descriptor ?? '#synthetic\nexportType=space\nspaceKey=SYNTH\ncreatedByBuildNumber=8804\n' });
  }
  for (const a of spec.attachments ?? []) {
    if (a.fileId === null) continue;
    files.push({ name: `attachments/${a.page}/${a.fileId ?? a.id}${a.versionDir === false ? '' : `/${a.version ?? 1}`}`, data: Buffer.alloc(a.bytes ?? 10, 0x61) });
  }
  return files;
}
