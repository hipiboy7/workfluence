import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { onFrameFocus } from './dockFrame';

type DropdownMenuProps = {
  /** 바깥 감싸개 클래스 (예: `account-menu`, `more-menu`) */
  className: string;
  /** 열기 단추 클래스 */
  triggerClassName: string;
  /** 아이콘만 있는 단추의 보조기기 이름 */
  triggerLabel?: string;
  /** 단추 툴팁 */
  triggerTitle?: string;
  /** 단추 안의 내용 */
  triggerContent: ReactNode;
  /** 펼쳐지는 패널의 id (`aria-controls` 연결) */
  menuId: string;
  /** 메뉴의 보조기기 이름 (`role="menu"`) */
  menuLabel: string;
  /** 값이 바뀌면(예: 경로·페이지 id 변경) 열린 메뉴를 닫는다 */
  resetKey?: string;
  /** 메뉴 안의 항목들 — 선택 시 메뉴를 닫는 함수를 넘긴다 (기본값은 열기 단추로 초점 복귀) */
  children: (close: (opts?: { restoreFocus?: boolean }) => void) => ReactNode;
};

/**
 * 공용 드롭다운 메뉴 (F-030 시안 B) — 위 막대 계정 메뉴와 페이지 보기의 문서 더 보기 메뉴가 함께 쓴다.
 * Enter·Space·화살표(↓/↑)로 열고 첫/끝 항목으로 초점을 보내며, 화살표·Home·End로 이동한다.
 * 항목을 고르거나 Esc로 닫으면 기본으로 열기 단추로 초점을 돌려준다(다른 곳으로 이동하는 항목은 `restoreFocus: false`).
 */
export function DropdownMenu({
  className,
  triggerClassName,
  triggerLabel,
  triggerTitle,
  triggerContent,
  menuId,
  menuLabel,
  resetKey,
  children,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [resetKey]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    const offFrame = onFrameFocus(() => setOpen(false));
    return () => {
      offFrame();
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 고르기 항목(`menuitemradio` — 계정 메뉴의 화면)도 화살표로 지난다
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  const focusItem = (idx: number) => {
    setTimeout(() => {
      const list = items();
      if (list.length > 0) list[(idx + list.length) % list.length]?.focus();
    }, 0);
  };

  const onTriggerKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        setOpen(true);
        focusItem(0);
      }
    } else if (e.key === 'ArrowUp' && !open) {
      e.preventDefault();
      setOpen(true);
      focusItem(-1);
    }
  };

  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = items();
    if (list.length === 0) return;
    const cur = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(cur + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(cur - 1 + list.length) % list.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const close = (opts?: { restoreFocus?: boolean }) => {
    setOpen(false);
    if (opts?.restoreFocus !== false) triggerRef.current?.focus();
  };

  return (
    <div className={className} ref={boxRef}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title={triggerTitle}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onTriggerKey}
      >
        {triggerContent}
      </button>
      {open && (
        <div id={menuId} ref={menuRef} className="menu-popover" role="menu" aria-label={menuLabel} onKeyDown={onMenuKey}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
