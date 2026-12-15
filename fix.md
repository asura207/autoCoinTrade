# autoCoinTrade 변경 내역과 독립 검토 가이드

2026-12-15 10:14 KST 기준 · 검토 대상 `afddad8` · 운영 원장 SQLite · 금액 단위 원

## 1. 현재 판단

**1~3단계와 일별 점검은 운영 중이다. 4~5단계 실전 적용은 보류한다.** 이 문서는 검토 자료다. 단계 변경, 주문 실행, 한도 변경에 대한 사용자 승인은 별도로 확인한다.

| 검토 질문 | 현재 답과 근거 |
|---|---|
| 실전 매수가 왜 없었나? | 12월 15일 09:42에 선택·가동된 유일한 봇은 `bot_10`이었다. 성과 심사가 A/B 모두를 보류했다. 당시 AI는 이 봇에 매수를 허용하고 비중을 0.5로 제한했다. |
| 미국장 때문인가? | 내부 AI의 약세장 판정은 확인했다. 미국 지수와 실전 매수 빈도 사이의 인과관계는 검증하지 않았다. 실전 최종 매수는 12월 12일 00:01로 13일 패치 이전이므로 거래 공백 전체를 패치로 설명할 수도 없다. |
| 제한이 과도했나? | 기존 심사는 이전 로직의 손익을 섞었고, 보류 시 실전 신호 탐색도 건너뛰었다. 이 두 문제는 수정했다. 제한을 완화하면 순익이 증가한다는 근거는 아직 없다. |
| 지금 진입 가능한가? | 첫 일별 점검에서 현행 10개 봇 모두 성과 기준 미달이다. `bot_10`은 A 0건, B 1건 청산이다. 현재 기준을 그대로 적용해도 충분한 성과가 쌓이면 기존 주문 경로에서 진입할 수 있다. 4단계 검토 알림이 실전 거래의 필수 조건은 아니다. |

### 수치의 기준 시점

- **수정 전 09:42** — `bot_10` 최근 28일 모의 청산 154건, 실현손익 −83,491원, PF 0.643, 평가 수익률 −8.93%, MDD 10.43%. A 돌파 77건 −76,349원, B 반등 77건 −7,142원. 이 수치를 새 버전의 성적으로 사용하지 않는다.
- **12월 13일 20:33:31부터 15일 10:14까지** — 전체 모의 매수 16건 중 14건 청산. 신규 실전 BUY 주문 의도 0건. 주문 의도는 거래소 접수·체결이나 내부 함수 호출과 다르다.
- **DOGE 사례** — 15일 07:51:57 B 모의 매수, AI 모의 가중치 0.5, 10:00:18 청산 −149원. 당시 실전 탐색은 성과 심사에서 멈췄다. 모의·실전의 지표 설정, 보유 상태, 호가 검사가 다르므로 같은 실전 주문이 성립했을지는 알 수 없다.
- **첫 저장 점검 10:03:20** — 일별 건수는 전일 09시 이상 당일 09시 미만으로 실전 매수 0건, 모든 버전 모의 청산 17건이다. 반면 전략표는 실제 점검 시점의 현행 버전 28일 청산 14건이다. DOGE 청산은 후자에만 포함된다. 15일 09시 이후 차단 수집을 배포했으므로 첫 일별 차단 0건은 수집 전 구간이다. 16일 일별 수치도 일부 구간만 관측했다.

## 2. 변경 이력과 검토 위치

