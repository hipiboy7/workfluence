import { ALLOWED_UPLOAD_EXTENSIONS, PAGE_TREE_MAX_DEPTH } from '@workfluence/shared';
import type { EntityObject } from './entities';
import { scanBody, type BodyFlag } from './storage-format';

/** 세는 대상인 글의 종류. 첨부도 Confluence에서는 글(content)의 하나다 */
const CONTENT = ['Page', 'BlogPost', 'Comment', 'Attachment'] as const;
type ContentClass = (typeof CONTENT)[number];
const isContent = (c: string): c is ContentClass => (CONTENT as readonly string[]).includes(c);

/** 제조사의 클래스 설명(9.5.1)에 있는 네 종류. 우리가 옮기는 것은 앞의 둘이다 */
const KNOWN_TYPES = new Set(['View', 'Edit', 'Share', 'Export']);

/** 칸의 이름을 보고서에 적을 객체 — 가정(H절)을 실제 이름으로 바꾸는 데 쓴다 */
const SCHEMA_OF = new Set([
  'Page', 'BlogPost', 'Comment', 'Attachment', 'BodyContent', 'ContentPermissionSet', 'ContentPermission', 'ConfluenceUserImpl', 'ContentProperty', 'Space', 'SpacePermission', 'Label', 'Labelling',
]);

/** 값을 그대로 보여도 되는 `ContentProperty`의 이름 — 인라인 댓글과 첨부의 것뿐이다 (H-8·H-9) */
const KNOWN_PROPERTIES = new Set(['inline-comment', 'inline-marker-ref', 'inline-original-selection', 'status', 'MEDIA_TYPE', 'FILESIZE', 'MINOR_EDIT', 'VERSION_COMMENT']);

/** 우리 쪽 한도 — 제목(`pages.title`), REST 저장 본문, 첨부 기본 상한(`WF_UPLOAD_MAX_MB`의 기본값) */
const TITLE_MAX = 300;
const BODY_MAX = 2 * 1024 * 1024;
const FILE_MAX = 20 * 1024 * 1024;

const ATTACHMENT_FILE = /^attachments\/(\d+)\/(\d+)(?:\/(\d+))?$/;
const PAST = ' (지난 판)';

/** 1번째 읽기에서 글을 남길 칸. **제목과 이름은 길이·확장자·같은지만 보고 버린다** */
const KEEP: Record<string, readonly string[]> = {
  Page: ['title', 'contentStatus', 'originalVersionId', 'creationDate'],
  BlogPost: ['title', 'contentStatus', 'originalVersionId'],
  Comment: ['contentStatus', 'originalVersionId'],
  Attachment: ['title', 'fileName', 'contentStatus', 'originalVersionId', 'version'],
  BodyContent: ['bodyType'],
  ContentPermissionSet: ['type'],
  ContentPermission: ['type', 'groupName', 'userName'],
  ContentProperty: ['name'],
};
export const keepText = (pass: 1 | 2, cls: string, field: string): boolean =>
  pass === 2 ? cls === 'BodyContent' && field === 'body' : (KEEP[cls]?.includes(field) ?? false);

type Content = { cls: ContentClass; status: string; past: boolean; originalId: string | null; parent: string | null; container: string | null; sets: string[]; bodies: string[]; longTitle: boolean; name: string };
type PermSet = { type: string; owner: string | null; lines: string[] };
type PermLine = { type: string; set: string | null; user: string | null; userName: string | null; group: string | null };
export type Subjects = { users: number; groups: number };
export type PageAnswer = { id: string; found: 'current' | 'other' | 'missing'; view: Subjects | null; edit: Subjects | null; inherited: boolean };
export type ReportOptions = {
  /** Confluence의 "제한된 페이지" 화면에 보이는 수 */
  restricted?: number;
  /** 제한이 걸린 줄 아는 쪽 번호 */
  pages?: string[];
};

