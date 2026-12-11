# file API (심화 변경분)

[← API 명세](README.md) · 원본: [기본 프로젝트 file API](../../api/file.md)

file API는 [기본 프로젝트 file API](../../api/file.md)를 그대로 따릅니다. 심화에서 바뀌는 API는 없습니다.

- document의 드로잉 이미지는 기존 업로드 API로 올리고, document에는 파일 ID만 저장합니다.
- 소속 확인 호출에는 공통 제한 시간 · 재시도 · 차단기를 적용합니다([API 명세](README.md#제한-시간--재시도--차단기-rs-01--03)).