| 커밋 | 변경 내용 | 확인할 위치 |
|---|---|---|
| `aa22458` · v0.0.41 | 실전 진입 심사, 종목별 위험 제한, 진입 버전·설정 저장 | [전략 위험 관리](backend/common/strategy_risk.mjs), [주문 선점](backend/common/live_order_guardrail.mjs) |
| `3b5dad3` · `6a4f76a` | 전략별 ATR·스윙 청산, 확정봉 검증, 전환 신호 중복 방지 | [전략 엔진](backend/common/algo_lab_service.mjs) |
| `d781106` · v0.0.44 | AI 만료·장애 처리, 봇별 진단, 가상 가중 손익 | [운영 진단](backend/common/operations_monitor.mjs) |
| `55e956d` | 로그인 뒤 메뉴 복구 시 빈 화면 발생. 공통 컨텍스트의 미정의 `padding` 등 제거, 통계 페이지 크기·알림 API 경로 전달, 차트 훅·포맷터 import 복구 | [앱](frontend/src/App.jsx), [탭](frontend/src/components/tabs), [차트](frontend/src/components/charts) |
| `93d1b68` | 1~3단계. 버전별 심사, 차단 신호 관측, A/B 분리 | [서버](backend/node_server.mjs), [차단 관측](backend/common/blocked_signals.mjs), [실거래 진단](frontend/src/components/StrategyReport.jsx) |
| `bff16c4` · `afddad8` | 자동 점검, 검토 알림, 일별 전용 메뉴, 복사용 명령, 기동 지연 보완, 웹 푸시 키 초기화 참조 수정 | [점검 로직](backend/common/strategy_review.mjs), [알림](backend/common/notification_hub.mjs), [일별 화면](frontend/src/components/tabs/ReviewsTab.jsx) |

## 3. 1~3단계의 실제 동작과 판정 기준

### 1단계 — 현행 전략 표본 분리

`strategyVersion`과 `currentEntry`가 봇별 로직 기준 버전과 설정 해시를 비교한다. 기준 버전은 `0.0.44`에서 시작하며 앱 버전과 독립적이다. **로직 변경 시 담당자가 `revisions`에서 해당 봇 또는 Setup만 갱신해야 한다.** 코드 변경 자체를 자동 감지하지 않는다.

`evaluateWeeklyStrategyChampions`는 모의 매수 UUID와 봇 ID로 `strategy_entries`를 연결한다. 미분류·과거 버전은 원장에 보존하되 현행 심사에서 제외한다. 분리 전 `bot_10`의 0.0.44 기록은 저장된 설정 해시와 해당 Setup 설정을 검증한다. 전체 Arena 누적값과 심사용 기간 수치를 구분한다.

**검토할 위험** — 타 전략 전용 설정 변경, 공통 설정 변경, 설정 JSON 키 순서 변경, 구버전 보유분 청산을 각각 재현한다. A/B 외 전략은 직렬화된 설정 문자열을 해시하므로 순서만 바뀌어도 표본이 분리될 수 있다. 기간 MDD는 청산 곡선과 현재 미실현손익을 반영하며 과거 장중 저점을 완전히 재현하지 않는다.

### 2단계 — 주문과 차단 관측 분리

`runLiveTradingBotsCycle`은 선택·가동 중인 봇의 실전 매수 신호를 심사 보류 중에도 평가한다. 차단 사유가 있으면 기록 후 주문 경로를 건너뛴다. 미선택·중지·잔액 정지, 거래대금·시세 미충족 등 탐색 전 제외 대상에는 신호 기록이 없을 수 있다. 실전 신호, 차단, 주문 시도, 주문 의도, 체결을 따로 확인한다.

- `blocked_signals`는 봇·종목·버전·Setup별 고정 15분 구간의 첫 차단을 저장한다. 한 신호가 구간 경계를 넘으면 두 번 기록될 수 있다.
- `runArenaCycle`에서 30·60·240분 경과 후 2분 이내의 시세를 관측한다. 변화율은 `100 × (관측가 / 신호가 − 1)`이다. 누락값은 NULL로 유지한다.
- **해석 한계** — 수수료, 슬리피지, 체결 가능성, 중간 손절, 자금 점유를 반영하지 않는다. 차단된 신호의 평균 상승률만으로 진입 기준을 완화하지 않는다. 관측 완료율, 종목·시장 국면 편중, 연속 신호 중복과 손실 분포를 함께 본다.

### 3단계 — A/B 독립 심사

각 전략은 최근 28일 모의 청산 20건 이상, 수익률 양수, PF 1.1 이상, MDD 8% 이하, 평가점수 양수를 충족해야 한다. PF는 총이익을 총손실 절댓값으로 나눈 값이다. 이익만 있으면 통과 가능하고, 이익이 없으면 통과하지 못한다.

`bot_10`은 A/B 중 하나 이상 통과하고 봇 전체 현행 기간 MDD가 8% 이하여야 한다. 통과한 쪽 중 최고 점수로 선출 순위를 계산한다. 주문 시 해당 Setup을 재검사한다. 미상·비활성 Setup은 차단한다. BEAR의 A와 충격장의 A/B 제한, AI 유효성, 시장별 노출 한도, 일일 손실 차단, 중복 방지, 비상 정지와 보유분 청산을 함께 검증한다.