export type Problems = {
  ownerless: number;
  missingSet: number;
  ownerConflict: number;
  typeMismatch: number;
  unknownType: number;
  emptySet: number;
  orphanLine: number;
  missingLine: number;
  noSubject: number;
  unknownUser: number;
};
export type RestrictionSummary = {
  verdict: 'linked' | 'broken' | 'none';
  sets: number;
  lines: number;
  types: Map<string, number>;
  /** 지금 판의 페이지·블로그 가운데 스스로 건 것 */
  view: number;
  edit: number;
  either: number;
  inherited: number;
  /** 지금 판이 아닌 글(지난 판·초안·휴지통)에 걸린 묶음 */
  onOther: number;
  subjects: { user: number; userName: number; group: number; none: number };
  distinctUsers: number;
  distinctGroups: number;
  problems: Problems;
};
export type MacroSummary = { contents: number; count: number; withBody: number; params: Set<string> };
export type InventoryResult = {
  descriptor: Record<string, string>;
  warnings: string[];
  softErrors: number;
  classes: Map<string, number>;
  fields: Map<string, Map<string, number>>;
  states: Map<string, Map<string, number>>;
  current: Record<ContentClass, number>;
  properties: Map<string, number>;
  dateShapes: Map<string, number>;
  tree: { maxDepth: number; tooDeep: number; lostParent: number; cycles: number; longTitle: number };
  restrictions: RestrictionSummary;
  bodies: {
    types: Map<string, number>;
    scanned: number;
    broken: number;
    otherType: number;
    withoutBody: number;
    overLimit: number;
    maxChars: number;
    maxDepth: number;
    elements: Map<string, number>;
    macros: Map<string, MacroSummary>;
    flags: Map<BodyFlag, number>;
  };
  attachments: {
    current: number;
    byOwnId: number;
    byPastId: number;
    noFile: number;
    withVersionDir: number;
    files: number;
    bytes: number;
    tooBig: number;
    unexpectedFiles: number;
    extensions: Map<string, number>;
  };
  page: (id: string) => PageAnswer;
  needsLook: (opts: ReportOptions) => boolean;
};

const bump = <K>(m: Map<K, number>, k: K, n = 1): void => void m.set(k, (m.get(k) ?? 0) + n);
export const isAllowedExtension = (e: string): boolean => (ALLOWED_UPLOAD_EXTENSIONS as readonly string[]).includes(e);

/**
 * 내보내기 하나의 수를 센다 (P26_설계서_Import J절). 두 번 읽는다 — 첫 번째에 본문을 뺀 객체의 **관계**를 모으고(`addObject` → `index`),
 * 두 번째에 지금 판의 본문만 하나씩 훑는다(`addBody`). 본문은 자기 글보다 먼저 나올 수 있어 한 번에 가릴 수 없다.
 *
 * 모은 것에는 제목·이름의 글자를 남기지 않는다(제목은 길이만, 첨부 이름은 확장자만). 그룹과 사람은 서로 다른 수를 세려고 값을 들고 있지만
 * 보고서로 나가지 않는다
 */
export class Inventory {
  private readonly contents = new Map<string, Content>();
  private readonly sets = new Map<string, PermSet>();
  private readonly lines = new Map<string, PermLine>();
  private readonly users = new Set<string>();
  private readonly bodyOwner = new Map<string, { type: string; owner: string | null }>();
  private readonly wantedBodies = new Set<string>();
  private readonly files = new Map<string, { versions: number; bytes: number }>();
  private readonly out = {
    descriptor: {} as Record<string, string>,
    softErrors: 0,
    classes: new Map<string, number>(),
    fields: new Map<string, Map<string, number>>(),
    states: new Map<string, Map<string, number>>(),
    current: { Page: 0, BlogPost: 0, Comment: 0, Attachment: 0 },
    properties: new Map<string, number>(),
    dateShapes: new Map<string, number>(),
    bodies: {
      types: new Map<string, number>(),
      scanned: 0,
      broken: 0,
      otherType: 0,
      withoutBody: 0,
      overLimit: 0,
      maxChars: 0,
      maxDepth: 0,
      elements: new Map<string, number>(),
      macros: new Map<string, MacroSummary>(),
      flags: new Map<BodyFlag, number>(),
    },
  };
  private fileStats = { files: 0, bytes: 0, withVersionDir: 0, unexpectedFiles: 0 };

