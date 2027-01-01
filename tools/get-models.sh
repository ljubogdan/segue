#!/usr/bin/env bash
# Fetches the optional listening models into net/ and checks every byte. Usage: tools/get-models.sh [beat|voice|all]
#   beat   ONNX Runtime Web (MIT) and the small Beat This! model (MIT): 25 MB on disk, about 12 MB to download for a visitor
#   voice  Spleeter 2 stems (MIT, see PLAN.md): 39 MB
set -euo pipefail; cd "$(dirname "$0")/.."; mkdir -p net; want=${1:-beat}
check() { echo "$2  net/$1" | sha256sum -c --quiet - && echo "ok  net/$1"; }
if [ "$want" != voice ]; then
  t=$(mktemp -d); (cd "$t" && npm pack --silent onnxruntime-web@1.31.1 >/dev/null && tar xzf onnxruntime-web-*.tgz package/dist/ort.wasm.min.js package/dist/ort-wasm-simd-threaded.mjs package/dist/ort-wasm-simd-threaded.wasm)
  cp "$t"/package/dist/* net/; rm -rf "$t"
  curl -fsSL -o net/beat_this_small.onnx https://raw.githubusercontent.com/danigb/beat-this-rs/main/models/beat_this_small.onnx
  check beat_this_small.onnx a5f8d39d989f31859454ba27afe61c5317ca95e4d9373e6853e5361b8937172f
fi
if [ "$want" != beat ]; then
  t=$(mktemp -d); curl -fsSL -o "$t/s.tar.bz2" https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/sherpa-onnx-spleeter-2stems-fp16.tar.bz2
  tar xjf "$t/s.tar.bz2" -C "$t"; cp "$t"/*/vocals.fp16.onnx "$t"/*/accompaniment.fp16.onnx net/; rm -rf "$t"
  check vocals.fp16.onnx 24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668
  check accompaniment.fp16.onnx d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0
fi
