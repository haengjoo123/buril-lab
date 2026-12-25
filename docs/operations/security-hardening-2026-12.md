# 2026년 12월 보안 점검과 개선

2026년 12월 25일에 마이그레이션을 스테이징과 운영 DB에 적용했다(이력 `20261217175342`). 두 환경의 함수 12개 정의가 같고, 스테이징의 합성 계정 검증 38개가 모두 통과했다.
웹은 이 변경이 `main`에 병합된 뒤 스테이징 검증을 거쳐 운영에 배포한다. 예전 배포 정리는 아직 하지 않았다.
사용자에게 확인 단계, 재로그인, 입력을 새로 요구하는 변경은 없다. 새로 생긴 한도는 정상 사용으로는 닿지 않는 값이다.

## 막은 허점

| 등급 | 전에는 | 지금은 | 위치 |
| --- | --- | --- | --- |
| 높음 | 로그인 없이 물을 조회하면서 황산의 CAS 번호를 붙이면, 물의 위험 정보가 황산의 결과로 저장되어 모든 사용자에게 보일 수 있었다. | 조회에 실제로 쓴 식별자로만 저장한다. 예전 행은 내용이 CAS 조회 결과임을 증명할 때만 잠깐 쓰고 새로 조회한다. | `functions/api/chemicals/_identity.ts`, `_cache.ts`, `enrich.ts` |
| 높음 | 교체된 운영 버전이 `<해시>.buril-lab.pages.dev`에서 계속 동작해, 고친 허점을 예전 주소로 다시 쓸 수 있었다. | 이 버전부터는 운영 버전별 주소에서 API가 404로 답한다. 이미 배포된 버전은 아래 절차로 지워야 한다. | `functions/api/_middleware.ts` |
| 중간 | 손님이 요청마다 손님 ID나 IPv6 주소를 바꾸면 횟수 제한에 걸리지 않았다. | 접속한 네트워크(IPv6는 /64) 단위로도 센다. IPv4의 기존 제한은 그대로다. | `_middleware.ts` |
| 중간 | 승인이 취소된 안전센터가 연구실의 활동, 위험물, 폐기 기록을 계속 읽고 요청을 보낼 수 있었다. | 센터 쪽 조회와 작성에 승인 상태를 함께 확인한다. 연구실 쪽 접근은 그대로다. | 마이그레이션 1 |
| 중간 | 유료 AI와 음성 API에 하루 한도가 없어, 탈취한 계정 하나로 비용을 계속 늘릴 수 있었다. | 계정당 경로별로 하루 500~1,000회까지 받는다. | `_middleware.ts` |
| 중간 | 아무 이름이나 조회해도 공유 캐시에 행이 쌓여 DB가 끝없이 커질 수 있었다. | 표마다 20,000행을 넘으면 결과 없는 행부터 지운다. 현재 운영은 322행과 113행이다. | `functions/api/chemicals/_cacheLimits.ts` |
| 중간 | 폐기 안내 프롬프트에 캐시 키에 없는 글이 들어가, 다른 사용자의 안내에 섞일 수 있었다. | 캐시 키가 나타내는 내용만으로 프롬프트를 만든다. | `functions/api/ai/disposal-guide.ts` |
| 낮음 | 로그인한 사용자라면 누구나 공유 AI 답변 캐시를 DB에서 직접 읽을 수 있었다. | 서버만 읽는다. | 마이그레이션 2 |
| 낮음 | 파일 정리를 건너뛰는 예전 계정 삭제 함수를 직접 부를 수 있었다. | 브라우저 역할의 실행 권한을 회수했다. 계정 삭제는 삭제 작업으로만 처리한다. | 마이그레이션 3 |
| 낮음 | 마지막 관리자가 두 가지 우회 경로로 빠져나가 관리자 없는 연구실이 생길 수 있었다. | 모든 경로에 `leave_lab`과 같은 규칙을 적용한다. | 마이그레이션 4 |
| 낮음 | 구성원이 다른 사람이 등록한 SDS 파일을 저장소에서 직접 지울 수 있었다. | 등록된 파일은 기록을 먼저 지워야 지울 수 있다. 앱의 삭제 순서와 같다. | 마이그레이션 5 |
| 낮음 | 다른 연구실의 시약장에 시약을 연결해, 그 시약장 이력에 가짜 기록을 남길 수 있었다. | 같은 연구실이나 같은 소유자의 시약장과 보관 위치만 연결된다. | 마이그레이션 6 |
| 낮음 | 로그인 없이 피드백의 운영자 항목을 꾸며 넣거나 무제한으로 보낼 수 있었다. | 운영자 항목은 서버가 정하고, 24시간에 계정당 100건, 손님 전체 300건까지 받는다. 지금까지 받은 피드백은 3건이다. | 마이그레이션 7 |