  addFile(name: string, bytes: number): void {
    if (name === 'entities.xml' || name === 'exportDescriptor.properties' || name.endsWith('/')) return;
    const m = ATTACHMENT_FILE.exec(name);
    if (!m) {
      this.fileStats.unexpectedFiles++;
      return;
    }
    this.fileStats.files++;
    this.fileStats.bytes += bytes;
    if (m[3]) this.fileStats.withVersionDir++;
    const key = `${m[1]}/${m[2]}`;
    const f = this.files.get(key);
    this.files.set(key, { versions: (f?.versions ?? 0) + 1, bytes: Math.max(f?.bytes ?? 0, bytes) });
  }

  /** 아는 칸만 남긴다 — 공간 열쇠는 적지 않는다 */
  addDescriptor(text: string | null): void {
    for (const line of (text ?? '').split(/\r?\n/)) {
      const m = /^\s*(exportType|source|createdByBuildNumber|buildNumber|versionNumber|backupAttachments)\s*[=:]\s*([\w.-]{1,40})\s*$/.exec(line);
      if (m) this.out.descriptor[m[1]!] = m[2]!;
    }
  }

  addObject(o: EntityObject): void {
    bump(this.out.classes, o.class);
    if (SCHEMA_OF.has(o.class)) {
      const f = this.out.fields.get(o.class) ?? new Map<string, number>();
      for (const name of o.fields) bump(f, name);
      this.out.fields.set(o.class, f);
    }
    if (isContent(o.class)) this.addContent(o, o.class);
    else if (o.class === 'BodyContent') this.bodyOwner.set(o.id, { type: o.props.get('bodyType')?.trim() ?? '(없음)', owner: o.refs.get('content')?.id ?? null });
    else if (o.class === 'ContentPermissionSet') this.sets.set(o.id, { type: o.props.get('type')?.trim() ?? '', owner: o.refs.get('owningContent')?.id ?? null, lines: (o.lists.get('contentPermissions') ?? []).map((r) => r.id) });
    else if (o.class === 'ContentPermission') {
      this.lines.set(o.id, {
        type: o.props.get('type')?.trim() ?? '',
        set: o.refs.get('owningSet')?.id ?? null,
        user: o.refs.get('userSubject')?.id || null,
        userName: o.props.get('userName')?.trim() || null,
        group: o.props.get('groupName')?.trim() || null,
      });
    } else if (o.class === 'ConfluenceUserImpl') this.users.add(o.id);
    else if (o.class === 'ContentProperty') {
      const name = o.props.get('name') ?? '';
      if (KNOWN_PROPERTIES.has(name)) bump(this.out.properties, name);
    }
  }

  private addContent(o: EntityObject, cls: ContentClass): void {
    const originalId = o.refs.get('originalVersion')?.id || o.props.get('originalVersionId')?.trim() || null;
    const status = o.props.get('contentStatus')?.trim() || '(상태 없음)';
    const title = o.props.get('title') ?? '';
    const c: Content = {
      cls,
      status,
      past: originalId !== null,
      originalId,
      parent: o.refs.get('parent')?.id || null,
      container: (o.refs.get('containerContent') ?? o.refs.get('content') ?? o.refs.get('owner'))?.id ?? null,
      sets: (o.lists.get('contentPermissionSets') ?? []).map((r) => r.id),
      bodies: (o.lists.get('bodyContents') ?? []).map((r) => r.id),
      longTitle: title.length > TITLE_MAX,
      name: cls === 'Attachment' ? extensionOf(title || (o.props.get('fileName') ?? '')) : '',
    };
    this.contents.set(o.id, c);
    const s = this.out.states.get(cls) ?? new Map<string, number>();
    bump(s, status + (c.past ? PAST : ''));
    this.out.states.set(cls, s);
    if (isCurrent(c)) this.out.current[cls]++;
    const date = o.props.get('creationDate')?.trim().replace(/\d/g, '9');
    if (date !== undefined) bump(this.out.dateShapes, /^[9 :.\-TZ+]{1,40}$/.test(date) ? date : '(그 밖의 모양)');
  }

