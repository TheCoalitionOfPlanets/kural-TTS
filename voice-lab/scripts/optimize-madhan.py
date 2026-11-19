"""Extract once-per-phrase computations without changing Madhan's weights or sampler."""
import argparse
import gc
import json
import math
from pathlib import Path
import runpy
import shutil

PINNED_FP32_MANIFEST_SHA = "f91264382a35fc5e4e5f1b14ad56faa6995285666dcf1555fa5a55fd79db62c4"


def split_invariants(model):
    import onnx
    from onnx.utils import Extractor

    model = onnx.shape_inference.infer_shapes(model)
    varying = {"x", "time", "step_index"}
    phrase = {v.name for v in model.graph.input} - varying
    dynamic_nodes, phrase_outputs = [], []
    producers = {}
    for node in model.graph.node:
        producers.update((name, node) for name in node.output)
        if any(name in varying for name in node.input):
            varying.update(node.output)
            dynamic_nodes.append(node)
        elif any(name in phrase for name in node.input):
            phrase.update(node.output)
            phrase_outputs.extend(node.output)
    consumed = {name for node in dynamic_nodes for name in node.input}
    cached = [name for name in phrase_outputs if name in consumed]
    if not cached:
        raise ValueError("This graph has no once-per-phrase computations to extract.")

    roots, pending, visited = set(), list(cached), set()
    inputs = {v.name for v in model.graph.input}
    while pending:
        name = pending.pop()
        if name in visited:
            continue
        visited.add(name)
        if name in inputs:
            roots.add(name)
        elif name in producers:
            pending.extend(producers[name].input)
    encoder_inputs = [v.name for v in model.graph.input if v.name in roots]
    step_inputs = [v.name for v in model.graph.input if v.name in consumed] + cached
    extractor = Extractor(model)
    encoder = extractor.extract_model(encoder_inputs, cached)
    step = extractor.extract_model(step_inputs, [v.name for v in model.graph.output])
    for candidate in (encoder, step):
        onnx.checker.check_model(candidate)
    return encoder, step, cached


def freeze_schedule(model, times):
    import numpy as np
    import onnx
    from onnx import helper, numpy_helper
    from onnx.utils import Extractor
    import onnxruntime as ort

    model = onnx.shape_inference.infer_shapes(model)
    masks = {v.name: 1 << i for i, v in enumerate(model.graph.input)}
    time_mask = masks["time"]
    temporal = []
    for node in model.graph.node:
        dependencies = 0
        for name in node.input:
            dependencies |= masks.get(name, 0)
        masks.update((name, dependencies) for name in node.output)
        temporal.append(dependencies == time_mask)
    consumers = {name for node, fixed in zip(model.graph.node, temporal) if not fixed for name in node.input}
    consumers.update(v.name for v in model.graph.output)
    outputs = [name for node, fixed in zip(model.graph.node, temporal) if fixed for name in node.output if name in consumers]
    if not outputs:
        raise ValueError("No timestep-only computations found.")
    time_graph = Extractor(model).extract_model(["time"], outputs)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    session = ort.InferenceSession(time_graph.SerializeToString(), options, providers=["CPUExecutionProvider"])
    tables = [[] for _ in outputs]
    for tick in times:
        for table, value in zip(tables, session.run(None, {"time": np.array([tick], dtype=np.float32)})):
            table.append(value)
    frozen = onnx.ModelProto()
    frozen.CopyFrom(model)
    remaining = [node for node, fixed in zip(model.graph.node, temporal) if not fixed]
    replacements = []
    table_bytes = 0
    for i, (name, values) in enumerate(zip(outputs, tables)):
        table_name = f"kural_time_table_{i}"
        data = np.stack(values)
        table_bytes += data.nbytes
        frozen.graph.initializer.append(numpy_helper.from_array(data, table_name))
        replacements.append(helper.make_node("Gather", [table_name, "step_index"], [name], axis=0))
    del frozen.graph.node[:]
    frozen.graph.node.extend([*replacements, *remaining])
    inputs = [v for v in frozen.graph.input if v.name != "time"]
    del frozen.graph.input[:]
    frozen.graph.input.extend(inputs)
    frozen.graph.input.append(helper.make_tensor_value_info("step_index", onnx.TensorProto.INT64, []))
    frozen = onnx.shape_inference.infer_shapes(frozen)
    frozen = Extractor(frozen).extract_model([v.name for v in frozen.graph.input], [v.name for v in frozen.graph.output])
    onnx.checker.check_model(frozen)
    return frozen, {"evaluatedTimeNodes": sum(temporal), "tables": len(outputs), "tableBytes": table_bytes,
                    "sourceGraphBytes": model.ByteSize(), "specializedGraphBytes": frozen.ByteSize()}