## 4. 일별 점검과 다음 단계

서버가 매일 09시 KST에 점검하며 기동 시와 30초마다 실행 필요 여부를 확인한다. `strategy_reviews.review_day`가 고유 키다. 첫 감시 정보가 오래됐거나 없으면 10분간 정상화 여부를 다시 확인한다. 중단 후 가장 최근 회차를 보완하며 빠진 과거 모든 날짜를 임의로 복원하지 않는다.

| 최초 검토일 KST | 자동 점검의 의미 |
|---|---|
| 2026-12-18 | 신호 수집 확인. 모의 감시 및 선택·가동 중인 실전 봇의 최근 스캔이 120초 이내인지 본다. 실제 차단 저장·후속 관측 완결성은 별도 확인한다. |
| 2026-12-22 | 4단계 검토. 현재 감시 정상, 최근 28일 중 동일 전략·버전의 이전 정상 점검 7회 이상, 성과 심사 통과, 청산 20건 이상, 4시간 관측 1건 이상. |
| 2026-12-29 | 5단계 검토. 앞 조건에 이전 정상 점검 14회 이상, 승인된 4단계 배포 시각부터 7일 이상, 7·14·28일 실현손익 모두 양수를 추가한다. |
| 2027-01-12 | 28일 종합 평가. 전략별 표본, 손익, 낙폭, 차단 기록을 비교한다. 날짜 도달만으로 단계가 전환되지 않는다. |

**검토 가능과 실전 적용 승인을 구분한다.** 4시간 관측 1건은 분석을 시작할 최소 조건이다. 정상 점검 횟수는 연속 가동 일수나 전략별 신호 품질을 보증하지 않는다. 7·14·28일은 서로 겹치는 기간이다. 5단계의 `phase4_deployed_at_ms`는 전역 설정이며 실제 4단계 배포 전에는 채우지 않는다. 향후 특정 전략만 제한 운영할 경우 전략별 적용 시각과 실제 운영 결과를 추가 검증한다.

- 4단계 후보는 검증·제한·정상·중단의 전환 규칙과 손실 한도를 명시하고 비용을 반영한 독립 기간 모의 검증을 우선한다.
- 5단계 후보는 중단·회복·재중단 반복, 회복 후 손실, 표본 부족, 재기동 및 비상 정지 상태를 재현한다. 자동 복귀가 수동 정지나 위험 제한을 해제하면 부적합하다.
- **일별 점검** 메뉴에서 날짜 선택 후 **프롬프트 복사**로 해당 회차의 수치와 권고를 전달한다. 복사 동작은 주문이나 변경을 실행하지 않는다. 실거래 화면의 기존 차단 진단과 일별 점검은 별도다.
- 신규 조건 충족 시 일일 리포트 수신 설정을 따르는 채널로 알린다. 웹 푸시는 구독이 필요하다. 외부 실수신은 검증하지 않았다. 알림 누락 시 `delivery`와 구독·수신 설정부터 확인한다.

## 5. 다른 에이전트의 재현 절차

먼저 `git rev-parse --short HEAD`와 `git diff afddad8..HEAD -- backend frontend tests`로 이후 변경을 확인한다. 아래 예시는 저장소 루트의 SQLite 운영 환경을 읽기 전용으로 조회한다. 다른 환경에서는 실제 사용 중인 DB와 시간대를 먼저 확인한다. 인증 정보나 원장 전체를 리뷰에 첨부하지 않는다.