그 밖에 KOSHA 중계가 정해진 매개변수만 전달하게 했고, MSDS 엣지 캐시를 물질당 하나로 줄였으며, CAS 해석의 메모리 캐시에 상한을 두었다. HSTS는 1일에서 1년으로 늘렸다. 개발 도구의 `semver` 경고([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6))는 잠금 파일을 패치 버전으로 올려 없앴다.

마이그레이션은 `supabase/migrations/20261217175342_security_access_hardening.sql`이고, 번호는 파일 안의 절 번호다.

2026년 12월 18일에 운영 DB를 읽기 전용으로 확인한 범위에서는 악용된 흔적이 없었다. 시약 캐시 322행에 다른 물질의 결과가 저장된 행이 없고, 모든 연구실에 관리자가 있으며, 다른 연구실의 시약장에 연결된 시약도 없다. 안전센터와 SDS 파일은 아직 0건이다.

## 적용 순서

코드와 마이그레이션은 서로 의존하지 않는다. 지금 운영 중인 웹과 Android 1.0.4는 마이그레이션을 먼저 적용해도 그대로 동작한다. 다만 배포 점검은 호스팅 DB의 Advisor 결과가 기준 파일과 정확히 같아야 통과하므로 아래 순서를 권장한다.

1. PR을 열고 CI의 `supabase test db`가 통과하는지 확인한다. 로컬에서는 실제 pgTAP 대신 같은 이름의 대체 함수로 검사했다.
2. 스테이징 DB에 마이그레이션을 적용하고 아래 "적용 후 확인"을 실행한다.
3. 운영 DB에 적용하고 같은 확인을 한 뒤, 두 환경의 결과가 같은지 비교한다.
4. 두 환경의 보안 Advisor를 다시 조회해 같은 PR에서 `supabase/security-advisors/staging.json`과 `production.json`을 갱신한다.
   - `authenticated_security_definer_function_executable_public_delete_user_` 항목을 뺀다.
   - `rls_enabled_no_policy_public_ai_api_cache`(INFO, `accepted_design`) 항목을 넣는다. 서버 전용 표라서 의도한 상태다.
   - 전체는 90건으로 같다(INFO 18, WARN 72). `observed_on`은 조회한 날짜로 바꾼다.
5. PR을 병합하고 스테이징 검증을 확인한 뒤, `WEB_DATABASE_REVIEWED_SHA`를 병합 커밋으로 바꾸고 운영에 배포한다.
6. 운영 배포를 확인한 뒤 예전 배포를 정리한다.

2번을 시작해서 5번의 병합이 끝날 때까지는 `main`의 호스팅 점검이 실패하므로 다른 배포를 하지 않는다. DB 적용을 미뤄야 하면 코드만 먼저 배포할 수 있다. 이때는 4번을 건너뛰고 `WEB_DATABASE_REVIEWED_SHA`만 설정한다.

## 적용 후 확인

