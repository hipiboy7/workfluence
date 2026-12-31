import type { ReactNode } from 'react';
import { Outlet } from 'react-router';
import { BrandMark } from '../components/icons';

/**
 * 카드 틀 (P17 설계서 J.3.1 · F-030 시안 B) — 로그인 전 화면과 비밀번호를 바꿔야 하는 동안. 옅은 바탕 가운데에 카드를 둔다.
 * 로그인 화면은 2단 분할 틀(`.auth-split`) 안에 자체 `h1`을 두고, 나머지 인증 화면은 `AuthBrand` 아래 카드 제목이 `h1`이다
 */
export function AuthLayout({ children }: { children?: ReactNode }) {
  return (
    <div className="auth">
      <main id="main" className="auth-main">
        {children ?? <Outlet />}
      </main>
    </div>
  );
}

/** 카드 위의 제품 이름 */
export function AuthBrand() {
  return (
    <p className="auth-brand">
      <span className="auth-brand-row">
        <BrandMark size={30} />
        <span>workfluence</span>
      </span>
    </p>
  );
}
