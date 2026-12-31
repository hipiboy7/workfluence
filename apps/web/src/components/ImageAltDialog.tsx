import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { IMAGE_LIMITS } from '@workfluence/shared';
import { Field } from './ui';

/**
 * 그림 설명 대화 (P22_설계서_RichBody FR-2513) — 링크 대화(`LinkDialog.tsx`)와 같은 틀이다. 그 까닭(`body`에 그리기·제출을 올려 보내지 않기)도 같다.
 * 비우고 저장하면 설명이 없어진다
 */
export function ImageAltDialog({ initial, onSubmit, onClose }: { initial: string; onSubmit: (alt: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState(initial);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    inputRef.current?.focus();
    inputRef.current?.select();
    const onCancel = (e: Event) => {
      e.preventDefault();
      onCloseRef.current();
    };
    d.addEventListener('cancel', onCancel);
    return () => {
      d.removeEventListener('cancel', onCancel);
      if (d.open) d.close();
    };
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onSubmit(alt);
    onClose();
  };

  return createPortal(
    <dialog ref={ref} className="confirm" aria-labelledby="image-alt-title">
      <form onSubmit={submit} noValidate>
        <h2 id="image-alt-title">그림 설명</h2>
        <Field id="image-alt" label="설명" help="그림을 볼 수 없는 사람과 화면 읽기 프로그램에게 전하는 글이다. 예: 로그인 화면 — 아이디 칸과 비밀번호 칸">
          <input id="image-alt" ref={inputRef} className="w-full" maxLength={IMAGE_LIMITS.maxAltChars} value={alt} onChange={(e) => setAlt(e.target.value)} />
        </Field>
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            그만두기
          </button>
          <button type="submit" className="primary">
            설명 저장
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
