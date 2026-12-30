import type { ReactNode } from 'react';
import { Outlet } from 'react-router';
import { BrandMark } from '../components/icons';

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
export function AuthBrand({ heading = false }: { heading?: boolean }) {
  const word = (
    <span className="auth-brand-row">
      <BrandMark size={30} />
      <span>workfluence</span>
    </span>
  );
  return heading ? <h1 className="auth-brand">{word}</h1> : <p className="auth-brand">{word}</p>;
}
