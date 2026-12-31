/** 불러오는 것만으로 테마를 붙인다 — `main.tsx`가 맨 먼저 불러 첫 그림 전에 끝난다(CSP가 HTML 안의 스크립트를 막는다, P24 FR-2703) */
import { startTheme } from './theme';

startTheme();
