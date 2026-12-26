"""Convert the Hebrew NeMo speech model to ONNX files for the app.

Run by the "Speech model" GitHub Action:
    python scripts/export-speech-model.py <model.nemo> <output folder>
"""

import os
import sys

import nemo.collections.asr as nemo_asr
import onnx
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic

path = sys.argv[1]
out = sys.argv[2]
raw = "raw"

os.makedirs(out, exist_ok=True)
os.makedirs(raw, exist_ok=True)

m = nemo_asr.models.ASRModel.restore_from(path, map_location="cpu")
m.eval()

vocab = m.joint.vocabulary
with open(os.path.join(out, "tokens.txt"), "w", encoding="utf-8") as f:
    for i, t in enumerate(vocab):
        f.write(f"{t} {i}\n")
    f.write(f"<blk> {len(vocab)}\n")

with torch.no_grad():
    m.encoder.export(os.path.join(raw, "encoder.onnx"))
    m.decoder.export(os.path.join(raw, "decoder.onnx"))
    m.joint.export(os.path.join(raw, "joiner.onnx"))

quantize_dynamic(
    os.path.join(raw, "encoder.onnx"),
    os.path.join(out, "encoder.onnx"),
    weight_type=QuantType.QInt8,
    op_types_to_quantize=["MatMul"],
    per_channel=True,
)
quantize_dynamic(
    os.path.join(raw, "decoder.onnx"),
    os.path.join(out, "decoder.onnx"),
    weight_type=QuantType.QInt8,
)
quantize_dynamic(
    os.path.join(raw, "joiner.onnx"),
    os.path.join(out, "joiner.onnx"),
    weight_type=QuantType.QInt8,
)

model = onnx.load(os.path.join(out, "encoder.onnx"))
normalize = m.cfg.preprocessor.normalize
metadata = {
    "vocab_size": m.decoder.vocab_size,
    "normalize_type": "" if normalize == "NA" else normalize,
    "pred_rnn_layers": m.decoder.pred_rnn_layers,
    "pred_hidden": m.decoder.pred_hidden,
    "subsampling_factor": 8,
    "model_type": "EncDecRNNTBPEModel",
    "version": 2,
    "model_author": "NeMo",
    "feat_dim": m.cfg.preprocessor.features,
}
for k, v in metadata.items():
    p = model.metadata_props.add()
    p.key = k
    p.value = str(v)
onnx.save(model, os.path.join(out, "encoder.onnx"))

notice = (
    "Converted to ONNX (matrix weights in 8 bit) from parakeet-tdt-0.6b-hebrew v4 by dm15, "
    "https://huggingface.co/dm15/parakeet-tdt-0.6b-hebrew, CC BY 4.0.\n"
    "It builds on NVIDIA parakeet-tdt-0.6b-v3 (CC BY 4.0 and NVIDIA Open Model License) "
    "and was trained on ivrit.ai data.\n"
    "The weights were not retrained.\n"
)
with open(os.path.join(out, "NOTICE.txt"), "w", encoding="utf-8") as f:
    f.write(notice)
