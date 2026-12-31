/**
 * 아이콘 (P17 설계서 J.5.12) — 이 파일 안의 SVG다. 외부 자원·아이콘 묶음을 쓰지 않는다(`CLAUDE.md` 7절, J.9-1).
 * 늘 글이나 이름(`aria-label`)과 함께 쓴다 — 그림만으로 뜻을 전하지 않는다. `currentColor`라 글자색을 따른다
 */
import { useId, type ReactNode } from 'react';

const Svg = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

/** 상표 표지의 색 — SVG 안이라 토큰을 쓰지 못한다. 두 테마에서 같다 (P24 FR-2709). 로그인 왼쪽 면의 그러데이션(`styles.css`의 `--brand-from`·`--brand-to`)과 같은 값이다 */
export const BRAND_COLORS = { from: '#2458d3', to: '#14327d', stroke: '#ffffff', dot: '#d97706' } as const;

/** workfluence 브랜드 마크 — 파란 네모 안의 문서 흐름과 호박색 점. `light`는 짙은 면 위에 놓는 흰 네모다 */
export const BrandMark = ({ size = 24, light = false }: { size?: number; light?: boolean }) => {
  // 한 화면에 둘이 있어도 그러데이션의 이름이 겹치지 않게
  const id = useId();
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden="true" focusable="false" className="brand-mark">
      {!light && (
        <linearGradient id={id} x1="1" y1="1" x2="27" y2="27" gradientUnits="userSpaceOnUse">
          <stop stopColor={BRAND_COLORS.from} />
          <stop offset="1" stopColor={BRAND_COLORS.to} />
        </linearGradient>
      )}
      <rect x="1" y="1" width="26" height="26" rx="7" fill={light ? BRAND_COLORS.stroke : `url(#${id})`} />
      <path
        d="M6.5 9.5L10.3 19.5L14 11.8L17.7 19.5L21.5 9.5"
        fill="none"
        stroke={light ? BRAND_COLORS.from : BRAND_COLORS.stroke}
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="14" cy="7.2" r="1.6" fill={BRAND_COLORS.dot} />
    </svg>
  );
};

/** 어둡게 보기 — 달 */
export const MoonIcon = () => (
  <Svg>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
  </Svg>
);

/** 밝게 보기 — 해 */
export const SunIcon = () => (
  <Svg>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </Svg>
);

/** 보내기 — 위 화살표 */
export const SendIcon = () => (
  <Svg>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);

/** 멈춤 — 네모 */
export const StopIcon = () => (
  <Svg size={16}>
    <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />
  </Svg>
);

export const FileIcon = () => (
  <Svg size={15}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <path d="M14 2v6h6" />
  </Svg>
);

export const DownloadIcon = () => (
  <Svg size={15}>
    <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 19h16" />
  </Svg>
);

export const WideIcon = () => (
  <Svg size={15}>
    <path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" />
  </Svg>
);

export const MoreIcon = () => (
  <Svg size={16}>
    <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
  </Svg>
);

export const SearchIcon = () => (
  <Svg size={15}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.8-3.8" />
  </Svg>
);

/** 알림 — 종 모양 */
export const BellIcon = () => (
  <Svg>
    <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" />
    <path d="M10 20.5a2 2 0 0 0 4 0" />
  </Svg>
);

/** 왼쪽 칸 접기·펴기 — 세 줄 */
export const MenuIcon = () => (
  <Svg>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </Svg>
);

/** 트리 펼침 — 펼쳤으면 아래, 접었으면 오른쪽 */
export const ChevronIcon = ({ open }: { open: boolean }) => (
  <Svg size={16}>{open ? <path d="M6 9l6 6 6-6" /> : <path d="M9 6l6 6-6 6" />}</Svg>
);

export const CopyIcon = () => (
  <Svg size={16}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V5a2 2 0 0 1 2-2h10" />
  </Svg>
);