  /** 첫 번째 읽기를 마쳤다 — 두 번째에 훑을 본문을 고른다 */
  index(softErrors: number): void {
    this.out.softErrors = softErrors;
    const owned = new Set<string>();
    for (const [id, b] of this.bodyOwner) {
      const c = b.owner === null ? undefined : this.contents.get(b.owner);
      if (c && isCurrent(c)) {
        this.wantedBodies.add(id);
        owned.add(b.owner!);
      }
    }
    for (const [id, c] of this.contents) {
      if (!isCurrent(c)) continue;
      for (const b of c.bodies) {
        if (!this.bodyOwner.has(b)) continue;
        this.wantedBodies.add(b);
        owned.add(id);
      }
      if ((c.cls === 'Page' || c.cls === 'BlogPost') && c.bodies.length > 0 && !owned.has(id)) this.out.bodies.withoutBody++;
    }
    for (const id of this.wantedBodies) bump(this.out.bodies.types, this.bodyOwner.get(id)!.type);
  }

  addBody(o: EntityObject): void {
    if (o.class !== 'BodyContent' || !this.wantedBodies.has(o.id)) return;
    const b = this.out.bodies;
    if (this.bodyOwner.get(o.id)!.type !== '2') {
      b.otherType++;
      return;
    }
    const body = o.props.get('body') ?? '';
    b.scanned++;
    b.maxChars = Math.max(b.maxChars, body.length);
    if (body.length > BODY_MAX) b.overLimit++;
    const s = scanBody(body);
    if (s.error) b.broken++;
    b.maxDepth = Math.max(b.maxDepth, s.depth);
    for (const [k, n] of s.elements) bump(b.elements, k, n);
    for (const f of s.flags) bump(b.flags, f);
    for (const [k, m] of s.macros) {
      const t = b.macros.get(k) ?? { contents: 0, count: 0, withBody: 0, params: new Set<string>() };
      t.contents++;
      t.count += m.count;
      t.withBody += m.withBody;
      for (const p of m.params) t.params.add(p);
      b.macros.set(k, t);
    }
  }

  result(): InventoryResult {
    const { restrictions, page } = this.restrictions();
    const d = this.out.descriptor;
    const warnings: string[] = [];
    if (this.out.bodies.flags.has('cloudUser') || d.source === 'cloud') warnings.push('클라우드의 내보내기로 보인다 — 서버형과 모양이 달라 이 수를 그대로 믿지 않는다');
    if (d.exportType && d.exportType !== 'space') warnings.push('공간 하나의 내보내기가 아니다(exportType) — 공간 도구에서 공간 하나를 XML로 내보낸다');
    if (!d.exportType) warnings.push('exportDescriptor.properties에서 종류를 읽지 못했다');
    if (this.out.current.Page === 0) warnings.push('지금 판의 페이지가 하나도 없다 — 상태 칸의 모양이 다를 수 있다(3절의 상태를 본다)');
    return {
      ...this.out,
      warnings,
      tree: this.tree(),
      restrictions,
      attachments: this.attachments(),
      page,
      needsLook: (opts) =>
        warnings.length > 0 ||
        restrictions.verdict === 'broken' ||
        (opts.restricted === undefined ? restrictions.verdict === 'none' : opts.restricted !== restrictions.either) ||
        (opts.pages ?? []).some((id) => {
          const a = page(id);
          return a.found !== 'current' || !(a.view || a.edit || a.inherited);
        }),
    };
  }

