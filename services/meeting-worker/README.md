# 회의 음성 변환 처리기

[#291](https://github.com/ktcloud-cloudnative-2026/team03-HelloCloud/issues/291)의
결정에 따라 faster-whisper의 다국어 small 모델을 CPU INT8로 실행합니다. 언어는 한국어(ko),
CPU 스레드는 2개로 고정하며, 무음 구간 감지(VAD), beam 5, 단어 타임스탬프를 사용합니다.
처리기 한 개가 음성 파일 한 건을 변환합니다.

## WSL에서 빌드와 전사 확인

저장소 루트에서 실행합니다. 작업 디렉터리의 audio 폴더에 meeting.wav를 준비합니다.

~~~sh
docker build --target test services/meeting-worker
docker build --target cli -t idcn-meeting-worker:whisper-small-cpu services/meeting-worker
docker run --rm --network none --cpus 2 --memory 1536m \
  --mount "type=bind,source=$PWD/audio,target=/audio,readonly" \
  idcn-meeting-worker:whisper-small-cpu /audio/meeting.wav > transcript.json
~~~

빌드 중 [모델의 지정된 리비전](https://huggingface.co/Systran/faster-whisper-small/tree/536b0662742c02347bc0e980a01041f333bce120)을 내려받고, 실행 중에는 이미지에 포함된 모델을 사용합니다.
결과는 JSON으로 표준 출력에 쓰며 전체 텍스트와 구간·단어별 시작 및 종료 시각(초)을 담습니다.
음성이 없으면 빈 텍스트와 구간 목록을 반환합니다. 모델과 입력 음성 없이도 test 단계에서
전사 설정과 출력 형식을 확인할 수 있습니다.

기본 이미지의 처리기는 Redis Streams에서 대기 작업을 받아 SeaweedFS에서 음성을 내려받고, PostgreSQL에 결과를 저장한 뒤 원본을 삭제합니다. 처리기 초기 Kubernetes requests는 CPU 2, 메모리 1.5Gi입니다.
[회의 음성 변환 순서](../../docs/advanced/api/meeting.md#4-음성-변환-순서)

## dev에서 한 건 확인

dev Deployment는 평소 처리기를 0개로 유지합니다. 머지 후 dev에 새 이미지와
`meeting-worker-env` Secret이 반영되면, dev kubeconfig를 사용하는 로컬 셸에서 다음 명령으로
일회성 Job을 실행할 수 있습니다.

~~~sh
python3 deploy/loadtest/meeting-worker/job.py | kubectl create -f -
kubectl -n ideaconnection-dev get job meeting-worker-verification
kubectl -n ideaconnection-dev logs -f job/meeting-worker-verification -c spring-service
~~~

Job은 현재 Deployment의 이미지·Secret·리소스 설정을 사용하고, 큐에서 한 건을 처리하면
종료합니다. 12분이 지나면 중단되며 종료된 Job은 1시간 후 정리됩니다. 검증할 회의의
전사 상태가 `DONE`이고 해당 음성 객체가 삭제됐는지 확인합니다. 바로 다시 실행해야 할
경우 종료된 Job을 지운 뒤 위 명령을 다시 실행합니다.
