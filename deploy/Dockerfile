# workfluence app 이미지 — Nest API + 빌드된 SPA를 한 프로세스가 서빙 (CLAUDE.md 0.2절·8.2절)
# 빌드: Linux 서버의 저장소 맨 위에서  GIT_SHA=$(git rev-parse HEAD) docker compose -f deploy/compose.yml --env-file deploy/.env build api
#       (GIT_SHA를 빼면 커밋 라벨이 unknown이 되어 반입 묶음이 묶지 않는다 — linux서버배포가이드 5절)
# 실행: deploy/compose.yml
#
# 개발과 빌드는 같은 Linux 서버에서 한다 (CLAUDE.md 0.3절, 2026-09-21 통합).

# ---------- 1) 빌드 ----------
FROM node:24-bookworm-slim AS build
ENV CI=true
RUN npm install -g pnpm@12.31.0
WORKDIR /src

# 의존성 레이어 캐시: 매니페스트만 먼저
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build \
 && pnpm --filter @workfluence/api deploy --legacy --prod /out/api \
 && mkdir -p /out/web && cp -r apps/web/dist /out/web/dist \
 # 의존성이 함께 들여온 **소스맵과 README를 지운다** (P7 FR-804). 실행에 쓰이지 않는데
 # 합쳐서 11MB이고, app 이미지 예산 400MB에 여유가 0이던 상태였다.
 # **런타임 스테이지가 아니라 여기서 지운다** — 뒤에서 지우면 앞 레이어에 그대로 남는다.
 # **라이선스 원문은 남긴다** (7절). `-name '*.md'`만 쓰면 `LICENSE.md`·`NOTICE.md`도 지워져
 # 주석이 약속한 것과 반대가 된다 — 실제로 `jose`·`ms` 등 운영 의존성이 그 이름을 쓴다
 # (P7 보안 검토 F5). 우리 `dist`의 소스맵도 남긴다 — 장애 때 필요하다
 && find /out/api/node_modules -type f \( -name '*.map' -o \( \( -name '*.md' -o -name '*.markdown' \) ! -iname 'license*' ! -iname 'licence*' ! -iname 'copying*' ! -iname 'notice*' \) \) -delete \
 # **권한은 빌드 호스트에 기대지 않고 여기서 정한다** (T-099). `COPY . .`는 호스트 파일의 권한과
 # POSIX ACL을 그대로 옮기고, 빌드가 만든 dist는 그 디렉토리의 기본 ACL을 물려받는다. 저장소에
 # `other::---` ACL이 걸리자 dist가 0660이 되어 node 사용자가 main.js도 화면 파일도 읽지 못했다 —
 # 빌드는 성공하고 컨테이너만 뜨지 않는다
 && chmod -R u=rwX,go=rX /out

# ---------- 2) 런타임 ----------
FROM node:24-bookworm-slim
# 빌드한 커밋 (P13 FR-1404). 반입 묶음을 만들 때 이 라벨이 저장소 HEAD와 같은지 본다 — 다른 커밋으로 빌드된 이미지를 담지 않게.
# 맨 뒤 층에 두지 않는다: 라벨은 층을 만들지 않는다
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.revision=$GIT_SHA
ENV NODE_ENV=production \
    WF_ENV=production \
    WF_SERVE_WEB=true \
    WF_WEB_DIST=../web/dist \
    WF_PORT=3000
# 레이아웃: /app/api/dist/main.js 가 WF_WEB_DIST를 `resolve(__dirname, '..', WF_WEB_DIST)`로 푼다.
#   __dirname=/app/api/dist → 기준 /app/api → `../web/dist` = /app/web/dist
# `../../web/dist`로 두면 /web/dist가 되어 SPA가 통째로 404인데 /api/health는 200이라
# **헬스체크가 healthy를 보고한다.** 조용히 잘못되는 유형이라 주석으로 남긴다.
WORKDIR /app/api
COPY --from=build /out/api /app/api
COPY --from=build /out/web /app/web
# 첨부 저장 경로를 **이미지 안에 미리 만들고 node 소유로 둔다.**
# 이름 있는 볼륨은 마운트 지점이 이미지에 없으면 root 소유로 새로 만들어지고, 그러면
# non-root로 도는 앱이 첫 업로드에서 EACCES로 막힌다. 미리 있으면 도커가 그 소유·권한을 옮긴다
RUN mkdir -p /data/attachments && chown -R node:node /data
# 시작 스크립트 — 사내 CA 파일(/etc/workfluence/ca/ca.pem)이 있으면 믿고 띄운다 (P11_설계서_Ops D.7)
# `COPY --chmod=0755`는 쓰지 않는다 — 원본에 ACL이 있으면 BuildKit이 ACL을 함께 옮겨 0755를 덮는다(T-099).
# `install`은 내용만 새 파일로 쓴다
RUN --mount=type=bind,source=deploy/entrypoint.sh,target=/tmp/entrypoint.sh \
    install -m 0755 /tmp/entrypoint.sh /usr/local/bin/workfluence-entrypoint
# non-root (CLAUDE.md 7절)
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/workfluence-entrypoint"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