```bash
python3 - <<'PY'
import sqlite3
db = sqlite3.connect("file:data/auto_coin_trade.db?mode=ro", uri=True)
queries = [
    "SELECT bot_id,is_running,last_status_msg,updated_at FROM bots WHERE is_selected_for_live=1",
    "SELECT max(buy_date) AS last_buy_kst FROM trades",
    "SELECT max(created_at) AS last_intent_utc FROM live_order_intents WHERE side='BUY'",
    """SELECT review_day,checked_at,delivery,json_extract(report,'$.healthy'),
              json_extract(report,'$.daily'),json_extract(report,'$.advice')
       FROM strategy_reviews ORDER BY review_day DESC LIMIT 7""",
    """SELECT json_extract(j.value,'$.bot'),json_extract(j.value,'$.setup'),
              json_extract(j.value,'$.version'),json_extract(j.value,'$.count'),
              json_extract(j.value,'$.pnl'),json_extract(j.value,'$.stage')
       FROM (SELECT report FROM strategy_reviews ORDER BY review_day DESC LIMIT 1) r,
            json_each(r.report,'$.rows') j""",
    """SELECT bot_id,version,setup,count(*) AS mature,count(pct240) AS observed,
              round(avg(pct240),3) AS mean_pct
       FROM blocked_signals
       WHERE at_ms BETWEEN (strftime('%s','now')-28*86400)*1000
                       AND (strftime('%s','now')-242*60)*1000
       GROUP BY bot_id,version,setup""",
]
for sql in queries:
    cur = db.execute(sql)
    print([column[0] for column in cur.description])
    for row in cur:
        print(row)
db.close()
PY
```

마지막 쿼리는 4시간 관측 유예 2분까지 지난 신호만 대상으로 한다. 행이 없으면 관측 근거가 없다. `live_order_intents.created_at`은 이 환경에서 UTC ISO 문자열이고, 거래·점검 표시 시각은 KST, `at_ms`는 Unix 밀리초다. 날짜 비교 시 단위를 맞춘다.

인증된 웹 세션에서 `GET /api/strategy/report`는 현재 심사와 마지막 스캔, `GET /api/strategy/reviews?day=2026-12-15`는 저장된 해당 일자 결과를 반환한다. 과거 회차와 현재 평가를 같은 시점으로 취급하지 않는다.

### 회귀 검증

2026-12-15 문서 작성 시 아래 10개 스위트가 모두 종료 코드 0으로 통과했다. 주문·알림은 격리된 테스트 환경에서 검증한다. 일부 주문·배분 스위트는 심사 경계를 모의 처리하므로 `verify_strategy_risk.mjs`와 함께 본다.

```bash
set -e
for name in strategy_review notification_hub_and_journal strategy_risk operations_monitor \
  capital_tier_rotation_90cap rotation_drain_edge_cases dual_ai_and_live_universe \
  all_bots_and_execution duplicate_order_guard execution_quality_and_sizing
do
  node "tests/verify_${name}.mjs"
done
```

추가 수동 확인은 로그인 후 모든 메뉴 전환, 통계 탭에서 새로고침, 일별 날짜 변경과 복사 문자열 일치, 모바일 폭 390px, 미인증 점검 API 401, 인증 후 API 200 순으로 한다. 기존 확인에서 짧은 간격의 반복 새로고침 시 세션 조회 503이 일시 발생했다. 빈 화면이 재발하면 콘솔의 렌더링 예외와 네트워크 오류를 구분한다.

## 6. 검토 결과 작성 양식

아래 항목을 채워 **기존 수정의 적합성**과 **다음 단계 적용 가능성**을 각각 판정한다. 기능 테스트 통과와 수익성 검증은 별개다.

| 항목 | 기록할 내용 |
|---|---|
| 범위 | 검토 커밋, 운영 DB 종류, 기준 시각, 비교 기간, 봇·Setup·버전 |
| 증거 | 실전 신호·차단·주문·체결, 모의 청산 수와 PF·MDD·손익, 관측 완료율, 테스트 이름과 결과 |
| 반례 | 과거 버전 혼입, 보류 중 주문·잔액 변경, 비적격 Setup 진입, 누락·중복 관측, 기동 시 중복 발송 여부 |
| 기존 변경 | 적합 / 조건부 적합 / 부적합. 파일·함수와 재현 가능한 근거, 남은 불확실성 |
| 4단계와 5단계 | 각각 보류 / 모의 검증 가능 / 실전 승인 요청. 날짜 외에 충족·미충족 조건과 다음 재평가 시점 |
| 수정 권고 | 최소 변경 범위, 재검증 항목, 실패 시 복구 방법과 승인 필요 사항 |

위험 제한 우회나 주문 중복이 재현되면 해당 변경은 부적합으로 분류한다. 표본 부족만으로 구현 오류를 단정하지 않는다. 운영 장애 복구 시에는 미체결 주문·보유 포지션과 원장 정합성을 먼저 확인하고, 과거 DB를 덮어쓰거나 재현을 위해 실주문을 발행하지 않는다.
