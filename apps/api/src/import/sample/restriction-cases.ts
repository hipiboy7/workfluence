import type { ExportSpec, Restriction } from './synthetic-export';

export type CaseExpect = {
  /** linked: 제한 기록이 서로 이어진다 · broken: 이어지지 않는 것이 있다 · none: 하나도 없다 */
  verdict: 'linked' | 'broken' | 'none';
  view: number;
  edit: number;
  /** 위에서 물려받아 가려지는 쪽(스스로 건 쪽은 빼고) */
  inherited: number;
};
export type RestrictionCase = { name: string; spec: ExportSpec; expect: CaseExpect };

const view = (...s: Restriction['subjects']): Restriction => ({ type: 'View', subjects: s });
const edit = (...s: Restriction['subjects']): Restriction => ({ type: 'Edit', subjects: s });
const U = { user: 'user-1' };
const G = { group: 'synthetic-team' };
const one = (restrictions: Restriction[], more: Partial<ExportSpec> = {}): ExportSpec => ({ contents: [{ id: 1, restrictions }], ...more });

/**
 * 페이지 제한이 내보내기에 적힐 수 있는 모양들 (P26_설계서_Import C.3). 실제 표본을 받지 못해 케이스를 만들어 본다(사용자 결정 2027-01-01).
 * 시험과 합성 예시 파일이 함께 쓴다
 */
export const RESTRICTION_CASES: RestrictionCase[] = [
  { name: '제한이 하나도 없다', spec: one([]), expect: { verdict: 'none', view: 0, edit: 0, inherited: 0 } },
  { name: '보기 제한 — 사람', spec: one([view(U)]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  { name: '편집 제한 — 사람', spec: one([edit(U)]), expect: { verdict: 'linked', view: 0, edit: 1, inherited: 0 } },
  { name: '보기와 편집을 함께', spec: one([view(U), edit(U)]), expect: { verdict: 'linked', view: 1, edit: 1, inherited: 0 } },
  { name: '보기 제한 — 그룹', spec: one([view(G)]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  { name: '보기 제한 — 사람과 그룹', spec: one([view(U, G)]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  {
    name: '하위와 그 하위가 보기 제한을 물려받는다',
    spec: { contents: [{ id: 1, restrictions: [view(U)] }, { id: 2, parent: 1 }, { id: 3, parent: 2 }, { id: 4 }] },
    expect: { verdict: 'linked', view: 1, edit: 0, inherited: 2 },
  },
  {
    name: '편집 제한은 하위가 물려받지 않는다',
    spec: { contents: [{ id: 1, restrictions: [edit(U)] }, { id: 2, parent: 1 }] },
    expect: { verdict: 'linked', view: 0, edit: 1, inherited: 0 },
  },
  {
    name: '위와 아래가 따로 보기 제한을 건다',
    spec: { contents: [{ id: 1, restrictions: [view(U)] }, { id: 2, parent: 1, restrictions: [view(G)] }] },
    expect: { verdict: 'linked', view: 2, edit: 0, inherited: 0 },
  },
  { name: '블로그 글의 보기 제한', spec: { contents: [{ id: 1, cls: 'BlogPost', restrictions: [view(U)] }] }, expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  { name: '관계가 페이지 쪽에만 적혔다', spec: one([{ ...view(U), link: 'page-only' }]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  { name: '관계가 제한 쪽에만 적혔다', spec: one([{ ...view(U), link: 'set-only' }]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  { name: '객체의 차례가 거꾸로다', spec: one([view(U), edit(G)], { reverse: true }), expect: { verdict: 'linked', view: 1, edit: 1, inherited: 0 } },
  { name: '옛 판 — 사람을 아이디로 적었다', spec: one([view({ userName: 'hong' })]), expect: { verdict: 'linked', view: 1, edit: 0, inherited: 0 } },
  {
    name: '지난 판·초안·휴지통에만 걸렸다',
    spec: {
      contents: [
        { id: 1 },
        { id: 2, originalOf: 1, restrictions: [view(U)] },
        { id: 3, status: 'draft', restrictions: [view(U)] },
        { id: 4, status: 'deleted', restrictions: [view(U)] },
      ],
    },
    expect: { verdict: 'linked', view: 0, edit: 0, inherited: 0 },
  },
  { name: '공유 제한 — 보기·편집이 아닌 알려진 종류', spec: one([{ type: 'Share', subjects: [U] }]), expect: { verdict: 'linked', view: 0, edit: 0, inherited: 0 } },
  { name: '모르는 종류', spec: one([{ type: 'Peek', subjects: [U] }]), expect: { verdict: 'broken', view: 0, edit: 0, inherited: 0 } },
  { name: '가진 페이지를 알 수 없는 제한', spec: one([{ ...view(U), link: 'none' }]), expect: { verdict: 'broken', view: 0, edit: 0, inherited: 0 } },
  { name: '페이지가 가리키는 제한이 파일에 없다', spec: { contents: [{ id: 1, danglingSet: 777 }] }, expect: { verdict: 'broken', view: 0, edit: 0, inherited: 0 } },
  { name: '사람이 하나도 없는 제한', spec: one([view()]), expect: { verdict: 'broken', view: 1, edit: 0, inherited: 0 } },
  { name: '누구인지 적히지 않은 줄', spec: one([view({ nobody: true })]), expect: { verdict: 'broken', view: 1, edit: 0, inherited: 0 } },
  { name: '사용자 목록에 없는 사람', spec: one([view({ user: 'user-gone' })]), expect: { verdict: 'broken', view: 1, edit: 0, inherited: 0 } },
  {
    name: '묶음을 잃은 줄',
    spec: one([], {
      extra:
        '<object class="ContentPermission" package="synthetic"><id name="id">5</id><property name="type">View</property><property name="groupName">g</property><property name="owningSet" class="ContentPermissionSet"><id name="id">6</id></property></object>',
    }),
    expect: { verdict: 'broken', view: 0, edit: 0, inherited: 0 },
  },
];
