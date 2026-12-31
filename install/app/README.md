# Upbit AutoCoinTrade (업비트 다중 전략 자동매매 & 실시간 AI 퀀트 시스템)

[![Version](https://img.shields.io/badge/version-v0.0.54-green.svg)](history.md)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

> 업비트(Upbit) Open API를 기반으로 선택형(1~3개) 퀀트 실전 봇을 동시에 운용하고, 10대 알고리즘 상시 가상 경쟁(Always-On Arena)과 실시간 뉴스 인텔리전스, 그리고 듀얼 AI 스트리밍 시황 분석(30분 로컬 Ollama `qwen3-news` 1순위 ➔ Gemini Flash 백업 ➔ BTC 20MA 기계적 안전 모드 / 1시간 Gemini Pro 심층 교차 검증)을 결합한 통합 가상자산 퀀트 트레이딩 플랫폼입니다.
> 
> 📜 **버전별 상세 수정 이력**: [history.md](history.md) (Git 커밋 1건당 `0.0.X` 증가 규칙 적용, 웹 대시보드에서 실시간 열람 가능)

> ⚠️ **실거래 운용 전 필수 안내 (봇 전용 계좌 전제)**  
> 본 시스템의 동적 자본 배분은 **업비트 계좌의 총 평가자산(보유 원화 + 보유 코인 평가액)의 90%**를 자동매매 운용 상한으로 계산합니다. 개인이 장기 보유 중인 수동 매수 코인이 같은 업비트 계좌에 섞여 있으면 총 평가자산 기준 한도가 높게 잡힐 수 있으므로(매수 직전 실계좌 주문 가능 원화 `orderable_krw` 부족 시 자동 차단·환불 보호는 적용됨), **실거래 모드는 반드시 수동 매매와 분리된 '자동매매 봇 전용 업비트 계좌'에서 운용**하시기 바랍니다.

---


## 일별 점검과 Codex·Antigravity CLI 리포트

일별 점검에서 날짜를 고르고 **AI 수동 분석**의 **Codex 분석 요청** 또는 **Antigravity CLI 분석 요청**을 누른다. 기존 리포트가 있어도 새 분석을 요청할 수 있다. 탭마다 최근 답변과 추가 질문이 분리된다. 분석 이력에서 답변을 선택해 추가 질문을 보내거나 수정 프롬프트를 복사할 수 있다. 날짜와 도구별로 최근 30건을 표시한다. 질문과 답변은 인증된 대시보드 사용자끼리 공유된다. 인증정보와 개인정보는 입력하지 않는다.

- 첫 기동 후 다음 09시 KST부터 자동 분석이 켜진다. 자동 분석 도구는 탭과 별도로 Codex, Antigravity CLI, 사용 안 함 중 선택한다. 기존 예약과 이력은 Codex로 유지한다. 재활성화도 다음 회차부터 적용한다. 예약한 도구에서 당일 수동 분석이 완료되면 자동 분석은 생략한다.
- 서버 계정의 해당 도구 사용량을 소모한다. 수동 분석·추가 질문은 두 도구 합산으로 한국 날짜별 10회, 동시 실행 1건, 실행 제한은 5분이다. 오류가 발생하면 이력에서 확인하고 재분석한다.
- 선택일과 직전 점검 요약, 이전 리포트와 질문, fix.md, 심사·관측 관련 코드 발췌를 전달한다. 거래 원장 파일과 서버 설정 파일은 첨부하지 않는다. 알림은 일일 리포트 수신 설정을 따르며 본문은 웹에서 확인한다.
- 백엔드 서비스 계정에서 codex login status로 인증을 확인한다. Antigravity는 같은 계정에서 agy login으로 인증한다. Codex CLI 0.177.4와 Antigravity CLI 1.5.30에서 검증했다. Codex 분석이 실패하면 Antigravity CLI(`agy`)로 자동 대체 분석을 시도하며, 반대로 Antigravity CLI 실패 시에는 Codex로 대체하지 않는다. 각 CLI의 자체 기록 보관 정책이 적용된다. Docker 환경은 컨테이너 안에서 별도 CLI 설치와 인증이 필요하다. 설치 파일에 로그인 정보는 포함하지 않는다.

## 운영 코드와 설치 패키지 관리

현재 웹 서비스는 Node.js가 실행하며 Python 오케스트레이터는 독립 실행용이다. 초기 요구사항은 `initRule.md`, 배포 버전별 변경 사항은 `history.md`에서 확인한다.

- 부분 매도 후 남은 수량은 계속 감시한다. 합산 매도는 포지션 ID 순으로 원가와 매도 대금을 배분한다.
- 정정 주문과 소액 청산용 보충 매수는 저장한 주문 식별자로 조회한다. 최종 체결 확인 전에는 재주문을 보류한다.
- 원본 수정 후 `./scripts/build_install_package.sh`로 설치 패키지를 갱신한다. CI가 빌드 결과와 커밋한 패키지의 차이를 검사한다.

## 🔧 전수검사 수정 내역 (2026-12-10, v0.0.37)

실행 없이 파일 읽기만으로 전수검사한 뒤 발견한 오류를 수정했다(v0.0.37). 기존 DB는 시드 수정만으로 값이 바뀌지 않으므로, 파라미터를 바꿨다면 설정 복원(봇 설정 재저장)이 필요하다.

1. **파라미터 단일 원천화**: bot_01 K값 README 0.4 / 시드 0.3 / 코드 폴백 0.35 → **0.3**으로 통일. bot_03 절대 모멘텀 시드 1.5% / 폴백 1.2% → **1.5%**. bot_04 거래량 배수 시드 2.0 / 폴백 1.4 → **2.0**. bot_02 거래량 배수 시드 1.5 / 폴백 1.4 → **1.5**. bot_09 스파이크 시드 1.5 / 폴백 1.4 / README 2.5배 → **1.5**. bot_02 ATR 트레일링 README 1.8배 → **2.5배**, bot_05 RSI README 30 → **32**로 문서 수정. 가드레일 최소 매수 간격 Node 기본값 30초 / config·시드·README 60초 → **60초**로 통일(분할 추가 차수 30초는 유지). bot_10 RVOL Python 문서 1.5/2.0 → **1.4/1.4**로 수정(코드는 원래 1.4였다).
2. **데이터 부족 시 차단(fail-closed)**: bot_01은 MA20·15분봉이 없으면 이제 진입하지 않는다(이전에는 통과). RSI 데이터 부족 시 중립값 50.0 반환 → **null 반환**으로 변경했고, bot_05/06은 RSI가 null이면 진입하지 않는다. MACD 데이터 부족 시 0 반환 → **null 반환**. EMA는 봉 수가 period 미만이면 계산하지 않는다(첫 종가 시드 왜곡 제거). VWAP은 거래량이 0이면 현재가로 위장하지 않고 **null**을 반환한다. 상위 타임프레임 판정이 하나도 없으면 MTF를 상승 정렬로 보지 않고 **강한 하락으로 취급해 추세형 봇 진입을 차단**한다. BTC 15분봉이 없으면 급락 여부를 알 수 없으므로 **역추세 진입을 보류**한다. 캔들 캐시는 조회 실패 시 TTL 3배를 넘긴 오래된 캐시를 버린다.
3. **호가 가드 fail-closed**: `analyzeOrderbookQuality()`는 호가 데이터가 없으면 이제 **차단**한다(이전에는 통과). 실전 매수는 WS·REST 폴백으로도 호가가 없으면 진입하지 않는다. 가상거래는 5~8bps 모델 슬리피지로 대체 체결하므로 `allowMissingOrderbook:true`를 명시적으로 넘긴다. OBI 대상에 bot_08(눌림목)을 추가했고, bot_10은 **Setup A일 때만** OBI 대상이다(Setup B 반등은 제외 유지).
4. **bot_10 Setup 판별**: `buy_reason` 문자열 추론에서 **포지션에 저장하는 `setup` 필드("A"/"B") 1순위**로 바꿨다. `bot_positions`·`paper_bot_positions`에 `setup` 컬럼을 추가했고, 실전·가상·백테스트 매수 시 `sig.setup`을 저장한다. setup 정보가 전혀 없는 레거시 포지션은 보수적으로 Setup B 손절(-1.3%)을 적용한다. 도달 불가였던 `!breakout && !dip` 분기는 제거했다.
5. **트레일링 고점**: `evaluateStrategy()`는 `peakPrice`를 안 받으면 보유 포지션의 DB `highest_price`/평단가에서 고점을 복원한다(이전에는 peak=현재가라 트레일링이 무력화됐다). 가상 아레나와 백테스트의 전략 SELL 평가는 **포지션별 개별 고점**으로 바꿨다(이전에는 그룹 최고가 공유). Python bot_10도 동일하게 DB 고점으로 복원한다.
6. **MTF 누락**: 추세·스윙군 bot_08을 MTF 차단 집합에 추가했다.
7. **bot_04 스퀴즈**: 밴드폭 판정에 현재 봉을 포함한다(이전에는 1봉 늦었다). Python bot_04는 스퀴즈 1.35배 → **1.1배**, 거래량 1.3배 → **2.0배**로 Node와 통일했다(단, Python은 4시간봉 기준, Node는 15분봉 기준이라는 타임프레임 차이는 그대로 둔다).
8. **bot_06 그리드**: 2·3차 분할 기준을 최초 진입가가 아니라 **직전 분할 평단가**로 바꿨다. 이전에는 1차 가격 기준 -6%를 직전 분할 가격에 적용해 사실상 -9%까지 기다렸다. 이제 3차는 직전 분할 대비 -3%(누적 약 -6%)에서 들어간다.
9. **bot_08 눌림목**: MA20이 없으면 이격도를 999로 위장하지 않고 **null**로 처리한다. 목표 고가가 없으면 상승 여력이 있다고 보지 않는다. Python도 동일하게 수정했다.
10. **주간 로테이션**: 9단계 폴백의 마지막 `() => true`를 제거했다. 적격 봇이 없으면 **선출 없음(null)**을 반환한다. 주간 거래 횟수는 청산 완료 건만 센다(이전에는 미청산 매수도 횟수에 들어갔다). `getArenaLeaderboard`의 최소 주간 거래 기본값을 2건 → **5건**으로 통일했다.
11. **Python 동기화**: BOT_RUNNERS는 10개 봇이 전부 매핑돼 있음을 확인했다(검사 보고서의 'Python 러너 누락' 지적은 오판이었다 — `main_orchestrator.py`의 import 목록만 보고 판단한 것이다). 다만 bot_02 거래량 1.4배 → **1.5배**, bot_08 999 위장값, bot_04 스퀴즈·거래량 기준을 Node와 통일했고, Python `can_enter_position()`의 BTC 20MA 비중 축소는 REDUCE_SIZE일 때만 적용되던 것을 **BTC가 20MA 아래면 장세 판정과 무관하게 0.5배**로 바꿨다.

### 후속 수정 (2026-12-10, v0.0.38 — `f8c0bb9`)

v0.0.37을 재검토해 발견한 문제 5건을 고쳤다. `f8c0bb9` 당시에는 코드 변경만 있었고, 버전 bump·문서 정리는 v0.0.38(`6ef5c26`)에서 반영했다.

1. **bot_07 null EMA 비교 차단**: v0.0.37에서 EMA를 데이터 부족 시 null로 바꾸면서, bot_07의 비교가 그대로 남아 있었다. JS에서는 `null < 100`이 true라 EMA가 없는데도 정배열 붕괴로 오청산하고, `h.ema20 > null`이 true라 1시간봉 지지가 없는데도 진입이 통과됐다. 이제 `Number.isFinite` 가드로 EMA·RSI가 모두 유한한 수일 때만 진입·청산 판단한다. 15분봉 EMA 코드의 중복 래퍼도 정리했다.
2. **다중 분할 봇(bot_06/bot_10) 그룹 청산 복원**: v0.0.37에서 가상·백테스트의 전략 SELL을 포지션별 개별 평가로 바꾸면서, 2분할 포지션의 합산 평단가 기준 청산이 안 되게 됐다. 실전 루프는 원래 그룹 전체로 평가하고 있었는데 가상·백테스트만 달라진 것이다. 이제 가상 아레나와 백테스트도 bot_06/bot_10은 보유 포지션이 2건 이상이면 그룹 전체 기준으로 평가한다(단일 포지션 봇은 그대로 포지션별 개별 평가).
3. **SmartExit setup 필드 판별**: bot_10 판별을 setup 필드 기준으로 바꿨는데 `evaluateSmartExit`은 여전히 `buy_reason`만 봤다. Setup A 포지션이 VWAP 아래로 떨어지면 Setup B로 오인돼 ATR 하드손절을 건너뛰고, 반대로 Setup B가 VWAP 위에 있어도 ATR 손절을 맞았다. 이제 setup 필드를 1순위로 보고, 없으면 기존 `buy_reason` 추론을 쓴다(Node·Python 동일).
4. **bot_06 3차 분할 커스텀 파라미터 반영**: v0.0.37에서 3차 분할 기준을 "직전 분할 대비 step1"로 바꿨는데, `grid_step_2_pct`를 바꿔도 반영이 안 됐다. 이제 3차 분할은 직전 분할 대비 `grid_step_2_pct - grid_step_1_pct`에서 들어간다(기본값 3%/6%일 때는 전과 같은 -3%).
5. **`executeBotBuyOrder` 가상 매수 호가 기본값**: 가상 매수는 5~8bps 모델 슬리피지로 체결하는 설계인데, v0.0.37의 호가 차단이 `executeBotBuyOrder`를 거치는 가상 매수까지 막을 수 있었다. 실전은 계속 차단하고, 가상 매수만 기본 허용으로 되돌렸다(`allowMissingOrderbook: options?.allowMissingOrderbook ?? !isLive`).

**남은 알려진 제한**: 가상거래 미실현 손익은 마지막 사이클 시세가 없으면 평단가로 대체해 0으로 보인다. Python bot_04는 4시간봉, Node bot_04는 15분봉 기준이라 타임프레임이 다르다. 스마트 청산의 ATR 하드 손절(-1.6×ATR)은 변동성이 크면 고정 손절(-2.5%)보다 느슨해지지만, 실전·가상 모두 고정 손절이 뒤에서 잡아준다.

## ⚡ 비개발자·서버 배포용 Docker 원클릭 패키지 (`/install` 독립 패키지)

> **개인 API 키나 기존 DB 데이터가 전혀 포함되지 않은 100% 클린 상태로 배포됩니다!**  
> 프로젝트 내 **`/install` 폴더 하나만 복사하면 Windows / Linux / macOS 어디서든 Docker만으로 백엔드(8001), 보안 프론트엔드(9000), 내장 PostgreSQL 16(5432), SQLite WAL까지 원클릭 구동**되며, 최초 접속 시 단계별 설정 마법사가 자동으로 열립니다.

### 🌟 실행 · 빌드 · 종료 · 완전 초기화 방법

1. **Linux / macOS**:
   ```bash
   cd install
   chmod +x *.sh

   # 1) 원클릭 빌드 및 전체 서비스 기동 (PostgreSQL 16 + Backend + Frontend)
   ./AutoCoinTrade_Linux_Start.sh

   # 2) 서비스 종료 (DB 및 설정 데이터 보존)
   ./AutoCoinTrade_Linux_Stop.sh

   # 3) 초기 상태(Step 1)로 완전 리셋 (PostgreSQL 볼륨 + ./data, ./config, ./.env 일괄 삭제)
   ./AutoCoinTrade_Linux_Stop.sh --clean

   # [선택] Docker 앱 이미지만 단독 빌드 / 오프라인 배포용 .tar 아카이브 추출
   ./AutoCoinTrade_Linux_Build_Image.sh
   ./AutoCoinTrade_Linux_Build_Image.sh --save
   ```
2. **Windows**:
   - **시작**: `install/AutoCoinTrade_Windows_Start.bat` 더블 클릭 (컨테이너 자동 기동 후 `http://localhost:9000` 브라우저 오픈)
   - **종료**: `install/AutoCoinTrade_Windows_Stop.bat` 더블 클릭
   - **초기 상태 리셋**: 종료 후 `docker compose down -v` 실행 및 `install/data`, `install/config`, `install/.env` 폴더·파일 삭제

### 🧙 최초 실행 시 5단계(Step-by-Step) 설정 마법사 자동 실행
기동 후 `http://localhost:9000`에 접속하면 로그인 화면 없이 곧바로 **Step 1**부터 시작하며, **각 단계의 필수 입력 및 연동 테스트를 통과해야만 다음 단계로 진행**됩니다(상단 탭 건너뛰기 잠금 적용):

- **Step 1 (기본 & 보안)**: 웹 대시보드 보안 입장 코드(최소 4자 이상 직접 지정), 시작 거래 모드(`안전 모의투자` / `업비트 실거래`), 초기 운용 시드(최소 10만원 이상, 프리셋 제공) 설정
- **Step 2 (데이터베이스)**: **`📂 내장 SQLite 단독 모드(간편 권장)`** 또는 **`🗄️ PostgreSQL 서버 연동(Docker 내장 PostgreSQL 16 자동 감지 지원)`** 선택 — PostgreSQL 선택 시 `[🔌 DB 서버 연결 테스트]` 통과 필수
- **Step 3 (거래소 API)**: 업비트 Access/Secret Key 입력 및 **`[🔑 업비트 API 연동 테스트]`**(가용 원화 실시간 확인) — `실거래 모드`는 키 입력·검증 필수, `모의투자 모드`는 건너뛰기 허용
- **Step 4 (AI & 알림)**: Google Gemini API 키, 로컬 Ollama 뉴스 분석 서버 사용 여부·URL·모델, Telegram/Discord 실시간 알림(선택) 입력 및 **`[🧪 AI · 알림 연동 테스트]`** 지원
- **Step 5 (설치 및 구동)**: 1~4단계 설정 요약 최종 확인 후 `[🚀 설정 저장 및 프로그램 자동 설치·구동 시작]` 클릭 ➔ 영구 볼륨(`./config/upbit_config.json` AES-256-GCM 암호화 + `./config/runtime.env`)에 저장되어 **컨테이너 재시작 후에도 설정이 영구 유지**되며 즉시 메인 대시보드로 진입합니다.

👉 상세 컨테이너 구성 및 오프라인 이미지 로드 방법은 **[install/README.md](install/README.md)** 를 참조하세요.

---

## 🚀 빠른 시작 (Quick Start for Developers & AI Agents)

새로운 환경이나 다른 PC에서 프로젝트를 처음 실행할 때는 **[SETUP_GUIDE.md](SETUP_GUIDE.md)** 를 참조하세요.

### 1단계: 초기 환경 설정 (원클릭)
- **Linux / macOS**:
  ```bash
  ./setup.sh
  ```
- **Windows**:
  ```cmd
  .\setup.bat
  ```
*(Node.js >= 22.5.0 및 Python 가상환경 검증, logs/data 생성, config 파일 생성, frontend npm install을 자동으로 수행합니다.)*

### 2단계: 서비스 시작 (표준 진입점)
- **Linux / macOS**:
  ```bash
  ./start_services.sh
  ```
- **Windows**:
  ```cmd
  .\start_services.bat
  ```
- **Docker Compose (컨테이너 운영)**:
  ```bash
  docker compose up -d --build
  ```
- **웹 대시보드 로컬 접속**: [http://localhost:9000](http://localhost:9000)
- **모바일/사내 LAN 접속**: `http://<서버내부IP>:9000` (예: `http://192.168.x.x:9000`)
- **외부 인터넷 원클릭 HTTPS 터널 (LTE/외부망)**:
  ```bash
  ./start_tunnel.sh
  ```
  *(안전한 Cloudflare HTTPS 공개 주소가 터미널에 자동 발급됩니다.)*
- **기본 입장 코드**: **`stock`** *(설정 메뉴에서 언제든 원하는 코드로 변경 가능)*
- **백엔드 API**: `http://localhost:8001`

### 3단계: 서비스 중지
- **Linux / macOS**:
  ```bash
  ./stop_services.sh
  # 터널 동시 종료: ./stop_services.sh --with-tunnel (또는 ./stop_tunnel.sh)
  ```
- **Windows**:
  ```cmd
  .\stop_services.bat
  ```
- **Docker Compose**:
  ```bash
  # 일반 종료 (데이터 보존)
  docker compose down

  # 볼륨 및 초기 설정까지 완전 초기화 후 Step 1부터 재설정할 때
  docker compose down -v && rm -rf data config/upbit_config.json config/runtime.env
  ```

---

## 📌 주요 5대 핵심 메뉴 및 기능

### 1. `⚡ 실제거래 현황`
- **업비트 실계좌 자산 요약 카드**:
  - 실제 보유 원화, 주문 가능 금액, 총 매수금액, 총 평가금액, 총 평가손익(원화 및 수익률 %), 보유 코인 목록(수량, 매수평균가, 현재가, 평가손익)을 실시간 갱신.
- **실시간 거래 실행 모드 전환 배너**:
  - `🧪 가상거래(모의투자)` ↔ `⚡ 실거래(업비트 실계좌)` 모드를 원클릭으로 전환.
  - 가상거래 모드 시 **`[🔄 가상거래 이력 초기화]`** 버튼을 통해 언제든 모의투자 기록을 0원부터 클린 리셋 가능.
- **듀얼 Google Gemini AI(Flash 30분 / Pro 1시간) 실시간 시황 브리핑 & 봇별 개별 제어**:
  - 비트코인(BTC) 시세, 일봉 20MA, 4시간봉 60MA 이격도 및 거시 시장 지표를 교차 검증하여 시장 체제(`🔴 신규매수차단 (현금보유)` vs `🟢 정상거래 허용`) 및 **10대 봇(`bot_01`~`bot_10`) 각각의 `ALLOW`/`BLOCK` 개별 진입 게이트**를 자동 제어 (`BLOCK` 상태에서도 보유 포지션 익절/손절 청산 루프는 정상 유지).
  - 접이식(Collapsible) 아코디언 UI 적용 및 **Server-Sent Events(SSE) 기반 실시간 타자기(Typewriter) 애니메이션 스트리밍**.
- **주간 전략군별 TOP 1 자동 로테이션 & 미매도 포지션 보호(Graceful Drain)**:
  - 매주 월요일 09:00 KST(기본 스케줄, 또는 `⚙️ 설정`에서 수동 즉시 실행) **3대 전략군(추세·스윙 / 변동성·돌파 / 역추세·그리드)**별 모의투자(Arena) TOP 1 봇을 실전 봇(1~3개)으로 자동 선출하고 동적 자금 비율(합계 100%)을 자동 배분합니다. (참고: LLM 주간 봇 선정 브리핑은 매주 일요일 09:00 KST에 실행되며, 최종 실전 봇 배치와 자금 배분은 월요일 09:00 KST 아레나 로테이션이 결정합니다.)
  - 교체되는 기존 실전 봇이 미매도 오픈 포지션(`bot_positions`)을 보유 중이면 강제 시장가 청산 없이 **청산 대기(`Graceful Drain`)** 상태로 전환해 신규 매수만 차단하고, 보유 포지션 전량 청산 시 잔여 가용 원화를 신규 TOP 1 봇으로 자동 이관.
- **사용자가 선택한 1~3개 실전 담당 봇 전용 제어 카드 & Jack Kellogg 프라이스 액션**:
  - 10대 알고리즘 중 `⚙️ 설정`에서 수동 선택하거나 주간 자동 로테이션으로 선출된 1~3개 실전 봇(및 **Jack Kellogg VWAP + 선형 회귀 채널 프라이스 액션 `bot_10`** 포함)이 대시보드에 동적으로 노출되어 실전 매매 제어.
  - 봇별 `거래 시작`, `거래 중지`, `매수 테스트`, `매도 테스트` 제어 버튼 및 실시간 상태 모달 팝업 제공.
- **1줄(Row) 통합 실전 체결 게시판**:
  - 매수 정보와 매도 정보, 실현손익을 단일 행(Row)에서 직관적으로 추적 (미체결 보유 포지션은 매도 영역 공란 유지 후 청산 시 동일 행에 실시간 업데이트).

---

### 2. `🏆 가상거래 경쟁 (Always-On Arena)`
- **10대 알고리즘 봇(`bot_01` ~ `bot_10`) 상시 가상 시뮬레이션**:
  - LLM 거시 장세 필터를 우회하여 순수 퀀트 알고리즘의 본질적인 승률과 수익률을 검증하는 독립 가상 경쟁 무대 (각 봇 초기 가상 자본 1,000,000 KRW).
  1. **`[bot_01] 돌파봇-알파` (변동성 돌파)**: 최근 완료 일봉 20개의 꼬리 비율로 기본 K(0.3)를 최대 ±0.10 조정하고 15분 양봉 돌파 마감을 확인한다.
  2. **`[bot_02] 트렌드봇` (SuperTrend + ATR 트레일링)**: 같은 종목·주기·전환 시각당 한 번 진입하고 진입 주기의 ATR(14)로 추적 청산한다.
  3. **`[bot_03] 모멘텀봇-베타` (듀얼 모멘텀)**: 거래대금 상위 코인 중 7일 상대 모멘텀 상위 2종목 & 절대 모멘텀(> +1.5%) 스윙 전략.
  4. **`[bot_04] 스퀴즈봇` (볼린저 스퀴즈 돌파)**: 볼린저 밴드 수축 후 15분 확정 양봉의 상단 돌파와 거래량을 확인한다.
  5. **`[bot_05] 볼린저봇-감마` (볼린저 역추세 반등)**: 15분봉 볼린저 밴드 하단(-2σ) 터치 & RSI <= 32 극단 과매도 반등 단기 매매.
  6. **`[bot_06] 그리드봇` (다단계 분할 매수 그리드)**: 하락 구간별 단계적 분할 매수로 평단가를 낮추고 리바운드 시 분할 청산.
  7. **`[bot_07] 크로스봇` (MACD + RSI 골든크로스)**: 15분 확정봉 MACD 상향 교차와 RSI 45~65를 확인한다. 하향 교차도 확정봉 기준으로 청산한다.
  8. **`[bot_08] 눌림목봇` (정배열 20일선 눌림목)**: 일봉이나 4시간봉에서 상승 추세와 같은 주기의 20선 지지 및 확정 양봉을 확인한다.
  9. **`[bot_09] 스캘퍼봇` (거래량 폭발 모멘텀 스캘퍼)**: 직전 20캔들 평균 대비 1.5배 이상 거래량 급증 + 단기 모멘텀 스캘핑.
  10. **`[bot_10] 잭 켈로그 프라이스액션` (Jack Kellogg VWAP·선형회귀 모멘텀)**: 4대 핵심 지표(당일/롤링 VWAP, 20봉 선형 회귀 채널 LRC ±2σ, 거래량 폭발 RVOL, 당일 09시 시가·전일 종가·전일 고저가) 기반 돌파(Setup A) 및 과매도 2분할 반등(Setup B) 매매.
- **TOP 3 랭킹 포디움 (Podium)**:
  - 🥇 1위(Gold), 🥈 2위(Silver), 🥉 3위(Bronze) 모델을 상단에 3단 카드 형태로 하이라이트 표시 (실시간 수익률, 총 평가자산, 승률, 최근 시그널).
- **실시간 리더보드 & 가상 매매 체결 일지**:
  - 10대 알고리즘 봇 전체의 실시간 수익률, 승률, 최대 낙폭(MDD), 총 평가자산, 가용현금 실시간 순위 리더보드.
  - 행 클릭 시 해당 봇의 가상 체결 내역만 즉시 필터링 조회.
- **아레나 제어 버튼**:
  - **`[🔄 실시간 검증 실행]`**: 10초 대기 없이 즉시 시뮬레이션 1사이클 강제 실행.
  - **`[초기화 (100만원 리셋)]`**: 10대 알고리즘 봇을 초기 자본 100만 원, 0% 수익률, 0건 체결로 클린 리셋.

---

### 3. `📈 통계`
- **실제거래 ↔ 가상거래 통계 탭 전환**: 실제 실계좌 거래 통계와 가상거래(모의투자) 통계를 원클릭으로 상호 전환 조회.
- **기간별 탭**: `일별 통계` / `주별 통계` / `월별 통계` 지원 (새로고침 시 선택 탭 유지).
- **통계 시작 기준일**: `2026.10.01`부터 누적 집계.
- **누적 수익 곡선(Line Chart)**: 기간별 실현 손익 추이 및 누적 수익률 시각화.
- **명확한 손익 색상 표준**:
  - **이익 (> 0)**: 빨간색 (`#ef4444`)
  - **손해 (< 0)**: 파란색 (`#3b82f6`)
  - **0원 (= 0)**: 회색/검정 뱃지
- **코인별 손익 기여도 순위 테이블**: 가장 많이 거래된 코인 순 정렬, 코인별 누적 실현 손익 및 거래 횟수, 승률 순위 표기.

---

### 4. `📰 뉴스 (실시간 뉴스 피드 & AI 종합 분석)`
- **Google News & TokenPost 실시간 RSS 수집 엔진**:
  - 중복 링크 방어 및 30분 주기 백그라운드 자동 수집 + **`[🔄 최신 뉴스 즉시 수집]`** 버튼 제공.
  - 호재/악재 감성 분석(`▲ 호재`, `▼ 악재`, `● 중립`) 및 자동 해시태그 태깅(`#비트코인`, `#이더리움`, `#ETF` 등).
- **50건 단위 목록 뷰 & 행(Row) 높이 동일화 (48px)**:
  - 모든 행의 높이를 `48px`로 고정하고, 긴 제목은 줄바꿈 없이 1줄 말줄임표(`...`)로 깔끔하게 처리.
  - 마우스 호버 시 기사 전체 제목과 요약문 툴팁(`title`) 제공, 클릭 시 새 탭에서 원문 링크 오픈.
- **통합 검색 및 필터링**:
  - 날짜 범위(시작일/종료일) 캘린더 검색, 키워드 검색, 인기 태그 원클릭 필터 지원.
- **Gemini AI 뉴스 종합 분석 (SSE 스트리밍)**:
  - 수집된 250+ 건의 뉴스와 시장 흐름을 종합 진단하여 한 글자씩 부드러운 타자기 애니메이션으로 스트리밍 출력.

---

### 5. `⚙️ 설정 (시스템·보안 및 동적 투자금 통합 관리)`
- **실전 담당 봇 선택 및 동적 투자금 배분 패널**:
  - 10대 봇 중 실전에 투입할 담당 봇을 1~3개 선택.
  - 선택된 봇만 투자금 설정 패널에 동적으로 렌더링되며, 자금 비율 합계 100% 검증 및 소수점 버림(`Math.floor`) 내림 계산 적용.
- **거래 실행 모드 설정**: 가상거래(모의투자) ↔ 업비트 실거래 모드 원클릭 전환.
- **봇별 별명(Nickname) 및 파라미터 수정**: 손절율, 익절율, 최소 거래대금, 전략별 계수 실시간 반영.
- **🔐 보안 및 입장 코드(Gate Code) 설정**:
  - 기본 입장 코드: **`stock`** (한글 자판 오타 `ㄴ새차` 자동 변환 지원)
  - 설정 화면에서 현재 적용된 코드를 확인(보기/숨기기)하고, 원하는 새 코드로 언제든 변경 저장 가능 (`.env`의 `GATE_CODE`와도 연동).
  - 변경 시 로컬 SQLite 및 원격 PostgreSQL에 실시간 양방향 동기화.
- **API 키 관리 & AES-256-GCM 보안 볼트(Vault)**: 업비트 Open API 키, Google Gemini 키, 텔레그램·디스코드 알림 자격증명을 AES-256-GCM(`enc:v1:...`)으로 암호화 저장하고 자동 마이그레이션(권한 `0600`) 및 마스킹 표시 지원.
- **🔔 멀티채널 실시간 알림 허브 (Telegram · Discord · WebPush)**: 실전 매수·매도 체결, 서킷 브레이커, 잔고 0원 중지, 주간 TOP 1 로테이션 및 Graceful Drain 자금 이관 이벤트를 실시간 발송하며 채널별/이벤트별 On·Off 토글과 테스트 발송 지원.
- **데이터 마이그레이션 (JSON)**: SQLite 전체 DB 백업 내보내기(Export) 및 무결성 복원(Import).

---

## ⚡ v0.0.29 기관급 퀀트 고도화 아키텍처 (5대 핵심 확장)

1. **업비트 WebSocket 실시간 스트림 허브 & 틱 반응형 스마트 청산 (`backend/common/upbit_ws_hub.mjs`)**:
   - `wss://api.upbit.com/websocket/v1` 실시간 `ticker`·`orderbook`·`trade` 스트림 구독, 지수 백오프 재연결 및 60초 하트비트, `> 5,000ms` 지연 시 REST 자동 폴백 전환 (`WS 실시간` / `REST 폴백` 배지 표기).
   - 실전 오픈 포지션 보유 종목 급변 시 10초 폴링을 기다리지 않고 즉시 손절·본절·ATR 트레일링 청산(`triggerTickReactiveSmartExit`, 종목별 `1,500ms` 디바운스 락) 수행.
2. **히스토리컬 캔들 정량 백테스팅 & Walk-Forward 검증소 (`backend/common/backtest_service.mjs`)**:
   - `historical_candles` / `backtest_runs` DB 캐시 기반 Zero Look-Ahead Bias 봉 단위 시뮬레이션(수수료 0.05% + 슬리피지 bps 반영).
   - 70% In-Sample 최적화 ➔ 30% Out-of-Sample 검증, Sharpe/Sortino/CAGR/MDD/Profit Factor 산출, SVG 자산 곡선 및 원클릭 파라미터 반영(`[📊 백테스트 검증]` 모달).
3. **체결 품질(OBI · 스프레드 가드) · MTF 역추세 필터 · ATR 변동성 역가중 사이징 & 슬리피지 원장 (`backend/common/execution_quality_service.mjs`)**:
   - 호가 스프레드(`> 0.35%`) 또는 상단 매도벽 불균형(`OBI < -0.45`) 시 돌파형 봇 진입 보류, 60m+240m 상위 타임프레임 동반 하락장 역추세 돌파 차단.
   - 14봉 ATR% 역가중 포지션 사이징(최소 안전 주문 `5,250원` 보장) 및 체결별 `expected_price`, `slippage_bps`, `atr_sizing_mult` 원장·통계 집계.
4. **멀티채널 알림 허브 & 인터랙티브 캔들스틱 타점 차트 (`backend/common/notification_hub.mjs`)**:
   - Telegram Bot API · Discord Webhook · WebPush 통합 브로드캐스트.
   - 체결 일지 및 통계 테이블 `[📈 타점]` 버튼으로 캔들스틱 + VWAP · 20봉 선형회귀채널(LRC) · 20MA + 매수(▲)/매도(▼) 체결 마커 차트 모달 열람.
5. **AES-256-GCM 암호화 볼트 & Docker Compose / GitHub Actions CI (`backend/common/crypto_vault.mjs`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`)**:
   - Node.js ↔ Python(`llm_filter_worker.py`) 상호 복호화 호환 AES-256-GCM 볼트, 비루트(non-root) 멀티스테이지 컨테이너 빌드 + 헬스체크, GitHub Actions CI 자동 검증 파이프라인.

---

## 🛡️ 5중 실전 중복 주문 차단 하드 가드레일 (Hard Guardrail, `v0.0.30` / `fcc1635`)

전략 버그, 네트워크 타임아웃, 비동기 루프 중첩, 또는 Node.js↔Python 좀비 프로세스 동시 기동 같은 장애 상황에서도 **실전 업비트 계좌의 연속 결제(중복 매수·중복 매도) 사고를 원천 봉쇄**하기 위해 주문 실행 최하단에 5중 하드 가드레일을 강제 적용했습니다(`backend/common/live_order_guardrail.mjs`, `backend/node_server.mjs`, `bots.py`, `main_orchestrator.py`):

1. **Layer 1 — 단일 실전 실행 주체(`LIVE_EXECUTOR_OWNER`) & 원자적 프로세스 리스 락(`live_executor_lease`)**:
   - 기본값 `LIVE_EXECUTOR_OWNER=node` 고정: 일치하지 않는 프로세스(예: Python 워커)는 `POST /v1/orders` 진입 즉시 하드 차단.
   - SQLite `BEGIN IMMEDIATE` 트랜잭션 기반 단일 행 리스(`TTL 30초`, `owner_id + pid + host`) 미보유 프로세스(좀비·중복 터미널)는 실전 주문을 절대 실행 불가.
2. **Layer 2 — 2단계 커밋(2PC) 선차감 + 업비트 `identifier` 멱등성 + 타임아웃 정산(`live_order_intents`)**:
   - API 호출 전 `BEGIN IMMEDIATE`로 `live_order_intents(status='PENDING')` 버킷 선점 및 `bots.virtual_krw` 원자적 선차감.
   - 모든 실전 `POST /v1/orders`에 `identifier: intent_id`(UUID)를 전송하여 거래소 레벨 중복 주문 차단.
   - 네트워크 타임아웃/`5xx` 시 **절대 맹목 재시도·조기 환불 금지** ➔ `UNKNOWN_TIMEOUT` 잠금 후 다음 정산 사이클에서 `GET /v1/order?identifier={intent_id}`로 체결 확정 또는 `404 order_not_found` 확인 시 `WHERE refunded = 0` 조건으로 정확히 1회 안전 환불.
3. **Layer 3 — 비동기 루프 중첩 방지(Re-entrancy Mutex) & 중복 매도 차단(`closing_lock` + `sell:<uuid>`)**:
   - `isLiveCycleRunning` + 시작 타임스탬프 뮤텍스(180초 초과 고착 시 경고 후 안전 복구)로 지정가 폴링 중 루프 중첩 차단.
   - 동일 `order_uuid` 포지션 동시 중복 매도 차단(단, 보유 포지션 청산 및 **Graceful Drain** 매도는 매수 쿨다운·상한·비상 정지에 절대 차단되지 않음).
4. **Layer 4 — 최후 하드 상한 (쿨다운 · 빈도 · 일일 캡)**:
   - 청산 후 재진입 쿨다운 `900초`(15분), 봇별 최소 매수 간격 `60초`(`bot_06`/`bot_10` 분할 추가 차수 `30초`), 봇별 시간당 `3회` · 일일 `12회`(00:00 KST), 전체 실전 풀 일일 `30회` 하드 캡 강제.
5. **Layer 5 — 이상 감지 자동 비상 정지(Auto Kill-Switch) & UI 경보 + 7대 장애 스트레스 테스트**:
   - 5분 내 동일 봇 차단 `5회` 이상 누적, `virtual_krw < 0`, 또는 미해결 `UNKNOWN_TIMEOUT` `2건` 이상 감지 시 즉시 `is_running = 0` 자동 비상 정지(10대 가상 Arena는 비간섭 유지) 및 `⚡ 실제거래 현황` 경고 배지·비상 정지 모달 팝업 노출(`GET /api/guardrail/status`).
   - 격리 임시 DB + Mock 업비트 API 기반 7대 장애 시나리오 자동 검증: `npm run test:guardrail` (`node tests/verify_duplicate_order_guard.mjs`).

---

## 🛡️ 가상거래 vs 실거래 원장 분리 및 퀀트 안전 설계

| 구분 | 실거래 (Live Trading) | 가상거래 (Paper Trading) |
|---|---|---|
| **실행 방식** | 업비트 실제 주문 API 호출 | 업비트 실시간 호가 기반 가상 체결 (`paper-bid-*`) |
| **자금 소진** | 실제 업비트 계좌 원화 소진 | **실제 자금 소진 0원 (100% 안전)** |
| **체결 원장 테이블** | `trades` | `paper_trades` |
| **보유 포지션 테이블** | `bot_positions` | `paper_bot_positions` |
| **이력 초기화** | 불가 (실거래 내역 보존) | **[🔄 가상거래 이력 초기화] 지원** |

- **자금 격리 및 트랜잭션 락**: 봇별 할당 자금 범위 내에서만 주문 발행, 타 봇 포지션 침범 금지.
- **전량 매도(`get_balance`) 직접 호출 금지**: 본인 봇의 포지션 수량(`volume`)만 지정하여 분할 매도.
- **BTC 시장 체제 필터 (Regime Filter)**: 비트코인이 20MA(일봉) 및 60MA(4시간봉) 하회 시 신규 매수 전면 차단 (`HOLD_CASH`).
- **잔고 0원 이하 비상 정지**: 잔고 소진 시 모든 봇을 즉시 정지하고 대시보드 경고 모달 팝업 노출.
- **API Rate Limit 방어**: 120ms 최소 호출 간격 유지 및 중앙 시세 캐싱.

---

## 📂 프로젝트 구조

```text
autoCoinTrade/
├── .github/workflows/
│   └── ci.yml                       # GitHub Actions 자동 문법·단위·가드레일·빌드 CI
├── install/                         # [원클릭 무설치 배포 패키지] 비개발자용 독립 실행 폴더
│   ├── AutoCoinTrade_Windows_Start.bat # Windows 원클릭 설치·실행 런처
│   ├── AutoCoinTrade_Windows_Stop.bat  # Windows 원클릭 전체 종료 스크립트
│   ├── AutoCoinTrade_Linux_Start.sh    # Linux 원클릭 설치·실행 런처
│   ├── AutoCoinTrade_Linux_Stop.sh     # Linux 원클릭 전체 종료 스크립트
│   ├── app/                         # 패키징된 최신 소스 및 프론트엔드 정적 번들 (비밀키 제외)
│   └── README.md                    # 비개발자를 위한 원클릭 상세 설치 매뉴얼
├── backend/
│   ├── node_server.mjs              # [메인 백엔드] Node.js 22 + SQLite/PG + Upbit API + Dual AI(Ollama/Gemini) + REST/SSE
│   └── common/
│       ├── algo_lab_service.mjs     # 10대 알고리즘 상시 가상 경쟁(Arena) 및 주간 TOP 1 로테이션 엔진
│       ├── backtest_service.mjs     # Zero Look-Ahead 과거 캔들 백테스팅 & Walk-Forward(70/30) 엔진
│       ├── crypto_vault.mjs         # Node↔Python 호환 AES-256-GCM API 키 암호화 볼트
│       ├── execution_quality_service.mjs # 호가 불균형(OBI)·스프레드 가드·MTF·ATR 사이징·슬리피지 원장
│       ├── live_order_guardrail.mjs # 5중 실전 중복 주문 차단 하드 가드레일(리스·2PC·identifier 정산·Hard Cap·Kill-Switch)
│       ├── log_rotator.mjs          # KST 일일 로그 로테이션 및 7일 자동 정리
│       ├── news_service.mjs         # 구글 뉴스 & 토큰포스트 RSS 파싱, 감성 분석, 태그 추출
│       ├── notification_hub.mjs     # Telegram · Discord · WebPush 멀티채널 알림 허브
│       ├── pg_db.mjs                # PostgreSQL 비동기 풀 및 SQL 변환 레이어
│       ├── pg_sync.mjs              # PostgreSQL 16 실시간 데이터 동기화 매니저
│       ├── sqlite_db.mjs            # SQLite 3 (WAL 모드, busy_timeout 5000ms) 어댑터
│       └── upbit_ws_hub.mjs         # [메인 시세 허브] 업비트 WebSocket 멀티플렉서 + 틱 반응형 청산 + REST 폴백
├── agentBot/
│   └── bot_10_jack_kellogg.py       # [Python 전략 모듈] Jack Kellogg VWAP + 선형 회귀 채널 봇 (`bot_10`)
├── market_hub.py                    # [Python 독립 전용 시세 캐시] Python 오케스트레이터 전용 (Node `upbit_ws_hub.mjs`와 분리)
├── bots.py                          # [Python CLI] 10대 전략 봇 & 5중 가드레일 (LIVE_EXECUTOR_OWNER=python 시 독립 가동)
├── llm_filter_worker.py             # [Python CLI] 로컬 Ollama/Gemini Dual AI 10대 봇 개별 제어 워커
├── main_orchestrator.py             # [Python CLI] 멀티프로세싱 슈퍼바이저 오케스트레이터 (이중 실행 원천 차단)
├── init_db.py                       # DB 스키마 및 자동 마이그레이션(가드레일·백테스트·로테이션·듀얼 AI)
├── config/
│   ├── upbit_config.json            # 업비트·Gemini·알림 설정 파일 (Git 추적 제외, AES-256-GCM 암호화 저장)
│   └── upbit_config.example.json    # 설정 파일 템플릿 (LIVE_EXECUTOR_OWNER·Ollama·가드레일 기본값 포함)
├── data/
│   └── auto_coin_trade.db           # 로컬 SQLite 데이터베이스 (WAL 모드, Git 추적 제외)
├── docs/
│   ├── QA_CHECKLIST.md              # 전수 QA 체크리스트 및 결함 수정 보고서
│   └── ENHANCEMENT_PROMPTS.md       # 퀀트 고도화 아키텍처 설계 프롬프트
├── frontend/
│   ├── server.mjs                   # 보안 강화 정적 파일 + /api 리버스 프록시 서버 (Port 9000)
│   ├── src/
│   │   ├── App.jsx                  # 프론트엔드 메인 React 컴포넌트 (5대 메뉴, 가드레일 배지/모달, 백테스트, 타점 차트)
│   │   ├── main.jsx                 # React 엔트리포인트
│   │   └── styles.css               # 다크 테마, 2:8 레이아웃, 모바일 반응형, 48px 고정 테이블 스타일
│   ├── index.html
│   ├── package.json
│   └── vite.config.js               # 0.0.0.0 바인딩, allowedHosts, /api 프록시 설정
├── scripts/
│   ├── build_install_package.sh     # `/install` 원클릭 배포 패키지 자동 동기화 스크립트
│   ├── setup_postgresql.sh          # PostgreSQL 16 계정 및 데이터베이스 자동 설치/설정
│   ├── setup_wireguard.sh           # WireGuard VPN + 방화벽 보안 접속 설정
│   ├── migrate_sqlite_to_pg.py      # SQLite -> PostgreSQL 전체 데이터 마이그레이션
│   ├── run_backend.sh / .bat        # 백엔드 단독 구동 스크립트
│   ├── run_frontend.sh / .bat       # 프론트엔드 단독 구동 스크립트
│   ├── install_startup.bat / uninstall_startup.bat # [Windows] 부팅 자동 시작 등록/해제
│   └── start_silent.vbs             # [Windows] 콘솔 창 없는 무음 백그라운드 런처
├── tests/                           # 격리 임시 DB + Mock API 자동화 검증 스위트 (`npm run test:all`)
│   ├── verify_duplicate_order_guard.mjs # 5중 중복 주문 가드레일 7대 장애 스트레스 테스트
│   ├── verify_rotation_drain_edge_cases.mjs # 주간 로테이션 & Graceful Drain Zero-Sum 검증
│   ├── verify_all_bots_and_execution.mjs    # 10대 봇 실전/가상 체결 E2E 검증
│   ├── verify_upbit_ws_hub.mjs      # WebSocket 허브·폴백·틱 청산 검증
│   ├── verify_backtest_engine.mjs   # 백테스트 & Walk-Forward 검증
│   ├── verify_execution_quality_and_sizing.mjs # OBI/MTF/ATR 사이징·슬리피지 검증
│   ├── verify_notification_hub_and_journal.mjs # 멀티채널 알림·타점 차트 마커 검증
│   ├── verify_crypto_vault.mjs      # AES-256-GCM 암호화 볼트(Node↔Python) 검증
│   ├── verify_ollama_integration.mjs# 로컬 Ollama 3중 Fallback 검증
│   ├── verify_log_rotation.mjs      # KST 일일 로그 로테이션 검증
│   ├── qa_full_verification.mjs     # 백엔드 전수 QA 통합 검증
│   └── qa_python_verification.py    # Python 워커·DB·전략 유닛 테스트
├── setup.sh / setup.bat             # [표준 초기 설정] Linux / Windows 원클릭 환경 구축
├── start_services.sh / .bat         # [표준 서비스 시작] 백엔드(8001) + 프론트엔드(9000) 백그라운드 실행
├── stop_services.sh / .bat          # [표준 서비스 중지] PID/포트/저장소 경로 기준 안전 종료
├── run_orchestrator.sh / .bat       # Python 멀티프로세싱 오케스트레이터 실행 (LIVE_EXECUTOR_OWNER 준수)
├── start_tunnel.sh / stop_tunnel.sh # [외부 접속 터널] Cloudflare HTTPS 보안 주소 발급/종료
├── Dockerfile / docker-compose.yml  # 멀티스테이지 비루트(non-root) 컨테이너 배포 구성
├── .env.example                     # 환경 변수 템플릿 (실제 .env는 Git 추적 제외)
├── LICENSE                          # Apache-2.0 오픈소스 라이선스
├── package.json                     # 프로젝트 루트 npm 패키지 및 테스트 스크립트 메타데이터
├── history.md                       # 커밋 1건당 0.0.X 버전 변경 이력 (웹 대시보드 연동)
├── README.md                        # 프로젝트 종합 안내서 (본 파일)
├── SETUP_GUIDE.md                   # 다중 PC 및 AI Agent 전용 세팅·검증 가이드
├── howtorun.md                      # 상세 실행·운영 사용자 가이드
├── initRule.md                      # 프로젝트 절대 원칙 및 핵심 요구사항 명세
└── prompt.md                        # 시스템 복원 및 AI Agent 감사 마스터 프롬프트
```

---

## ⚙️ 설정 파일 (`config/upbit_config.json` & `config/runtime.env`)

```json
{
  "setup_completed": false,
  "access_key": "업비트_OPEN_API_ACCESS_KEY",
  "secret_key": "업비트_OPEN_API_SECRET_KEY",
  "trade_mode": "paper",
  "request_timeout_sec": 5.0,
  "delay_threshold_ms": 800,
  "gemini_api_key": "GOOGLE_GEMINI_API_KEY",
  "gate_code": "stock",
  "use_local_ollama_news": false,
  "ollama_base_url": "http://192.168.0.100:11434",
  "ollama_news_model": "qwen3-news",
  "ollama_timeout_ms": 120000,
  "live_executor_owner": "node",
  "live_lease_ttl_sec": 30,
  "live_reentry_cooldown_sec": 900,
  "live_min_buy_interval_sec": 60,
  "live_max_buys_per_bot_hour": 3,
  "live_max_buys_per_bot_day": 12,
  "live_max_total_buys_day": 30
}
```

- **`setup_completed` & `config/runtime.env`**: 최초 기동 시 `false`로 시작하여 5단계 초기 설정 마법사를 유도하며, 마법사 완료 시 `true` 전환 및 영구 볼륨 내 `config/runtime.env`(`0600` 권한)에 환경변수가 보존됩니다.
- **`trade_mode`**: `"paper"` (가상거래 모의투자 모드) 또는 `"live"` (업비트 실거래 모드)
- **`live_executor_owner`**: `"node"` (기본값, Node.js 백엔드 단독 실전 주문 권한) — Python 이중 주문 원천 차단
- **`access_key` / `secret_key` / `gemini_api_key`**: 저장 시 AES-256-GCM 암호화 볼트(`enc:v1:...`, 권한 `0600`)로 자동 보호됩니다.

---

## 📱 모바일 최적화 및 외부 접속 환경

- **반응형 웹 UI (Mobile Responsive)**:
  - 데스크톱: 좌측 20% 메뉴 + 우측 80% 상세 콘텐츠 (2:8 레이아웃)
  - 스마트폰 / 태블릿 (너비 <= 900px): 상단 스티키(Sticky) 네비게이션 헤더로 자동 전환, 1열 전체 너비 레이아웃 적용
  - 모든 테이블에 가로 스크롤(`overflow-x: auto`)을 적용하여 좁은 화면에서도 데이터 컬럼 손상 없음
- **보안 입장 게이트**:
  - 개인 전용 입장 코드: **`stock`** (한글 자판 오타 `ㄴ새차` 자동 변환 지원, `⚙️ 설정` 화면 또는 `.env`에서 사용자 지정 코드로 변경 가능)
  - `sessionStorage`를 통해 새로고침 시에도 로그인 세션 자동 유지
- **Cloudflare HTTPS 원클릭 터널**:
  - 공유기 포트포워딩이나 방화벽 설정 없이 `./start_tunnel.sh` 실행만으로 외부 스마트폰 LTE 환경에서 접속 가능한 임의의 `https://*.trycloudflare.com` 도메인 자동 발급

---

## 🛠️ 기술 스택 (Tech Stack)

- **Frontend**: React 18, Vite, CSS3 Custom Properties (Dark Theme), Responsive Mobile Layout, Hardened Static + Proxy Server (`frontend/server.mjs`)
- **Backend**: Node.js >= 22.5.0 (`node:http`, `node:sqlite` / `better-sqlite3` WAL, `node:crypto` AES-256-GCM Vault, Native WebSocket)
- **Dual Database**: SQLite 3 (WAL 모드, `busy_timeout=5000`) + PostgreSQL 16 (`coin_trader` 양방향 실시간 동기화)
- **AI Engine**: 로컬 Ollama (`qwen3-news` 1순위 30분 분석) ➔ Google Gemini API (`gemini-3.8-flash`, `gemini-3.1-pro-preview`, SSE 스트리밍) ➔ BTC 20MA 기계적 안전 Fallback
- **Exchange & Safety**: Upbit Open API v1.0 (JWT SHA-512, `identifier` 멱등성, WebSocket 멀티플렉서) + **5중 실전 중복 주문 차단 하드 가드레일**
- **Notifications**: Telegram Bot API · Discord Webhook · WebPush 멀티채널 알림 허브
- **Deployment & CI**: Linux/Windows 대칭 스크립트(`start_services.*` / `stop_services.*`), `/install` 원클릭 패키지, `Dockerfile` & `docker-compose.yml`, GitHub Actions CI (`.github/workflows/ci.yml`), Cloudflare Tunnel (`start_tunnel.sh`)

---

## ⚖️ 법적 면책 조항 (Legal Disclaimer)

> **[필독]** 본 프로그램은 오픈소스 소프트웨어 및 알고리즘 연구 목적의 도구일 뿐, 수익을 보장하거나 특정 종목의 매수를 권유하지 않습니다. 모든 실전 투자의 책임은 사용자 본인에게 있습니다.