def compare_graphs(source, out, cached, schedule):
    import numpy as np
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    session = lambda path: ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
    original, encode, predict = map(session, [source / "diffusion.onnx", out / "encoder.onnx", out / "diffusion.onnx"])
    checks = []
    for frames in (128, 173):
        rng = np.random.default_rng(frames)
        feeds = {"x": rng.standard_normal((1, frames, 100)).astype("float32"),
                 "cond": rng.standard_normal((1, frames, 100)).astype("float32"),
                 "text": np.full((1, frames), -1, dtype="int64"), "time": np.array([0.4], dtype="float32")}
        feeds["text"][0, :8] = np.arange(8)
        values = dict(zip(cached, encode.run(None, {v.name: feeds[v.name] for v in encode.get_inputs()})))
        ticks = [(i, float(schedule[i])) for i in (0, 17, 31)] if schedule is not None else [(0, 0.1), (0, 0.7)]
        for index, tick in ticks:
            feeds["time"][0] = tick
            feeds["step_index"] = np.array(index, dtype=np.int64)
            expected = original.run(None, {v.name: feeds[v.name] for v in original.get_inputs()})[0]
            actual = predict.run(None, {v.name: values[v.name] if v.name in values else feeds[v.name] for v in predict.get_inputs()})[0]
            np.testing.assert_allclose(actual, expected, rtol=1e-4, atol=1e-4)
            checks.append({"frames": frames, "time": tick, "maxAbsError": float(np.max(np.abs(actual - expected)))})
    return checks


def main():
    import numpy as np
    import onnx

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--freeze-schedule", action="store_true", help="Precompute timestep-only layers for the fixed 32-step sway schedule.")
    args = parser.parse_args()
    source, out = args.source.resolve(), args.output.resolve()
    if out.is_relative_to(source):
        parser.error("Use a separate output directory outside the source bundle.")
    if out.exists():
        parser.error("Output already exists; previous experiments must remain intact.")
    export = runpy.run_path(str(Path(__file__).with_name("export-madhan.py")))
    export["public_files"](source)
    manifest = json.loads((source / "manifest.json").read_text())
    if (manifest.get("sourceSha256"), manifest.get("steps"), manifest.get("cfgStrength"), manifest.get("precision")) != (export["SOURCE_SHA"], 32, 2, "float32"):
        parser.error("Expected the verified FP32 32-step Madhan-6 browser export.")
    if set(manifest.get("files", {})) != {"diffusion.onnx", "conditioning.json", "vocoder.onnx"}:
        parser.error("The manifest must identify every source model file.")
    if export["digest"](source / "manifest.json") != PINNED_FP32_MANIFEST_SHA:
        parser.error("Source manifest differs from the pinned, validated FP32 export.")
    export["verify_files"](source, {name: item["sha256"] for name, item in manifest["files"].items()})
    out.mkdir(parents=True)
    model = onnx.load(source / "diffusion.onnx")
    schedule, schedule_stats = None, None
    if args.freeze_schedule:
        schedule = np.array([1 - math.cos(math.pi / 2 * i / 32) for i in range(32)], dtype=np.float32)
        model, schedule_stats = freeze_schedule(model, schedule)
    encoder, step, cached = split_invariants(model)
    onnx.save(encoder, out / "encoder.onnx")
    onnx.save(step, out / "diffusion.onnx")
    counts = {"encoderNodes": len(encoder.graph.node), "stepNodes": len(step.graph.node)}
    del encoder, step, model
    gc.collect()
    for name in ("conditioning.json", "vocoder.onnx"):
        shutil.copy2(source / name, out / name)

    checks = compare_graphs(source, out, cached, schedule)
    manifest.update(encoder="encoder.onnx", cacheOutputs=cached)
    if schedule is not None:
        manifest["frozenSchedule"] = {"indexInput": "step_index", "times": schedule.tolist(), **schedule_stats}
        manifest["specializeShapes"] = True
        manifest["maxRangeRetries"] = 2
    manifest["validation"]["cachedGraph"] = {**counts, "comparisons": checks,
        "quality": "Numerical screen only; full browser audio and listening require separate comparison."}
    manifest["files"] = {name: {"sha256": export["digest"](out / name), "bytes": (out / name).stat().st_size}
                         for name in ("diffusion.onnx", "encoder.onnx", "conditioning.json", "vocoder.onnx")}
    export["write_json"](out / "manifest.json", manifest)
    print(json.dumps({**counts, "cacheOutputs": cached, "comparisons": checks,
                      "bytes": sum(item["bytes"] for item in manifest["files"].values())}), flush=True)


if __name__ == "__main__":
    main()
