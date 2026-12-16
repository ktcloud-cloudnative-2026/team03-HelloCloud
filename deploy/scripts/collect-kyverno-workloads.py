import sys
from pathlib import Path

import yaml

target_types = {("apps/v1", "Deployment"), ("argoproj.io/v1alpha1", "Rollout")}
destination = Path(sys.argv[1])
destination.mkdir(parents=True)
count = 0

for source in sorted(Path("deploy/manifests").rglob("*")):
    if not source.is_file() or source.suffix not in {".yaml", ".yml"}:
        continue

    for document in yaml.safe_load_all(source.read_text()):
        if not isinstance(document, dict):
            continue
        resource_type = (document.get("apiVersion"), document.get("kind"))
        if resource_type not in target_types:
            continue

        count += 1
        (destination / f"{count}.yaml").write_text(
            yaml.safe_dump(document, sort_keys=False)
        )
        print(f"{source}: {document['kind']} {document['metadata']['name']}")

if count == 0:
    sys.exit("deploy/manifests에서 검사할 Deployment 또는 Rollout을 찾지 못했습니다.")
print(f"검사할 Deployment·Rollout: {count}건")
