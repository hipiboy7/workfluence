-- 페이지 제한 (P23_설계서_Restrict C.1절 · F-028). 손으로 쓴다 (보류 17).
--
-- 페이지마다 단계 하나(없음·편집 제한·보기 제한)와, 그때 볼 사람·고칠 사람의 목록이다. `edit`이면 목록은 고칠 사람이고(can_edit는 늘 참), `view`면 볼 사람이며
-- 그 가운데 can_edit인 사람이 고친다. `none`이면 목록이 비어 있다 — 셋을 맞추는 것은 쓰는 쪽(`restrictionToStore`)이다.
--
-- 보기 제한은 하위가 물려받지만 **물려받은 결과를 행에 적지 않는다** — 옮기기·걸기마다 하위 전체를 다시 써야 하고, 하나라도 빠지면 조용히 샌다.
-- 부분 색인은 목록 질의가 먼저 구하는 "가려진 페이지"의 씨앗(보기 제한을 건 페이지)을 곧바로 찾는다. 하위로 내려가는 것은 `pages_space_parent_idx`가 받는다.
--
-- 페이지가 물리 삭제되면 목록도 함께 사라진다(휴지통 정리). 사람은 정지할 뿐 지우지 않는다.
-- 앱 계정의 권한은 마이그레이션 단계가 모든 표에 다시 준다(apps/api/src/db/app-role.ts).
ALTER TABLE pages ADD COLUMN restriction text NOT NULL DEFAULT 'none';
ALTER TABLE pages ADD CONSTRAINT pages_restriction_chk CHECK (restriction IN ('none', 'edit', 'view'));
CREATE INDEX pages_view_restricted_idx ON pages (id) WHERE restriction = 'view';

CREATE TABLE page_restrictions (
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  can_edit boolean NOT NULL,
  added_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (page_id, user_id)
);