```sql
select has_table_privilege('authenticated', 'public.ai_api_cache', 'select') as cache_readable,
       has_function_privilege('authenticated', 'public.delete_user()', 'execute') as delete_user_callable,
       (select count(*) from pg_trigger
        where tgname in ('inventory_links_in_scope_v1', 'feedback_guard_insert_v1')) as triggers,
       (select qual from pg_policies where policyname = 'Users can delete own membership') as leave_policy;
-- 기대값: false, false, 2, 조건에 role <> 'admin' 포함

select n.nspname, p.proname, md5(replace(pg_get_functiondef(p.oid), chr(13), '')) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where p.proname in ('is_approved_safety_center_v1', 'get_safety_center_audit_logs', 'get_safety_center_risk_items',
  'get_safety_center_waste_logs', 'get_safety_center_requests', 'create_safety_center_request',
  'log_safety_center_export', 'add_safety_center_request_event', 'remove_lab_member',
  'can_delete_sds_object_v1', 'guard_inventory_links_v1', 'guard_feedback_insert_v1')
order by 1, 2;
-- 기대값: 12행, 스테이징과 운영의 해시가 같음
```

스테이징에서는 `supabase/tests/security_access_hardening.sql`의 검증을 합성 계정으로 실행하고 롤백한다. 운영에서는 정의와 권한만 비교하고 회원 데이터는 조회하지 않는다.

웹 배포 뒤에는 시약 검색, 재고의 GHS 표시, 폐기 안내, 피드백 전송을 한 번씩 확인한다. 예전 캐시를 그대로 믿지 않으므로 배포 뒤 시약마다 첫 검색 한 번은 원본을 다시 조회해 평소보다 느릴 수 있다. 재고 화면은 예전 결과를 먼저 보여 주고 뒤에서 갱신한다.

## 예전 배포 정리

Cloudflare Pages는 배포한 버전을 각각의 주소에서 계속 실행한다. 2026년 12월 18일에 공개 문서에 적힌 운영 버전 5개를 확인했고 모두 예전 코드로 응답했다. 운영 배포 기록은 147개다.

새 버전이 운영에 올라간 뒤 되돌림용으로 최근 몇 개만 남기고 나머지를 지운다. 지운 배포는 되돌릴 수 없으므로 목록을 먼저 확인받는다.

```powershell
npx --no-install wrangler pages deployment list --project-name buril-lab --environment production
npx --no-install wrangler pages deployment delete <배포 ID> --project-name buril-lab
```

목록 명령은 최근 25개만 보여 주므로 지운 뒤 다시 조회한다. 남겨 둔 예전 버전의 주소에는 이번 수정이 없다는 점도 함께 고려한다.

## 문제가 생기면

- 시약 연결이나 피드백 저장이 거부되면 해당 트리거만 지운다. 나머지 변경과 독립적이다.

  ```sql
  drop trigger inventory_links_in_scope_v1 on public.inventory;
  drop trigger feedback_guard_insert_v1 on public.feedback;
  ```

- 정상 사용자가 하루 한도에 닿으면 `_middleware.ts`의 `PAID_DAILY_LIMITS`를 올린다. 거부된 요청은 429 `RATE_LIMITED`로 답한다.
- 캐시 정리가 실패하면 `shared cache limit check failed` 경고가 남고, 조회 응답에는 영향이 없다.

## 남은 위험과 기한

- **Advisor 예외 기한**: 두 기준 파일의 `temporary_open` 항목 73건은 원래 2026년 12월 31일에 만료되어, 그날부터 품질 검사와 모든 배포가 실패할 예정이었다. 함수별로 다시 검토한 [PR #185](https://github.com/haengjoo123/buril-lab/pull/185)가 기한을 2027년 3월 31일로 늘린다. 이 PR은 12월 31일 전에 병합해야 하고, 새 기한 전에 같은 재검토를 다시 해야 한다. 이 브랜치와 함께 병합할 때 `delete_user` 항목이 충돌하면 이 브랜치의 내용(항목 삭제)을 택한다.
- AI 비용의 마지막 안전장치는 OpenAI 대시보드의 월 예산과 알림이다. 저장소에서는 설정 여부를 확인할 수 없다.
- 로그인하지 않은 사용자도 KOSHA와 PubChem 조회를 쓸 수 있으므로, 여러 주소를 쓰는 공격은 KOSHA의 하루 한도를 소진할 수 있다. 이때도 저장된 결과는 계속 보인다.
- 손님 피드백의 하루 한도는 손님 전체가 함께 쓴다. 공격을 받는 날에는 손님 피드백이 거부될 수 있고 로그인한 사용자는 영향을 받지 않는다.
