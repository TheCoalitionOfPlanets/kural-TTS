"""Private persistent inference subprocess, shared by the native API and benchmark."""
import argparse
import base64
import gc
import hashlib
import json
import sys
import time

import numpy as np
import onnxruntime as ort

parser = argparse.ArgumentParser()
parser.add_argument("model")
args = parser.parse_args()
session = None

def emit(value):
    print(json.dumps(value, separators=(",", ":")), flush=True)

emit({"type":"hello", "onnxruntime":ort.__version__, "numpy":np.__version__, "python":sys.version,
      "availableProviders":ort.get_available_providers()})
for line in sys.stdin:
    message = json.loads(line)
    try:
        if message["type"] == "configure":
            session = None
            gc.collect()
            options = ort.SessionOptions()
            options.intra_op_num_threads = int(message["threads"])
            options.inter_op_num_threads = 1
            options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
            options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            options.add_session_config_entry("session.intra_op.allow_spinning", "1" if message.get("spinning", True) else "0")
            started = time.perf_counter()
            session = ort.InferenceSession(args.model, options, providers=["CPUExecutionProvider"])
            emit({"id":message["id"], "loadMs":(time.perf_counter()-started)*1000, "providers":session.get_providers()})
        elif message["type"] == "infer":
            feeds, hashes = {}, {}
            for name, tensor in message["feeds"].items():
                dtype = {"int64":"<i8", "float32":"<f4"}[tensor["type"]]
                data = base64.b64decode(tensor["base64"], validate=True)
                hashes[name] = hashlib.sha256(data).hexdigest()
                feeds[name] = np.frombuffer(data, dtype=dtype).reshape(tensor["dims"])
            started = time.perf_counter()
            raw = session.run(None, feeds)[0]
            inference_ms = (time.perf_counter()-started)*1000
            if raw.dtype != np.float32 or not raw.size or not np.isfinite(raw).all():
                raise ValueError("Native model returned empty, non-FP32 or non-finite audio")
            emit({"id":message["id"], "inferenceMs":inference_ms, "inputSha256":hashes,
                  "pcm":base64.b64encode(raw.astype("<f4",copy=False).tobytes()).decode("ascii")})
        elif message["type"] == "close":
            emit({"id":message["id"], "closed":True})
            break
        else:
            raise ValueError("Unknown benchmark request")
    except Exception as error:
        emit({"id":message.get("id"), "error":f"{type(error).__name__}: {error}"})