export const PlusIcon = () => (
  <Svg size={16}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

/** 닫기·떼기 — × 표시 (라벨 칩 떼기 등, 보조기기 이름과 함께 쓴다) */
export const CloseIcon = () => (
  <Svg size={14}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

export const PaperclipIcon = () => (
  <Svg size={16}>
    <path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.3-2.3l7.9-7.9" />
  </Svg>
);

export const ExternalIcon = () => (
  <Svg size={14}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
  </Svg>
);

export const LockIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}>
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </Svg>
);

/**
 * 제한 자물쇠 (P23 FR-2609) — 이름을 품은 그림이다. **제목과 링크의 바깥에 둔다** — 안에 두면 그 접근 이름에 섞인다
 */
export const LockMark = ({ name, size }: { name: string; size?: number }) => (
  <span className="lock-mark" role="img" aria-label={name} title={name}>
    <LockIcon size={size} />
  </span>
);

export const UserIcon = () => (
  <Svg size={16}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </Svg>
);

// ---- 서식 단추 줄 (P19 D.1) — 글자 서식은 그 모양의 글자(`FormatGlyph`), 나머지는 선 그림 ----

/** 글자 서식의 모양 — 굵은 B, 기운 I, 밑줄 U, 줄 그은 S. 그림 대신 그 서식을 입힌 글자 하나다 */
export const FormatGlyph = ({ kind }: { kind: 'bold' | 'italic' | 'underline' | 'strike' }) => (
  <span className={`fmt-glyph fmt-${kind}`} aria-hidden="true">
    {{ bold: 'B', italic: 'I', underline: 'U', strike: 'S' }[kind]}
  </span>
);

export const CodeIcon = () => (
  <Svg>
    <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />
  </Svg>
);

export const BulletListIcon = () => (
  <Svg>
    <path d="M10 6h10M10 12h10M10 18h10" />
    <circle cx="5" cy="6" r="1" />
    <circle cx="5" cy="12" r="1" />
    <circle cx="5" cy="18" r="1" />
  </Svg>
);

export const OrderedListIcon = () => (
  <Svg>
    <path d="M10 6h10M10 12h10M10 18h10M4 4.5l1.5-1V9M3.5 13.5a1.5 1.5 0 1 1 2.6 1L3.5 17h3" />
  </Svg>
);

export const QuoteIcon = () => (
  <Svg>
    <path d="M5 6v12M9 8h11M9 12h11M9 16h7" />
  </Svg>
);

export const CodeBlockIcon = () => (
  <Svg>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M10 9l-3 3 3 3M14 9l3 3-3 3" />
  </Svg>
);

export const RuleIcon = () => (
  <Svg>
    <path d="M3 12h18" />
  </Svg>
);

export const LinkIcon = () => (
  <Svg>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </Svg>
);

export const TableIcon = () => (
  <Svg>
    <rect x="3" y="4" width="18" height="16" rx="1" />
    <path d="M3 10h18M3 15h18M9 4v16M15 4v16" />
  </Svg>
);

export const TaskListIcon = () => (
  <Svg>
    <path d="M12 6h8M12 12h8M12 18h8" />
    <path d="M4 6l1.5 1.5L8.5 4.5M4 12l1.5 1.5 3-3" />
    <rect x="4" y="16" width="4.5" height="4.5" rx="1" />
  </Svg>
);

export const CalloutIcon = () => (
  <Svg>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M12 11v5M12 8v.01" />
  </Svg>
);

export const TocIcon = () => (
  <Svg>
    <path d="M4 6h12M8 12h8M8 18h8M20 6v.01M20 12v.01M20 18v.01" />
  </Svg>
);

export const ImageIcon = () => (
  <Svg>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="M4 18l5-5 3 3 4-4 4 4" />
  </Svg>
);

export const UndoIcon = () => (
  <Svg>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
  </Svg>
);

export const RedoIcon = () => (
  <Svg>
    <path d="M15 14l5-5-5-5" />
    <path d="M20 9H10a6 6 0 0 0 0 12h3" />
  </Svg>
);
