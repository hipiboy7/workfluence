/**
 * 불러오는 것만으로 테마를 붙인다 — `main.tsx`가 맨 먼저 불러 화면 부품을 그리기 전에 끝난다(P24 FR-2703). CSP가 HTML 안의 스크립트를 막아 이보다 앞서
 * 붙일 수 없다: 고른 테마가 시스템 설정과 다르면 새로 고칠 때 시스템 쪽 바탕이 잠깐 보일 수 있다
 */
import { startTheme } from './theme';

startTheme();
