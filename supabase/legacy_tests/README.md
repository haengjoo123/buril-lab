# 이전 SQL 검증문 보관소

이 폴더의 SQL은 CI와 `supabase test db`가 실행하지 않는 과거 검증문입니다. 기준선 전환 전
증분 migration을 확인하던 절차형 검증문 8개와, 이후 권한이 바뀌면서 `supabase/tests/`의
새 파일로 대체된 이전 pgTAP 파일 2개(`baseline_permissions_ops11.sql`,
`ops5_expand_permissions.sql`)를 이력으로 보존합니다.

현재 활성 DB 검사는 `supabase/tests/`의 pgTAP 파일 전체입니다. 파일 목록과 해시는
`scripts/verify-database-release-safety.mjs`가 고정합니다.
