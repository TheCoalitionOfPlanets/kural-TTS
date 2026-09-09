"""Build a local experimental model; never replaces the application's pinned model."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

import onnx
import onnxruntime
from onnxruntime.quantization import QuantType, quantize_dynamic

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--ops", default="MatMul,LSTM")
args = parser.parse_args()
if args.source.resolve() == args.output.resolve():
    parser.error("Use a separate output path; the original model must remain intact.")
args.output.parent.mkdir(parents=True, exist_ok=True)
original = onnx.load(str(args.source))
onnx.checker.check_model(original)
ops = args.ops.split(",")
quantize_dynamic(str(args.source), str(args.output), op_types_to_quantize=ops,
                 per_channel=False, reduce_range=False, weight_type=QuantType.QUInt8)
candidate = onnx.load(str(args.output))
# ORT's dynamic quantizer can reorder a Loop ahead of a value captured by its body.
# Include lexical captures when restoring a valid topological order.
def child_graphs(node):
    for attribute in node.attribute:
        if attribute.type == onnx.AttributeProto.GRAPH:
            yield attribute.g
        elif attribute.type == onnx.AttributeProto.GRAPHS:
            yield from attribute.graphs

def captures(graph):
    defined = {x.name for x in graph.input} | {x.name for x in graph.initializer}
    defined |= {name for node in graph.node for name in node.output if name}
    used = {name for node in graph.node for name in node.input if name}
    used |= {x.name for x in graph.output}
    for node in graph.node:
        for child in child_graphs(node):
            used |= captures(child)
    return used - defined

def sort_graph(graph, outer=frozenset()):
    available = set(outer) | {x.name for x in graph.input} | {x.name for x in graph.initializer}
    pending, ordered = list(graph.node), []
    while pending:
        for index, node in enumerate(pending):
            dependencies = {name for name in node.input if name}
            for child in child_graphs(node):
                dependencies |= captures(child)
            if dependencies <= available:
                for child in child_graphs(node):
                    sort_graph(child, available)
                ordered.append(pending.pop(index))
                available.update(name for name in node.output if name)
                break
        else:
            raise ValueError("Cannot resolve graph dependencies after quantization.")
    del graph.node[:]
    graph.node.extend(ordered)

sort_graph(candidate.graph)
onnx.checker.check_model(candidate)
onnx.save(candidate, str(args.output))

def describe(path, model):
    return {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bytes": path.stat().st_size,
            "operators": dict(Counter(n.op_type for n in model.graph.node)),
            "initializer_types": dict(Counter(onnx.TensorProto.DataType.Name(t.data_type) for t in model.graph.initializer))}

report = {"experimental": True, "onnx": onnx.__version__, "onnxruntime": onnxruntime.__version__,
          "quantization": {"mode": "dynamic", "weights": "QUInt8", "operators": ops,
                           "per_channel": False, "reduce_range": False, "sort_includes_subgraph_captures": True},
          "source": describe(args.source, original), "candidate": describe(args.output, candidate),
          "validation": "ONNX checker only; browser compatibility, latency and speech quality require separate tests."}
args.output.with_suffix(".json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report, indent=2))
