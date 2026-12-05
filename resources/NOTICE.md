# Licenses and third-party notices

BABUForge is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY; see `LICENSE.txt` in the install folder (the `LICENSE` file of the source) for details. Source code: https://github.com/eungaeung/BABUForge

# Bundled third-party data

BABUForge ships these files as they are, gzip-compressed. `scripts/fetch-resources.mjs` downloads them at the pinned revisions and checks the SHA-256 of each original. The app reads them from disk only. It never downloads them at run time and never sends prompt text to an outside service to count tokens.

| File | Source | License | SHA-256 of the original |
|---|---|---|---|
| `tokenizers/qwen35/tokenizer.json.gz` | [Qwen/Qwen3.5-9B](https://huggingface.co/Qwen/Qwen3.5-9B) `tokenizer.json`, revision `c202236235762e1c871ad0ccb60c8ee5ba337b9a` | Apache-2.0 (`licenses/Apache-2.0.txt`) | `5f9e4d4901a92b997e463c1f46055088b6cca5ca61a6522d1b9f64c4bb81cb42` |
| `tokenizers/qwen35/tokenizer_config.json.gz` | same repository, `tokenizer_config.json` | Apache-2.0 | `316230d6a809701f4db5ea8f8fc862bc3a6f3229c937c174e674ff3ca0a64ac8` |
| `tokenizers/t5/tokenizer.json.gz` | [google-t5/t5-base](https://huggingface.co/google-t5/t5-base) `tokenizer.json`, revision `a9723ea7f1b39c1eae772870f3b547bf6ef7e6c1` | Apache-2.0 | `d2acde0d8d71dd30a711834b07781b9c89feaac33fd332f60507699282740066` |

The files are unmodified apart from the gzip compression.

## Danbooru tag list

`tags/danbooru.csv.gz` is built by `scripts/fetch-danbooru-tags.mjs` from [Danbooru](https://danbooru.donmai.us/)'s public API (`tags.json` and `tag_aliases.json`): every non-deprecated tag with at least 20 posts, its category, post count and active aliases. `tags/danbooru.json` records the date it was pulled and the counts. Tag names are facts about Danbooru's catalogue; see [Danbooru's terms](https://danbooru.donmai.us/terms). Run the script again to refresh the list.

Token counts are estimates. V5 models are counted with the Qwen 3.5 tokenizer and V4.5 models with the T5 tokenizer, both without special tokens. The NovelAI web client uses its own tokenizer code, so its count can differ by a few tokens.

## Font and icons

The app's interface bundles these, unmodified:

| Package | Version | License |
|---|---|---|
| [Pretendard](https://github.com/orioncactus/pretendard) (`PretendardVariable.woff2`) | 1.3.9 | SIL Open Font License 1.1 (`licenses/OFL-1.1.txt`) |
| [Lucide](https://lucide.dev) icons (`lucide-react`) | 1.73.0 | ISC (`licenses/ISC-lucide.txt`) |

## Image library

Image work uses [sharp](https://github.com/lovell/sharp) (Apache-2.0, `licenses/Apache-2.0.txt`) and the prebuilt native files of `@img/sharp-win32-x64`, which contain [libvips](https://github.com/libvips/libvips) and the libraries it is built with. libvips is licensed under the GNU Lesser General Public License 3.0 or later (`licenses/LGPL-3.0.txt`, which adds to the GPL text in `LICENSE.txt`). The DLLs sit unmodified in `resources/app.asar.unpacked/node_modules/@img/sharp-win32-x64/lib` and can be replaced with other builds of the same version. Their sources and the versions of the bundled libraries are listed at https://github.com/lovell/sharp-libvips.

## Background removal

The Editor's background removal runs [ONNX Runtime](https://github.com/microsoft/onnxruntime) through the `onnxruntime-node` package, version 1.31.1 (MIT, Copyright (c) Microsoft Corporation, `licenses/MIT-onnxruntime.txt`). Its native files sit unmodified in `resources/app.asar.unpacked/node_modules/onnxruntime-node/bin`. Among them, `DirectML.dll` and `dxcompiler.dll` are Microsoft redistributable files that ship inside that package under Microsoft's own terms for them; the app uses them only to run the model on the graphics card.

The model is not bundled. When the user presses "배경 제거 모델 받기", the app downloads `isnetis.onnx` from [skytnt/anime-seg](https://huggingface.co/skytnt/anime-seg) at revision `493cb60893f47441b26ec4fb9a306bce9e342982` and keeps it only if its SHA-256 is `f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99`. It is the ISNet-IS anime segmentation model by SkyTNT ([anime-segmentation](https://github.com/SkyTNT/anime-segmentation)), licensed under Apache-2.0 (`licenses/Apache-2.0.txt`). A `NOTICE.txt` with this source is written next to the downloaded file. Images are processed on the user's PC and are never sent anywhere.

The app itself runs on [Electron](https://www.electronjs.org/) (MIT). Its licence and those of Chromium are in `LICENSE.electron.txt` and `LICENSES.chromium.html` in the install folder.