  /** 상위를 뿌리까지 거슬러 오르며 부른다. 돌아오는 사슬이면 멈추고 true */
  private climb(id: string, visit: (parent: string, c: Content | undefined) => void): boolean {
    const seen = new Set([id]);
    for (let p = this.contents.get(id)?.parent ?? null; p !== null; ) {
      if (seen.has(p)) return true;
      seen.add(p);
      const c = this.contents.get(p);
      visit(p, c);
      p = c?.parent ?? null;
    }
    return false;
  }

  private tree(): InventoryResult['tree'] {
    const t = { maxDepth: 0, tooDeep: 0, lostParent: 0, cycles: 0, longTitle: 0 };
    for (const [id, c] of this.contents) {
      if (c.cls !== 'Page' || !isCurrent(c)) continue;
      let depth = 1;
      if (this.climb(id, (_p, up) => void (up && depth++))) t.cycles++;
      t.maxDepth = Math.max(t.maxDepth, depth);
      if (depth > PAGE_TREE_MAX_DEPTH) t.tooDeep++;
      if (c.parent && !this.contents.has(c.parent)) t.lostParent++;
      if (c.longTitle) t.longTitle++;
    }
    return t;
  }

  private attachments(): InventoryResult['attachments'] {
    const pastIds = new Map<string, string[]>();
    for (const [id, c] of this.contents) if (c.cls === 'Attachment' && c.originalId) pastIds.set(c.originalId, [...(pastIds.get(c.originalId) ?? []), id]);
    const a = { current: 0, byOwnId: 0, byPastId: 0, noFile: 0, tooBig: 0, extensions: new Map<string, number>(), ...this.fileStats };
    for (const [id, c] of this.contents) {
      if (c.cls !== 'Attachment' || !isCurrent(c)) continue;
      a.current++;
      bump(a.extensions, c.name);
      const own = this.files.get(`${c.container}/${id}`);
      const past = own ? undefined : (pastIds.get(id) ?? []).map((p) => this.files.get(`${c.container}/${p}`)).find(Boolean);
      if (own) a.byOwnId++;
      else if (past) a.byPastId++;
      else a.noFile++;
      if (((own ?? past)?.bytes ?? 0) > FILE_MAX) a.tooBig++;
    }
    return a;
  }

