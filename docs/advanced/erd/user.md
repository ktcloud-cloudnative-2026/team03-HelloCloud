# user ERD (심화 변경분)

[← ERD](README.md) · 원본: [기본 프로젝트 user ERD](../../erd/user.md)

user DB는 [기본 프로젝트 user ERD](../../erd/user.md)를 그대로 따르고, 심화에서는 아래만 바뀝니다.

| 표 | 바뀌는 것 | 이유 |
|---|---|---|
| `users` | (선택) `avatar_key varchar` 추가 | 프로필 사진(US-29). 포함 여부는 #293 |
