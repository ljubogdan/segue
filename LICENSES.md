# What Mixbandit is built on

Mixbandit itself is under the [MIT license](LICENSE). The app needs nothing else. The optional listening models, which `tools/get-models.sh` fetches into `net/`, belong to these people:

| Part | Files | From | License |
| --- | --- | --- | --- |
| Beat This!, small model | `net/beat_this_small.onnx`, and the method in `beatnet.js` | [CPJKU/beat_this](https://github.com/CPJKU/beat_this), converted by [danigb/beat-this-rs](https://github.com/danigb/beat-this-rs) | MIT. Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria. Copyright (c) 2025 danigb |
| Spleeter, 2 stems | `net/vocals.fp16.onnx`, `net/accompaniment.fp16.onnx`, and the method in `voicenet.js` | [deezer/spleeter](https://github.com/deezer/spleeter), converted by [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | MIT. Copyright (c) 2019-present, Deezer SA. |
| ONNX Runtime Web | `net/ort.wasm.min.js`, `net/ort-wasm-simd-threaded.*` | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) | MIT. Copyright (c) Microsoft Corporation |

Papers: F. Foscarin, J. Schlüter, G. Widmer, "Beat this! Accurate beat tracking without DBN postprocessing", ISMIR 2024. R. Hennequin, A. Khlif, F. Voituret, M. Moussallam, "Spleeter: a fast and efficient music source separation tool with pre-trained models", JOSS 2020.

All three are under the same terms:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
