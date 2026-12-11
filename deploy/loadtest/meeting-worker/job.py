import json
import subprocess


NAMESPACE = "ideaconnection-dev"


def verification_job(deployment):
    template = deployment["spec"]["template"]
    pod = template["spec"]
    worker, = pod["containers"]
    worker["args"] = ["--once"]
    pod["restartPolicy"] = "Never"
    template["metadata"].setdefault("annotations", {})["sidecar.istio.io/nativeSidecar"] = "true"
    return {
        "apiVersion": "batch/v1",
        "kind": "Job",
        "metadata": {"name": "meeting-worker-verification", "namespace": NAMESPACE},
        "spec": {
            "backoffLimit": 0,
            "activeDeadlineSeconds": 720,
            "ttlSecondsAfterFinished": 3600,
            "template": template,
        },
    }


if __name__ == "__main__":
    deployment = subprocess.check_output(
        ["kubectl", "-n", NAMESPACE, "get", "deployment", "meeting-worker", "-o", "json"],
        text=True,
    )
    print(json.dumps(verification_job(json.loads(deployment))))