  /**
   * 제한이 빠짐없이 이어지는가 (C.3). 관계는 양쪽 가운데 한쪽에만 적혀 있을 수 있어 **둘을 합쳐** 본다.
   * 둘이 다르면 모르는 것이다 — 양쪽 모두 가려진 것으로 세고 이어지지 않은 것으로 알린다
   */
  private restrictions(): { restrictions: RestrictionSummary; page: (id: string) => PageAnswer } {
    const problems: Problems = { ownerless: 0, missingSet: 0, ownerConflict: 0, typeMismatch: 0, unknownType: 0, emptySet: 0, orphanLine: 0, missingLine: 0, noSubject: 0, unknownUser: 0 };
    const types = new Map<string, number>();
    const subjects = { user: 0, userName: 0, group: 0, none: 0 };
    const people = new Set<string>();
    const groups = new Set<string>();

    const owners = new Map<string, Set<string>>();
    const own = (set: string, content: string): void => void owners.set(set, (owners.get(set) ?? new Set()).add(content));
    for (const [id, s] of this.sets) if (s.owner !== null && this.contents.has(s.owner)) own(id, s.owner);
    for (const [id, c] of this.contents) {
      for (const s of c.sets) {
        if (this.sets.has(s)) own(s, id);
        else problems.missingSet++;
      }
    }

    const linesOf = new Map<string, Set<string>>();
    for (const [id, s] of this.sets) {
      const mine = new Set<string>();
      for (const l of s.lines) {
        if (this.lines.has(l)) mine.add(l);
        else problems.missingLine++;
      }
      linesOf.set(id, mine);
    }
    for (const [id, l] of this.lines) {
      const listed = l.set !== null ? linesOf.get(l.set) : undefined;
      if (listed) listed.add(id);
      if (l.user) {
        subjects.user++;
        people.add(`key:${l.user}`);
        if (!this.users.has(l.user)) problems.unknownUser++;
      } else if (l.userName) {
        subjects.userName++;
        people.add(`name:${l.userName}`);
      } else if (l.group) {
        subjects.group++;
        groups.add(l.group);
      } else {
        subjects.none++;
        problems.noSubject++;
      }
    }
    const placed = new Set([...linesOf.values()].flatMap((s) => [...s]));
    problems.orphanLine = [...this.lines.keys()].filter((l) => !placed.has(l)).length;

    /** 지금 판의 글마다 종류별 대상 */
    const direct = new Map<string, { View?: Subjects; Edit?: Subjects }>();
    let onOther = 0;
    for (const [id, s] of this.sets) {
      bump(types, s.type || '(종류 없음)');
      if (!KNOWN_TYPES.has(s.type)) problems.unknownType++;
      const mine = [...linesOf.get(id)!].map((l) => this.lines.get(l)!);
      if (mine.length === 0) problems.emptySet++;
      if (mine.some((l) => l.type !== '' && l.type !== s.type)) problems.typeMismatch++;
      const who = owners.get(id);
      if (!who) {
        problems.ownerless++;
        continue;
      }
      if (who.size > 1) problems.ownerConflict++;
      let live = false;
      for (const c of who) {
        const content = this.contents.get(c)!;
        if (!isCurrent(content)) continue;
        live = true;
        if (s.type !== 'View' && s.type !== 'Edit') continue;
        const d = direct.get(c) ?? {};
        const before = d[s.type] ?? { users: 0, groups: 0 };
        d[s.type] = { users: before.users + mine.filter((l) => l.user || l.userName).length, groups: before.groups + mine.filter((l) => !l.user && !l.userName && l.group).length };
        direct.set(c, d);
      }
      if (!live) onOther++;
    }

    const isInherited = (id: string): boolean => {
      let hit = false;
      this.climb(id, (p) => void (hit ||= direct.get(p)?.View !== undefined));
      return hit;
    };
    let view = 0;
    let edit = 0;
    let either = 0;
    let inherited = 0;
    for (const [id, c] of this.contents) {
      if (!isCurrent(c) || (c.cls !== 'Page' && c.cls !== 'BlogPost')) continue;
      const d = direct.get(id);
      if (d?.View) view++;
      if (d?.Edit) edit++;
      if (d) either++;
      if (!d?.View && isInherited(id)) inherited++;
    }
    const broken = Object.values(problems).some((n) => n > 0);
    const verdict = broken ? 'broken' : this.sets.size === 0 ? 'none' : 'linked';
    return {
      restrictions: { verdict, sets: this.sets.size, lines: this.lines.size, types, view, edit, either, inherited, onOther, subjects, distinctUsers: people.size, distinctGroups: groups.size, problems },
      page: (id) => {
        const c = this.contents.get(id);
        const d = direct.get(id);
        return { id, found: !c ? 'missing' : isCurrent(c) ? 'current' : 'other', view: d?.View ?? null, edit: d?.Edit ?? null, inherited: isInherited(id) };
      },
    };
  }
}

/** 지금 판인가. **상태를 모르면 아니다** — 초안과 지운 글이 섞이는 쪽보다 빠지는 쪽이 낫다 (A.2-7) */
const isCurrent = (c: Content): boolean => c.status === 'current' && !c.past;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : '(확장자 없음)';
}
