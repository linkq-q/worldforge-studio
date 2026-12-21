# Shared HDRI Library

This directory is the read-only, Git LFS-managed panorama library distributed with WorldForge Studio.

- The loader accepts `.exr`, `.hdr`, `.png`, `.jpg` and `.jpeg`. EXR and HDR use Git LFS.
- The editor also reads `data/map-editor/hdri/`; local files override a shipped file with the same name.
- HDRI classifications created in developer mode are saved to the local data directory, never written back here.
- Keep source/license metadata with any future library refresh before publishing it.

## 晴空暖日

`farm-clouds-blue-4k-v8.png` 取自曼德鸭游戏的 `data/assets/worldforge/hdri/`，与农庄使用的全景图逐字节一致。用于本项目开发和关卡预览。沿用游戏素材原授权，未另授公开分发权。
