# ERD

[← README](../../README.md)

기본 프로젝트 범위(user, chat, file)의 ERD입니다. 심화 프로젝트는 [심화 프로젝트 ERD](../advanced/erd/)에 있습니다.

서비스마다 자기 DB를 가집니다. 다른 서비스의 DB는 직접 읽지 않고 API를 호출합니다.

| 서비스 | DB | 파일 |
|---|---|---|
| user | MySQL | [user.md](user.md) |
| chat | MongoDB | [chat.md](chat.md) |
| file | MySQL (파일 내용은 SeaweedFS) | [file.md](file.md) |

저장소 한눈에 보기입니다. DB는 클러스터 밖 DB 전용 VM(dev .10, prod .20)에 Docker로 있어 클러스터를 다시 만들어도 남습니다.

| 저장소 | 쓰는 곳 | 저장하는 것 |
|---|---|---|
| MySQL 8.4 | user, file | 사용자 프로필 · 조직 · 멤버 · 초대(user), 파일 정보(file). 서비스마다 DB 계정과 권한을 나눕니다 |
| MongoDB 8.0 | chat | 채널, 메시지, 결정 로그 |
| SeaweedFS (S3 방식) | file | 파일 내용. 클러스터 안에서 돕니다 |
| Redis 8.10 | chat, user | 저장하지 않고 새 메시지 · 멤버 제거 알림만 서버끼리 전달합니다(Pub/Sub) |
| Keycloak 전용 DB | Keycloak | 계정, 비밀번호, Google 연동 정보. dev는 자체 Postgres, prod는 DB VM의 MySQL |

- MySQL은 Mermaid 그림으로, MongoDB는 문서 구조 예시로 씁니다. GitHub에서 바로 그림으로 보입니다
- 원본은 노션의 서비스별 ERD · API 페이지입니다. 바꿀 때는 노션과 이 폴더를 함께 고칩니다
- 테이블 변경 방법은 담당자가 구현하면서 정하고 이유를 PR에 적습니다. 샘플 데이터는 아래 "샘플 데이터 (dev)"를 씁니다

## 데이터 규칙

### 모든 DB 공통

- 서비스는 자기 DB만 직접 다룹니다. 다른 서비스 데이터는 ID만 저장하고, 외래 키와 JOIN을 쓰지 않습니다
- 조직 데이터에는 `org_id`를 넣고, 조회할 때 항상 조건에 포함합니다(US-05)
- 비밀번호는 저장하지 않습니다. Keycloak이 관리합니다

### MySQL

| 항목 | 규칙 | 예 |
|---|---|---|
| 표와 열 이름 | 복수형 표, `snake_case` | `organization_members`, `created_at` |
| 기본 키 | `id` | |
| 생성 · 수정 시각 | `created_at`, `updated_at` | |
| 시각 저장 | UTC | |

같은 서비스 안에서는 외래 키를 씁니다.

### MongoDB

| 항목 | 규칙 | 예 |
|---|---|---|
| 컬렉션 이름 | 복수형, `camelCase` | `messages` |
| 필드 이름 | `camelCase` | `channelId` |
| 생성 · 수정 시각 | `createdAt`, `updatedAt` | |

항목이 늘어나 계속 커지는 목록은 문서 안에 넣지 않습니다. 문서 하나의 크기 제한이 16MB이기 때문입니다.

## 샘플 데이터 (dev)

화면 시연과 확인에 쓸 데이터를 실제 API로 만듭니다(#269). DB에 직접 넣지 않으므로 서비스 규칙(소속 확인, 파일 업로드 순서)을 그대로 거치고,
Keycloak 계정 · 서비스별 DB를 따로 맞출 필요가 없습니다. 파일은 [deploy/seed/](../../deploy/seed/)에 있고, 부하 테스트처럼 `loadtest`
namespace에서 k6 Job으로 한 번 돌고 지웁니다.

| 만드는 것 | 기본 수 | 내용 |
|---|---|---|
| 조직 | 20 | 이름이 `[seed] `로 시작. OWNER 계정이 만들고 MEMBER 계정을 초대 링크로 합류시킴 |
| 채널 | 100 (조직마다 5) | 일반 · 공지 · 회의록 · 질문 · 잡담 |
| 메시지 | 500 (채널마다 5) | 두 계정이 번갈아 보냄. 채널 첫 메시지에 파일 첨부와 확인 요청, 조직마다 고정 메시지 1개 |
| 파일 | 100 (조직마다 5) | 미리보기가 되는 PNG · PDF와 텍스트 파일(각 1KB 안쪽) |

- 계정은 권한 측정(#173)의 `k6-access-owner-credentials`(OWNER) · `k6-access-member-credentials`(MEMBER) Secret을 그대로 씁니다.
  부하 테스트 계정은 조직 목록이 길어지면 측정 조건이 바뀌어 쓰지 않습니다
- 다시 돌려도 쌓이지 않게, `[seed] ` 조직이 이미 있으면 만들지 않고 멈춥니다. 다시 만들려면 정리부터 합니다
- 수는 `run.env`의 `ORGS` · `CHANNELS` · `MESSAGES` · `FILES`로 바꿉니다
- 두 계정도 사용자별 요청 한도(1분 300건, #351)를 받습니다. 한도에 닿으면 429의 `Retry-After`(60초)만큼 쉬고 다시 보내므로, 기본 수(약 1천 건)면 4 ~ 5분 걸립니다(시간 제한 20분)
- 11/30 dev 실행 결과: 조직 20(id 11~30) · 멤버 합류 20 · 채널 100 · 메시지 500 · 파일 100 · 고정 메시지 20, 요청 984건 에러 0건, 14초

실행 (dev cp):

```bash
mkdir -p /tmp/seed && cd /tmp/seed
for f in kustomization.yaml job.yaml seed.js run.env; do
  curl -fsSLO "https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team03-HelloCloud/main/deploy/seed/$f"
done
kubectl -n loadtest get secret k6-access-owner-credentials k6-access-member-credentials   # 이름만 확인
kubectl apply -k .
kubectl -n loadtest logs -f job/k6-seed     # 마지막 줄 "만든 것: {...}"이 서비스별 생성 수
kubectl delete -k .                         # Job과 설정만 지운다. 데이터는 남는다
```

정리 (만든 데이터 지우기):

```bash
cd /tmp/seed && printf 'MODE=cleanup\n' > run.env
kubectl apply -k . && kubectl -n loadtest logs -f job/k6-seed   # "지운 것: {...}"
kubectl delete -k . && cd / && rm -rf /tmp/seed
```

정리는 `[seed] ` 조직의 파일을 지운 뒤(SeaweedFS 공간도 비움) 조직을 지웁니다. **포기하는 점:** chat에는 채널 · 메시지를 지우는
API가 없어 MongoDB에 남습니다. 조직이 지워져 아무도 열 수 없고(user API 4절과 같음), 500건 수준이라 공간 문제는 없습니다.
