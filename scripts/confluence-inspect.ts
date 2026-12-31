import { confluenceInspect } from '../apps/api/src/cli/confluence-inspect';

/** Confluence 내보내기의 건수 세기 — **본문은 `apps/api/src/cli/confluence-inspect.ts`에 있다** (P26_설계서_Import FR-2900) */
void confluenceInspect(process.argv.slice(2)).then((code) => (process.exitCode = code));
